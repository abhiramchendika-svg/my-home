import { PrismaClient } from "@prisma/client";

/**
 * SQLite allows a single writer. With several pooled connections, concurrent
 * interactive transactions contend for the write lock and fail with socket
 * timeouts. Forcing one connection makes Prisma queue transactions instead,
 * which is correct (and fast enough) for a single-instance deployment.
 */
export function normalizeDatabaseUrl(raw: string | undefined): string {
  if (!raw) throw new Error("DATABASE_URL is not set. Copy .env.example to .env and configure it.");
  if (raw.startsWith("postgres")) {
    const url = new URL(raw);
    // Neon's pooled endpoint runs PgBouncer in transaction mode, which Prisma must be told about.
    if (url.hostname.includes("-pooler") && !url.searchParams.has("pgbouncer")) url.searchParams.set("pgbouncer", "true");
    // Serverless: keep each function instance's pool small so instances don't exhaust connections.
    if (process.env.VERCEL && !url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", "5");
    return url.toString();
  }
  if (!raw.startsWith("file:")) return raw;
  const [base, query = ""] = raw.split("?");
  const params = new URLSearchParams(query);
  params.set("connection_limit", "1");
  if (!params.has("socket_timeout")) params.set("socket_timeout", "30");
  return `${base}?${params.toString()}`;
}

function createClient() {
  return new PrismaClient({
    datasourceUrl: normalizeDatabaseUrl(process.env.DATABASE_URL),
    // Waiting for the single connection is expected under load; fail only after a generous wait.
    transactionOptions: { maxWait: 15_000, timeout: 20_000 },
  });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; sqliteReady?: Promise<void> };

export const prisma = globalForPrisma.prisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

/** Enable WAL (readers don't block the writer) once per process for SQLite databases. */
export function ensureDatabaseReady(): Promise<void> {
  if (!(process.env.DATABASE_URL ?? "").startsWith("file:")) return Promise.resolve();
  globalForPrisma.sqliteReady ??= prisma
    .$queryRawUnsafe("PRAGMA journal_mode=WAL;")
    .then(() => undefined)
    .catch((e) => {
      globalForPrisma.sqliteReady = undefined;
      throw e;
    });
  return globalForPrisma.sqliteReady;
}

export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
export type Db = PrismaClient | Tx;
