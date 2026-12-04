// External notification channels (email/SMS) behind an adapter, with an outbox.
//
// In-app notifications are the system of record and always work. When a channel is
// configured, notify() writes an OutboundMessage row in the same transaction; delivery
// happens only after commit (drainOutbox), so a rolled-back action never sends anything.
// Every outcome is stored and visible to admins: SENT, FAILED (after retries), or
// NOT_DELIVERED (the dev-only console adapter, which never pretends to have sent).
//
// No real email/SMS provider ships with this MVP. To add one, implement OutboundChannel
// (e.g. SMTP, or an Indian SMS gateway with DLT-registered templates), resolve the
// recipient's contact details inside send(), and register it in channelFor().
import { prisma } from "@/server/db";
import { getConfig } from "@/server/config";
import { describeError, log } from "@/server/log";

export type ChannelKind = "email" | "sms";
export interface OutboundPayload {
  userId: string;
  title: string;
  body: string;
}
export interface OutboundChannel {
  name: string;
  send(msg: OutboundPayload): Promise<{ delivered: boolean; note?: string }>;
}

const MAX_ATTEMPTS = 5;
const SEND_TIMEOUT_MS = 10_000;

const consoleChannel = (kind: ChannelKind): OutboundChannel => ({
  name: `${kind}:console`,
  async send(msg) {
    log.info("notify.console_adapter", { channel: kind, userId: msg.userId, title: msg.title });
    return { delivered: false, note: "Console adapter (development only): logged, not delivered." };
  },
});

export function channelFor(kind: ChannelKind): OutboundChannel | null {
  const cfg = getConfig();
  const setting = kind === "email" ? cfg.NOTIFY_EMAIL_CHANNEL : cfg.NOTIFY_SMS_CHANNEL;
  if (setting === "console") return consoleChannel(kind);
  return null;
}

export function activeChannelKinds(): ChannelKind[] {
  return (["email", "sms"] as const).filter((k) => channelFor(k) !== null);
}

export function activeChannels(): string[] {
  return activeChannelKinds().map((k) => channelFor(k)!.name);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

let draining: Promise<number> | null = null;
let rerunRequested = false;

/**
 * Deliver pending outbound messages. Safe to call often: one drain runs at a time per process,
 * and a call that arrives mid-drain triggers another pass so newly queued rows aren't stranded.
 */
export function drainOutbox(limit = 50): Promise<number> {
  if (draining) {
    rerunRequested = true;
    return draining;
  }
  draining = (async () => {
    let processed = 0;
    try {
      do {
        rerunRequested = false;
        processed += await drainPass(limit);
      } while (rerunRequested);
    } catch (e) {
      log.error("notify.drain_failed", describeError(e));
    } finally {
      draining = null;
    }
    return processed;
  })();
  return draining;
}

/**
 * One delivery pass. A failed send stays PENDING (retried on the next pass) until MAX_ATTEMPTS,
 * then becomes FAILED and shows on the admin overview.
 */
async function drainPass(limit: number): Promise<number> {
  const rows = await prisma.outboundMessage.findMany({
    where: { status: "PENDING", attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  for (const row of rows) {
    const ch = channelFor(row.channel as ChannelKind);
    if (!ch) {
      await prisma.outboundMessage.update({
        where: { id: row.id },
        data: { status: "FAILED", attempts: { increment: 1 }, lastError: `Channel "${row.channel}" is not configured.` },
      });
      continue;
    }
    try {
      const r = await withTimeout(ch.send({ userId: row.userId, title: row.title, body: row.body }), SEND_TIMEOUT_MS);
      await prisma.outboundMessage.update({
        where: { id: row.id },
        data: {
          status: r.delivered ? "SENT" : "NOT_DELIVERED",
          attempts: { increment: 1 },
          sentAt: r.delivered ? new Date() : null,
          lastError: r.delivered ? null : (r.note ?? "Not delivered"),
        },
      });
    } catch (e) {
      const attempts = row.attempts + 1;
      await prisma.outboundMessage.update({
        where: { id: row.id },
        data: { attempts, status: attempts >= MAX_ATTEMPTS ? "FAILED" : "PENDING", lastError: (e as Error).message.slice(0, 300) },
      });
      log.warn("notify.send_failed", { outboundId: row.id, channel: row.channel, attempts, ...describeError(e) });
    }
  }
  return rows.length;
}

/** Call after a transaction commits. Never throws; delivery problems are recorded, not raised. */
export function afterCommit() {
  if (activeChannelKinds().length === 0) return;
  void drainOutbox();
}

/** Admin: requeue failed messages in their community for another round of attempts. */
export async function retryFailed(communityId: string) {
  const res = await prisma.outboundMessage.updateMany({
    where: { communityId, status: "FAILED" },
    data: { status: "PENDING", attempts: 0 },
  });
  afterCommit();
  return res.count;
}

export async function outboxSummary(communityId: string) {
  const grouped = await prisma.outboundMessage.groupBy({ by: ["status"], where: { communityId }, _count: { _all: true } });
  const counts = Object.fromEntries(grouped.map((g) => [g.status, g._count._all])) as Record<string, number>;
  const recentFailures = await prisma.outboundMessage.findMany({
    where: { communityId, status: "FAILED" },
    orderBy: { updatedAt: "desc" },
    take: 5,
    select: { id: true, channel: true, title: true, lastError: true, attempts: true, updatedAt: true },
  });
  return { counts, recentFailures, channels: activeChannels() };
}
