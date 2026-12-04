// Route handler wrapper: request ids, body limits, same-origin checks, consistent JSON errors.
import { NextResponse, type NextRequest } from "next/server";
import { AppError } from "@/server/errors";
import { getConfig } from "@/server/config";
import { describeError, log, newRequestId } from "@/server/log";
import type { IncomingFile } from "@/server/services/attachments";

type Params = Record<string, string>;
type RouteCtx = { params: Promise<Params> };

export interface RouteContext {
  params: Params;
  requestId: string;
  ip: string;
}

const JSON_LIMIT_BYTES = 64 * 1024;

export function route(fn: (req: NextRequest, ctx: RouteContext) => Promise<unknown>) {
  return async (req: NextRequest, routeCtx: RouteCtx) => {
    const requestId = newRequestId();
    try {
      if (req.method !== "GET" && req.method !== "HEAD") assertSameOrigin(req);
      const params = routeCtx?.params ? await routeCtx.params : {};
      const result = await fn(req, { params, requestId, ip: clientIp(req) });
      const res = result instanceof Response ? result : NextResponse.json(result ?? { ok: true });
      res.headers.set("X-Request-Id", requestId);
      if (!res.headers.has("Cache-Control")) res.headers.set("Cache-Control", "no-store");
      return res;
    } catch (e) {
      return errorResponse(e, requestId, req);
    }
  };
}

export function errorResponse(e: unknown, requestId = newRequestId(), req?: NextRequest) {
  if (e instanceof AppError) {
    const res = NextResponse.json(
      { error: { code: e.code, message: e.message, details: e.details, requestId } },
      { status: e.httpStatus },
    );
    const retry = (e.details as { retryAfterSec?: number } | undefined)?.retryAfterSec;
    if (e.code === "RATE_LIMITED" && retry) res.headers.set("Retry-After", String(retry));
    res.headers.set("X-Request-Id", requestId);
    return res;
  }
  log.error("http.unhandled_error", {
    requestId,
    method: req?.method,
    path: req?.nextUrl.pathname,
    ...describeError(e),
  });
  const res = NextResponse.json(
    {
      error: {
        code: "INTERNAL",
        message: `Something went wrong on our side. Please try again. If it keeps happening, quote reference ${requestId}.`,
        requestId,
      },
    },
    { status: 500 },
  );
  res.headers.set("X-Request-Id", requestId);
  return res;
}

function clientIp(req: NextRequest): string {
  // Only trust forwarding headers when running behind a known reverse proxy.
  if (getConfig().TRUST_PROXY) {
    const fwd = req.headers.get("x-forwarded-for");
    if (fwd) return fwd.split(",")[0].trim();
    const real = req.headers.get("x-real-ip");
    if (real) return real.trim();
  }
  return "direct";
}

/**
 * CSRF defence in depth on top of SameSite=Lax cookies and JSON-only bodies:
 * - production/staging: Origin (or Referer) must equal APP_ORIGIN;
 * - development: Origin must match the Host header;
 * - a browser-declared cross-site request (Sec-Fetch-Site) is always rejected.
 */
function assertSameOrigin(req: NextRequest) {
  const cfg = getConfig();
  const blocked = () => new AppError("FORBIDDEN", "Cross-origin request blocked.");
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") throw blocked();

  const origin = req.headers.get("origin") ?? refererOrigin(req.headers.get("referer"));
  if (cfg.isProductionLike) {
    if (!origin || origin !== cfg.APP_ORIGIN) throw blocked();
    return;
  }
  if (!origin) return; // non-browser clients in development (e.g. scripts)
  try {
    if (new URL(origin).host !== req.headers.get("host")) throw blocked();
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw blocked();
  }
}

function refererOrigin(referer: string | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function declaredLength(req: NextRequest): number | null {
  const v = req.headers.get("content-length");
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Reads a JSON body with a size cap and a JSON content type (simple HTML forms can't send it). */
export async function readJson(req: NextRequest): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Send the request body as JSON.");
  }
  const len = declaredLength(req);
  if (len !== null && len > JSON_LIMIT_BYTES) throw new AppError("PAYLOAD_TOO_LARGE", "Request body is too large.");
  const text = await req.text();
  if (Buffer.byteLength(text) > JSON_LIMIT_BYTES) throw new AppError("PAYLOAD_TOO_LARGE", "Request body is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("VALIDATION", "Request body must be valid JSON.");
  }
}

/**
 * Parses multipart form data only after checking the declared size, so an oversized upload
 * is rejected before it is buffered into memory.
 */
export async function readForm(req: NextRequest, maxFiles: number): Promise<FormData> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data")) {
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Submit this as a form with files.");
  }
  const len = declaredLength(req);
  const limit = maxFiles * getConfig().MAX_UPLOAD_MB * 1024 * 1024 + 256 * 1024; // files + form fields
  if (len === null) throw new AppError("VALIDATION", "Upload size is missing (Content-Length header required).");
  if (len > limit) {
    throw new AppError("PAYLOAD_TOO_LARGE", `Upload is too large. Attach at most ${maxFiles} files of ${getConfig().MAX_UPLOAD_MB} MB each.`);
  }
  try {
    return await req.formData();
  } catch {
    throw new AppError("VALIDATION", "Could not read the submitted form.");
  }
}

export async function readFiles(form: FormData, field: string): Promise<IncomingFile[]> {
  const entries = form.getAll(field).filter((v): v is File => typeof v !== "string" && v.size > 0);
  return Promise.all(
    entries.map(async (f) => ({ name: f.name, type: f.type, data: Buffer.from(await f.arrayBuffer()) })),
  );
}

export function idempotencyKey(req: NextRequest): string | undefined {
  const k = req.headers.get("idempotency-key")?.trim();
  if (!k) return undefined;
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(k)) throw new AppError("VALIDATION", "Invalid Idempotency-Key header.");
  return k;
}
