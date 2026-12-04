// Shared domain vocabulary (safe to import from client and server code).

export const PRODUCT_NAME = "My Home";

export const ROLES = ["RESIDENT", "OPS_MANAGER", "PROVIDER", "ADMIN"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  RESIDENT: "Resident",
  OPS_MANAGER: "Operations manager",
  PROVIDER: "Service provider",
  ADMIN: "Community admin",
};

export const ROLE_HOME: Record<Role, string> = {
  RESIDENT: "/resident",
  OPS_MANAGER: "/ops",
  PROVIDER: "/provider",
  ADMIN: "/admin",
};

export const REQUEST_STATUSES = [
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
  "RESOLVED",
  "CANCELLED",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const STATUS_LABELS: Record<RequestStatus, string> = {
  SUBMITTED: "Submitted",
  NEEDS_INFO: "Needs more info",
  TRIAGED: "Reviewed – quote pending",
  QUOTED: "Quote sent",
  QUOTE_DECLINED: "Quote declined",
  READY_TO_ASSIGN: "Ready to assign",
  ASSIGNED: "Assigned – awaiting provider",
  SCHEDULED: "Visit scheduled",
  IN_PROGRESS: "Work in progress",
  WORK_COMPLETED: "Awaiting your confirmation",
  REOPENED: "Reopened",
  RESOLVED: "Resolved",
  CANCELLED: "Cancelled",
};

export const STATUS_TONE: Record<RequestStatus, "neutral" | "info" | "warn" | "success" | "danger"> = {
  SUBMITTED: "info",
  NEEDS_INFO: "warn",
  TRIAGED: "info",
  QUOTED: "warn",
  QUOTE_DECLINED: "danger",
  READY_TO_ASSIGN: "info",
  ASSIGNED: "info",
  SCHEDULED: "info",
  IN_PROGRESS: "info",
  WORK_COMPLETED: "warn",
  REOPENED: "danger",
  RESOLVED: "success",
  CANCELLED: "neutral",
};

/** The resident-facing journey, used for progress indicators. */
export const JOURNEY_STAGES = ["Raised", "Reviewed", "Approved", "Scheduled", "Work done", "Resolved"] as const;

const STAGE_OF: Record<RequestStatus, number> = {
  SUBMITTED: 0,
  NEEDS_INFO: 0,
  TRIAGED: 1,
  QUOTED: 1,
  QUOTE_DECLINED: 1,
  READY_TO_ASSIGN: 2,
  ASSIGNED: 3,
  SCHEDULED: 3,
  REOPENED: 3,
  IN_PROGRESS: 4,
  WORK_COMPLETED: 4,
  RESOLVED: 5,
  CANCELLED: -1,
};

/** Index of the current journey stage (-1 when cancelled). Stages before it are complete. */
export function journeyStage(status: RequestStatus): number {
  return STAGE_OF[status];
}

export const OPEN_STATUSES: RequestStatus[] = REQUEST_STATUSES.filter(
  (s) => s !== "RESOLVED" && s !== "CANCELLED",
);

/** Statuses where operations or the provider owns the next move (response-time targets apply). */
export const DESK_STATUSES: RequestStatus[] = [
  "SUBMITTED",
  "TRIAGED",
  "QUOTE_DECLINED",
  "READY_TO_ASSIGN",
  "ASSIGNED",
  "SCHEDULED",
  "IN_PROGRESS",
  "REOPENED",
];

export const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = {
  LOW: "Low",
  NORMAL: "Normal",
  HIGH: "High",
  URGENT: "Urgent",
};

export const VISIT_WINDOWS = ["MORNING", "MIDDAY", "AFTERNOON", "EVENING"] as const;
export type VisitWindow = (typeof VISIT_WINDOWS)[number];
export const VISIT_WINDOW_LABELS: Record<VisitWindow, string> = {
  MORNING: "Morning (8 am – 11 am)",
  MIDDAY: "Midday (11 am – 2 pm)",
  AFTERNOON: "Afternoon (2 pm – 5 pm)",
  EVENING: "Evening (5 pm – 8 pm)",
};

export const VERIFICATION_STATUSES = ["UNVERIFIED", "PENDING", "VERIFIED", "REJECTED", "SUSPENDED"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  UNVERIFIED: "Not verified",
  PENDING: "Verification in progress",
  VERIFIED: "Verified by community",
  REJECTED: "Verification rejected",
  SUSPENDED: "Suspended",
};

export const ASSIGNMENT_STATUS_LABELS: Record<string, string> = {
  OFFERED: "Awaiting acceptance",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  ENDED: "Ended (reassigned/cancelled)",
  COMPLETED: "Completed",
};

export const ACTION_TYPES = [
  "triage",
  "request_info",
  "provide_info",
  "send_quote",
  "approve_quote",
  "decline_quote",
  "assign",
  "reassign",
  "schedule",
  "accept_job",
  "decline_job",
  "propose_time",
  "start_work",
  "complete_work",
  "confirm_resolution",
  "reopen",
  "cancel",
  "escalate",
  "comment",
  "feedback",
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const ALLOWED_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const MAX_FILES_PER_UPLOAD = 4;

/** Indian mobile number in E.164 form: +91 followed by 10 digits starting 6-9. */
export const INDIAN_MOBILE_RE = /^\+91[6-9]\d{9}$/;

export function normalizeIndianMobile(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  const m = digits.match(/^(?:\+?91|0)?([6-9]\d{9})$/);
  return m ? `+91${m[1]}` : null;
}

export function formatIndianMobile(e164: string | null | undefined): string {
  if (!e164) return "—";
  const m = e164.match(/^\+91(\d{5})(\d{5})$/);
  return m ? `+91 ${m[1]} ${m[2]}` : e164;
}

/** "Resident to approve the quote" -> "Approve the quote", for showing a step to the person who owns it. */
export function asYourMove(label: string): string {
  const rest = label.replace(/^(Resident|Operations|Provider) to /, "");
  return rest === label ? label : rest.charAt(0).toUpperCase() + rest.slice(1);
}

export function unitLabel(unit: { tower: string; flatNumber: string }): string {
  return `Tower ${unit.tower}, Flat ${unit.flatNumber}`;
}
