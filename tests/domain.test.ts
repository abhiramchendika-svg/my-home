import { describe, expect, it } from "vitest";
import { actionsFor, assertTransition, nextStep } from "@/server/domain/workflow";
import { computeQuote } from "@/server/domain/quote";
import { AppError } from "@/server/errors";
import { normalizeIndianMobile } from "@/lib/domain";
import { parseISTLocal, toISTLocalInput } from "@/lib/format";
import { sniffType } from "@/server/services/attachments";
import { PDF, PNG } from "./helpers";

describe("workflow state machine", () => {
  it("rejects invalid jumps with an explanation", () => {
    try {
      assertTransition("approve_quote", "RESIDENT", "SUBMITTED");
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe("INVALID_TRANSITION");
      expect((e as AppError).message).toMatch(/Cannot approve the quote while the request is "Submitted"/);
      expect((e as AppError).message).toMatch(/Quote sent/);
    }
  });

  it("rejects actions by the wrong role as FORBIDDEN", () => {
    expect(() => assertTransition("send_quote", "RESIDENT", "TRIAGED")).toThrow(/Only operations managers/);
    expect(() => assertTransition("accept_job", "OPS_MANAGER", "ASSIGNED")).toThrow(AppError);
    expect(() => assertTransition("triage", "ADMIN", "SUBMITTED")).toThrow(AppError);
  });

  it("does not allow work to start before scheduling, or completion before start", () => {
    expect(() => assertTransition("start_work", "PROVIDER", "ASSIGNED")).toThrow(/Cannot start work/);
    expect(() => assertTransition("complete_work", "PROVIDER", "SCHEDULED")).toThrow(/Cannot submit completion/);
    expect(() => assertTransition("confirm_resolution", "RESIDENT", "IN_PROGRESS")).toThrow(AppError);
  });

  it("residents cannot cancel once work is in progress; ops can", () => {
    expect(() => assertTransition("cancel", "RESIDENT", "IN_PROGRESS")).toThrow(AppError);
    expect(() => assertTransition("cancel", "OPS_MANAGER", "IN_PROGRESS")).not.toThrow();
    expect(() => assertTransition("cancel", "OPS_MANAGER", "RESOLVED")).toThrow(AppError);
  });

  it("lists available actions per role and status", () => {
    expect(actionsFor("RESIDENT", "QUOTED")).toEqual(expect.arrayContaining(["approve_quote", "decline_quote", "cancel"]));
    expect(actionsFor("PROVIDER", "ASSIGNED")).toEqual(expect.arrayContaining(["accept_job", "decline_job"]));
    expect(actionsFor("ADMIN", "SUBMITTED")).toEqual([]);
    expect(actionsFor("RESIDENT", "CANCELLED")).toEqual(["comment"]);
  });

  it("names the responsible party for the next step", () => {
    expect(nextStep("QUOTED", { residentName: "Ananya" })).toMatchObject({ responsible: "RESIDENT", responsibleName: "Ananya" });
    expect(nextStep("ASSIGNED", { residentName: "A", providerName: "Ravi Electricals" })).toMatchObject({
      responsible: "PROVIDER",
      responsibleName: "Ravi Electricals",
    });
    expect(nextStep("CANCELLED", { residentName: "A" }).responsible).toBeNull();
  });
});

describe("quote arithmetic", () => {
  it("computes paise totals with GST", () => {
    const q = computeQuote(
      [
        { description: "Capacitor", quantity: 2, unitPricePaise: 18_050 },
        { description: "Labour", quantity: 1, unitPricePaise: 35_000 },
      ],
      1800,
    );
    expect(q.subtotalPaise).toBe(71_100);
    expect(q.taxPaise).toBe(12_798);
    expect(q.totalPaise).toBe(83_898);
  });

  it("validates lines", () => {
    expect(() => computeQuote([], 1800)).toThrow(/at least one line/);
    expect(() => computeQuote([{ description: "x", quantity: 0, unitPricePaise: 100 }], 0)).toThrow(/quantity/);
    expect(() => computeQuote([{ description: "x", quantity: 1, unitPricePaise: -1 }], 0)).toThrow(/unit price/);
    expect(() => computeQuote([{ description: "x", quantity: 1, unitPricePaise: 0 }], 0)).toThrow(/greater than ₹0/);
    expect(() => computeQuote([{ description: "x", quantity: 1, unitPricePaise: 100 }], 5000)).toThrow(/Tax rate/);
  });
});

describe("India-specific helpers", () => {
  it("normalises Indian mobile numbers", () => {
    expect(normalizeIndianMobile("98450 12345")).toBe("+919845012345");
    expect(normalizeIndianMobile("+91-98450-12345")).toBe("+919845012345");
    expect(normalizeIndianMobile("09845012345")).toBe("+919845012345");
    expect(normalizeIndianMobile("12345 67890")).toBeNull();
  });

  it("parses datetime-local input as IST", () => {
    const d = parseISTLocal("2026-12-05T10:30")!;
    expect(d.toISOString()).toBe("2026-12-05T05:00:00.000Z");
    expect(toISTLocalInput(d)).toBe("2026-12-05T10:30");
    expect(parseISTLocal("not a date")).toBeNull();
  });

  it("sniffs file types from content, not extension", () => {
    expect(sniffType(PNG)).toBe("image/png");
    expect(sniffType(PDF)).toBe("application/pdf");
    expect(sniffType(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
  });
});
