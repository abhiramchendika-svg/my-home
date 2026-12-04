import { access, mkdir, writeFile, unlink } from "fs/promises";
import { constants } from "fs";
import path from "path";
import { prisma } from "@/server/db";
import { getConfig } from "@/server/config";
import { describeError, log } from "@/server/log";

type Result = "ok" | "fail";

/** Each check reports only ok/fail; failures are logged server-side with context. */
export async function readinessChecks(): Promise<Record<string, Result>> {
  const out: Record<string, Result> = {};

  try {
    getConfig();
    out.config = "ok";
  } catch (e) {
    out.config = "fail";
    log.error("health.config_failed", describeError(e));
  }

  try {
    await prisma.$queryRawUnsafe("SELECT 1");
    out.database = "ok";
  } catch (e) {
    out.database = "fail";
    log.error("health.database_failed", describeError(e));
  }

  try {
    if (getConfig().fileStorage === "blob") {
      // Private Blob store: configured token is required (connectivity is exercised on first upload).
      if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("BLOB_READ_WRITE_TOKEN missing");
      out.uploads = "ok";
      return finishChecks(out);
    }
    const dir = path.resolve(process.env.UPLOAD_DIR ?? "./storage/uploads");
    await mkdir(dir, { recursive: true });
    await access(dir, constants.W_OK);
    const probe = path.join(dir, `.ready-${process.pid}`);
    await writeFile(probe, "ok");
    await unlink(probe);
    out.uploads = "ok";
  } catch (e) {
    out.uploads = "fail";
    log.error("health.uploads_failed", describeError(e));
  }

  return finishChecks(out);
}

async function finishChecks(out: Record<string, Result>) {
  if (process.env.APP_ENV === "production" && out.database === "ok") {
    const demo = await prisma.user.count({ where: { isDemo: true } }).catch(() => -1);
    out.noDemoData = demo === 0 ? "ok" : "fail";
  }
  return out;
}
