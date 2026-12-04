// Request-scoped helpers that read the session cookie (Next.js only).
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Role } from "@/lib/domain";
import { ROLE_HOME } from "@/lib/domain";
import { AppError } from "@/server/errors";
import { actorFromToken, sessionCookieName, type Actor } from "./session";

export async function currentSessionToken(): Promise<string | undefined> {
  const store = await cookies();
  return store.get(sessionCookieName())?.value;
}

export async function getCurrentActor(): Promise<Actor | null> {
  return actorFromToken(await currentSessionToken());
}

/**
 * For API routes: throws 401 when not signed in. Users holding an admin-issued temporary
 * password may only change it (or sign out) until they have chosen their own.
 */
export async function requireActor(opts: { allowPendingPasswordChange?: boolean } = {}): Promise<Actor> {
  const actor = await getCurrentActor();
  if (!actor) throw new AppError("UNAUTHENTICATED", "Please sign in.");
  if (actor.mustChangePassword && !opts.allowPendingPasswordChange) {
    throw new AppError("FORBIDDEN", "Please choose a new password before continuing.", { mustChangePassword: true });
  }
  return actor;
}

/** For pages: redirects to sign-in, the password-change screen, or the user's own home. */
export async function requirePageActor(roles?: Role[], opts: { allowPendingPasswordChange?: boolean } = {}): Promise<Actor> {
  const actor = await getCurrentActor();
  if (!actor) redirect("/login");
  if (actor.mustChangePassword && !opts.allowPendingPasswordChange) redirect("/account/password");
  if (roles && !roles.includes(actor.role)) redirect(ROLE_HOME[actor.role]);
  return actor;
}
