import { expect } from "vitest";
import { ensureDatabaseReady, prisma } from "@/server/db";
import { actorForUser, type Actor } from "@/server/auth/session";
import { seedDemo } from "@/server/seed/demo";
import { resetRateLimits } from "@/server/auth/rateLimit";
import { AppError } from "@/server/errors";

/** Wipe all tables and reseed the demo directory. */
export async function resetAndSeed(withRequests = false) {
  await ensureDatabaseReady();
  // Order matters for foreign keys.
  resetRateLimits();
  await prisma.idempotencyKey.deleteMany();
  await prisma.outboundMessage.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.feedback.deleteMany();
  await prisma.comment.deleteMany();
  await prisma.attachment.deleteMany();
  await prisma.quoteItem.deleteMany();
  await prisma.quote.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.serviceRequest.deleteMany();
  await prisma.session.deleteMany();
  await prisma.membership.deleteMany();
  await prisma.providerCategory.deleteMany();
  await prisma.provider.deleteMany();
  await prisma.category.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.user.deleteMany();
  await prisma.community.deleteMany();
  return seedDemo({ withRequests });
}

export async function as(email: string): Promise<Actor> {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  const a = await actorForUser(u.id);
  if (!a) throw new Error(`no actor for ${email}`);
  return a;
}

export async function expectAppError(p: Promise<unknown>, code: AppError["code"], messagePart?: string | RegExp) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe(code);
    if (messagePart) expect((e as AppError).message).toMatch(messagePart);
    return e as AppError;
  }
  throw new Error(`Expected AppError ${code}, but the call succeeded`);
}

/** A visit time in IST `datetime-local` format, `days` from now at `hour`:00. */
export function futureVisit(days = 1, hour = 10) {
  const d = new Date(Date.now() + days * 86_400_000 + 330 * 60_000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00`;
}

export function todayPlus(days: number) {
  return new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
}

// Minimal valid file signatures for upload tests.
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
export const PDF = Buffer.from("%PDF-1.4\n% test\n");
