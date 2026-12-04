// Online backup of the SQLite database plus uploaded files, verified after writing.
// Usage: npm run db:backup [-- --out ./backups]
// For Postgres, use pg_dump instead (see DEPLOYMENT.md).
import { PrismaClient } from "@prisma/client";
import { cp, mkdir, stat } from "fs/promises";
import path from "path";

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.startsWith("file:")) {
    console.error("db:backup supports SQLite only. For Postgres use pg_dump (see DEPLOYMENT.md).");
    process.exit(2);
  }
  const i = process.argv.indexOf("--out");
  const outDir = path.resolve(i >= 0 ? process.argv[i + 1] : "./backups");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dest = path.join(outDir, `myhome-${stamp}`);
  await mkdir(dest, { recursive: true });
  const dbFile = path.join(dest, "database.db");
  if (!/^[\w:\\/. -]+$/.test(dbFile)) throw new Error("Backup path contains unsupported characters.");

  // VACUUM INTO produces a consistent snapshot while the app keeps running.
  const live = new PrismaClient();
  await live.$executeRawUnsafe(`VACUUM INTO '${dbFile.replace(/'/g, "''")}'`);
  await live.$disconnect();

  const copy = new PrismaClient({ datasourceUrl: `file:${dbFile}` });
  const check = (await copy.$queryRawUnsafe("PRAGMA integrity_check;")) as { integrity_check: string }[];
  const users = await copy.user.count();
  const requests = await copy.serviceRequest.count();
  await copy.$disconnect();
  if (check[0]?.integrity_check !== "ok") throw new Error(`Backup integrity check failed: ${JSON.stringify(check)}`);

  const uploads = path.resolve(process.env.UPLOAD_DIR ?? "./storage/uploads");
  let files = "no upload directory";
  try {
    await stat(uploads);
    await cp(uploads, path.join(dest, "uploads"), { recursive: true });
    files = "copied";
  } catch {
    /* nothing uploaded yet */
  }
  console.log(`Backup written to ${dest}`);
  console.log(`  database: integrity ok, ${users} users, ${requests} requests`);
  console.log(`  uploads: ${files}`);
  console.log("Store backups off this server, encrypted (they contain personal data).");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
