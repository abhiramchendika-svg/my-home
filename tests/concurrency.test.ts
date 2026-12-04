// Concurrent and duplicate submissions must never corrupt state or produce 500s.
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { DEMO_ACCOUNTS } from "@/server/seed/demo";
import { createRequest } from "@/server/services/requests";
import { performAction } from "@/server/services/workflow";
import { AppError } from "@/server/errors";
import { as, resetAndSeed, todayPlus } from "./helpers";

let seed: Awaited<ReturnType<typeof resetAndSeed>>;
beforeAll(async () => {
  seed = await resetAndSeed(false);
});

const input = (title: string) => ({
  categoryId: seed.cats["Plumbing"],
  title,
  description: "Concurrency test request",
  preferredDate: todayPlus(1),
  preferredWindow: "MORNING",
});

function settle<T>(ps: Promise<T>[]) {
  return Promise.allSettled(ps).then((rs) => ({
    ok: rs.filter((r) => r.status === "fulfilled").length,
    errors: rs.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason),
  }));
}

describe("concurrency", () => {
  it("only one of several simultaneous identical transitions wins; the rest get a clean 409", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const req = await createRequest(await as(DEMO_ACCOUNTS.resident), input("Race: triage"));
    const { ok, errors } = await settle(
      Array.from({ length: 5 }, () =>
        performAction(ops, req.id, { type: "triage", priority: "HIGH", expectedResponseHours: 8, isChargeable: true }),
      ),
    );
    expect(ok).toBe(1);
    expect(errors).toHaveLength(4);
    for (const e of errors) {
      expect(e).toBeInstanceOf(AppError);
      expect(["CONFLICT", "INVALID_TRANSITION"]).toContain((e as AppError).code);
    }
    expect(await prisma.auditEvent.count({ where: { requestId: req.id, action: "triage" } })).toBe(1);
  });

  it("simultaneous approve and decline of the same quote: exactly one applies", async () => {
    const ops = await as(DEMO_ACCOUNTS.ops);
    const resident = await as(DEMO_ACCOUNTS.resident);
    const req = await createRequest(resident, input("Race: quote"));
    await performAction(ops, req.id, { type: "triage", priority: "NORMAL", expectedResponseHours: 24, isChargeable: true });
    await performAction(ops, req.id, {
      type: "send_quote",
      items: [{ description: "Labour", quantity: 1, unitPricePaise: 50_000 }],
      taxRatePercent: 0,
      expectedTotalPaise: 50_000,
    });
    const q = await prisma.quote.findFirstOrThrow({ where: { requestId: req.id } });
    const { ok } = await settle([
      performAction(resident, req.id, { type: "approve_quote", quoteId: q.id }),
      performAction(resident, req.id, { type: "decline_quote", quoteId: q.id, reason: "Too costly" }),
    ]);
    expect(ok).toBe(1);
    const after = await prisma.quote.findUniqueOrThrow({ where: { id: q.id } });
    const status = (await prisma.serviceRequest.findUniqueOrThrow({ where: { id: req.id } })).status;
    expect(
      (after.status === "APPROVED" && status === "READY_TO_ASSIGN") || (after.status === "DECLINED" && status === "QUOTE_DECLINED"),
    ).toBe(true);
  });

  it("parallel writes across different requests all succeed (no 'database is locked')", async () => {
    const resident = await as(DEMO_ACCOUNTS.resident2);
    const { ok, errors } = await settle(Array.from({ length: 12 }, (_, i) => createRequest(resident, input(`Parallel ${i}`))));
    expect(errors.map((e) => String(e))).toEqual([]);
    expect(ok).toBe(12);
  });
});
