import { requireActor } from "@/server/auth/current";
import { idempotencyKey, readFiles, readForm, route } from "@/server/http";
import { createRequest, listRequests } from "@/server/services/requests";
import { MAX_FILES_PER_UPLOAD } from "@/lib/domain";

export const GET = route(async (req) => {
  const actor = await requireActor();
  const p = req.nextUrl.searchParams;
  const items = await listRequests(actor, {
    status: p.get("status") ?? undefined,
    priority: p.get("priority") ?? undefined,
    categoryId: p.get("category") ?? undefined,
    providerId: p.get("provider") ?? undefined,
    age: p.get("age") ?? undefined,
    q: p.get("q") ?? undefined,
  });
  return { items };
});

/**
 * multipart/form-data: categoryId, title, description, preferredDate, preferredWindow, accessNotes?, photos[]
 * Send an Idempotency-Key header so a retried submission doesn't create a duplicate request.
 */
export const POST = route(async (req) => {
  const actor = await requireActor();
  const form = await readForm(req, MAX_FILES_PER_UPLOAD);
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const created = await createRequest(
    actor,
    {
      categoryId: field("categoryId"),
      title: field("title"),
      description: field("description"),
      preferredDate: field("preferredDate"),
      preferredWindow: field("preferredWindow"),
      accessNotes: field("accessNotes"),
    },
    await readFiles(form, "photos"),
    { idempotencyKey: idempotencyKey(req) },
  );
  return { id: created.id, refCode: created.refCode };
});
