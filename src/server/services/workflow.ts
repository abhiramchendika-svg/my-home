// Workflow commands on a service request. All state changes go through
// performAction(), which (1) checks the actor can see the request, (2) checks
// the role/status transition, (3) applies context rules (assignee, quote
// approval), and (4) records an audit event + notifications atomically.
import type { ServiceRequest } from "@prisma/client";
import type { Tx } from "@/server/db";
import type { Actor } from "@/server/auth/session";
import { ACTIVE_ASSIGNMENT, loadRequestForActor } from "@/server/access";
import { assertTransition, TARGET_STATUS } from "@/server/domain/workflow";
import { computeQuote } from "@/server/domain/quote";
import { AppError, forbidden, invalid, notFound } from "@/server/errors";
import { actionSchema, parse, type ActionInput } from "@/server/validation";
import { PRIORITY_LABELS, STATUS_LABELS, type RequestStatus } from "@/lib/domain";
import { formatDateTimeIST, formatINR, parseISTLocal } from "@/lib/format";
import { notify, recordEvent, type Audience } from "./events";
import { runIdempotent } from "./idempotency";
import { afterCommit } from "./channels";

interface Ctx<T extends ActionInput["type"]> {
  tx: Tx;
  actor: Actor;
  req: ServiceRequest;
  input: Extract<ActionInput, { type: T }>;
}

interface BaseCtx {
  tx: Tx;
  actor: Actor;
  req: ServiceRequest;
  input: { type: ActionInput["type"] };
}

interface Effect {
  to?: RequestStatus;
  update?: Partial<Omit<ServiceRequest, "id" | "status">>;
  summary: string;
  data?: Record<string, unknown>;
  audience: Audience[];
  extraProviderIds?: string[];
  title: string;
  body?: string;
  /** Separate wording for providers (e.g. "New job offered"), sent in addition to the main notice. */
  providerNotice?: { providerIds: string[]; title: string; body: string };
}

async function apply(ctx: BaseCtx, effect: Effect) {
  const { tx, actor, req, input } = ctx;
  const from = req.status as RequestStatus;
  const to = effect.to ?? from;
  // Optimistic concurrency: the update only succeeds if status is unchanged since we read it.
  const res = await tx.serviceRequest.updateMany({
    where: { id: req.id, status: from },
    data: { ...(effect.update ?? {}), status: to },
  });
  if (res.count !== 1) {
    throw new AppError("CONFLICT", "This request was updated by someone else. Refresh and try again.");
  }
  const ev = await recordEvent(tx, {
    actor,
    entityType: "REQUEST",
    entityId: req.id,
    requestId: req.id,
    action: input.type,
    fromStatus: from,
    toStatus: to,
    summary: effect.summary,
    data: effect.data,
  });
  await notify(tx, {
    request: req,
    eventId: ev.id,
    actorUserId: actor.userId,
    audience: effect.audience,
    extraProviderIds: effect.extraProviderIds,
    title: effect.title,
    body: effect.body ?? effect.summary,
  });
  if (effect.providerNotice) {
    await notify(tx, {
      request: req,
      eventId: ev.id,
      actorUserId: actor.userId,
      audience: [],
      extraProviderIds: effect.providerNotice.providerIds,
      title: effect.providerNotice.title,
      body: effect.providerNotice.body,
    });
  }
  return { status: to, eventId: ev.id };
}

async function activeAssignment(tx: Tx, requestId: string) {
  return tx.assignment.findFirst({
    where: { requestId, status: { in: ACTIVE_ASSIGNMENT } },
    include: { provider: true },
  });
}

async function requireOwnAssignment(ctx: BaseCtx) {
  const a = await activeAssignment(ctx.tx, ctx.req.id);
  if (!a || a.providerId !== ctx.actor.providerId) throw forbidden("This job is not assigned to you.");
  // A provider that has been deactivated, suspended or rejected may not take further action on jobs.
  if (!a.provider.active || a.provider.verificationStatus === "SUSPENDED" || a.provider.verificationStatus === "REJECTED") {
    throw forbidden("Your provider account is not currently allowed to take jobs. Contact the operations desk.");
  }
  return a;
}

function futureVisit(value: string): Date {
  const d = parseISTLocal(value);
  if (!d) throw invalid("Visit time must be a valid date and time.");
  if (d.getTime() < Date.now() - 5 * 60_000) throw invalid("Visit time must be in the future.");
  if (d.getTime() > Date.now() + 90 * 86_400_000) throw invalid("Visit time must be within the next 90 days.");
  return d;
}

async function loadAssignableProvider(tx: Tx, actor: Actor, providerId: string) {
  const p = await tx.provider.findFirst({ where: { id: providerId, communityId: actor.communityId } });
  if (!p) throw notFound("Provider");
  if (!p.active) throw invalid(`${p.name} is inactive and cannot be assigned.`);
  if (p.verificationStatus === "SUSPENDED" || p.verificationStatus === "REJECTED") {
    throw invalid(`${p.name} cannot be assigned: verification status is ${p.verificationStatus.toLowerCase()}.`);
  }
  return p;
}

async function requireApprovedQuoteIfChargeable(tx: Tx, req: ServiceRequest) {
  if (!req.isChargeable) return;
  const approved = await tx.quote.findFirst({ where: { requestId: req.id, status: "APPROVED" } });
  if (!approved) {
    throw new AppError(
      "INVALID_TRANSITION",
      "This is a paid job: the resident must approve a quote before a provider is assigned or work starts.",
    );
  }
}

type Handler = (ctx: Ctx<never>) => Promise<{ status: RequestStatus; eventId: string }>;

const handlers: { [K in ActionInput["type"]]: (ctx: Ctx<K>) => Promise<{ status: RequestStatus; eventId: string }> } = {
  async triage(ctx) {
    const { priority, expectedResponseHours, isChargeable, note } = ctx.input;
    const expectedResponseBy = new Date(Date.now() + expectedResponseHours * 3_600_000);
    const to: RequestStatus = isChargeable ? "TRIAGED" : "READY_TO_ASSIGN";
    return apply(ctx, {
      to,
      update: { priority, expectedResponseBy, isChargeable, infoRequest: null },
      summary: `Reviewed: priority ${PRIORITY_LABELS[priority]}, ${isChargeable ? "paid job (quote required)" : "no-charge job"}, expected response by ${formatDateTimeIST(expectedResponseBy)}`,
      data: { priority, expectedResponseBy: expectedResponseBy.toISOString(), isChargeable, note },
      audience: ["resident"],
      title: "Request reviewed",
      body: `Priority ${PRIORITY_LABELS[priority]}. Expected response by ${formatDateTimeIST(expectedResponseBy)}.${note ? ` Note: ${note}` : ""}`,
    });
  },

  async request_info(ctx) {
    return apply(ctx, {
      to: "NEEDS_INFO",
      update: { infoRequest: ctx.input.question },
      summary: `Asked for more information: "${ctx.input.question}"`,
      data: { question: ctx.input.question },
      audience: ["resident"],
      title: "More information needed",
      body: ctx.input.question,
    });
  },

  async provide_info(ctx) {
    await ctx.tx.comment.create({
      data: { requestId: ctx.req.id, authorId: ctx.actor.userId, body: ctx.input.answer, internal: false },
    });
    return apply(ctx, {
      to: "SUBMITTED",
      update: { infoRequest: null },
      summary: `Provided requested information: "${ctx.input.answer}"`,
      data: { question: ctx.req.infoRequest, answer: ctx.input.answer },
      audience: ["ops"],
      title: "Resident replied",
      body: ctx.input.answer,
    });
  },

  async send_quote(ctx) {
    const { items, taxRatePercent, expectedTotalPaise, notes } = ctx.input;
    const totals = computeQuote(items, taxRatePercent * 100);
    if (totals.totalPaise !== expectedTotalPaise) {
      throw invalid(
        `Quote total mismatch: items add up to ${formatINR(totals.totalPaise)} but ${formatINR(expectedTotalPaise)} was submitted. Recheck the line items.`,
      );
    }
    const last = await ctx.tx.quote.findFirst({ where: { requestId: ctx.req.id }, orderBy: { version: "desc" } });
    await ctx.tx.quote.updateMany({ where: { requestId: ctx.req.id, status: "SENT" }, data: { status: "SUPERSEDED" } });
    const version = (last?.version ?? 0) + 1;
    const quote = await ctx.tx.quote.create({
      data: {
        requestId: ctx.req.id,
        version,
        status: "SENT",
        subtotalPaise: totals.subtotalPaise,
        taxRateBps: taxRatePercent * 100,
        taxPaise: totals.taxPaise,
        totalPaise: totals.totalPaise,
        notes,
        createdById: ctx.actor.userId,
        items: { create: totals.items.map((it, i) => ({ ...it, position: i + 1 })) },
      },
    });
    return apply(ctx, {
      to: "QUOTED",
      // A new quote on a reopened request makes the follow-up work paid.
      update: { isChargeable: true },
      summary: `Sent quote v${version}: ${formatINR(totals.totalPaise)} (${items.length} item${items.length > 1 ? "s" : ""}, GST ${taxRatePercent}%)`,
      data: { quoteId: quote.id, version, totalPaise: totals.totalPaise },
      audience: ["resident"],
      title: "Quote ready for approval",
      body: `Quote of ${formatINR(totals.totalPaise)} is waiting for your approval.`,
    });
  },

  async approve_quote(ctx) {
    const q = await ctx.tx.quote.findFirst({ where: { id: ctx.input.quoteId, requestId: ctx.req.id } });
    if (!q) throw notFound("Quote");
    if (q.status !== "SENT") throw new AppError("INVALID_TRANSITION", `This quote is ${q.status.toLowerCase()} and can no longer be approved.`);
    await ctx.tx.quote.update({
      where: { id: q.id },
      data: { status: "APPROVED", respondedAt: new Date(), responseNote: ctx.input.note },
    });
    return apply(ctx, {
      to: "READY_TO_ASSIGN",
      summary: `Approved quote v${q.version} (${formatINR(q.totalPaise)})`,
      data: { quoteId: q.id, totalPaise: q.totalPaise, note: ctx.input.note },
      audience: ["ops"],
      title: "Quote approved",
      body: `Resident approved ${formatINR(q.totalPaise)}. Assign a provider.`,
    });
  },

  async decline_quote(ctx) {
    const q = await ctx.tx.quote.findFirst({ where: { id: ctx.input.quoteId, requestId: ctx.req.id } });
    if (!q) throw notFound("Quote");
    if (q.status !== "SENT") throw new AppError("INVALID_TRANSITION", `This quote is ${q.status.toLowerCase()} and can no longer be declined.`);
    await ctx.tx.quote.update({
      where: { id: q.id },
      data: { status: "DECLINED", respondedAt: new Date(), responseNote: ctx.input.reason },
    });
    return apply(ctx, {
      to: "QUOTE_DECLINED",
      summary: `Declined quote v${q.version}: "${ctx.input.reason}"`,
      data: { quoteId: q.id, reason: ctx.input.reason },
      audience: ["ops"],
      title: "Quote declined",
      body: ctx.input.reason,
    });
  },

  async assign(ctx) {
    await requireApprovedQuoteIfChargeable(ctx.tx, ctx.req);
    const p = await loadAssignableProvider(ctx.tx, ctx.actor, ctx.input.providerId);
    await ctx.tx.assignment.create({
      data: { requestId: ctx.req.id, providerId: p.id, assignedById: ctx.actor.userId, status: "OFFERED" },
    });
    return apply(ctx, {
      to: "ASSIGNED",
      summary: `Assigned to ${p.name}${ctx.input.note ? ` – ${ctx.input.note}` : ""}`,
      data: { providerId: p.id, providerName: p.name, note: ctx.input.note },
      audience: ["resident"],
      title: "Provider assigned",
      body: `${p.name} has been assigned and needs to confirm a visit time.`,
      providerNotice: {
        providerIds: [p.id],
        title: "New job offered",
        body: `Please accept or decline and confirm a visit time.${ctx.input.note ? ` Note: ${ctx.input.note}` : ""}`,
      },
    });
  },

  async reassign(ctx) {
    await requireApprovedQuoteIfChargeable(ctx.tx, ctx.req);
    const current = await activeAssignment(ctx.tx, ctx.req.id);
    const p = await loadAssignableProvider(ctx.tx, ctx.actor, ctx.input.providerId);
    if (current?.providerId === p.id) throw invalid(`${p.name} is already assigned to this request.`);
    if (current) {
      await ctx.tx.assignment.update({
        where: { id: current.id },
        data: { status: "ENDED", endReason: `Reassigned: ${ctx.input.reason}` },
      });
    }
    await ctx.tx.assignment.create({
      data: { requestId: ctx.req.id, providerId: p.id, assignedById: ctx.actor.userId, status: "OFFERED" },
    });
    return apply(ctx, {
      to: "ASSIGNED",
      summary: `Reassigned from ${current?.provider.name ?? "—"} to ${p.name}: "${ctx.input.reason}"`,
      data: { fromProviderId: current?.providerId, toProviderId: p.id, reason: ctx.input.reason },
      audience: ["resident"],
      extraProviderIds: current ? [current.providerId] : [],
      title: "Provider changed",
      body: `Now assigned to ${p.name}. Reason: ${ctx.input.reason}`,
      providerNotice: {
        providerIds: [p.id],
        title: "New job offered",
        body: "This job has been reassigned to you. Please accept or decline and confirm a visit time.",
      },
    });
  },

  async schedule(ctx) {
    const a = await activeAssignment(ctx.tx, ctx.req.id);
    if (!a) throw new AppError("INVALID_TRANSITION", "There is no active assignment to schedule.");
    const visitAt = futureVisit(ctx.input.visitAt);
    const confirmed = a.status === "ACCEPTED";
    await ctx.tx.assignment.update({
      where: { id: a.id },
      data: confirmed ? { scheduledVisitAt: visitAt } : { proposedVisitAt: visitAt },
    });
    return apply(ctx, {
      summary: confirmed
        ? `Rescheduled visit to ${formatDateTimeIST(visitAt)}`
        : `Suggested visit time ${formatDateTimeIST(visitAt)} to ${a.provider.name}`,
      data: { visitAt: visitAt.toISOString(), note: ctx.input.note },
      audience: confirmed ? ["resident", "provider"] : ["provider"],
      title: confirmed ? "Visit rescheduled" : "Visit time suggested",
      body: `${formatDateTimeIST(visitAt)}${ctx.input.note ? ` – ${ctx.input.note}` : ""}`,
    });
  },

  async accept_job(ctx) {
    const a = await requireOwnAssignment(ctx);
    const visitAt = futureVisit(ctx.input.visitAt);
    await ctx.tx.assignment.update({ where: { id: a.id }, data: { status: "ACCEPTED", scheduledVisitAt: visitAt } });
    return apply(ctx, {
      to: "SCHEDULED",
      summary: `${a.provider.name} accepted the job; visit scheduled for ${formatDateTimeIST(visitAt)}`,
      data: { visitAt: visitAt.toISOString(), note: ctx.input.note },
      audience: ["resident", "ops"],
      title: "Visit scheduled",
      body: `${a.provider.name} will visit on ${formatDateTimeIST(visitAt)}.`,
    });
  },

  async decline_job(ctx) {
    const a = await requireOwnAssignment(ctx);
    await ctx.tx.assignment.update({ where: { id: a.id }, data: { status: "DECLINED", declineReason: ctx.input.reason } });
    return apply(ctx, {
      to: "READY_TO_ASSIGN",
      summary: `${a.provider.name} declined the job: "${ctx.input.reason}"`,
      data: { reason: ctx.input.reason },
      audience: ["ops"],
      title: "Provider declined",
      body: `${a.provider.name} declined: ${ctx.input.reason}. Assign another provider.`,
    });
  },

  async propose_time(ctx) {
    const a = await requireOwnAssignment(ctx);
    const visitAt = futureVisit(ctx.input.visitAt);
    const previous = a.scheduledVisitAt;
    await ctx.tx.assignment.update({ where: { id: a.id }, data: { scheduledVisitAt: visitAt } });
    return apply(ctx, {
      summary: `Visit moved from ${formatDateTimeIST(previous)} to ${formatDateTimeIST(visitAt)}: "${ctx.input.reason}"`,
      data: { from: previous?.toISOString(), to: visitAt.toISOString(), reason: ctx.input.reason },
      audience: ["resident", "ops"],
      title: "Visit time changed",
      body: `New visit time ${formatDateTimeIST(visitAt)}. Reason: ${ctx.input.reason}`,
    });
  },

  async start_work(ctx) {
    const a = await requireOwnAssignment(ctx);
    await requireApprovedQuoteIfChargeable(ctx.tx, ctx.req);
    await ctx.tx.assignment.update({ where: { id: a.id }, data: { startedAt: new Date() } });
    return apply(ctx, {
      to: "IN_PROGRESS",
      summary: `${a.provider.name} started work${ctx.input.note ? `: ${ctx.input.note}` : ""}`,
      data: { note: ctx.input.note },
      audience: ["resident", "ops"],
      title: "Work started",
      body: `${a.provider.name} has started work.`,
    });
  },

  async complete_work(ctx) {
    const a = await requireOwnAssignment(ctx);
    await ctx.tx.assignment.update({
      where: { id: a.id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        workSummary: ctx.input.workSummary,
        materialsUsed: ctx.input.materialsUsed,
      },
    });
    const evidence = await ctx.tx.attachment.count({
      where: { requestId: ctx.req.id, kind: "COMPLETION_EVIDENCE", createdAt: { gte: a.startedAt ?? a.createdAt } },
    });
    return apply(ctx, {
      to: "WORK_COMPLETED",
      summary: `${a.provider.name} marked work complete: "${ctx.input.workSummary}"`,
      data: { workSummary: ctx.input.workSummary, materialsUsed: ctx.input.materialsUsed, evidenceFiles: evidence },
      audience: ["resident", "ops"],
      title: "Work completed – please confirm",
      body: `${a.provider.name} reports the work is done. Please confirm or reopen.`,
    });
  },

  async confirm_resolution(ctx) {
    const { rating, comment } = ctx.input;
    if (rating) {
      await ctx.tx.feedback.create({ data: { requestId: ctx.req.id, userId: ctx.actor.userId, rating, comment } });
    }
    return apply(ctx, {
      to: "RESOLVED",
      update: { resolvedAt: new Date() },
      summary: `Confirmed resolved${rating ? ` and rated ${rating}/5` : ""}`,
      data: { rating, comment },
      audience: ["ops", "provider"],
      extraProviderIds: await lastProviderIds(ctx.tx, ctx.req.id),
      title: "Resolved by resident",
      body: rating ? `Rated ${rating}/5${comment ? `: ${comment}` : ""}` : "Resident confirmed the fix.",
    });
  },

  async reopen(ctx) {
    return apply(ctx, {
      to: "REOPENED",
      update: { reopenCount: ctx.req.reopenCount + 1 },
      summary: `Reopened: "${ctx.input.reason}"`,
      data: { reason: ctx.input.reason },
      audience: ["ops"],
      extraProviderIds: await lastProviderIds(ctx.tx, ctx.req.id),
      title: "Request reopened",
      body: ctx.input.reason,
    });
  },

  async cancel(ctx) {
    const a = await activeAssignment(ctx.tx, ctx.req.id);
    if (a) {
      await ctx.tx.assignment.update({ where: { id: a.id }, data: { status: "ENDED", endReason: `Request cancelled: ${ctx.input.reason}` } });
    }
    await ctx.tx.quote.updateMany({ where: { requestId: ctx.req.id, status: "SENT" }, data: { status: "SUPERSEDED" } });
    return apply(ctx, {
      to: "CANCELLED",
      update: { cancelReason: ctx.input.reason, cancelledAt: new Date() },
      summary: `Cancelled: "${ctx.input.reason}"`,
      data: { reason: ctx.input.reason },
      audience: ctx.actor.role === "RESIDENT" ? ["ops"] : ["resident"],
      extraProviderIds: a ? [a.providerId] : [],
      title: "Request cancelled",
      body: ctx.input.reason,
    });
  },

  async escalate(ctx) {
    return apply(ctx, {
      update: { escalatedAt: new Date(), escalationReason: ctx.input.reason, priority: "URGENT" },
      summary: `Escalated to urgent: "${ctx.input.reason}"`,
      // Internal: hidden from residents and providers, like internal notes.
      data: { reason: ctx.input.reason, previousPriority: ctx.req.priority, internal: true },
      audience: ["ops", "admin"],
      title: "Request escalated",
      body: ctx.input.reason,
    });
  },

  async comment(ctx) {
    const internal = Boolean(ctx.input.internal);
    if (internal && ctx.actor.role !== "OPS_MANAGER") throw forbidden("Only operations managers can post internal notes.");
    if (ctx.actor.role === "PROVIDER") await requireOwnAssignment(ctx);
    await ctx.tx.comment.create({
      data: { requestId: ctx.req.id, authorId: ctx.actor.userId, body: ctx.input.body, internal },
    });
    return apply(ctx, {
      summary: internal ? "Added an internal note" : `Message: "${ctx.input.body}"`,
      data: { internal },
      audience: internal ? ["ops"] : ["resident", "ops", "provider"],
      title: internal ? "Internal note" : `New message from ${ctx.actor.name}`,
      body: ctx.input.body,
    });
  },

  async feedback(ctx) {
    const existing = await ctx.tx.feedback.findUnique({ where: { requestId: ctx.req.id } });
    if (existing) throw new AppError("CONFLICT", "Feedback has already been submitted for this request.");
    await ctx.tx.feedback.create({
      data: { requestId: ctx.req.id, userId: ctx.actor.userId, rating: ctx.input.rating, comment: ctx.input.comment },
    });
    return apply(ctx, {
      summary: `Rated the service ${ctx.input.rating}/5${ctx.input.comment ? `: "${ctx.input.comment}"` : ""}`,
      data: { rating: ctx.input.rating, comment: ctx.input.comment },
      audience: ["ops", "provider"],
      extraProviderIds: await lastProviderIds(ctx.tx, ctx.req.id),
      title: "Feedback received",
      body: `${ctx.input.rating}/5${ctx.input.comment ? ` – ${ctx.input.comment}` : ""}`,
    });
  },
};

async function lastProviderIds(tx: Tx, requestId: string) {
  const a = await tx.assignment.findFirst({
    where: { requestId, status: { in: ["COMPLETED", "ACCEPTED", "OFFERED"] } },
    orderBy: { createdAt: "desc" },
  });
  return a ? [a.providerId] : [];
}

export async function performAction(
  actor: Actor,
  requestId: string,
  raw: unknown,
  opts: { idempotencyKey?: string } = {},
) {
  const input = parse(actionSchema, raw);
  const { result } = await runIdempotent(actor.userId, opts.idempotencyKey, `action:${requestId}:${input.type}`, async (tx) => {
    const req = await loadRequestForActor(tx, actor, requestId);
    assertTransition(input.type, actor.role, req.status as RequestStatus);
    const handler = handlers[input.type] as unknown as Handler;
    const result = await handler({ tx, actor, req, input } as never);
    const expected = TARGET_STATUS[input.type];
    if (expected && result.status !== expected) {
      throw new Error(`Workflow invariant broken: ${input.type} produced ${result.status}`);
    }
    return { status: result.status, statusLabel: STATUS_LABELS[result.status] };
  });
  afterCommit();
  return result;
}
