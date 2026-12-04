// Regression tests for the production-hardening findings.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/server/db";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, seedDemo } from "@/server/seed/demo";
import { actorForUser, actorFromToken, authenticate, changePassword } from "@/server/auth/session";
import { resetRateLimits } from "@/server/auth/rateLimit";
import { getConfig, productionProblems } from "@/server/config";
import { createMember, resetMemberPassword, setProviderActive, updateProviderVerification } from "@/server/services/admin";
import { createRequest } from "@/server/services/requests";
import { performAction } from "@/server/services/workflow";
import { drainOutbox, retryFailed } from "@/server/services/channels";
import { readJson, readForm, route } from "@/server/http";
import { readinessChecks } from "@/server/health";
import { normalizeDatabaseUrl } from "@/server/db";
import { redact } from "@/server/log";
import { as, expectAppError, futureVisit, resetAndSeed, todayPlus } from "./helpers";

let seed: Awaited<ReturnType<typeof resetAndSeed>>;
const savedEnv = { ...process.env };

beforeAll(async () => {
  seed = await resetAndSeed(false);
});
beforeEach(() => resetRateLimits());
afterEach(() => {
  for (const k of ["APP_ENV", "APP_ORIGIN", "SHOW_DEMO_LOGINS", "NOTIFY_EMAIL_CHANNEL", "NOTIFY_SMS_CHANNEL"]) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const newRequest = async (email: string, title: string, key?: string) =>
  createRequest(
    await as(email),
    { categoryId: seed.cats["Electrical"], title, description: "Hardening test request", preferredDate: todayPlus(1), preferredWindow: "MORNING" },
    [],
    { idempotencyKey: key },
  );

describe("configuration safety", () => {
  const base = {
    APP_ENV: "production" as const,
    APP_ORIGIN: "https://desk.example.in",
    DATABASE_URL: "file:./x.db",
    UPLOAD_DIR: "./u",
    MAX_UPLOAD_MB: 5,
    SESSION_TTL_HOURS: 72,
    SHOW_DEMO_LOGINS: false,
    SEED_DEMO: false,
    TRUST_PROXY: false,
    NOTIFY_EMAIL_CHANNEL: "none" as const,
    NOTIFY_SMS_CHANNEL: "none" as const,
    LOGIN_MAX_ATTEMPTS: 10,
    LOGIN_WINDOW_MINUTES: 15,
    LOG_LEVEL: "info" as const,
  };
  it("accepts a safe production configuration", () => {
    expect(productionProblems(base)).toEqual([]);
  });
  it("rejects demo logins, console channels, and missing or non-https origins in production", () => {
    expect(productionProblems({ ...base, SHOW_DEMO_LOGINS: true }).join()).toMatch(/SHOW_DEMO_LOGINS/);
    expect(productionProblems({ ...base, NOTIFY_SMS_CHANNEL: "console" }).join()).toMatch(/console/);
    expect(productionProblems({ ...base, APP_ORIGIN: undefined }).join()).toMatch(/APP_ORIGIN is required/);
    expect(productionProblems({ ...base, APP_ORIGIN: "http://desk.example.in" }).join()).toMatch(/https/);
    expect(productionProblems({ ...base, APP_ORIGIN: "https://desk.example.in/app" }).join()).toMatch(/origin only/);
    expect(productionProblems({ ...base, APP_ENV: "staging", APP_ORIGIN: undefined }).join()).toMatch(/APP_ORIGIN/);
    expect(productionProblems({ ...base, SEED_DEMO: true }).join()).toMatch(/SEED_DEMO/);
    // A staging showcase may load demo data.
    expect(productionProblems({ ...base, APP_ENV: "staging", SEED_DEMO: true, SHOW_DEMO_LOGINS: true })).toEqual([]);
  });
  it("defaults APP_ORIGIN to the Vercel production domain on production deployments only", () => {
    const keep = { ...process.env };
    try {
      process.env.APP_ENV = "staging";
      delete process.env.APP_ORIGIN;
      process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_x";
      process.env.VERCEL_PROJECT_PRODUCTION_URL = "my-home.vercel.app";
      process.env.VERCEL_ENV = "production";
      expect(getConfig().APP_ORIGIN).toBe("https://my-home.vercel.app");
      process.env.VERCEL_ENV = "preview";
      expect(() => getConfig()).toThrow(/APP_ORIGIN is required/);
    } finally {
      for (const k of ["VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_ENV", "BLOB_READ_WRITE_TOKEN", "APP_ORIGIN", "APP_ENV"]) {
        if (keep[k] === undefined) delete process.env[k];
        else process.env[k] = keep[k];
      }
    }
  });
  it("refuses local-disk uploads on Vercel, where the filesystem is ephemeral", () => {
    process.env.VERCEL = "1";
    try {
      expect(productionProblems({ ...base }).join()).toMatch(/Vercel Blob/);
      expect(productionProblems({ ...base, BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x" })).toEqual([]);
    } finally {
      delete process.env.VERCEL;
    }
  });
  it("getConfig refuses to load an unsafe production environment", () => {
    process.env.APP_ENV = "production";
    process.env.APP_ORIGIN = "https://desk.example.in";
    process.env.SHOW_DEMO_LOGINS = "true";
    expect(() => getConfig()).toThrow(/SHOW_DEMO_LOGINS/);
  });
  it("forces a single SQLite connection to avoid write-lock timeouts", () => {
    expect(normalizeDatabaseUrl("file:./dev.db")).toBe("file:./dev.db?connection_limit=1&socket_timeout=30");
    expect(normalizeDatabaseUrl("file:./dev.db?connection_limit=9")).toContain("connection_limit=1");
    expect(normalizeDatabaseUrl("postgresql://u:p@h/db")).toBe("postgresql://u:p@h/db");
  });
});

describe("demo isolation in production", () => {
  it("demo accounts cannot sign in or use existing sessions when APP_ENV=production", async () => {
    const { token } = await authenticate(DEMO_ACCOUNTS.ops, DEMO_PASSWORD, "10.0.0.1");
    process.env.APP_ENV = "production";
    process.env.APP_ORIGIN = "https://desk.example.in";
    await expectAppError(authenticate(DEMO_ACCOUNTS.ops, DEMO_PASSWORD, "10.0.0.2"), "UNAUTHENTICATED");
    expect(await actorFromToken(token)).toBeNull();
    await expect(seedDemo()).rejects.toThrow(/Refusing to create demo data/);
    expect((await readinessChecks()).noDemoData).toBe("fail");
  });
});

describe("sign-in rate limiting", () => {
  it("locks an account+IP after repeated failures, even for the right password, without affecting other IPs", async () => {
    const max = getConfig().LOGIN_MAX_ATTEMPTS;
    for (let i = 0; i < max; i++) await expectAppError(authenticate(DEMO_ACCOUNTS.resident, "wrong-password", "1.1.1.1"), "UNAUTHENTICATED");
    await expectAppError(authenticate(DEMO_ACCOUNTS.resident, DEMO_PASSWORD, "1.1.1.1"), "RATE_LIMITED", /Too many sign-in attempts/);
    const ok = await authenticate(DEMO_ACCOUNTS.resident, DEMO_PASSWORD, "2.2.2.2");
    expect(ok.actor.role).toBe("RESIDENT");
  });
  it("gives the same error for unknown accounts and wrong passwords", async () => {
    const a = await expectAppError(authenticate("nobody@demo.myhome.test", "x", "3.3.3.3"), "UNAUTHENTICATED");
    const b = await expectAppError(authenticate(DEMO_ACCOUNTS.resident, "x", "3.3.3.3"), "UNAUTHENTICATED");
    expect(a.message).toBe(b.message);
  });
});

describe("passwords and sessions", () => {
  it("admin-created members get a generated one-time password and must change it before doing anything", async () => {
    const admin = await as(DEMO_ACCOUNTS.admin);
    const created = await createMember(admin, {
      name: "Kiran Joshi",
      email: "kiran.test@demo.myhome.test",
      role: "RESIDENT",
      unitId: seed.units["A-0101"],
      temporaryPassword: "ignored-if-sent",
    });
    expect(created?.temporaryPassword).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
    const { actor, token } = await authenticate("kiran.test@demo.myhome.test", created!.temporaryPassword, "4.4.4.4");
    expect(actor.mustChangePassword).toBe(true);
    const other = await authenticate("kiran.test@demo.myhome.test", created!.temporaryPassword, "4.4.4.5");

    await expectAppError(changePassword(actor, "wrong", "a-much-better-passphrase", token), "VALIDATION", /current password/);
    await expectAppError(changePassword(actor, created!.temporaryPassword, "password123", token), "VALIDATION", /at least 10|common/);
    await changePassword(actor, created!.temporaryPassword, "tulsi-balcony-monsoon-42", token);
    expect((await actorFromToken(token))?.mustChangePassword).toBe(false); // current session kept
    expect(await actorFromToken(other.token)).toBeNull(); // other sessions revoked
  });

  it("admin password reset issues a new one-time password and signs the member out everywhere", async () => {
    const admin = await as(DEMO_ACCOUNTS.admin);
    const { token } = await authenticate(DEMO_ACCOUNTS.resident3, DEMO_PASSWORD, "5.5.5.5");
    const m = await prisma.membership.findFirstOrThrow({ where: { user: { email: DEMO_ACCOUNTS.resident3 } } });
    const temp = await resetMemberPassword(admin, m.id);
    expect(await actorFromToken(token)).toBeNull();
    await expectAppError(authenticate(DEMO_ACCOUNTS.resident3, DEMO_PASSWORD, "5.5.5.5"), "UNAUTHENTICATED");
    expect((await authenticate(DEMO_ACCOUNTS.resident3, temp, "5.5.5.5")).actor.mustChangePassword).toBe(true);
    const ev = await prisma.auditEvent.findFirstOrThrow({ where: { action: "member_password_reset", entityId: m.id } });
    expect(JSON.stringify(ev)).not.toContain(temp);
    // Cross-community and self resets are refused.
    const otherAdminMembership = await prisma.membership.findFirstOrThrow({ where: { communityId: seed.sagarId } });
    await expectAppError(resetMemberPassword(admin, otherAdminMembership.id), "NOT_FOUND");
    await expectAppError(resetMemberPassword(admin, admin.membershipId), "VALIDATION");
  });
});

describe("idempotency (duplicate submissions)", () => {
  it("a retried request creation with the same key creates exactly one request", async () => {
    const before = await prisma.serviceRequest.count();
    const a = await newRequest(DEMO_ACCOUNTS.resident, "Double tap", "key-create-0001");
    const b = await newRequest(DEMO_ACCOUNTS.resident, "Double tap", "key-create-0001");
    expect(b.id).toBe(a.id);
    expect(await prisma.serviceRequest.count()).toBe(before + 1);
  });

  it("concurrent duplicates of the same action apply once and both callers get the same result", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const req = await newRequest(DEMO_ACCOUNTS.resident, "Double quote");
    await performAction(ops, req.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: true });
    const body = {
      type: "send_quote",
      items: [{ description: "Labour", quantity: 1, unitPricePaise: 40_000 }],
      taxRatePercent: 0,
      expectedTotalPaise: 40_000,
    };
    const [r1, r2] = await Promise.all([
      performAction(ops, req.id, body, { idempotencyKey: "key-quote-0001" }),
      performAction(ops, req.id, body, { idempotencyKey: "key-quote-0001" }),
    ]);
    expect(r1).toEqual(r2);
    expect(await prisma.quote.count({ where: { requestId: req.id } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { requestId: req.id, action: "send_quote" } })).toBe(1);
  });

  it("reusing a key for a different operation is rejected", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const req = await newRequest(DEMO_ACCOUNTS.resident, "Key reuse");
    await performAction(ops, req.id, { type: "comment", body: "first" }, { idempotencyKey: "key-reuse-0001" });
    await expectAppError(
      performAction(ops, req.id, { type: "escalate", reason: "different op" }, { idempotencyKey: "key-reuse-0001" }),
      "CONFLICT",
    );
  });
});

describe("external notification outbox", () => {
  it("queues in the transaction, delivers after commit, and never marks a log-only send as sent", async () => {
    process.env.NOTIFY_EMAIL_CHANNEL = "console";
    const ops = await as(DEMO_ACCOUNTS.ops);
    const req = await newRequest(DEMO_ACCOUNTS.resident, "Outbox case");
    await performAction(ops, req.id, { type: "comment", body: "We'll call you shortly" });
    await drainOutbox();
    const rows = await prisma.outboundMessage.findMany({ where: { title: { contains: req.refCode } } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === "NOT_DELIVERED" && r.sentAt === null)).toBe(true);

    // A rejected action writes nothing to the outbox.
    const count = await prisma.outboundMessage.count();
    await expectAppError(performAction(ops, req.id, { type: "approve_quote", quoteId: "x" }), "FORBIDDEN");
    expect(await prisma.outboundMessage.count()).toBe(count);
  });

  it("records failures visibly when a channel is unavailable, and admins can requeue them", async () => {
    process.env.NOTIFY_SMS_CHANNEL = "console";
    const ops = await as(DEMO_ACCOUNTS.ops);
    const req = await newRequest(DEMO_ACCOUNTS.resident, "Outbox failure case");
    await performAction(ops, req.id, { type: "comment", body: "SMS test" });
    delete process.env.NOTIFY_SMS_CHANNEL; // provider becomes unavailable before delivery
    await drainOutbox();
    const failed = await prisma.outboundMessage.findMany({ where: { channel: "sms", status: "FAILED" } });
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0].lastError).toMatch(/not configured/);
    expect(await retryFailed(seed.neelgiriId)).toBeGreaterThan(0);
  });
});

describe("provider status enforcement", () => {
  it("a suspended provider cannot act on an assigned job; a deactivated provider cannot sign in", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const admin = await as(DEMO_ACCOUNTS.admin);
    const req = await newRequest(DEMO_ACCOUNTS.resident, "Suspension case");
    await performAction(ops, req.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: false });
    await performAction(ops, req.id, { type: "assign", providerId: seed.providers.imran });
    const imran = await as(DEMO_ACCOUNTS.providerCarpentry);
    await updateProviderVerification(admin, seed.providers.imran, { status: "SUSPENDED", note: "Complaint under review" });
    await expectAppError(performAction(imran, req.id, { type: "accept_job", visitAt: futureVisit() }), "FORBIDDEN", /not currently allowed/);

    const { token } = await authenticate(DEMO_ACCOUNTS.providerCarpentry, DEMO_PASSWORD, "6.6.6.6");
    await setProviderActive(admin, seed.providers.imran, false);
    expect(await actorFromToken(token)).toBeNull();
    expect(await actorForUser(imran.userId)).toBeNull();
    await expectAppError(authenticate(DEMO_ACCOUNTS.providerCarpentry, DEMO_PASSWORD, "6.6.6.6"), "UNAUTHENTICATED");
    await setProviderActive(admin, seed.providers.imran, true);
  });
});

describe("HTTP boundary", () => {
  const post = (headers: Record<string, string>, body = "{}") =>
    new NextRequest("http://localhost:3000/api/x", { method: "POST", headers, body });

  it("rejects oversized or non-JSON bodies before parsing", async () => {
    await expectAppError(readJson(post({ "content-type": "text/plain" })), "UNSUPPORTED_MEDIA_TYPE");
    await expectAppError(readJson(post({ "content-type": "application/json", "content-length": "100000" })), "PAYLOAD_TOO_LARGE");
    await expectAppError(readJson(post({ "content-type": "application/json" }, JSON.stringify({ a: "x".repeat(70_000) }))), "PAYLOAD_TOO_LARGE");
    await expectAppError(
      readForm(post({ "content-type": "multipart/form-data; boundary=x", "content-length": String(50 * 1024 * 1024) }), 4),
      "PAYLOAD_TOO_LARGE",
    );
  });

  it("blocks cross-site writes, and in production requires the configured origin", async () => {
    const handler = route(async () => ({ ok: true }));
    const ctx = { params: Promise.resolve({}) };
    let res = await handler(post({ "content-type": "application/json", "sec-fetch-site": "cross-site", host: "localhost:3000" }), ctx);
    expect(res.status).toBe(403);
    res = await handler(post({ "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" }), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBeTruthy();

    process.env.APP_ENV = "production";
    process.env.APP_ORIGIN = "https://desk.example.in";
    res = await handler(post({ "content-type": "application/json", origin: "https://evil.example", host: "desk.example.in" }), ctx);
    expect(res.status).toBe(403);
    res = await handler(post({ "content-type": "application/json", host: "desk.example.in" }), ctx); // no Origin
    expect(res.status).toBe(403);
    res = await handler(post({ "content-type": "application/json", origin: "https://desk.example.in", host: "desk.example.in" }), ctx);
    expect(res.status).toBe(200);
  });

  it("returns a reference id, not internals, for unexpected errors", async () => {
    const handler = route(async () => {
      throw new Error("db password=hunter2 leaked");
    });
    const res = await handler(post({ "content-type": "application/json" }), { params: Promise.resolve({}) });
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(JSON.stringify(json)).not.toContain("hunter2");
    expect(json.error.requestId).toBeTruthy();
  });

  it("log redaction strips contact details and secrets", () => {
    const out = JSON.stringify(redact({ note: "call +91 98450 12345 or a.b@example.in", password: "x", nested: { token: "t" } }));
    expect(out).not.toMatch(/98450|example\.in|"x"|"t"/);
  });
});
