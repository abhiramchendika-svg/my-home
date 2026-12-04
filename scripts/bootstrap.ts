// Create the first community and its admin in an empty (production) database - no demo data.
// Usage:
//   npm run bootstrap -- --community "Green Meadows" --city "Pune" --admin-name "Asha K" --admin-email asha@example.in
// Prints a one-time password; the admin must change it at first sign-in.
import { prisma } from "../src/server/db";
import { hashPassword } from "../src/server/auth/password";
import { generateTemporaryPassword } from "../src/server/auth/session";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const community = arg("community");
  const city = arg("city");
  const adminName = arg("admin-name");
  const adminEmail = arg("admin-email")?.trim().toLowerCase();
  if (!community || !city || !adminName || !adminEmail) {
    console.error('Usage: npm run bootstrap -- --community "<name>" --city "<city>" --admin-name "<full name>" --admin-email <email>');
    process.exit(2);
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(adminEmail)) {
    console.error("Invalid --admin-email.");
    process.exit(2);
  }
  if (await prisma.user.findUnique({ where: { email: adminEmail } })) {
    console.error("A user with that email already exists. Nothing was changed.");
    process.exit(1);
  }
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  await prisma.$transaction(async (tx) => {
    const c = await tx.community.create({ data: { name: community, city } });
    const u = await tx.user.create({ data: { name: adminName, email: adminEmail, passwordHash, mustChangePassword: true } });
    await tx.membership.create({ data: { userId: u.id, communityId: c.id, role: "ADMIN" } });
    await tx.auditEvent.create({
      data: {
        communityId: c.id,
        actorId: null,
        actorName: "System (bootstrap)",
        actorRole: "SYSTEM",
        entityType: "COMMUNITY",
        entityId: c.id,
        action: "community_bootstrapped",
        summary: `Created community ${community} with first admin ${adminName}`,
      },
    });
  });
  console.log(`Created community "${community}" and admin ${adminEmail}.`);
  console.log(`One-time password (shown once, must be changed at first sign-in): ${temporaryPassword}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
