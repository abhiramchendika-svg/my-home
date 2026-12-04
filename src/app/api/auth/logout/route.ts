import { NextResponse } from "next/server";
import { destroySession, sessionCookieName } from "@/server/auth/session";
import { getConfig } from "@/server/config";
import { route } from "@/server/http";

export const POST = route(async (req) => {
  await destroySession(req.cookies.get(sessionCookieName())?.value);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookieName(), "", { httpOnly: true, sameSite: "lax", secure: getConfig().secureCookies, path: "/", maxAge: 0 });
  return res;
});
