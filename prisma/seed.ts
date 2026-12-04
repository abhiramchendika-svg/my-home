import { prisma } from "../src/server/db";
import { DEMO_ACCOUNTS, DEMO_PASSWORD, seedDemo } from "../src/server/seed/demo";

async function main() {
  if (process.env.APP_ENV === "production" || process.env.APP_ENV === "staging") {
    console.log(`APP_ENV=${process.env.APP_ENV}: demo seed skipped. Create the first admin with \`npm run bootstrap\`.`);
    return;
  }
  const existing = await prisma.community.count();
  if (existing > 0) {
    console.log("Database already contains data - skipping demo seed. Run `npm run db:reset` to wipe and reseed.");
    return;
  }
  await seedDemo();
  console.log("Seeded demo data (all records flagged isDemo).");
  console.log(`Demo password for every account: ${DEMO_PASSWORD}`);
  for (const [role, email] of Object.entries(DEMO_ACCOUNTS)) console.log(`  ${role.padEnd(18)} ${email}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
