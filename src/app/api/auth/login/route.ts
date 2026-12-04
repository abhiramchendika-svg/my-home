import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticate, sessionCookieName } from "@/server/auth/session";
import { getConfig } from "@/server/config";
import { readJson, route } from "@/server/http";
import { parse } from "@/server/validation";
import { ROLE_HOME } from "@/lib/domain";

const schema = z.object({
  email: z.string().trim().max(254).pipe(z.email("Enter a valid email address.")),
  password: z.string().min(1, "Enter your password.").max(200),
});

export const POST = route(async (req, { ip }) => {
  const { email, password } = parse(schema, await readJson(req));
  const { token, actor } = await authenticate(email, password, ip);
  const cfg = getConfig();
  // The redirect target is chosen by the server from the role, never taken from the request.
  const redirectTo = actor.mustChangePassword ? "/account/password" : ROLE_HOME[actor.role];
  const res = NextResponse.json({ ok: true, redirectTo });
  res.cookies.set(sessionCookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cfg.secureCookies,
    path: "/",
    maxAge: cfg.SESSION_TTL_HOURS * 3600,
  });
  return res;
});
