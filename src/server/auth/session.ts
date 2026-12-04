import { createHash, randomBytes } from "crypto";
import { prisma } from "@/server/db";
import { AppError, invalid } from "@/server/errors";
import { getConfig } from "@/server/config";
import { log } from "@/server/log";
import type { Role } from "@/lib/domain";
import { ROLES } from "@/lib/domain";
import { hashPassword, verifyPassword } from "./password";
import { loginBlocked, recordLoginFailure, recordLoginSuccess } from "./rateLimit";

/** The authenticated principal every service call is checked against. */
export interface Actor {
  userId: string;
  name: string;
  email: string;
  role: Role;
  communityId: string;
  communityName: string;
  membershipId: string;
  unitId: string | null;
  providerId: string | null;
  mustChangePassword: boolean;
}

export const sessionCookieName = () => getConfig().sessionCookieName;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const emailRef = (email: string) => createHash("sha256").update(email).digest("hex").slice(0, 12);

const GENERIC_LOGIN_ERROR = "Email or password is incorrect.";
// A valid scrypt hash of a random value, so unknown emails cost the same as real ones.
const DUMMY_HASH = hashPassword(randomBytes(16).toString("hex"));

export async function authenticate(
  emailInput: string,
  password: string,
  ip = "unknown",
): Promise<{ token: string; actor: Actor }> {
  const cfg = getConfig();
  const email = emailInput.trim().toLowerCase();
  const limit = loginBlocked(email, ip, cfg.LOGIN_MAX_ATTEMPTS);
  if (limit.blocked) {
    log.warn("auth.login_rate_limited", { emailRef: emailRef(email), ip });
    throw new AppError("RATE_LIMITED", `Too many sign-in attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`, {
      retryAfterSec: limit.retryAfterSec,
    });
  }

  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await verifyPassword(password, user?.passwordHash ?? (await DUMMY_HASH));
  const demoBlocked = Boolean(user?.isDemo) && cfg.APP_ENV === "production";
  if (!user || !ok || !user.active || demoBlocked) {
    recordLoginFailure(email, ip, cfg.LOGIN_MAX_ATTEMPTS, cfg.LOGIN_WINDOW_MINUTES);
    log.warn("auth.login_failed", { emailRef: emailRef(email), ip, reason: demoBlocked ? "demo_account_in_production" : "invalid" });
    throw new AppError("UNAUTHENTICATED", GENERIC_LOGIN_ERROR);
  }
  const actor = await actorForUser(user.id);
  if (!actor) {
    recordLoginFailure(email, ip, cfg.LOGIN_MAX_ATTEMPTS, cfg.LOGIN_WINDOW_MINUTES);
    throw new AppError("UNAUTHENTICATED", GENERIC_LOGIN_ERROR);
  }
  recordLoginSuccess(email, ip);

  const token = randomBytes(32).toString("base64url");
  await prisma.$transaction([
    prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }), // housekeeping
    prisma.session.create({
      data: { id: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + cfg.SESSION_TTL_HOURS * 3_600_000) },
    }),
  ]);
  log.info("auth.login_succeeded", { userId: user.id, role: actor.role });
  return { token, actor };
}

export async function actorFromToken(token: string | undefined | null): Promise<Actor | null> {
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { id: hashToken(token) } });
  if (!session || session.expiresAt < new Date()) return null;
  return actorForUser(session.userId);
}

export async function destroySession(token: string | undefined | null) {
  if (!token) return;
  await prisma.session.deleteMany({ where: { id: hashToken(token) } });
}

/** Builds the actor from the user's active membership. One community per user in this MVP. */
export async function actorForUser(userId: string): Promise<Actor | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      memberships: {
        where: { active: true },
        include: { community: true, provider: { select: { active: true } } },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
    },
  });
  if (!user || !user.active) return null;
  if (user.isDemo && getConfig().APP_ENV === "production") return null;
  const m = user.memberships[0];
  if (!m || !(ROLES as readonly string[]).includes(m.role)) return null;
  // Staff of a deactivated provider business lose access entirely.
  if (m.role === "PROVIDER" && (!m.providerId || !m.provider?.active)) return null;
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: m.role as Role,
    communityId: m.communityId,
    communityName: m.community.name,
    membershipId: m.id,
    unitId: m.unitId,
    providerId: m.providerId,
    mustChangePassword: user.mustChangePassword,
  };
}

const COMMON_PASSWORDS = new Set([
  "password", "password123", "12345678", "123456789", "1234567890", "qwerty123", "iloveyou", "demo1234",
  "welcome123", "admin123", "india123", "letmein123", "abcd1234",
]);

export function passwordProblem(password: string, email: string): string | null {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 200) return "Use at most 200 characters.";
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return "This password is too common.";
  if (password.toLowerCase().includes(email.split("@")[0].toLowerCase()) && email.split("@")[0].length >= 4) {
    return "Don't include your email name in the password.";
  }
  return null;
}

/** Change own password; signs out every other session of this user. */
export async function changePassword(actor: Actor, currentPassword: string, newPassword: string, currentToken: string | undefined) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw invalid("Your current password is incorrect.");
  if (currentPassword === newPassword) throw invalid("Choose a password different from the current one.");
  const problem = passwordProblem(newPassword, user.email);
  if (problem) throw invalid(problem);
  const keep = currentToken ? hashToken(currentToken) : "__none__";
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false, passwordChangedAt: new Date() },
    }),
    prisma.session.deleteMany({ where: { userId: user.id, id: { not: keep } } }),
  ]);
  log.info("auth.password_changed", { userId: user.id });
}

/** A readable one-time password for an admin to hand over in person or by phone. */
export function generateTemporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(14);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}
