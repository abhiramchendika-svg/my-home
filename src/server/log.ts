// Structured JSON logger with redaction. Never log passwords, tokens, cookies,
// contact details or uploaded content: pass identifiers (ids, codes) instead.

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
// Exact sensitive field names (and *Password / *Token variants). Derived, non-identifying fields
// such as emailRef (a truncated hash) or emailChannel stay visible for diagnosis.
const SENSITIVE_KEY = /^(.*password|.*token|secret|.*secret|cookie|authorization|phone|email|otp|aadhaar|body|content|note|comment|description)$/i;

function threshold(): number {
  const lvl = (process.env.LOG_LEVEL as Level) || "info";
  return ORDER[lvl] ?? ORDER.info;
}

export function redact(value: unknown, depth = 0): unknown {
  if (value == null || depth > 4) return value;
  if (typeof value === "string") {
    // Mask anything that looks like an email address or an Indian mobile number.
    return value
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
      .replace(/(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g, "[phone]")
      .slice(0, 500);
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

function write(level: Level, event: string, fields: Record<string, unknown> = {}) {
  if (ORDER[level] < threshold()) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...(redact(fields) as object) });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const log = {
  debug: (event: string, fields?: Record<string, unknown>) => write("debug", event, fields),
  info: (event: string, fields?: Record<string, unknown>) => write("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => write("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => write("error", event, fields),
};

/**
 * Describe an unexpected error without leaking data. Prisma validation errors embed the
 * query arguments (which can contain personal data) in their message, so only their class
 * and code are logged.
 */
export function describeError(e: unknown): Record<string, unknown> {
  if (!(e instanceof Error)) return { errorType: typeof e };
  const anyErr = e as Error & { code?: string; meta?: Record<string, unknown>; clientVersion?: string };
  if (e.name.startsWith("PrismaClient")) {
    return {
      errorName: e.name,
      code: anyErr.code,
      target: anyErr.meta && "target" in anyErr.meta ? anyErr.meta.target : undefined,
      model: anyErr.meta && "modelName" in anyErr.meta ? anyErr.meta.modelName : undefined,
    };
  }
  return {
    errorName: e.name,
    message: e.message.split("\n")[0],
    stack: process.env.APP_ENV === "production" ? undefined : e.stack?.split("\n").slice(0, 6).join(" | "),
  };
}

// Web Crypto: available in Node 20+ and the edge runtime alike.
export const newRequestId = () => globalThis.crypto.randomUUID().slice(0, 8);
