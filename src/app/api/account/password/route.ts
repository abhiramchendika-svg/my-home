import { z } from "zod";
import { currentSessionToken, requireActor } from "@/server/auth/current";
import { changePassword } from "@/server/auth/session";
import { readJson, route } from "@/server/http";
import { parse } from "@/server/validation";

const schema = z.object({
  currentPassword: z.string().min(1, "Enter your current password.").max(200),
  newPassword: z.string().min(1, "Enter a new password.").max(200),
});

/** Change own password. Signs out the user's other sessions. */
export const POST = route(async (req) => {
  const actor = await requireActor({ allowPendingPasswordChange: true });
  const { currentPassword, newPassword } = parse(schema, await readJson(req));
  await changePassword(actor, currentPassword, newPassword, await currentSessionToken());
  return { ok: true };
});
