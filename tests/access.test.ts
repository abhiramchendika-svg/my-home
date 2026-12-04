import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { DEMO_ACCOUNTS } from "@/server/seed/demo";
import { authenticate, actorFromToken } from "@/server/auth/session";
import { createRequest, getRequestDetail, listRequests, queueSummary } from "@/server/services/requests";
import { performAction } from "@/server/services/workflow";
import { addAttachments, readAttachment } from "@/server/services/attachments";
import { listNotifications, markRead } from "@/server/services/notifications";
import { createMember, createUnit, listMembers, updateProviderVerification, updateSettings } from "@/server/services/admin";
import { PNG, as, expectAppError, futureVisit, resetAndSeed, todayPlus } from "./helpers";

let seed: Awaited<ReturnType<typeof resetAndSeed>>;
let ananyaReqId: string;
let photoId: string;
let meeraReqId: string;

beforeAll(async () => {
  seed = await resetAndSeed(false);
  const ananya = await as(DEMO_ACCOUNTS.resident);
  const ops = await as(DEMO_ACCOUNTS.ops);
  const r = await createRequest(
    ananya,
    {
      categoryId: seed.cats["Electrical"],
      title: "Socket sparking",
      description: "Living room socket sparks when plugging in.",
      preferredDate: todayPlus(1),
      preferredWindow: "MORNING",
    },
    [{ name: "socket.png", type: "image/png", data: PNG }],
  );
  ananyaReqId = r.id;
  photoId = (await prisma.attachment.findFirstOrThrow({ where: { requestId: r.id } })).id;
  await performAction(ops, r.id, { type: "triage", priority: "HIGH", expectedResponseHours: 6, isChargeable: false });
  await performAction(ops, r.id, { type: "assign", providerId: seed.providers.ravi });

  const meera = await as(DEMO_ACCOUNTS.otherResident);
  const m = await createRequest(meera, {
    categoryId: seed.sagarPlumbingId,
    title: "Tap leaking in Hyderabad flat",
    description: "Kitchen tap leaking steadily.",
    preferredDate: todayPlus(1),
    preferredWindow: "MORNING",
  });
  meeraReqId = m.id;
});

describe("resident isolation (unit boundary)", () => {
  it("a resident cannot read, list or act on another unit's request", async () => {
    const rohan = await as(DEMO_ACCOUNTS.resident2);
    await expectAppError(getRequestDetail(rohan, ananyaReqId), "NOT_FOUND");
    await expectAppError(performAction(rohan, ananyaReqId, { type: "cancel", reason: "not mine" }), "NOT_FOUND");
    await expectAppError(performAction(rohan, ananyaReqId, { type: "comment", body: "hi" }), "NOT_FOUND");
    await expectAppError(readAttachment(rohan, photoId), "NOT_FOUND");
    await expectAppError(addAttachments(rohan, ananyaReqId, [{ name: "x.png", type: "image/png", data: PNG }]), "NOT_FOUND");
    expect((await listRequests(rohan)).map((r) => r.id)).not.toContain(ananyaReqId);
  });

  it("a resident cannot create a request for another unit by injecting unitId", async () => {
    const rohan = await as(DEMO_ACCOUNTS.resident2);
    const r = await createRequest(rohan, {
      categoryId: seed.cats["Plumbing"],
      title: "Injected unit attempt",
      description: "Trying to file against another flat",
      preferredDate: todayPlus(1),
      preferredWindow: "MORNING",
      unitId: seed.units["A-1203"],
      communityId: seed.sagarId,
    });
    expect(r.unitId).toBe(rohan.unitId);
    expect(r.communityId).toBe(rohan.communityId);
  });

  it("a resident cannot perform operations or provider actions on their own request", async () => {
    const ananya = await as(DEMO_ACCOUNTS.resident);
    await expectAppError(performAction(ananya, ananyaReqId, { type: "accept_job", visitAt: futureVisit() }), "FORBIDDEN");
    await expectAppError(performAction(ananya, ananyaReqId, { type: "escalate", reason: "please" }), "FORBIDDEN");
    await expectAppError(queueSummary(ananya), "FORBIDDEN");
  });
});

describe("provider isolation (assignment boundary)", () => {
  it("an unassigned provider cannot see or act on the job", async () => {
    const suresh = await as(DEMO_ACCOUNTS.providerPlumbing);
    await expectAppError(getRequestDetail(suresh, ananyaReqId), "NOT_FOUND");
    await expectAppError(performAction(suresh, ananyaReqId, { type: "accept_job", visitAt: futureVisit() }), "NOT_FOUND");
    await expectAppError(readAttachment(suresh, photoId), "NOT_FOUND");
    expect(await listRequests(suresh)).toHaveLength(0);
  });

  it("the assigned provider sees the job without resident contact details or internal notes", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    await performAction(ops, ananyaReqId, { type: "comment", body: "Resident is a VIP, be careful", internal: true });
    const ravi = await as(DEMO_ACCOUNTS.providerElectric);
    const d = await getRequestDetail(ravi, ananyaReqId);
    expect(d.resident.phone).toBeNull();
    expect(d.resident.name).toBe("Ananya"); // first name only
    expect(d.comments.some((c) => c.internal)).toBe(false);
    expect(d.events.some((e) => e.summary.includes("VIP"))).toBe(false);
    expect(d.actions).toEqual(expect.arrayContaining(["accept_job", "decline_job"]));
    expect((await readAttachment(ravi, photoId)).mimeType).toBe("image/png");

    // Residents also never see internal notes; ops see the provider's phone, the resident does not.
    const ananya = await as(DEMO_ACCOUNTS.resident);
    const rd = await getRequestDetail(ananya, ananyaReqId);
    expect(rd.comments.some((c) => c.internal)).toBe(false);
    expect(rd.currentAssignment?.provider.phone).toBeNull();
    const od = await getRequestDetail(ops, ananyaReqId);
    expect(od.currentAssignment?.provider.phone).toMatch(/^\+91/);
    expect(od.resident.phone).toMatch(/^\+91/);
  });

  it("resident phone is shared with the provider only when the admin enables it and the job is accepted", async () => {
    const admin = await as(DEMO_ACCOUNTS.admin);
    const ravi = await as(DEMO_ACCOUNTS.providerElectric);
    await updateSettings(admin, { dataRetentionDays: 365, shareResidentPhoneWithProvider: true });
    expect((await getRequestDetail(ravi, ananyaReqId)).resident.phone).toBeNull(); // still only OFFERED
    await performAction(ravi, ananyaReqId, { type: "accept_job", visitAt: futureVisit(1, 12) });
    expect((await getRequestDetail(ravi, ananyaReqId)).resident.phone).toMatch(/^\+91/);
    await updateSettings(admin, { dataRetentionDays: 365, shareResidentPhoneWithProvider: false });
    expect((await getRequestDetail(ravi, ananyaReqId)).resident.phone).toBeNull();
  });

  it("another provider cannot act on a job by guessing its id even after it is accepted", async () => {
    const imran = await as(DEMO_ACCOUNTS.providerCarpentry);
    await expectAppError(performAction(imran, ananyaReqId, { type: "start_work" }), "NOT_FOUND");
    await expectAppError(
      addAttachments(imran, ananyaReqId, [{ name: "x.png", type: "image/png", data: PNG }]),
      "NOT_FOUND",
    );
  });
});

describe("community isolation", () => {
  it("ops in one community cannot see or act on another community's requests", async () => {
    const farhan = await as(DEMO_ACCOUNTS.otherOps); // Sagar Vihar ops
    await expectAppError(getRequestDetail(farhan, ananyaReqId), "NOT_FOUND");
    await expectAppError(performAction(farhan, ananyaReqId, { type: "cancel", reason: "cross-community" }), "NOT_FOUND");
    expect((await listRequests(farhan)).map((r) => r.id)).toEqual([meeraReqId]);

    const kavitha = await as(DEMO_ACCOUNTS.ops);
    await expectAppError(getRequestDetail(kavitha, meeraReqId), "NOT_FOUND");
    expect((await listRequests(kavitha, { status: "all" })).map((r) => r.id)).not.toContain(meeraReqId);
  });

  it("ops cannot assign a provider from another community", async () => {
    const farhan = await as(DEMO_ACCOUNTS.otherOps);
    await performAction(farhan, meeraReqId, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: false });
    await expectAppError(performAction(farhan, meeraReqId, { type: "assign", providerId: seed.providers.ravi }), "NOT_FOUND", /Provider/);
  });

  it("admins only manage their own community", async () => {
    const admin = await as(DEMO_ACCOUNTS.admin);
    const otherProvider = await prisma.provider.findFirstOrThrow({ where: { communityId: seed.sagarId } });
    await expectAppError(updateProviderVerification(admin, otherProvider.id, { status: "VERIFIED", note: "sneaky" }), "NOT_FOUND");
    const sagarUnit = await prisma.unit.findFirstOrThrow({ where: { communityId: seed.sagarId } });
    await expectAppError(
      createMember(admin, {
        name: "Cross Resident",
        email: "cross@demo.myhome.test",
        role: "RESIDENT",
        unitId: sagarUnit.id,
        temporaryPassword: "longenough",
      }),
      "VALIDATION",
      /flat/,
    );
    const members = await listMembers(admin);
    expect(members.every((m) => m.communityId === seed.neelgiriId)).toBe(true);
  });

  it("non-admins cannot use admin services", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const ananya = await as(DEMO_ACCOUNTS.resident);
    await expectAppError(createUnit(ops, { tower: "Z", flatNumber: "1" }), "FORBIDDEN");
    await expectAppError(createUnit(ananya, { tower: "Z", flatNumber: "1" }), "FORBIDDEN");
  });

  it("admins have read-only access to requests: no workflow actions", async () => {
    const admin = await as(DEMO_ACCOUNTS.admin);
    const d = await getRequestDetail(admin, ananyaReqId);
    expect(d.actions).toEqual([]);
    await expectAppError(performAction(admin, ananyaReqId, { type: "cancel", reason: "admin cancel" }), "FORBIDDEN");
  });
});

describe("notifications and sessions", () => {
  it("users only see and mark their own notifications", async () => {
    const ananya = await as(DEMO_ACCOUNTS.resident);
    const kavitha = await as(DEMO_ACCOUNTS.ops);
    const opsNotes = await listNotifications(kavitha);
    expect(opsNotes.length).toBeGreaterThan(0);
    expect(await markRead(ananya, opsNotes.map((n) => n.id))).toBe(0);
    expect((await listNotifications(kavitha)).filter((n) => !n.readAt).length).toBe(opsNotes.filter((n) => !n.readAt).length);
    expect((await listNotifications(ananya)).every((n) => n.userId === ananya.userId)).toBe(true);
  });

  it("authenticates with hashed passwords and rejects bad credentials or inactive members", async () => {
    await expectAppError(authenticate(DEMO_ACCOUNTS.resident, "wrong-password"), "UNAUTHENTICATED");
    await expectAppError(authenticate("nobody@demo.myhome.test", "demo1234"), "UNAUTHENTICATED");
    const { token, actor } = await authenticate(DEMO_ACCOUNTS.resident, "demo1234");
    expect(actor.role).toBe("RESIDENT");
    expect((await actorFromToken(token))?.userId).toBe(actor.userId);
    expect(await actorFromToken("forged-token")).toBeNull();
    const stored = await prisma.user.findUniqueOrThrow({ where: { email: DEMO_ACCOUNTS.resident } });
    expect(stored.passwordHash).toMatch(/^scrypt\$/);
    expect(stored.passwordHash).not.toContain("demo1234");
  });
});
