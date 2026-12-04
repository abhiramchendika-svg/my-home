// Creates a fresh, migrated SQLite database used only by the test suite.
import { execSync } from "child_process";
import { existsSync, rmSync } from "fs";
import path from "path";

export default function setup() {
  const root = process.cwd();
  const dbFile = path.join(root, "prisma", "test.db");
  for (const f of [dbFile, `${dbFile}-journal`]) if (existsSync(f)) rmSync(f);
  rmSync(path.join(root, "storage", "test-uploads"), { recursive: true, force: true });
  execSync("npx prisma migrate deploy", {
    cwd: root,
    env: { ...process.env, DATABASE_URL: "file:./test.db" },
    stdio: "pipe",
  });
}
