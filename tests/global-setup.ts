// Starts a throwaway in-memory PostgreSQL (PGlite) for the test run and applies migrations.
import { exec } from "child_process";
import { promisify } from "util";
import { rmSync } from "fs";
import path from "path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

export const TEST_DB_PORT = 5434;
export const TEST_DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${TEST_DB_PORT}/postgres?sslmode=disable&connection_limit=1&pgbouncer=true`;

export default async function setup() {
  const root = process.cwd();
  rmSync(path.join(root, "storage", "test-uploads"), { recursive: true, force: true });
  const db = await PGlite.create(); // in-memory
  const server = new PGLiteSocketServer({ db, port: TEST_DB_PORT, host: "127.0.0.1" });
  await server.start();
  // Must be asynchronous: the PGlite server lives in this process and has to keep answering.
  await promisify(exec)("npx prisma migrate deploy", {
    cwd: root,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, DATABASE_URL_UNPOOLED: TEST_DATABASE_URL },
  });
  return async () => {
    await server.stop();
    await db.close();
  };
}
