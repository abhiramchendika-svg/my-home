import { z } from "zod";
import { requireActor } from "@/server/auth/current";
import { readJson, route } from "@/server/http";
import { listNotifications, markRead, unreadCount } from "@/server/services/notifications";
import { parse } from "@/server/validation";

export const GET = route(async () => {
  const actor = await requireActor();
  const [items, unread] = await Promise.all([listNotifications(actor), unreadCount(actor)]);
  return { items, unread };
});

const markSchema = z.object({ ids: z.union([z.literal("all"), z.array(z.string().max(64)).max(200)]) });

/** Mark notifications read: { ids: string[] | "all" } */
export const POST = route(async (req) => {
  const actor = await requireActor();
  const { ids } = parse(markSchema, await readJson(req));
  return { updated: await markRead(actor, ids) };
});
