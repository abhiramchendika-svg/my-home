import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { DEMO_ACCOUNTS } from "@/server/seed/demo";
import { createRequest, getRequestDetail, listRequests } from "@/server/services/requests";
import { performAction } from "@/server/services/workflow";
import { addAttachments, readAttachment } from "@/server/services/attachments";
import { listNotifications, markRead, unreadCount } from "@/server/services/notifications";
import { PDF, PNG, as, expectAppError, futureVisit, resetAndSeed, todayPlus } from "./helpers";

let seed: Awaited<ReturnType<typeof resetAndSeed>>;

beforeAll(async () => {
  seed = await resetAndSeed(false);
});

describe("critical workflow: request → quote → assignment → completion → confirmation", () => {
  it("runs end to end, persists every step and keeps full history", async () => {
    const resident = await as(DEMO_ACCOUNTS.resident);
    const ops = await as(DEMO_ACCOUNTS.ops);
    const ravi = await as(DEMO_ACCOUNTS.providerElectric);

    // 1. Resident submits with a photo.
    const req = await createRequest(
      resident,
      {
        categoryId: seed.cats["Electrical"],
        title: "Kitchen light flickering",
        description: "Tube light in the kitchen flickers and switches off after a few minutes.",
        preferredDate: todayPlus(1),
        preferredWindow: "EVENING",
      },
      [{ name: "light.png", type: "image/png", data: PNG }],
    );
    expect(req.status).toBe("SUBMITTED");
    expect(req.unitId).toBe(resident.unitId);

    // Persisted: a fresh read (as after a restart) returns it in the resident's list.
    const mine = await listRequests(resident);
    expect(mine.map((r) => r.id)).toContain(req.id);
    const photo = await prisma.attachment.findFirstOrThrow({ where: { requestId: req.id } });
    expect((await readAttachment(resident, photo.id)).mimeType).toBe("image/png");

    // Ops gets a notification for the new request.
    expect((await listNotifications(ops)).some((n) => n.requestId === req.id && /New request/.test(n.title))).toBe(true);

    // 2. Ops asks for info, resident answers, ops triages as a paid job.
    await performAction(ops, req.id, { type: "request_info", question: "Is it the LED batten or an old tube light?" });
    await performAction(resident, req.id, { type: "provide_info", answer: "Old 40W tube light with choke." });
    const triaged = await performAction(ops, req.id, {
      type: "triage",
      priority: "HIGH",
      expectedResponseHours: 8,
      isChargeable: true,
    });
    expect(triaged.status).toBe("TRIAGED");

    // 3. Quote total is validated server-side.
    await expectAppError(
      performAction(ops, req.id, {
        type: "send_quote",
        items: [{ description: "LED batten 20W", quantity: 1, unitPricePaise: 45_000 }],
        taxRatePercent: 18,
        expectedTotalPaise: 45_000, // wrong: excludes GST
      }),
      "VALIDATION",
      /Quote total mismatch/,
    );
    await performAction(ops, req.id, {
      type: "send_quote",
      items: [
        { description: "LED batten 20W", quantity: 1, unitPricePaise: 45_000 },
        { description: "Installation", quantity: 1, unitPricePaise: 20_000 },
      ],
      taxRatePercent: 18,
      expectedTotalPaise: 76_700,
    });

    // Paid work cannot be assigned before approval (status rule + explicit message).
    await expectAppError(
      performAction(ops, req.id, { type: "assign", providerId: seed.providers.ravi }),
      "INVALID_TRANSITION",
      /Cannot assign a provider while the request is "Quote sent"/,
    );

    // 4. Resident approves.
    const quote = await prisma.quote.findFirstOrThrow({ where: { requestId: req.id, status: "SENT" } });
    expect(quote.totalPaise).toBe(76_700);
    await performAction(resident, req.id, { type: "approve_quote", quoteId: quote.id });

    // A suspended provider cannot be assigned.
    await expectAppError(
      performAction(ops, req.id, { type: "assign", providerId: seed.providers.coolcare }),
      "VALIDATION",
      /suspended/,
    );

    // 5. Assign → provider accepts with a visit time → starts → uploads evidence → completes.
    await performAction(ops, req.id, { type: "assign", providerId: seed.providers.ravi });
    expect((await listNotifications(ravi)).some((n) => n.requestId === req.id)).toBe(true);
    await expectAppError(
      performAction(ravi, req.id, { type: "accept_job", visitAt: "2020-01-01T10:00" }),
      "VALIDATION",
      /future/,
    );
    await performAction(ravi, req.id, { type: "accept_job", visitAt: futureVisit(1, 18) });
    await performAction(ravi, req.id, { type: "propose_time", visitAt: futureVisit(1, 19), reason: "Running late on a previous job" });
    await performAction(ravi, req.id, { type: "start_work" });
    await addAttachments(ravi, req.id, [{ name: "invoice.pdf", type: "application/pdf", data: PDF }]);
    await performAction(ravi, req.id, {
      type: "complete_work",
      workSummary: "Replaced old tube light and choke with a 20W LED batten. Tested for 10 minutes.",
    });

    // 6. Resident reopens with a reason; ops reassigns to the same provider; second completion.
    await expectAppError(performAction(resident, req.id, { type: "reopen", reason: "" } as never), "VALIDATION");
    await performAction(resident, req.id, { type: "reopen", reason: "Light still flickers when the geyser is on." });
    await performAction(ops, req.id, { type: "assign", providerId: seed.providers.ravi, note: "Check wiring load" });
    await performAction(ravi, req.id, { type: "accept_job", visitAt: futureVisit(2, 10) });
    await performAction(ravi, req.id, { type: "start_work" });
    await performAction(ravi, req.id, { type: "complete_work", workSummary: "Loose neutral in the junction box fixed." });

    // 7. Resident confirms with a rating; feedback cannot be given twice.
    const done = await performAction(resident, req.id, { type: "confirm_resolution", rating: 4, comment: "Fixed on second visit" });
    expect(done.status).toBe("RESOLVED");
    await expectAppError(performAction(resident, req.id, { type: "feedback", rating: 5 }), "CONFLICT");

    // Full history preserved, in order, with actors.
    const detail = await getRequestDetail(ops, req.id);
    const actions = detail.events.map((e) => e.action);
    expect(actions).toEqual([
      "create",
      "request_info",
      "provide_info",
      "triage",
      "send_quote",
      "approve_quote",
      "assign",
      "accept_job",
      "propose_time",
      "start_work",
      "attachment_added",
      "complete_work",
      "reopen",
      "assign",
      "accept_job",
      "start_work",
      "complete_work",
      "confirm_resolution",
    ]);
    expect(detail.events.every((e) => e.actorName && e.createdAt)).toBe(true);
    expect(detail.events.find((e) => e.action === "reopen")?.summary).toMatch(/geyser/);
    expect(detail.feedback?.rating).toBe(4);
    expect(detail.reopenCount).toBe(1);
    expect(detail.assignmentHistory).toHaveLength(2);

    // Notifications correspond to persisted audit events.
    const residentNotes = await listNotifications(resident);
    const eventIds = new Set((await prisma.auditEvent.findMany({ where: { requestId: req.id } })).map((e) => e.id));
    const forThis = residentNotes.filter((n) => n.requestId === req.id);
    expect(forThis.length).toBeGreaterThan(5);
    expect(forThis.every((n) => n.auditEventId && eventIds.has(n.auditEventId))).toBe(true);
    // Actors are not notified about their own actions.
    const selfEvents = await prisma.auditEvent.findMany({ where: { requestId: req.id, actorId: resident.userId } });
    expect(forThis.some((n) => selfEvents.some((e) => e.id === n.auditEventId))).toBe(false);

    const before = await unreadCount(resident);
    expect(before).toBeGreaterThan(0);
    await markRead(resident, "all");
    expect(await unreadCount(resident)).toBe(0);
  });

  it("supports no-charge jobs, provider decline, reassignment and cancellation with reasons", async () => {
    const resident = await as(DEMO_ACCOUNTS.resident2);
    const ops = await as(DEMO_ACCOUNTS.ops);
    const suresh = await as(DEMO_ACCOUNTS.providerPlumbing);
    const ravi = await as(DEMO_ACCOUNTS.providerElectric);

    const req = await createRequest(resident, {
      categoryId: seed.cats["Plumbing"],
      title: "Flush tank overflowing",
      description: "Toilet flush tank keeps running and overflowing.",
      preferredDate: todayPlus(0),
      preferredWindow: "MORNING",
    });
    const t = await performAction(ops, req.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: false });
    expect(t.status).toBe("READY_TO_ASSIGN"); // no quote needed

    await performAction(ops, req.id, { type: "assign", providerId: seed.providers.suresh });
    await performAction(ops, req.id, { type: "schedule", visitAt: futureVisit(1, 9), note: "Resident prefers early" });
    const declined = await performAction(suresh, req.id, { type: "decline_job", reason: "On leave tomorrow" });
    expect(declined.status).toBe("READY_TO_ASSIGN");

    // The provider who declined loses access to the job.
    await expectAppError(getRequestDetail(suresh, req.id), "NOT_FOUND");

    await performAction(ops, req.id, { type: "assign", providerId: seed.providers.imran });
    await expectAppError(
      performAction(ops, req.id, { type: "reassign", providerId: seed.providers.ravi, reason: "" } as never),
      "VALIDATION",
    );
    await performAction(ops, req.id, { type: "reassign", providerId: seed.providers.ravi, reason: "Imran unavailable" });
    const accepted = await performAction(ravi, req.id, { type: "accept_job", visitAt: futureVisit(1, 11) });
    expect(accepted.status).toBe("SCHEDULED");

    await performAction(ops, req.id, { type: "escalate", reason: "Water leaking into flat below" });
    const cancelled = await performAction(resident, req.id, { type: "cancel", reason: "Fixed it myself" });
    expect(cancelled.status).toBe("CANCELLED");
    // The provider's assignment ended with the cancellation, so the job is no longer visible to them.
    await expectAppError(performAction(ravi, req.id, { type: "start_work" }), "NOT_FOUND");

    // Search is case-insensitive on title and reference code.
    expect((await listRequests(ops, { status: "all", q: "FLUSH TANK" })).map((r) => r.id)).toContain(req.id);
    expect((await listRequests(ops, { status: "all", q: req.refCode.toLowerCase() })).map((r) => r.id)).toContain(req.id);
    // Queue filters: multi-status and closed views include the cancelled request; open view does not.
    expect((await listRequests(ops, { status: "CANCELLED,RESOLVED" })).map((r) => r.id)).toContain(req.id);
    expect((await listRequests(ops, { status: "open" })).map((r) => r.id)).not.toContain(req.id);
    expect((await listRequests(ops, { status: "closed", categoryId: seed.cats["Plumbing"], age: "24h" })).map((r) => r.id)).toContain(req.id);

    const d = await getRequestDetail(ops, req.id);
    expect(d.cancelReason).toBe("Fixed it myself");
    expect(d.priority).toBe("URGENT");
    expect(d.assignmentHistory.map((a) => a.status)).toEqual(["ENDED", "ENDED", "DECLINED"]);
    expect(d.assignmentHistory[1].endReason).toMatch(/Reassigned: Imran unavailable/);
  });

  it("rejects invalid transitions with a useful explanation", async () => {
    const resident = await as(DEMO_ACCOUNTS.resident3);
    const ops = await as(DEMO_ACCOUNTS.ops);
    const req = await createRequest(resident, {
      categoryId: seed.cats["Carpentry"],
      title: "Main door lock stiff",
      description: "Main door lock is very stiff to turn.",
      preferredDate: todayPlus(2),
      preferredWindow: "AFTERNOON",
    });
    await expectAppError(
      performAction(resident, req.id, { type: "confirm_resolution" }),
      "INVALID_TRANSITION",
      /only possible when the request is "Awaiting your confirmation"/,
    );
    await expectAppError(performAction(ops, req.id, { type: "start_work" }), "FORBIDDEN", /Only service providers/);
    await expectAppError(performAction(ops, req.id, { type: "bogus" }), "VALIDATION");
    await expectAppError(
      performAction(resident, req.id, { type: "comment", body: "secret", internal: true }),
      "FORBIDDEN",
      /internal notes/,
    );
    // Concurrency guard: the second of two identical transitions is rejected.
    await performAction(ops, req.id, { type: "triage", priority: "LOW", expectedResponseHours: 48, isChargeable: true });
    await expectAppError(
      performAction(ops, req.id, { type: "triage", priority: "LOW", expectedResponseHours: 48, isChargeable: true }),
      "INVALID_TRANSITION",
    );
  });

  it("validates request input and uploads", async () => {
    const resident = await as(DEMO_ACCOUNTS.resident);
    const base = {
      categoryId: seed.cats["Plumbing"],
      title: "Valid title",
      description: "A valid description here",
      preferredDate: todayPlus(1),
      preferredWindow: "MORNING",
    };
    await expectAppError(createRequest(resident, { ...base, title: "" }), "VALIDATION", /Title/);
    await expectAppError(createRequest(resident, { ...base, preferredDate: todayPlus(-2) }), "VALIDATION", /past/);
    await expectAppError(createRequest(resident, { ...base, preferredWindow: "MIDNIGHT" }), "VALIDATION");
    await expectAppError(createRequest(resident, { ...base, categoryId: seed.sagarPlumbingId }), "VALIDATION", /category/);
    await expectAppError(
      createRequest(resident, base, [{ name: "evil.png", type: "image/png", data: Buffer.from("<script>alert(1)</script>") }]),
      "VALIDATION",
      /not an allowed file type/,
    );
    await expectAppError(
      createRequest(resident, base, [{ name: "doc.pdf", type: "application/pdf", data: PDF }]),
      "VALIDATION",
      /not an allowed file type/,
    );
    const big = Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]);
    await expectAppError(createRequest(resident, base, [{ name: "big.png", type: "image/png", data: big }]), "VALIDATION", /larger than/);
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `p${i}.png`, type: "image/png", data: PNG }));
    await expectAppError(createRequest(resident, base, five), "VALIDATION", /at most 4/);
  });
});
