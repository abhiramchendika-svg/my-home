// Validated runtime configuration. Production misconfiguration fails at startup
// (see src/instrumentation.ts) instead of surfacing as a security hole later.
import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  APP_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  APP_ORIGIN: z.string().optional(),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  UPLOAD_DIR: z.string().min(1).default("./storage/uploads"),
  /** local | blob. Defaults to blob when a Vercel Blob token is present. */
  FILE_STORAGE: z.enum(["local", "blob"]).optional(),
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  /** Load demo data during the build of a non-production deployment (showcase). */
  SEED_DEMO: bool,
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(20).default(5),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  SHOW_DEMO_LOGINS: bool,
  TRUST_PROXY: bool,
  NOTIFY_EMAIL_CHANNEL: z.enum(["none", "console"]).default("none"),
  NOTIFY_SMS_CHANNEL: z.enum(["none", "console"]).default("none"),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(100).default(10),
  LOGIN_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type AppConfig = z.infer<typeof schema> & {
  fileStorage: "local" | "blob";
  isProductionLike: boolean;
  secureCookies: boolean;
  sessionCookieName: string;
};

/** Rules that only apply to staging/production. Returns human-readable problems. */
export function productionProblems(c: z.infer<typeof schema>): string[] {
  const problems: string[] = [];
  const prodLike = c.APP_ENV === "production" || c.APP_ENV === "staging";
  if (prodLike) {
    if (!c.APP_ORIGIN) problems.push("APP_ORIGIN is required (e.g. https://desk.example.in).");
    else {
      let url: URL | null = null;
      try {
        url = new URL(c.APP_ORIGIN);
      } catch {
        problems.push("APP_ORIGIN must be a valid URL.");
      }
      if (url && url.origin !== c.APP_ORIGIN.replace(/\/$/, "")) problems.push("APP_ORIGIN must be an origin only (no path).");
      if (url && c.APP_ENV === "production" && url.protocol !== "https:") problems.push("APP_ORIGIN must use https in production.");
    }
  }
  const storageKind = c.FILE_STORAGE ?? (c.BLOB_READ_WRITE_TOKEN ? "blob" : "local");
  // Serverless hosts have an ephemeral filesystem: uploads written to disk would vanish.
  if (process.env.VERCEL && storageKind === "local") {
    problems.push("On Vercel, uploads need Vercel Blob: connect a private Blob store (sets BLOB_READ_WRITE_TOKEN).");
  }
  if (storageKind === "blob" && !c.BLOB_READ_WRITE_TOKEN) problems.push("FILE_STORAGE=blob requires BLOB_READ_WRITE_TOKEN.");
  if (c.APP_ENV === "production") {
    if (c.SEED_DEMO) problems.push("SEED_DEMO must be false in production.");
    if (c.SHOW_DEMO_LOGINS) problems.push("SHOW_DEMO_LOGINS must be false in production.");
    if (c.NOTIFY_EMAIL_CHANNEL === "console" || c.NOTIFY_SMS_CHANNEL === "console") {
      problems.push("The 'console' notification channel only logs and must not be used in production. Use 'none' until a real provider is configured.");
    }
  }
  return problems;
}

let cached: { key: string; config: AppConfig } | null = null;
const KEYS = Object.keys(schema.shape);

export function getConfig(): AppConfig {
  // Cache keyed on the relevant variables, so a changed environment is never served stale.
  const key = [...KEYS, "VERCEL_ENV", "VERCEL_PROJECT_PRODUCTION_URL"].map((k) => `${k}=${process.env[k] ?? ""}`).join("|");
  if (cached && cached.key === key) return cached.config;
  // On Vercel production deployments, default the origin to the project's production domain.
  const vercelOrigin =
    process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined;
  const parsed = schema.safeParse({ ...process.env, APP_ORIGIN: process.env.APP_ORIGIN || vercelOrigin });
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${msg}`);
  }
  const c = parsed.data;
  const problems = productionProblems(c);
  if (problems.length) throw new Error(`Unsafe configuration for APP_ENV=${c.APP_ENV}: ${problems.join(" ")}`);
  const isProductionLike = c.APP_ENV === "production" || c.APP_ENV === "staging";
  const secureCookies = isProductionLike || process.env.NODE_ENV === "production";
  const config: AppConfig = {
    ...c,
    fileStorage: c.FILE_STORAGE ?? (c.BLOB_READ_WRITE_TOKEN ? "blob" : "local"),
    APP_ORIGIN: c.APP_ORIGIN?.replace(/\/$/, ""),
    isProductionLike,
    secureCookies,
    // __Host- cookies must be Secure, path=/ and host-only: they cannot be set by subdomains.
    sessionCookieName: secureCookies ? "__Host-mh_session" : "mh_session",
  };
  cached = { key, config };
  return config;
}

/** Demo accounts and demo shortcuts are never allowed in production. */
export function demoAllowed(): boolean {
  return getConfig().APP_ENV !== "production";
}
