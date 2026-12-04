// Client-supplied Idempotency-Key support. The key is checked and stored inside the same
// transaction as the change, so a retried or double-submitted request applies exactly once
// and the retry receives the original result.
import { Prisma } from "@prisma/client";
import { prisma, type Tx } from "@/server/db";
import { AppError } from "@/server/errors";

export async function findStored<T>(db: Tx | typeof prisma, userId: string, key: string, scope: string): Promise<T | null> {
  const row = await db.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
  if (!row) return null;
  if (row.scope !== scope) {
    throw new AppError("CONFLICT", "This Idempotency-Key was already used for a different operation.");
  }
  return JSON.parse(row.response) as T;
}

export async function store(tx: Tx, userId: string, key: string, scope: string, response: unknown) {
  await tx.idempotencyKey.create({ data: { userId, key, scope, response: JSON.stringify(response) } });
}

/**
 * Runs `work` in a transaction once per (user, key). With a shared database and two
 * concurrent duplicates, the loser's insert hits the unique index; we then return the
 * winner's stored result instead of an error.
 */
export async function runIdempotent<T>(
  userId: string,
  key: string | undefined,
  scope: string,
  work: (tx: Tx) => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  if (!key) return { result: await prisma.$transaction((tx) => work(tx)), replayed: false };
  try {
    return await prisma.$transaction(async (tx) => {
      const prior = await findStored<T>(tx, userId, key, scope);
      if (prior !== null) return { result: prior, replayed: true };
      const result = await work(tx);
      await store(tx, userId, key, scope, result);
      return { result, replayed: false };
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const prior = await findStored<T>(prisma, userId, key, scope);
      if (prior !== null) return { result: prior, replayed: true };
    }
    throw e;
  }
}

/** Housekeeping: keys only need to outlive client retries. */
export async function purgeOldKeys(olderThanHours = 48) {
  await prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - olderThanHours * 3_600_000) } } });
}
