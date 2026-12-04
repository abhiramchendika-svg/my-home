// Audit events and the in-app notifications derived from them.
// Every important action calls recordEvent() inside the same DB transaction
// as the change, so history and notifications always match persisted state.
import type { Tx } from "@/server/db";
import type { Actor } from "@/server/auth/session";
import { activeChannelKinds } from "./channels";

export type Audience = "resident" | "ops" | "provider" | "admin";

export interface EventInput {
  actor: Actor | { userId: null; name: string; role: string; communityId: string };
  entityType: "REQUEST" | "PROVIDER" | "UNIT" | "MEMBER" | "CATEGORY" | "COMMUNITY";
  entityId: string;
  requestId?: string;
  action: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  summary: string;
  data?: Record<string, unknown>;
}

export async function recordEvent(tx: Tx, e: EventInput) {
  return tx.auditEvent.create({
    data: {
      communityId: e.actor.communityId,
      actorId: e.actor.userId,
      actorName: e.actor.name,
      actorRole: e.actor.role,
      entityType: e.entityType,
      entityId: e.entityId,
      requestId: e.requestId,
      action: e.action,
      fromStatus: e.fromStatus ?? null,
      toStatus: e.toStatus ?? null,
      summary: e.summary,
      data: e.data ? JSON.stringify(e.data) : null,
    },
  });
}

/** Resolve user ids for an audience on a given request. */
async function audienceUserIds(
  tx: Tx,
  request: { id: string; communityId: string; createdById: string },
  audience: Audience[],
  extraProviderIds: string[] = [],
): Promise<string[]> {
  const ids = new Set<string>();
  if (audience.includes("resident")) ids.add(request.createdById);
  const roles: string[] = [];
  if (audience.includes("ops")) roles.push("OPS_MANAGER");
  if (audience.includes("admin")) roles.push("ADMIN");
  if (roles.length) {
    const ms = await tx.membership.findMany({
      where: { communityId: request.communityId, role: { in: roles }, active: true },
      select: { userId: true },
    });
    ms.forEach((m) => ids.add(m.userId));
  }
  const providerIds = new Set(extraProviderIds);
  if (audience.includes("provider")) {
    const active = await tx.assignment.findFirst({
      where: { requestId: request.id, status: { in: ["OFFERED", "ACCEPTED"] } },
      select: { providerId: true },
    });
    if (active) providerIds.add(active.providerId);
  }
  if (providerIds.size) {
    const ms = await tx.membership.findMany({
      where: { communityId: request.communityId, role: "PROVIDER", providerId: { in: [...providerIds] }, active: true },
      select: { userId: true },
    });
    ms.forEach((m) => ids.add(m.userId));
  }
  return [...ids];
}

export interface NotifyInput {
  request: { id: string; refCode: string; communityId: string; createdById: string };
  eventId: string;
  actorUserId: string | null;
  audience: Audience[];
  extraProviderIds?: string[];
  title: string;
  body: string;
}

export async function notify(tx: Tx, n: NotifyInput) {
  const userIds = (await audienceUserIds(tx, n.request, n.audience, n.extraProviderIds)).filter(
    (id) => id !== n.actorUserId,
  );
  if (!userIds.length) return [];
  const title = `${n.request.refCode}: ${n.title}`;
  await tx.notification.createMany({
    data: userIds.map((userId) => ({
      userId,
      communityId: n.request.communityId,
      requestId: n.request.id,
      auditEventId: n.eventId,
      title,
      body: n.body,
      link: `/requests/${n.request.id}`,
    })),
  });
  // External channels: queue in the outbox (same transaction). Delivery happens after commit.
  const kinds = activeChannelKinds();
  if (kinds.length) {
    await tx.outboundMessage.createMany({
      data: userIds.flatMap((userId) =>
        kinds.map((channel) => ({ userId, communityId: n.request.communityId, channel, title, body: n.body })),
      ),
    });
  }
  return userIds;
}
