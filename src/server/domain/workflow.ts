// Request workflow state machine. Pure: no database or UI access.
import type { ActionType, RequestStatus, Role } from "@/lib/domain";
import { ROLE_LABELS, STATUS_LABELS } from "@/lib/domain";
import { AppError } from "@/server/errors";

type Allowed = Partial<Record<Role, readonly RequestStatus[]>>;

interface Rule {
  label: string;
  allowed: Allowed;
}

const NON_TERMINAL: readonly RequestStatus[] = [
  "SUBMITTED",
  "NEEDS_INFO",
  "TRIAGED",
  "QUOTED",
  "QUOTE_DECLINED",
  "READY_TO_ASSIGN",
  "ASSIGNED",
  "SCHEDULED",
  "IN_PROGRESS",
  "WORK_COMPLETED",
  "REOPENED",
];
const BEFORE_WORK_STARTS: readonly RequestStatus[] = [
  "SUBMITTED",
  "NEEDS_INFO",
  "TRIAGED",
  "QUOTED",
  "QUOTE_DECLINED",
  "READY_TO_ASSIGN",
  "ASSIGNED",
  "SCHEDULED",
];
const ALL: readonly RequestStatus[] = [...NON_TERMINAL, "RESOLVED", "CANCELLED"];

export const RULES: Record<ActionType, Rule> = {
  triage: { label: "Review and set priority", allowed: { OPS_MANAGER: ["SUBMITTED"] } },
  request_info: { label: "Ask resident for more information", allowed: { OPS_MANAGER: ["SUBMITTED", "TRIAGED"] } },
  provide_info: { label: "Provide the requested information", allowed: { RESIDENT: ["NEEDS_INFO"] } },
  send_quote: { label: "Send a quote", allowed: { OPS_MANAGER: ["TRIAGED", "QUOTED", "QUOTE_DECLINED", "REOPENED"] } },
  approve_quote: { label: "Approve the quote", allowed: { RESIDENT: ["QUOTED"] } },
  decline_quote: { label: "Decline the quote", allowed: { RESIDENT: ["QUOTED"] } },
  assign: { label: "Assign a provider", allowed: { OPS_MANAGER: ["READY_TO_ASSIGN", "REOPENED"] } },
  reassign: { label: "Reassign to another provider", allowed: { OPS_MANAGER: ["ASSIGNED", "SCHEDULED", "IN_PROGRESS"] } },
  schedule: { label: "Set visit time", allowed: { OPS_MANAGER: ["ASSIGNED", "SCHEDULED"] } },
  accept_job: { label: "Accept the job", allowed: { PROVIDER: ["ASSIGNED"] } },
  decline_job: { label: "Decline the job", allowed: { PROVIDER: ["ASSIGNED"] } },
  propose_time: { label: "Propose a new visit time", allowed: { PROVIDER: ["SCHEDULED"] } },
  start_work: { label: "Start work", allowed: { PROVIDER: ["SCHEDULED"] } },
  complete_work: { label: "Submit completion details", allowed: { PROVIDER: ["IN_PROGRESS"] } },
  confirm_resolution: { label: "Confirm the issue is resolved", allowed: { RESIDENT: ["WORK_COMPLETED"] } },
  reopen: { label: "Reopen the request", allowed: { RESIDENT: ["WORK_COMPLETED"] } },
  cancel: {
    label: "Cancel the request",
    allowed: { RESIDENT: BEFORE_WORK_STARTS, OPS_MANAGER: NON_TERMINAL },
  },
  escalate: { label: "Escalate", allowed: { OPS_MANAGER: NON_TERMINAL } },
  comment: {
    label: "Add a message",
    allowed: { RESIDENT: ALL, OPS_MANAGER: ALL, PROVIDER: ["ASSIGNED", "SCHEDULED", "IN_PROGRESS"] },
  },
  feedback: { label: "Rate the service", allowed: { RESIDENT: ["RESOLVED"] } },
};

/** Status a transition moves to (when it is fixed by the action alone). */
export const TARGET_STATUS: Partial<Record<ActionType, RequestStatus>> = {
  request_info: "NEEDS_INFO",
  provide_info: "SUBMITTED",
  send_quote: "QUOTED",
  approve_quote: "READY_TO_ASSIGN",
  decline_quote: "QUOTE_DECLINED",
  assign: "ASSIGNED",
  reassign: "ASSIGNED",
  accept_job: "SCHEDULED",
  decline_job: "READY_TO_ASSIGN",
  start_work: "IN_PROGRESS",
  complete_work: "WORK_COMPLETED",
  confirm_resolution: "RESOLVED",
  reopen: "REOPENED",
  cancel: "CANCELLED",
  // triage -> TRIAGED or READY_TO_ASSIGN depending on whether the job is chargeable
};

const listStatuses = (s: readonly RequestStatus[]) => s.map((x) => `"${STATUS_LABELS[x]}"`).join(", ");

/** Throws a descriptive error when `role` may not perform `action` on a request in `status`. */
export function assertTransition(action: ActionType, role: Role, status: RequestStatus): void {
  const rule = RULES[action];
  const allowedFrom = rule.allowed[role];
  if (!allowedFrom) {
    const who = (Object.keys(rule.allowed) as Role[]).map((r) => ROLE_LABELS[r].toLowerCase()).join(" or ");
    throw new AppError("FORBIDDEN", `Only ${who}s can ${rule.label.toLowerCase()}.`);
  }
  if (!allowedFrom.includes(status)) {
    throw new AppError(
      "INVALID_TRANSITION",
      `Cannot ${rule.label.toLowerCase()} while the request is "${STATUS_LABELS[status]}". ` +
        `This is only possible when the request is ${listStatuses(allowedFrom)}.`,
      { action, status, allowedFrom },
    );
  }
}

export function canPerform(action: ActionType, role: Role, status: RequestStatus): boolean {
  return Boolean(RULES[action].allowed[role]?.includes(status));
}

export function actionsFor(role: Role, status: RequestStatus): ActionType[] {
  return (Object.keys(RULES) as ActionType[]).filter((a) => canPerform(a, role, status));
}

export interface NextStep {
  label: string;
  responsible: "RESIDENT" | "OPS_MANAGER" | "PROVIDER" | null;
  responsibleName: string;
}

export function nextStep(
  status: RequestStatus,
  ctx: { residentName: string; providerName?: string | null; hasFeedback?: boolean },
): NextStep {
  const ops = "Operations desk";
  const provider = ctx.providerName ?? "Assigned provider";
  switch (status) {
    case "SUBMITTED":
      return { label: "Operations to review the request and set priority", responsible: "OPS_MANAGER", responsibleName: ops };
    case "NEEDS_INFO":
      return { label: "Resident to provide the requested details", responsible: "RESIDENT", responsibleName: ctx.residentName };
    case "TRIAGED":
      return { label: "Operations to prepare and send a quote", responsible: "OPS_MANAGER", responsibleName: ops };
    case "QUOTED":
      return { label: "Resident to approve or decline the quote", responsible: "RESIDENT", responsibleName: ctx.residentName };
    case "QUOTE_DECLINED":
      return { label: "Operations to send a revised quote or close the request", responsible: "OPS_MANAGER", responsibleName: ops };
    case "READY_TO_ASSIGN":
      return { label: "Operations to assign a service provider", responsible: "OPS_MANAGER", responsibleName: ops };
    case "ASSIGNED":
      return { label: "Provider to accept the job and confirm a visit time", responsible: "PROVIDER", responsibleName: provider };
    case "SCHEDULED":
      return { label: "Provider to visit and start work", responsible: "PROVIDER", responsibleName: provider };
    case "IN_PROGRESS":
      return { label: "Provider to finish work and submit completion details", responsible: "PROVIDER", responsibleName: provider };
    case "WORK_COMPLETED":
      return { label: "Resident to confirm the fix or reopen the request", responsible: "RESIDENT", responsibleName: ctx.residentName };
    case "REOPENED":
      return { label: "Operations to follow up and reassign", responsible: "OPS_MANAGER", responsibleName: ops };
    case "RESOLVED":
      return ctx.hasFeedback
        ? { label: "Closed – no further action", responsible: null, responsibleName: "—" }
        : { label: "Optional: resident can rate the service", responsible: "RESIDENT", responsibleName: ctx.residentName };
    case "CANCELLED":
      return { label: "Cancelled – no further action", responsible: null, responsibleName: "—" };
  }
}
