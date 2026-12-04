import { requireActor } from "@/server/auth/current";
import { readJson, route } from "@/server/http";
import { getSettings, updateSettings } from "@/server/services/admin";

export const GET = route(async () => getSettings(await requireActor()));

export const PUT = route(async (req) => {
  await updateSettings(await requireActor(), await readJson(req));
  return { ok: true };
});
