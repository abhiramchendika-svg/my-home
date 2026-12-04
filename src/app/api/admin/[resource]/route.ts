import { requireActor } from "@/server/auth/current";
import { readJson, route } from "@/server/http";
import { notFound } from "@/server/errors";
import { createCategory, createMember, createProvider, createUnit } from "@/server/services/admin";

/** POST /api/admin/{units|categories|providers} - create a record in the admin's community. */
export const POST = route(async (req, { params }) => {
  const actor = await requireActor();
  const body = await readJson(req);
  switch (params.resource) {
    case "units":
      return { ok: true, id: (await createUnit(actor, body))?.id };
    case "categories":
      return { ok: true, id: (await createCategory(actor, body))?.id };
    case "providers":
      return { ok: true, id: (await createProvider(actor, body))?.id };
    case "members": {
      // The generated temporary password is returned exactly once, for the admin to hand over.
      const created = await createMember(actor, body);
      return { ok: true, id: created?.id, temporaryPassword: created?.temporaryPassword };
    }
    default:
      throw notFound("Resource");
  }
});
