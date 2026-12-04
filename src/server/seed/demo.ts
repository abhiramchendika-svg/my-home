// Demo seed data. Everything here is fictional and flagged isDemo=true.
// Requests are driven through the real workflow services so that their
// history, quotes and notifications are exactly what the app would produce.
import { prisma } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { actorForUser, type Actor } from "@/server/auth/session";
import { createRequest } from "@/server/services/requests";
import { performAction } from "@/server/services/workflow";
import { recordEvent } from "@/server/services/events";
import { todayIST, toISTLocalInput } from "@/lib/format";

export const DEMO_PASSWORD = "demo1234";
export const DEMO_DOMAIN = "demo.myhome.test";

export const DEMO_ACCOUNTS = {
  resident: `ananya.rao@${DEMO_DOMAIN}`,
  resident2: `rohan.mehta@${DEMO_DOMAIN}`,
  resident3: `priya.nair@${DEMO_DOMAIN}`,
  ops: `kavitha.ops@${DEMO_DOMAIN}`,
  admin: `arjun.admin@${DEMO_DOMAIN}`,
  providerElectric: `ravi@${DEMO_DOMAIN}`,
  providerPlumbing: `suresh@${DEMO_DOMAIN}`,
  providerCarpentry: `imran@${DEMO_DOMAIN}`,
  otherResident: `meera.reddy@${DEMO_DOMAIN}`,
  otherOps: `farhan.ops@${DEMO_DOMAIN}`,
} as const;

const days = (n: number) => todayIST(new Date(Date.now() + n * 86_400_000));
const visitAt = (dayOffset: number, hour: number) => {
  const d = new Date(Date.now() + dayOffset * 86_400_000);
  return `${toISTLocalInput(d).slice(0, 10)}T${String(hour).padStart(2, "0")}:00`;
};

async function actor(email: string): Promise<Actor> {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  const a = await actorForUser(u.id);
  if (!a) throw new Error(`No actor for ${email}`);
  return a;
}

/** Shift a request's timeline into the past so the queue shows realistic ages. */
async function backdate(requestId: string, hours: number) {
  const ms = hours * 3_600_000;
  const shift = (d: Date | null) => (d ? new Date(d.getTime() - ms) : d);
  const r = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: requestId } });
  await prisma.serviceRequest.update({
    where: { id: requestId },
    data: {
      createdAt: shift(r.createdAt)!,
      updatedAt: shift(r.updatedAt)!,
      expectedResponseBy: shift(r.expectedResponseBy),
      resolvedAt: shift(r.resolvedAt),
      cancelledAt: shift(r.cancelledAt),
      isDemo: true,
    },
  });
  for (const e of await prisma.auditEvent.findMany({ where: { requestId } })) {
    await prisma.auditEvent.update({ where: { id: e.id }, data: { createdAt: shift(e.createdAt)! } });
    await prisma.notification.updateMany({ where: { auditEventId: e.id }, data: { createdAt: shift(e.createdAt)! } });
  }
  for (const a of await prisma.assignment.findMany({ where: { requestId } })) {
    await prisma.assignment.update({
      where: { id: a.id },
      data: {
        createdAt: shift(a.createdAt)!,
        startedAt: shift(a.startedAt),
        completedAt: shift(a.completedAt),
        // Only completed jobs get their (past) visit time shifted; upcoming visits stay upcoming.
        scheduledVisitAt: a.completedAt ? shift(a.scheduledVisitAt) : a.scheduledVisitAt,
      },
    });
  }
  for (const q of await prisma.quote.findMany({ where: { requestId } })) {
    await prisma.quote.update({ where: { id: q.id }, data: { createdAt: shift(q.createdAt)!, respondedAt: shift(q.respondedAt) } });
  }
  for (const c of await prisma.comment.findMany({ where: { requestId } })) {
    await prisma.comment.update({ where: { id: c.id }, data: { createdAt: shift(c.createdAt)! } });
  }
  const fb = await prisma.feedback.findUnique({ where: { requestId } });
  if (fb) await prisma.feedback.update({ where: { id: fb.id }, data: { createdAt: shift(fb.createdAt)! } });
}

export async function seedDemo(options: { withRequests?: boolean } = {}) {
  // Demo accounts share a published password: they must never exist in production.
  if (process.env.APP_ENV === "production") {
    throw new Error("Refusing to create demo data with APP_ENV=production. Use `npm run bootstrap` to create the first admin.");
  }
  const withRequests = options.withRequests ?? true;
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  // ---- Community 1: Bengaluru -------------------------------------------
  const neelgiri = await prisma.community.create({
    data: {
      name: "Neelgiri Greens (Demo)",
      city: "Bengaluru – Whitefield",
      isDemo: true,
      consentText:
        "DEMO PLACEHOLDER: Your name, flat number and phone are used only to coordinate service requests in this community. Replace with your operator-approved consent text.",
      dataRetentionDays: 730,
    },
  });
  const unitSpecs = [
    ["A", "0101", 1], ["A", "0402", 4], ["A", "1203", 12], ["B", "0704", 7],
    ["B", "1102", 11], ["C", "0305", 3], ["C", "0901", 9],
  ] as const;
  const units: Record<string, string> = {};
  for (const [tower, flatNumber, floor] of unitSpecs) {
    const u = await prisma.unit.create({ data: { communityId: neelgiri.id, tower, flatNumber, floor, isDemo: true } });
    units[`${tower}-${flatNumber}`] = u.id;
  }
  const catSpecs = [
    ["Plumbing", "Leaks, taps, drainage, flush tanks", 8],
    ["Electrical", "Switches, MCB trips, fans, lights, wiring", 6],
    ["Carpentry", "Doors, hinges, wardrobes, modular kitchen", 24],
    ["Appliance repair", "Geyser, washing machine, RO purifier", 24],
    ["Painting & touch-up", "Wall patches, seepage marks, grill painting", 48],
    ["Pest control", "Cockroach, ant and termite treatment", 48],
  ] as const;
  const cats: Record<string, string> = {};
  for (const [name, description, defaultResponseHours] of catSpecs) {
    const c = await prisma.category.create({
      data: { communityId: neelgiri.id, name, description, defaultResponseHours, isDemo: true },
    });
    cats[name] = c.id;
  }

  const providerSpecs = [
    {
      key: "ravi", name: "Ravi Electricals", contactName: "Ravi Kumar", phone: "+919845012345",
      categories: ["Electrical", "Appliance repair"], status: "VERIFIED",
      note: "DEMO: Trade licence and photo ID sighted by society office. Police verification certificate on file.",
    },
    {
      key: "suresh", name: "Shree Ganesh Plumbing Works", contactName: "Suresh Gowda", phone: "+919886054321",
      categories: ["Plumbing"], status: "PENDING", note: "DEMO: Documents submitted; police verification awaited.",
    },
    {
      key: "imran", name: "Fixwell Carpentry", contactName: "Imran Shaikh", phone: "+919901122334",
      categories: ["Carpentry", "Painting & touch-up"], status: "UNVERIFIED", note: null,
    },
    {
      key: "coolcare", name: "CoolCare Appliance Service", contactName: "Deepak Jain", phone: "+919731099887",
      categories: ["Appliance repair"], status: "SUSPENDED",
      note: "DEMO: Suspended after repeated no-shows (Oct 2026).",
    },
  ] as const;
  const providers: Record<string, string> = {};

  const users = [
    { email: DEMO_ACCOUNTS.admin, name: "Arjun Iyer", phone: "+919845000101", role: "ADMIN" },
    { email: DEMO_ACCOUNTS.ops, name: "Kavitha Ramesh", phone: "+919845000202", role: "OPS_MANAGER" },
    { email: DEMO_ACCOUNTS.resident, name: "Ananya Rao", phone: "+919845000303", role: "RESIDENT", unit: "A-1203" },
    { email: DEMO_ACCOUNTS.resident2, name: "Rohan Mehta", phone: "+919845000404", role: "RESIDENT", unit: "B-0704" },
    { email: DEMO_ACCOUNTS.resident3, name: "Priya Nair", phone: "+919845000505", role: "RESIDENT", unit: "C-0305" },
    { email: DEMO_ACCOUNTS.providerElectric, name: "Ravi Kumar", phone: "+919845012345", role: "PROVIDER", provider: "ravi" },
    { email: DEMO_ACCOUNTS.providerPlumbing, name: "Suresh Gowda", phone: "+919886054321", role: "PROVIDER", provider: "suresh" },
    { email: DEMO_ACCOUNTS.providerCarpentry, name: "Imran Shaikh", phone: "+919901122334", role: "PROVIDER", provider: "imran" },
  ] as const;

  const adminUser = await prisma.user.create({
    data: { email: users[0].email, name: users[0].name, phone: users[0].phone, passwordHash, isDemo: true },
  });
  await prisma.membership.create({ data: { userId: adminUser.id, communityId: neelgiri.id, role: "ADMIN" } });
  const adminActor = (await actorForUser(adminUser.id))!;

  for (const p of providerSpecs) {
    const created = await prisma.provider.create({
      data: {
        communityId: neelgiri.id,
        name: p.name,
        contactName: p.contactName,
        phone: p.phone,
        verificationStatus: p.status,
        verificationNote: p.note,
        verificationAt: p.status === "UNVERIFIED" ? null : new Date(),
        isDemo: true,
        categories: { create: p.categories.map((c) => ({ categoryId: cats[c] })) },
      },
    });
    providers[p.key] = created.id;
    await prisma.$transaction(async (tx) => {
      await recordEvent(tx, {
        actor: adminActor, entityType: "PROVIDER", entityId: created.id, action: "provider_created",
        toStatus: "UNVERIFIED", summary: `Added provider ${p.name} (not verified)`,
      });
      if (p.status !== "UNVERIFIED") {
        await recordEvent(tx, {
          actor: adminActor, entityType: "PROVIDER", entityId: created.id, action: "verification_changed",
          fromStatus: "UNVERIFIED", toStatus: p.status, summary: `Verification set to ${p.status}. ${p.note ?? ""}`,
        });
      }
    });
  }

  for (const u of users.slice(1)) {
    const user = await prisma.user.create({ data: { email: u.email, name: u.name, phone: u.phone, passwordHash, isDemo: true } });
    await prisma.membership.create({
      data: {
        userId: user.id,
        communityId: neelgiri.id,
        role: u.role,
        unitId: "unit" in u ? units[u.unit] : null,
        providerId: "provider" in u ? providers[u.provider] : null,
      },
    });
  }

  // ---- Community 2: Hyderabad (used to prove community isolation) ---------
  const sagar = await prisma.community.create({
    data: { name: "Sagar Vihar Residency (Demo)", city: "Hyderabad – Gachibowli", isDemo: true },
  });
  const sUnit = await prisma.unit.create({ data: { communityId: sagar.id, tower: "2", flatNumber: "504", floor: 5, isDemo: true } });
  await prisma.unit.create({ data: { communityId: sagar.id, tower: "1", flatNumber: "201", floor: 2, isDemo: true } });
  const sPlumb = await prisma.category.create({ data: { communityId: sagar.id, name: "Plumbing", defaultResponseHours: 8, isDemo: true } });
  await prisma.category.create({ data: { communityId: sagar.id, name: "Electrical", defaultResponseHours: 6, isDemo: true } });
  await prisma.provider.create({
    data: {
      communityId: sagar.id, name: "Hitech Plumbers", contactName: "Venkat Rao", phone: "+919849011223",
      verificationStatus: "VERIFIED", verificationNote: "DEMO record", isDemo: true,
      categories: { create: [{ categoryId: sPlumb.id }] },
    },
  });
  const meera = await prisma.user.create({
    data: { email: DEMO_ACCOUNTS.otherResident, name: "Meera Reddy", phone: "+919849000606", passwordHash, isDemo: true },
  });
  await prisma.membership.create({ data: { userId: meera.id, communityId: sagar.id, role: "RESIDENT", unitId: sUnit.id } });
  const farhan = await prisma.user.create({
    data: { email: DEMO_ACCOUNTS.otherOps, name: "Farhan Ali", phone: "+919849000707", passwordHash, isDemo: true },
  });
  await prisma.membership.create({ data: { userId: farhan.id, communityId: sagar.id, role: "OPS_MANAGER" } });

  const result = { neelgiriId: neelgiri.id, sagarId: sagar.id, providers, units, cats, sagarPlumbingId: sPlumb.id };
  if (!withRequests) return result;

  // ---- Demo requests, driven through the real workflow --------------------
  const ananya = await actor(DEMO_ACCOUNTS.resident);
  const rohan = await actor(DEMO_ACCOUNTS.resident2);
  const priya = await actor(DEMO_ACCOUNTS.resident3);
  const ops = await actor(DEMO_ACCOUNTS.ops);
  const ravi = await actor(DEMO_ACCOUNTS.providerElectric);
  const suresh = await actor(DEMO_ACCOUNTS.providerPlumbing);
  const imran = await actor(DEMO_ACCOUNTS.providerCarpentry);
  const meeraA = await actor(DEMO_ACCOUNTS.otherResident);

  const quote = (items: [string, number, number][], gst: 0 | 18 = 18) => {
    const sub = items.reduce((s, [, q, p]) => s + q * p, 0);
    return {
      type: "send_quote" as const,
      items: items.map(([description, quantity, unitPricePaise]) => ({ description, quantity, unitPricePaise })),
      taxRatePercent: gst,
      expectedTotalPaise: sub + Math.round((sub * gst * 100) / 10_000),
    };
  };
  const latestQuoteId = async (requestId: string) =>
    (await prisma.quote.findFirstOrThrow({ where: { requestId }, orderBy: { version: "desc" } })).id;

  // 1. Fresh request awaiting ops review.
  const r1 = await createRequest(ananya, {
    categoryId: cats["Plumbing"], title: "Kitchen sink leaking under the counter",
    description: "Water is dripping from the trap below the kitchen sink and the cabinet base is getting soaked. Started yesterday evening.",
    preferredDate: days(1), preferredWindow: "MORNING", accessNotes: "Maid is home 8–11 am; please call before coming up.",
  });
  await backdate(r1.id, 3);

  // 2. Quote sent, awaiting the resident's approval.
  const r2 = await createRequest(ananya, {
    categoryId: cats["Electrical"], title: "Bedroom ceiling fan noisy and slow",
    description: "Master bedroom fan makes a grinding noise and runs slowly even on speed 5. Possibly capacitor or bearing.",
    preferredDate: days(2), preferredWindow: "EVENING",
  });
  await performAction(ops, r2.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: true });
  await performAction(ops, r2.id, {
    ...quote([["Fan capacitor 2.5 µF (replacement)", 1, 18000], ["Bearing service & labour", 1, 35000]]),
    notes: "Bearing service only if needed after capacitor swap.",
  });
  await backdate(r2.id, 20);

  // 3. Approved, assigned and scheduled.
  const r3 = await createRequest(rohan, {
    categoryId: cats["Electrical"], title: "MCB trips when geyser is switched on",
    description: "Bathroom geyser trips the main MCB within a minute. Other appliances fine.",
    preferredDate: days(1), preferredWindow: "MORNING",
  });
  await performAction(ops, r3.id, { type: "triage", priority: "HIGH", expectedResponseHours: 6, isChargeable: true });
  await performAction(ops, r3.id, quote([["Fault diagnosis visit", 1, 30000], ["Replace 25A MCB (ISI marked)", 1, 45000]]));
  await performAction(rohan, r3.id, { type: "approve_quote", quoteId: await latestQuoteId(r3.id) });
  await performAction(ops, r3.id, { type: "assign", providerId: providers.ravi });
  await performAction(ravi, r3.id, { type: "accept_job", visitAt: visitAt(1, 10), note: "Will bring a spare MCB." });
  await backdate(r3.id, 26);

  // 4. Work completed, awaiting resident confirmation.
  const r4 = await createRequest(rohan, {
    categoryId: cats["Plumbing"], title: "Bathroom tap dripping constantly",
    description: "Wash-basin pillar tap in the common bathroom keeps dripping even when fully closed.",
    preferredDate: days(0), preferredWindow: "AFTERNOON",
  });
  await performAction(ops, r4.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: true });
  await performAction(ops, r4.id, quote([["Pillar tap cartridge replacement", 1, 42000], ["Labour", 1, 25000]]));
  await performAction(rohan, r4.id, { type: "approve_quote", quoteId: await latestQuoteId(r4.id) });
  await performAction(ops, r4.id, { type: "assign", providerId: providers.suresh });
  await performAction(suresh, r4.id, { type: "accept_job", visitAt: visitAt(1, 11) });
  await performAction(suresh, r4.id, { type: "start_work" });
  await performAction(suresh, r4.id, {
    type: "complete_work",
    workSummary: "Replaced worn ceramic cartridge in the pillar tap; checked for leaks for 10 minutes. No drip.",
    materialsUsed: "1 × ceramic cartridge (Jaquar compatible)",
  });
  await backdate(r4.id, 50);

  // 5. Resolved with feedback (no-charge job under society AMC).
  const r5 = await createRequest(priya, {
    categoryId: cats["Carpentry"], title: "Wardrobe door hinge broken",
    description: "Left door of the bedroom wardrobe has come off its top hinge.",
    preferredDate: days(0), preferredWindow: "MIDDAY",
  });
  await performAction(ops, r5.id, {
    type: "triage", priority: "LOW", expectedResponseHours: 48, isChargeable: false, note: "Covered under builder warranty.",
  });
  await performAction(ops, r5.id, { type: "assign", providerId: providers.imran });
  await performAction(imran, r5.id, { type: "accept_job", visitAt: visitAt(1, 11) });
  await performAction(imran, r5.id, { type: "start_work" });
  await performAction(imran, r5.id, { type: "complete_work", workSummary: "Replaced the soft-close hinge and realigned both doors." });
  await performAction(priya, r5.id, { type: "confirm_resolution", rating: 5, comment: "Quick and neat work, thank you!" });
  await backdate(r5.id, 140);

  // 6. Needs more information from the resident.
  const r6 = await createRequest(priya, {
    categoryId: cats["Pest control"], title: "Cockroaches in kitchen",
    description: "Seeing cockroaches near the sink and gas stove at night.",
    preferredDate: days(3), preferredWindow: "MORNING",
  });
  await performAction(ops, r6.id, {
    type: "request_info",
    question: "Is anyone at home pregnant, or are there infants or pets? This decides the gel vs spray treatment.",
  });
  await backdate(r6.id, 30);

  // 7. Cancelled by the resident.
  const r7 = await createRequest(ananya, {
    categoryId: cats["Painting & touch-up"], title: "Balcony grill repainting",
    description: "Rust spots on the balcony grill; would like a repaint before Diwali.",
    preferredDate: days(5), preferredWindow: "AFTERNOON",
  });
  await performAction(ananya, r7.id, { type: "cancel", reason: "Getting it done along with the full flat painting next month." });
  await backdate(r7.id, 220);

  // 8. Other community (isolation demo).
  const r8 = await createRequest(meeraA, {
    categoryId: sPlumb.id, title: "Low water pressure in master bathroom",
    description: "Shower pressure has dropped since last week; other taps normal.",
    preferredDate: days(1), preferredWindow: "MORNING",
  });
  await backdate(r8.id, 5); // backdate() also flags each request isDemo

  return result;
}
