// Regression tests for issues found during the bug sweep.
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { DEMO_ACCOUNTS } from "@/server/seed/demo";
import { createRequest, getRequestDetail, queueSummary } from "@/server/services/requests";
import { performAction } from "@/server/services/workflow";
import { listNotifications } from "@/server/services/notifications";
import { setUnitActive } from "@/server/services/admin";
import { formatCalendarDate } from "@/lib/format";
import { as, expectAppError, resetAndSeed, todayPlus } from "./helpers";

let seed: Awaited<ReturnType<typeof resetAndSeed>>;

beforeAll(async () => {
  seed = await resetAndSeed(false);
});

const newRequest = async (email: string, title: string) =>
  createRequest(await as(email), {
    categoryId: seed.cats["Electrical"],
    title,
    description: "Regression test request description",
    preferredDate: todayPlus(1),
    preferredWindow: "MORNING",
  });

const quote = (rupees: number) => ({
  type: "send_quote" as const,
  items: [{ description: "Work", quantity: 1, unitPricePaise: rupees * 100 }],
  taxRatePercent: 0 as const,
  expectedTotalPaise: rupees * 100,
});

describe("bug-sweep regressions", () => {
  it("ops can send a revised quote while one is pending; the old one can no longer be approved", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const resident = await as(DEMO_ACCOUNTS.resident);
    const req = await newRequest(DEMO_ACCOUNTS.resident, "Revised quote case");
    await performAction(ops, req.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: true });
    await performAction(ops, req.id, quote(500));
    const first = await prisma.quote.findFirstOrThrow({ where: { requestId: req.id, version: 1 } });
    const revised = await performAction(ops, req.id, quote(450));
    expect(revised.status).toBe("QUOTED");
    expect((await prisma.quote.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("SUPERSEDED");
    await expectAppError(performAction(resident, req.id, { type: "approve_quote", quoteId: first.id }), "INVALID_TRANSITION", /superseded/);
    const v2 = await prisma.quote.findFirstOrThrow({ where: { requestId: req.id, version: 2 } });
    expect((await performAction(resident, req.id, { type: "approve_quote", quoteId: v2.id })).status).toBe("READY_TO_ASSIGN");
  });

  it("residents of a deactivated flat cannot raise new requests", async () => {
    const admin = await as(DEMO_ACCOUNTS.admin);
    await setUnitActive(admin, seed.units["C-0305"], false);
    await expectAppError(newRequest(DEMO_ACCOUNTS.resident3, "Should be refused"), "FORBIDDEN", /inactive/);
    await setUnitActive(admin, seed.units["C-0305"], true);
    expect((await newRequest(DEMO_ACCOUNTS.resident3, "Allowed again")).status).toBe("SUBMITTED");
  });

  it("escalations are internal: residents get no notice and do not see the reason or flag", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const resident = await as(DEMO_ACCOUNTS.resident2);
    const req = await newRequest(DEMO_ACCOUNTS.resident2, "Escalation privacy case");
    await performAction(ops, req.id, { type: "escalate", reason: "Resident complained to the RWA president" });
    const notes = await listNotifications(resident);
    expect(notes.some((n) => n.requestId === req.id && /escalat/i.test(n.title))).toBe(false);
    const d = await getRequestDetail(resident, req.id);
    expect(d.escalatedAt).toBeNull();
    expect(d.events.some((e) => e.action === "escalate")).toBe(false);
    const admin = await as(DEMO_ACCOUNTS.admin);
    expect((await listNotifications(admin)).some((n) => n.requestId === req.id)).toBe(true);
    expect((await getRequestDetail(ops, req.id)).escalatedAt).not.toBeNull();
  });

  it("assignment notices are worded for each audience", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const ravi = await as(DEMO_ACCOUNTS.providerElectric);
    const resident = await as(DEMO_ACCOUNTS.resident);
    const req = await newRequest(DEMO_ACCOUNTS.resident, "Notice wording case");
    await performAction(ops, req.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: false });
    await performAction(ops, req.id, { type: "assign", providerId: seed.providers.ravi });
    const forRavi = (await listNotifications(ravi)).filter((n) => n.requestId === req.id);
    const forResident = (await listNotifications(resident)).filter((n) => n.requestId === req.id);
    expect(forRavi.map((n) => n.title)).toEqual([`${req.refCode}: New job offered`]);
    expect(forResident.some((n) => n.title.endsWith("Provider assigned"))).toBe(true);
    expect(forResident.some((n) => n.title.endsWith("New job offered"))).toBe(false);
  });

  it("overdue counts only requests where the desk or provider owns the next move", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const before = (await queueSummary(ops)).overdue;
    const waitingOnResident = await newRequest(DEMO_ACCOUNTS.resident, "Overdue: waiting on resident");
    await performAction(ops, waitingOnResident.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 1, isChargeable: true });
    await performAction(ops, waitingOnResident.id, quote(300)); // QUOTED: resident's move
    const waitingOnDesk = await newRequest(DEMO_ACCOUNTS.resident, "Overdue: waiting on desk");
    await performAction(ops, waitingOnDesk.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 1, isChargeable: true }); // TRIAGED
    await prisma.serviceRequest.updateMany({
      where: { id: { in: [waitingOnResident.id, waitingOnDesk.id] } },
      data: { expectedResponseBy: new Date(Date.now() - 3_600_000) },
    });
    expect((await queueSummary(ops)).overdue).toBe(before + 1);
  });

  it("formats calendar dates without a stray comma", () => {
    expect(formatCalendarDate("2026-12-03")).toBe("Thu, 3 Dec 2026");
  });
});
