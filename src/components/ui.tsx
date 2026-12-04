// Presentational building blocks (server-safe: no hooks).
import Link from "next/link";
import {
  DESK_STATUSES,
  JOURNEY_STAGES,
  PRIORITY_LABELS,
  STATUS_LABELS,
  STATUS_TONE,
  VERIFICATION_LABELS,
  asYourMove,
  journeyStage,
  unitLabel,
  type Priority,
  type RequestStatus,
  type VerificationStatus,
} from "@/lib/domain";
import { formatDateTimeIST, relativeAge } from "@/lib/format";
import type { RequestListItem } from "@/server/services/requests";
import { Icon } from "./Icon";

/** Product mark: a simple house, rendered inline so it needs no image request. */
export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 11.5 12 4l9 7.5" />
        <path d="M5.5 10v9.5h13V10" />
        <path d="M10 19.5v-5h4v5" />
      </svg>
    </span>
  );
}

export function StatusBadge({ status, label }: { status: RequestStatus; label?: string }) {
  return <span className={`badge tone-${STATUS_TONE[status]}`}>{label ?? STATUS_LABELS[status]}</span>;
}

const PRIORITY_TONE: Record<Priority, string> = { LOW: "neutral", NORMAL: "info", HIGH: "warn", URGENT: "danger" };
export function PriorityBadge({ priority }: { priority: string | null }) {
  if (!priority) return <span className="badge tone-neutral plain">Priority not set</span>;
  const p = priority as Priority;
  return <span className={`badge tone-${PRIORITY_TONE[p]}`}>{PRIORITY_LABELS[p]}</span>;
}

const VERIFY_TONE: Record<VerificationStatus, string> = {
  UNVERIFIED: "neutral",
  PENDING: "warn",
  VERIFIED: "success",
  REJECTED: "danger",
  SUSPENDED: "danger",
};
export function VerificationBadge({ status }: { status: string }) {
  const s = status as VerificationStatus;
  return <span className={`badge tone-${VERIFY_TONE[s]}`}>{VERIFICATION_LABELS[s]}</span>;
}

export function DemoBadge({ show }: { show: boolean }) {
  return show ? (
    <span className="badge tone-demo" title="Seeded demo record">
      Demo
    </span>
  ) : null;
}

/** Six-step lifecycle bar with the current stage highlighted. */
export function Journey({ status }: { status: RequestStatus }) {
  const stage = journeyStage(status);
  const cancelled = stage < 0;
  return (
    <ol className={`journey${cancelled ? " cancelled" : ""}`} aria-label={cancelled ? "Request cancelled" : `Progress: ${JOURNEY_STAGES[stage]}`}>
      {JOURNEY_STAGES.map((label, i) => {
        const state = cancelled ? "" : i < stage || (i === stage && status === "RESOLVED") ? "done" : i === stage ? "current" : "";
        return (
          <li key={label} className={state} aria-current={state === "current" ? "step" : undefined}>
            <span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function MiniJourney({ status }: { status: RequestStatus }) {
  const stage = journeyStage(status);
  return (
    <span className="mini-journey" aria-hidden>
      {JOURNEY_STAGES.map((l, i) => (
        <i key={l} className={stage < 0 ? "" : i < stage || status === "RESOLVED" ? "done" : i === stage ? "current" : ""} />
      ))}
    </span>
  );
}

function hoursLabel(ms: number) {
  const h = Math.round(Math.abs(ms) / 3_600_000);
  if (h < 1) return "under 1 h";
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

/** Response-time target, shown only while the desk or provider owns the next move. */
export function Sla({ due, status, now = new Date() }: { due: Date | string | null; status: RequestStatus; now?: Date }) {
  if (!due || !DESK_STATUSES.includes(status)) return null;
  const ms = new Date(due).getTime() - now.getTime();
  const overdue = ms < 0;
  return (
    <span className={`sla${overdue ? " overdue" : ""}`} title={`Target ${formatDateTimeIST(due)}`}>
      <Icon name="clock" />
      {overdue ? `Overdue by ${hoursLabel(ms)}` : `Due in ${hoursLabel(ms)}`}
    </span>
  );
}

export function EmptyArt() {
  return (
    <svg className="empty-art" viewBox="0 0 120 80" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <path d="M10 70h100" strokeLinecap="round" />
      <path d="M30 70V38l30-22 30 22v32" strokeLinejoin="round" />
      <path d="M52 70V52h16v18" />
      <path d="M38 44h8v8h-8zM74 44h8v8h-8z" />
      <circle cx="96" cy="18" r="2.5" fill="var(--marigold)" stroke="none" />
      <circle cx="104" cy="28" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="18" cy="24" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="card empty">
      <EmptyArt />
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** Request summary card used in resident and provider lists. */
export function RequestCard({ r, viewer }: { r: RequestListItem; viewer: "resident" | "provider" }) {
  const yourMove = (viewer === "resident" && r.next.responsible === "RESIDENT") || (viewer === "provider" && r.next.responsible === "PROVIDER");
  return (
    <li>
      <Link href={`/requests/${r.id}`} className="req-item">
        <span className="title">{r.title}</span>
        <StatusBadge status={r.status} />
        <span className="meta">
          <MiniJourney status={r.status} />
          <span className="mono">{r.refCode}</span>
          <span>{r.category}</span>
          <span>{unitLabel(r.unit)}</span>
          {viewer === "provider" && r.scheduledVisitAt && (
            <span>
              <Icon name="calendar" /> {formatDateTimeIST(r.scheduledVisitAt)}
            </span>
          )}
          <span>Updated {relativeAge(r.updatedAt)}</span>
          <DemoBadge show={r.isDemo} />
        </span>
        {r.next.responsible && (
          <span className={`next${yourMove ? " you" : ""}`}>
            <Icon name={yourMove ? "arrow" : "clock"} />
            <span>
              {yourMove ? <b>Your move: </b> : <b>Next: </b>}
              {yourMove ? asYourMove(r.next.label) : r.next.label}
              {!yourMove && <span className="muted"> · {r.next.responsibleName}</span>}
            </span>
          </span>
        )}
      </Link>
    </li>
  );
}
