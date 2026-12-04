import { requireActor } from "@/server/auth/current";
import { idempotencyKey, readJson, route } from "@/server/http";
import { performAction } from "@/server/services/workflow";

/** Body: { type: ActionType, ...payload }. Optional Idempotency-Key header makes retries safe. */
export const POST = route(async (req, { params }) =>
  performAction(await requireActor(), params.id, await readJson(req), { idempotencyKey: idempotencyKey(req) }),
);
