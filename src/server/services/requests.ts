// Request creation and read models (list + detail), shaped per role so that
// contact details and internal notes only reach users who need them.
import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import type { Actor } from "@/server/auth/session";
import { ACTIVE_ASSIGNMENT, loadRequestForActor, requestScope, requireRole } from "@/server/access";
import { actionsFor, nextStep } from "@/server/domain/workflow";
import { AppError, invalid } from "@/server/errors";
import { createRequestSchema, parse } from "@/server/validation";
import {
  DESK_STATUSES,
  OPEN_STATUSES,
  REQUEST_STATUSES,
  STATUS_LABELS,
  type ActionType,
  type RequestStatus,
} from "@/lib/domain";
import { todayIST } from "@/lib/format";
import { storeFiles, validateFiles, type IncomingFile } from "./attachments";
import { notify, recordEvent } from "./events";
import { runIdempotent } from "./idempotency";
import { afterCommit } from "./channels";

function newRefCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  return "SR-" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export async function createRequest(
  actor: Actor,
  raw: unknown,
  files: IncomingFile[] = [],
  opts: { idempotencyKey?: string } = {},
): Promise<{ id: string; refCode: string; status: string; unitId: string; communityId: string }> {
  requireRole(actor, "RESIDENT");
  if (!actor.unitId) throw new AppError("FORBIDDEN", "Your account is not linked to a flat. Contact your community admin.");
  const input = parse(createRequestSchema, raw);
  const unit = await prisma.unit.findFirst({ where: { id: actor.unitId, communityId: actor.communityId } });
  if (!unit?.active) {
    throw new AppError("FORBIDDEN", "Your flat is inactive in this community, so new requests cannot be raised. Contact your community admin.");
  }

  const today = todayIST();
  const maxDate = todayIST(new Date(Date.now() + 60 * 86_400_000));
  if (input.preferredDate < today) throw invalid("Preferred date cannot be in the past.");
  if (input.preferredDate > maxDate) throw invalid("Preferred date must be within the next 60 days.");

  const category = await prisma.category.findFirst({
    where: { id: input.categoryId, communityId: actor.communityId, active: true },
  });
  if (!category) throw invalid("Choose a valid service category.");

  const valid = validateFiles(files, "REQUEST_PHOTO");
  const { cleanup } = await storeFiles(valid);
  try {
    const { result, replayed } = await runIdempotent(actor.userId, opts.idempotencyKey, "create_request", async (tx) => {
      const req = await tx.serviceRequest.create({
        data: {
          refCode: newRefCode(),
          communityId: actor.communityId,
          unitId: actor.unitId!, // always the resident's own unit, never client-supplied
          createdById: actor.userId,
          categoryId: category.id,
          title: input.title,
          description: input.description,
          preferredDate: input.preferredDate,
          preferredWindow: input.preferredWindow,
          accessNotes: input.accessNotes,
          status: "SUBMITTED",
          attachments: {
            create: valid.map((f) => ({
              uploadedById: actor.userId,
              kind: "REQUEST_PHOTO",
              originalName: f.name,
              storageKey: f.key,
              mimeType: f.mime,
              sizeBytes: f.data.length,
            })),
          },
        },
      });
      const ev = await recordEvent(tx, {
        actor,
        entityType: "REQUEST",
        entityId: req.id,
        requestId: req.id,
        action: "create",
        toStatus: "SUBMITTED",
        summary: `Submitted ${category.name} request "${req.title}"${valid.length ? ` with ${valid.length} photo(s)` : ""}`,
        data: { categoryId: category.id, preferredDate: req.preferredDate, preferredWindow: req.preferredWindow },
      });
      await notify(tx, {
        request: req,
        eventId: ev.id,
        actorUserId: actor.userId,
        audience: ["ops"],
        title: "New request",
        body: `${category.name}: ${req.title}`,
      });
      return { id: req.id, refCode: req.refCode, status: req.status, unitId: req.unitId, communityId: req.communityId };
    });
    // A replayed duplicate must not leave its own copies of the photos behind.
    if (replayed) await cleanup();
    afterCommit();
    return result;
  } catch (e) {
    await cleanup();
    throw e;
  }
}

export interface ListFilters {
  status?: string; // a status, "open" or "closed"
  priority?: string;
  categoryId?: string;
  providerId?: string;
  age?: string; // "24h" | "3d" | "7d" | "older7d"
  q?: string;
}

const AGE_HOURS: Record<string, number> = { "24h": 24, "3d": 72, "7d": 168 };

export async function listRequests(actor: Actor, filters: ListFilters = {}) {
  const and: Prisma.ServiceRequestWhereInput[] = [requestScope(actor)];
  if (filters.status === "open") and.push({ status: { in: OPEN_STATUSES } });
  else if (filters.status === "closed") and.push({ status: { in: ["RESOLVED", "CANCELLED"] } });
  else if (filters.status && filters.status !== "all") {
    const wanted = filters.status.split(",").filter((s) => (REQUEST_STATUSES as readonly string[]).includes(s));
    if (wanted.length) and.push({ status: { in: wanted } });
  }
  if (filters.priority === "UNSET") and.push({ priority: null });
  else if (filters.priority) and.push({ priority: filters.priority });
  if (filters.categoryId) and.push({ categoryId: filters.categoryId });
  if (filters.providerId) {
    and.push({ assignments: { some: { providerId: filters.providerId, status: { in: [...ACTIVE_ASSIGNMENT, "COMPLETED"] } } } });
  }
  if (filters.age && AGE_HOURS[filters.age]) {
    and.push({ createdAt: { gte: new Date(Date.now() - AGE_HOURS[filters.age] * 3_600_000) } });
  } else if (filters.age === "older7d") {
    and.push({ createdAt: { lt: new Date(Date.now() - 168 * 3_600_000) } });
  }
  if (filters.q?.trim()) {
    const q = filters.q.trim();
    // Postgres text matching is case-sensitive by default.
    and.push({ OR: [{ refCode: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }] });
  }

  const rows = await prisma.serviceRequest.findMany({
    where: { AND: and },
    include: {
      unit: true,
      category: true,
      createdBy: { select: { name: true } },
      feedback: { select: { id: true } },
      assignments: { orderBy: { createdAt: "desc" }, take: 1, include: { provider: { select: { id: true, name: true } } } },
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 200,
  });

  return rows.map((r) => {
    const a = r.assignments[0];
    const liveProvider = a && ["OFFERED", "ACCEPTED", "COMPLETED"].includes(a.status) ? a.provider : null;
    const status = r.status as RequestStatus;
    return {
      id: r.id,
      refCode: r.refCode,
      title: r.title,
      status,
      statusLabel: STATUS_LABELS[status],
      priority: r.priority,
      escalated: Boolean(r.escalatedAt),
      category: r.category.name,
      unit: { tower: r.unit.tower, flatNumber: r.unit.flatNumber },
      residentName: actor.role === "PROVIDER" ? firstName(r.createdBy.name) : r.createdBy.name,
      provider: liveProvider,
      scheduledVisitAt: a?.status === "ACCEPTED" ? a.scheduledVisitAt : null,
      assignmentStatus: a?.status ?? null,
      expectedResponseBy: r.expectedResponseBy,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      isDemo: r.isDemo,
      next: nextStep(status, { residentName: r.createdBy.name, providerName: liveProvider?.name, hasFeedback: Boolean(r.feedback) }),
    };
  });
}
export type RequestListItem = Awaited<ReturnType<typeof listRequests>>[number];

const firstName = (n: string) => n.split(" ")[0];

export async function getRequestDetail(actor: Actor, requestId: string) {
  await loadRequestForActor(prisma, actor, requestId); // access check (404 if not permitted)
  const r = await prisma.serviceRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: {
      unit: true,
      category: true,
      community: true,
      createdBy: { select: { id: true, name: true, phone: true } },
      quotes: { orderBy: { version: "desc" }, include: { items: { orderBy: { position: "asc" } } } },
      assignments: { orderBy: { createdAt: "desc" }, include: { provider: true } },
      attachments: { orderBy: { createdAt: "asc" } },
      comments: { orderBy: { createdAt: "asc" } },
      feedback: true,
      events: { orderBy: { createdAt: "asc" } },
    },
  });

  const isStaff = actor.role === "OPS_MANAGER" || actor.role === "ADMIN";
  const status = r.status as RequestStatus;
  const active = r.assignments.find((a) => ACTIVE_ASSIGNMENT.includes(a.status));
  const latest = r.assignments[0];
  const shown = active ?? (latest?.status === "COMPLETED" ? latest : undefined);

  // Providers only see their own assignment records.
  const visibleAssignments =
    actor.role === "PROVIDER" ? r.assignments.filter((a) => a.providerId === actor.providerId) : r.assignments;

  const providerCanSeeResidentPhone =
    actor.role === "PROVIDER" &&
    r.community.shareResidentPhoneWithProvider &&
    active?.providerId === actor.providerId &&
    active.status === "ACCEPTED";

  const authorIds = [...new Set(r.comments.map((c) => c.authorId))];
  const authors = await prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } });
  const authorName = new Map(authors.map((u) => [u.id, u.name]));

  const PROVIDER_EVENT_ACTIONS = new Set([
    "assign", "reassign", "schedule", "accept_job", "decline_job", "propose_time", "start_work",
    "complete_work", "confirm_resolution", "reopen", "cancel", "comment", "attachment_added", "feedback",
  ]);
  const events = r.events
    .filter((e) => {
      const data = e.data ? (JSON.parse(e.data) as Record<string, unknown>) : {};
      if (data.internal && !isStaff) return false;
      // Providers see job-related history only (no quote negotiation or triage notes).
      if (actor.role === "PROVIDER") return PROVIDER_EVENT_ACTIONS.has(e.action);
      return true;
    })
    .map((e) => ({
      id: e.id,
      action: e.action,
      actorName: e.actorName,
      actorRole: e.actorRole,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      summary: e.summary,
      createdAt: e.createdAt,
    }));

  // Context-sensitive action list (on top of the role/status rules).
  let actions: ActionType[] = actionsFor(actor.role, status);
  if (actor.role === "PROVIDER" && active?.providerId !== actor.providerId) actions = [];
  if (r.feedback) actions = actions.filter((a) => a !== "feedback");
  const approvedQuote = r.quotes.find((q) => q.status === "APPROVED");
  const quoteGate = r.isChargeable && !approvedQuote;

  let providerOptions: { id: string; name: string; verificationStatus: string; matchesCategory: boolean }[] = [];
  if (actor.role === "OPS_MANAGER" && (actions.includes("assign") || actions.includes("reassign"))) {
    const providers = await prisma.provider.findMany({
      where: { communityId: actor.communityId, active: true, verificationStatus: { notIn: ["SUSPENDED", "REJECTED"] } },
      include: { categories: true },
      orderBy: { name: "asc" },
    });
    providerOptions = providers
      .map((p) => ({
        id: p.id,
        name: p.name,
        verificationStatus: p.verificationStatus,
        matchesCategory: p.categories.some((c) => c.categoryId === r.categoryId),
      }))
      .sort((a, b) => Number(b.matchesCategory) - Number(a.matchesCategory));
  }

  const quotes =
    actor.role === "PROVIDER" ? r.quotes.filter((q) => q.status === "APPROVED") : r.quotes;

  return {
    id: r.id,
    refCode: r.refCode,
    title: r.title,
    description: r.description,
    status,
    statusLabel: STATUS_LABELS[status],
    priority: r.priority,
    expectedResponseBy: r.expectedResponseBy,
    isChargeable: r.isChargeable,
    quoteGate,
    infoRequest: r.infoRequest,
    escalatedAt: isStaff ? r.escalatedAt : null,
    escalationReason: isStaff ? r.escalationReason : null,
    cancelReason: r.cancelReason,
    preferredDate: r.preferredDate,
    preferredWindow: r.preferredWindow,
    accessNotes: r.accessNotes,
    reopenCount: r.reopenCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    resolvedAt: r.resolvedAt,
    isDemo: r.isDemo,
    category: { id: r.category.id, name: r.category.name },
    unit: { tower: r.unit.tower, flatNumber: r.unit.flatNumber },
    resident: {
      name: actor.role === "PROVIDER" ? firstName(r.createdBy.name) : r.createdBy.name,
      phone: isStaff || providerCanSeeResidentPhone ? r.createdBy.phone : null,
    },
    quotes: quotes.map((q) => ({
      id: q.id,
      version: q.version,
      status: q.status,
      subtotalPaise: q.subtotalPaise,
      taxRateBps: q.taxRateBps,
      taxPaise: q.taxPaise,
      totalPaise: q.totalPaise,
      notes: q.notes,
      createdAt: q.createdAt,
      respondedAt: q.respondedAt,
      responseNote: q.responseNote,
      items: q.items.map((i) => ({
        description: i.description,
        quantity: i.quantity,
        unitPricePaise: i.unitPricePaise,
        amountPaise: i.amountPaise,
      })),
    })),
    currentAssignment: shown
      ? {
          id: shown.id,
          status: shown.status,
          provider: {
            id: shown.provider.id,
            name: shown.provider.name,
            verificationStatus: shown.provider.verificationStatus,
            phone: isStaff ? shown.provider.phone : null,
          },
          proposedVisitAt: shown.proposedVisitAt,
          scheduledVisitAt: shown.scheduledVisitAt,
          startedAt: shown.startedAt,
          completedAt: shown.completedAt,
          workSummary: shown.workSummary,
          materialsUsed: shown.materialsUsed,
        }
      : null,
    assignmentHistory: visibleAssignments.map((a) => ({
      id: a.id,
      providerName: a.provider.name,
      status: a.status,
      declineReason: a.declineReason,
      endReason: a.endReason,
      createdAt: a.createdAt,
    })),
    attachments: r.attachments.map((a) => ({
      id: a.id,
      kind: a.kind,
      originalName: a.originalName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      createdAt: a.createdAt,
    })),
    comments: r.comments
      .filter((c) => !c.internal || isStaff)
      .map((c) => ({
        id: c.id,
        body: c.body,
        internal: c.internal,
        authorName: authorName.get(c.authorId) ?? "Unknown",
        isMine: c.authorId === actor.userId,
        createdAt: c.createdAt,
      })),
    feedback: r.feedback ? { rating: r.feedback.rating, comment: r.feedback.comment, createdAt: r.feedback.createdAt } : null,
    events,
    next: nextStep(status, {
      residentName: r.createdBy.name,
      providerName: active?.provider.name,
      hasFeedback: Boolean(r.feedback),
    }),
    actions,
    providerOptions,
  };
}
export type RequestDetail = Awaited<ReturnType<typeof getRequestDetail>>;

export async function listCategoriesForActor(actor: Actor) {
  return prisma.category.findMany({
    where: { communityId: actor.communityId, active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, description: true },
  });
}

export async function queueSummary(actor: Actor) {
  requireRole(actor, "OPS_MANAGER", "ADMIN");
  const grouped = await prisma.serviceRequest.groupBy({
    by: ["status"],
    where: { communityId: actor.communityId },
    _count: { _all: true },
  });
  const counts = Object.fromEntries(grouped.map((g) => [g.status, g._count._all])) as Record<string, number>;
  const overdue = await prisma.serviceRequest.count({
    where: { communityId: actor.communityId, status: { in: DESK_STATUSES }, expectedResponseBy: { lt: new Date() } },
  });
  const escalated = await prisma.serviceRequest.count({
    where: { communityId: actor.communityId, status: { in: OPEN_STATUSES }, escalatedAt: { not: null } },
  });
  return { counts, overdue, escalated };
}
