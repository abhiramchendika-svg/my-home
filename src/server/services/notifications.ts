import { prisma } from "@/server/db";
import type { Actor } from "@/server/auth/session";

export async function listNotifications(actor: Actor, limit = 50) {
  return prisma.notification.findMany({
    where: { userId: actor.userId, communityId: actor.communityId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

export async function unreadCount(actor: Actor) {
  return prisma.notification.count({ where: { userId: actor.userId, communityId: actor.communityId, readAt: null } });
}

/** Marks the given notifications (or all) read. Only ever touches the actor's own rows. */
export async function markRead(actor: Actor, ids: string[] | "all") {
  const res = await prisma.notification.updateMany({
    where: {
      userId: actor.userId,
      readAt: null,
      ...(ids === "all" ? {} : { id: { in: ids } }),
    },
    data: { readAt: new Date() },
  });
  return res.count;
}
