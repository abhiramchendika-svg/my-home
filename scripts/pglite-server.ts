// Local PostgreSQL for development without Docker: PGlite (Postgres compiled to WebAssembly)
// exposed over the normal Postgres wire protocol. Data persists in ./.pglite-data.
// Usage: npm run db:local   (leave it running, then use npm run dev in another terminal)
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

async function main() {
  const port = Number(process.env.PGLITE_PORT ?? 5433);
  const db = await PGlite.create(process.env.PGLITE_DATA_DIR ?? "./.pglite-data");
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
  await server.start();
  console.log(`Local Postgres (PGlite) listening on postgresql://postgres@127.0.0.1:${port}/postgres`);
  const stop = async () => {
    await server.stop();
    await db.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
