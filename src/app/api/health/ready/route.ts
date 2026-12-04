import { NextResponse } from "next/server";
import { readinessChecks } from "@/server/health";

export const dynamic = "force-dynamic";

/** Readiness: dependencies are usable. Reports only pass/fail per check, never details. */
export async function GET() {
  const checks = await readinessChecks();
  const ok = Object.values(checks).every((v) => v === "ok");
  return NextResponse.json({ status: ok ? "ok" : "unavailable", checks }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
