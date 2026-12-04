"use client";
// Small client for the JSON API: surfaces server error messages verbatim.

export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
    /** Field-level validation problems from the server, when available. */
    public fields: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
  /** The request changed since the page was loaded (someone else acted on it). */
  get isStale() {
    return this.code === "CONFLICT" || this.code === "INVALID_TRANSITION";
  }
}

/** A fresh key per logical submission; reuse it when retrying that same submission. */
export function newIdempotencyKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function api<T = unknown>(
  url: string,
  init: { method?: string; body?: unknown; form?: FormData; idempotencyKey?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (!init.form) headers["Content-Type"] = "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "POST",
      headers,
      body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Could not reach the server. Check your connection and try again.", "NETWORK", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (
      data as {
        error?: { message?: string; code?: string; details?: { mustChangePassword?: boolean; fields?: { path: string; message: string }[] } };
      }
    ).error;
    if (typeof window !== "undefined") {
      if (res.status === 401 && !url.startsWith("/api/auth/")) window.location.href = "/login";
      if (err?.details?.mustChangePassword) window.location.href = "/account/password";
    }
    throw new ApiError(err?.message ?? `Request failed (${res.status}).`, err?.code ?? "UNKNOWN", res.status, err?.details?.fields ?? []);
  }
  return data as T;
}
