import { requireActor } from "@/server/auth/current";
import { readFiles, readForm, route } from "@/server/http";
import { addAttachments } from "@/server/services/attachments";
import { MAX_FILES_PER_UPLOAD } from "@/lib/domain";

export const POST = route(async (req, { params }) => {
  const actor = await requireActor();
  const form = await readForm(req, MAX_FILES_PER_UPLOAD);
  const items = await addAttachments(actor, params.id, await readFiles(form, "files"));
  return { items };
});
