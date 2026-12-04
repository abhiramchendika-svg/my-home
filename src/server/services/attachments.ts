import { getConfig } from "@/server/config";
import { randomUUID } from "crypto";
import { prisma } from "@/server/db";
import type { Actor } from "@/server/auth/session";
import { loadRequestForActor, ACTIVE_ASSIGNMENT } from "@/server/access";
import { AppError, forbidden, invalid, notFound } from "@/server/errors";
import { MAX_FILES_PER_UPLOAD, type RequestStatus } from "@/lib/domain";
import { storage } from "./storage";
import { notify, recordEvent } from "./events";
import { afterCommit } from "./channels";

export type AttachmentKind = "REQUEST_PHOTO" | "COMPLETION_EVIDENCE";

export interface IncomingFile {
  name: string;
  type: string;
  data: Buffer;
}

const maxBytes = () => getConfig().MAX_UPLOAD_MB * 1024 * 1024;

/** Detect the real content type from magic bytes; never trust the browser-provided type. */
export function sniffType(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "image/png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  if (buf.length >= 5 && buf.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

const ALLOWED: Record<AttachmentKind, string[]> = {
  REQUEST_PHOTO: ["image/jpeg", "image/png", "image/webp"],
  COMPLETION_EVIDENCE: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
};
const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export function validateFiles(files: IncomingFile[], kind: AttachmentKind) {
  if (files.length > MAX_FILES_PER_UPLOAD) throw invalid(`You can attach at most ${MAX_FILES_PER_UPLOAD} files at a time.`);
  return files.map((f) => {
    const label = f.name.slice(0, 80) || "file";
    if (f.data.length === 0) throw invalid(`"${label}" is empty.`);
    if (f.data.length > maxBytes()) {
      throw invalid(`"${label}" is larger than ${getConfig().MAX_UPLOAD_MB} MB.`);
    }
    const sniffed = sniffType(f.data);
    if (!sniffed || !ALLOWED[kind].includes(sniffed)) {
      const allowed = kind === "REQUEST_PHOTO" ? "JPEG, PNG or WebP images" : "JPEG, PNG, WebP images or PDF";
      throw invalid(`"${label}" is not an allowed file type. Use ${allowed}.`);
    }
    const safeName = label.replace(/[^\w.\- ]+/g, "_");
    return { ...f, name: safeName, mime: sniffed, key: `${randomUUID()}.${EXT[sniffed]}` };
  });
}

export type ValidatedFile = ReturnType<typeof validateFiles>[number];

/** Write files to storage. Caller must call cleanup() if the DB write fails. */
export async function storeFiles(files: ValidatedFile[]) {
  const written: string[] = [];
  try {
    for (const f of files) {
      await storage().put(f.key, f.data, f.mime);
      written.push(f.key);
    }
  } catch (e) {
    await Promise.all(written.map((k) => storage().remove(k)));
    throw e;
  }
  return { cleanup: () => Promise.all(written.map((k) => storage().remove(k))) };
}

const RESIDENT_UPLOAD_STATUSES: RequestStatus[] = ["SUBMITTED", "NEEDS_INFO", "TRIAGED", "REOPENED"];

/** Add attachments to an existing request (resident photos or provider completion evidence). */
export async function addAttachments(actor: Actor, requestId: string, files: IncomingFile[]) {
  const req = await loadRequestForActor(prisma, actor, requestId);
  let kind: AttachmentKind;
  if (actor.role === "RESIDENT") {
    if (!RESIDENT_UPLOAD_STATUSES.includes(req.status as RequestStatus)) {
      throw new AppError("INVALID_TRANSITION", "Photos can only be added before work is assigned, or after reopening.");
    }
    kind = "REQUEST_PHOTO";
  } else if (actor.role === "PROVIDER") {
    const current = await prisma.assignment.findFirst({
      where: { requestId, status: { in: ACTIVE_ASSIGNMENT } },
    });
    if (!current || current.providerId !== actor.providerId) throw forbidden("This job is not assigned to you.");
    if (req.status !== "IN_PROGRESS") {
      throw new AppError("INVALID_TRANSITION", "Completion evidence can only be added while work is in progress.");
    }
    kind = "COMPLETION_EVIDENCE";
  } else {
    throw forbidden("Only residents and the assigned provider can upload files.");
  }
  if (files.length === 0) throw invalid("Choose at least one file.");
  const valid = validateFiles(files, kind);
  const { cleanup } = await storeFiles(valid);
  try {
    const items = await prisma.$transaction(async (tx) => {
      const created = [];
      for (const f of valid) {
        created.push(
          await tx.attachment.create({
            data: {
              requestId,
              uploadedById: actor.userId,
              kind,
              originalName: f.name,
              storageKey: f.key,
              mimeType: f.mime,
              sizeBytes: f.data.length,
            },
          }),
        );
      }
      const what = kind === "REQUEST_PHOTO" ? "photo(s)" : "completion evidence file(s)";
      const ev = await recordEvent(tx, {
        actor,
        entityType: "REQUEST",
        entityId: requestId,
        requestId,
        action: "attachment_added",
        summary: `${actor.name} added ${valid.length} ${what}`,
        data: { files: valid.map((f) => f.name), kind },
      });
      await notify(tx, {
        request: req,
        eventId: ev.id,
        actorUserId: actor.userId,
        audience: kind === "REQUEST_PHOTO" ? ["ops"] : ["ops"],
        title: "New attachment",
        body: `${actor.name} added ${valid.length} ${what}.`,
      });
      return created.map((a) => ({ id: a.id, originalName: a.originalName, mimeType: a.mimeType }));
    });
    afterCommit();
    return items;
  } catch (e) {
    await cleanup();
    throw e;
  }
}

/** Read an attachment only when the actor can see its request. */
export async function readAttachment(actor: Actor, attachmentId: string) {
  const att = await prisma.attachment.findUnique({ where: { id: attachmentId } });
  if (!att) throw notFound("File");
  await loadRequestForActor(prisma, actor, att.requestId); // throws NOT_FOUND if not permitted
  const data = await storage().get(att.storageKey);
  return { data, mimeType: att.mimeType, name: att.originalName };
}
