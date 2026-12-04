import { requireActor } from "@/server/auth/current";
import { route } from "@/server/http";
import { readAttachment } from "@/server/services/attachments";

export const GET = route(async (_req, { params }) => {
  const file = await readAttachment(await requireActor(), params.id);
  const disposition = file.mimeType === "application/pdf" ? "attachment" : "inline";
  // RFC 5987 encoding keeps any filename safe inside the header.
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `${disposition}; filename="file"; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
});
