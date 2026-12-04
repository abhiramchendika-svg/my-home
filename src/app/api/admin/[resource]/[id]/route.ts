import { z } from "zod";
import { requireActor } from "@/server/auth/current";
import { readJson, route } from "@/server/http";
import { notFound } from "@/server/errors";
import { parse } from "@/server/validation";
import {
  resetMemberPassword,
  setCategoryActive,
  setMemberActive,
  setProviderActive,
  setUnitActive,
  updateProviderVerification,
} from "@/server/services/admin";

const togglers = {
  units: setUnitActive,
  members: setMemberActive,
  categories: setCategoryActive,
  providers: setProviderActive,
} as const;

/** PATCH /api/admin/{resource}/{id} with { active: boolean } */
export const PATCH = route(async (req, { params }) => {
  const toggle = togglers[params.resource as keyof typeof togglers];
  if (!toggle) throw notFound("Resource");
  const actor = await requireActor();
  const { active } = parse(z.object({ active: z.boolean() }), await readJson(req));
  await toggle(actor, params.id, active);
  return { ok: true };
});

/**
 * POST /api/admin/providers/{id} with { status, note } - change verification status (audited).
 * POST /api/admin/members/{id} with { action: "reset_password" } - issue a new temporary password.
 */
export const POST = route(async (req, { params }) => {
  const actor = await requireActor();
  const body = await readJson(req);
  if (params.resource === "providers") {
    await updateProviderVerification(actor, params.id, body);
    return { ok: true };
  }
  if (params.resource === "members") {
    parse(z.object({ action: z.literal("reset_password") }), body);
    return { ok: true, temporaryPassword: await resetMemberPassword(actor, params.id) };
  }
  throw notFound("Resource");
});
