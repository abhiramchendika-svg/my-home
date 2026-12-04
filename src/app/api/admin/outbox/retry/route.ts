import { requireActor } from "@/server/auth/current";
import { requireRole } from "@/server/access";
import { route } from "@/server/http";
import { retryFailed } from "@/server/services/channels";

/** Admin: requeue failed external notifications for their community. */
export const POST = route(async () => {
  const actor = await requireActor();
  requireRole(actor, "ADMIN");
  return { ok: true, requeued: await retryFailed(actor.communityId) };
});
