import { z } from "zod";
import { PRIORITIES, VERIFICATION_STATUSES, VISIT_WINDOWS, normalizeIndianMobile } from "@/lib/domain";
import { invalid } from "@/server/errors";

const text = (min: number, max: number, label: string) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be at most ${max} characters.`);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));
const localDateTime = z
  .string({ error: "Visit time is required." })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Visit time must be a valid date and time.");
const id = z.string().min(1).max(64);

export const createRequestSchema = z.object({
  categoryId: id,
  title: text(5, 120, "Title"),
  description: text(10, 2000, "Description"),
  preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Preferred date is required."),
  preferredWindow: z.enum(VISIT_WINDOWS, { error: "Choose a preferred visit window." }),
  accessNotes: optText(300),
});

const quoteItem = z.object({
  description: text(2, 200, "Item description"),
  quantity: z.number().int().min(1).max(999),
  unitPricePaise: z.number().int().min(0).max(10_00_000_00),
});

export const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("triage"),
    priority: z.enum(PRIORITIES),
    expectedResponseHours: z.number().int().min(1).max(720),
    isChargeable: z.boolean(),
    note: optText(1000),
  }),
  z.object({ type: z.literal("request_info"), question: text(5, 1000, "Question") }),
  z.object({ type: z.literal("provide_info"), answer: text(2, 2000, "Answer") }),
  z.object({
    type: z.literal("send_quote"),
    items: z.array(quoteItem).min(1, "Add at least one line item.").max(20),
    taxRatePercent: z.union([z.literal(0), z.literal(5), z.literal(12), z.literal(18), z.literal(28)]),
    expectedTotalPaise: z.number().int().min(0),
    notes: optText(1000),
  }),
  z.object({ type: z.literal("approve_quote"), quoteId: id, note: optText(500) }),
  z.object({ type: z.literal("decline_quote"), quoteId: id, reason: text(3, 500, "Reason") }),
  z.object({ type: z.literal("assign"), providerId: id, note: optText(500) }),
  z.object({ type: z.literal("reassign"), providerId: id, reason: text(3, 500, "Reason") }),
  z.object({ type: z.literal("schedule"), visitAt: localDateTime, note: optText(500) }),
  z.object({ type: z.literal("accept_job"), visitAt: localDateTime, note: optText(500) }),
  z.object({ type: z.literal("decline_job"), reason: text(3, 500, "Reason") }),
  z.object({ type: z.literal("propose_time"), visitAt: localDateTime, reason: text(3, 500, "Reason") }),
  z.object({ type: z.literal("start_work"), note: optText(500) }),
  z.object({
    type: z.literal("complete_work"),
    workSummary: text(10, 2000, "Work summary"),
    materialsUsed: optText(1000),
  }),
  z.object({
    type: z.literal("confirm_resolution"),
    rating: z.number().int().min(1).max(5).optional(),
    comment: optText(1000),
  }),
  z.object({ type: z.literal("reopen"), reason: text(5, 1000, "Reason") }),
  z.object({ type: z.literal("cancel"), reason: text(3, 500, "Reason") }),
  z.object({ type: z.literal("escalate"), reason: text(3, 500, "Reason") }),
  z.object({ type: z.literal("comment"), body: text(1, 2000, "Message"), internal: z.boolean().optional() }),
  z.object({ type: z.literal("feedback"), rating: z.number().int().min(1).max(5), comment: optText(1000) }),
]);
export type ActionInput = z.infer<typeof actionSchema>;

const phone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalizeIndianMobile(v);
    if (!n) ctx.addIssue({ code: "custom", message: "Enter a valid Indian mobile number, e.g. +91 98450 12345." });
    return n ?? "";
  });

export const unitSchema = z.object({
  tower: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9-]+$/, "Tower may contain letters, digits and '-'."),
  flatNumber: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9-]+$/, "Flat number may contain letters, digits and '-'."),
  floor: z.number().int().min(-3).max(120).optional(),
});

export const memberSchema = z.object({
  name: text(2, 80, "Name"),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  phone: phone.optional(),
  role: z.enum(["RESIDENT", "OPS_MANAGER", "PROVIDER", "ADMIN"]),
  unitId: id.optional(),
  providerId: id.optional(),
});

export const categorySchema = z.object({
  name: text(2, 60, "Name"),
  description: optText(300),
  defaultResponseHours: z.number().int().min(1).max(720),
});

export const providerSchema = z.object({
  name: text(2, 100, "Business name"),
  contactName: text(2, 80, "Contact name"),
  phone,
  categoryIds: z.array(id).max(20).default([]),
});

export const verificationSchema = z.object({
  status: z.enum(VERIFICATION_STATUSES),
  note: text(3, 500, "Verification note"),
});

export const settingsSchema = z.object({
  privacyNoticeUrl: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => !v || /^https:\/\//.test(v), "Privacy notice link must start with https://"),
  consentText: optText(2000),
  dataRetentionDays: z.number().int().min(30).max(3650),
  shareResidentPhoneWithProvider: z.boolean(),
});

/** Parse with zod and convert failures into a VALIDATION AppError with field messages. */
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields = r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
    throw invalid(fields[0]?.message ?? "Invalid input.", { fields });
  }
  return r.data;
}
