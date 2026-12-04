import Link from "next/link";
import { notFound } from "next/navigation";
import { getConfig } from "@/server/config";
import { requirePageActor } from "@/server/auth/current";
import { getRequestDetail, type RequestDetail } from "@/server/services/requests";
import { AppError } from "@/server/errors";
import {
  ASSIGNMENT_STATUS_LABELS,
  ROLE_HOME,
  STATUS_LABELS,
  asYourMove,
  VISIT_WINDOW_LABELS,
  formatIndianMobile,
  unitLabel,
  type RequestStatus,
  type Role,
  type VisitWindow,
} from "@/lib/domain";
import { formatCalendarDate, formatDateTimeIST, formatINR } from "@/lib/format";
import { DemoBadge, Journey, PriorityBadge, Sla, StatusBadge, VerificationBadge } from "@/components/ui";
import { Icon, type IconName } from "@/components/Icon";
import { ActionPanel } from "@/components/ActionPanel";

export const metadata = { title: "Request" };

const ROLE_SHORT: Record<string, string> = {
  RESIDENT: "Resident",
  OPS_MANAGER: "Operations",
  PROVIDER: "Provider",
  ADMIN: "Admin",
  SYSTEM: "System",
};
const ROLE_DOT: Record<string, string> = { RESIDENT: "r-resident", OPS_MANAGER: "r-ops", PROVIDER: "r-provider", ADMIN: "r-admin" };
const EVENT_ICON: Record<string, IconName> = {
  create: "plus",
  triage: "flag",
  request_info: "message",
  provide_info: "message",
  send_quote: "rupee",
  approve_quote: "check",
  decline_quote: "x",
  assign: "user",
  reassign: "user",
  schedule: "calendar",
  accept_job: "calendar",
  propose_time: "calendar",
  decline_job: "x",
  start_work: "wrench",
  complete_work: "check",
  confirm_resolution: "check",
  reopen: "alert",
  cancel: "x",
  escalate: "alert",
  comment: "message",
  attachment_added: "camera",
  feedback: "star",
};
const QUOTE_LABEL: Record<string, { text: string; tone: string }> = {
  SENT: { text: "Awaiting approval", tone: "warn" },
  APPROVED: { text: "Approved", tone: "success" },
  DECLINED: { text: "Declined", tone: "danger" },
  SUPERSEDED: { text: "Superseded", tone: "neutral" },
};

export default async function RequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { created } = await searchParams;
  let r: RequestDetail;
  try {
    r = await getRequestDetail(actor, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
  const a = r.currentAssignment;
  const evidence = r.attachments.filter((x) => x.kind === "COMPLETION_EVIDENCE");
  const photos = r.attachments.filter((x) => x.kind === "REQUEST_PHOTO");
  const yourMove = r.next.responsible !== null && r.next.responsible === (actor.role as Role);
  const [latestQuote, ...olderQuotes] = r.quotes;

  return (
    <>
      <div className="crumbs">
        <Link href={ROLE_HOME[actor.role]}>
          <Icon name="back" /> Back
        </Link>
      </div>
      {created && (
        <div className="alert alert-success" role="status">
          <Icon name="check" />
          <div>
            <b>Request {r.refCode} submitted.</b> The operations desk has been notified and will review it.
          </div>
        </div>
      )}

      <header style={{ marginBottom: "1.5rem" }}>
        <div className="row" style={{ marginBottom: "0.4rem" }}>
          <span className="mono muted">{r.refCode}</span>
          <span className="muted small">·</span>
          <span className="muted small">{r.category.name}</span>
          <DemoBadge show={r.isDemo} />
        </div>
        <h1>{r.title}</h1>
        <div className="row">
          <StatusBadge status={r.status} />
          {actor.role !== "RESIDENT" && <PriorityBadge priority={r.priority} />}
          {r.escalatedAt && <span className="badge tone-danger">Escalated</span>}
          {r.reopenCount > 0 && <span className="badge tone-warn">Reopened ×{r.reopenCount}</span>}
        </div>
        <Journey status={r.status} />
      </header>

      <section className="card next-card" aria-labelledby="next-h" style={{ marginBottom: "1rem" }}>
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="label" id="next-h">
              {r.status === "RESOLVED" || r.status === "CANCELLED" ? "Outcome" : "What happens next"}
            </div>
            <div className="what">{yourMove ? asYourMove(r.next.label) : r.next.label}</div>
          </div>
          {r.next.responsible && (
            <span className={`who${yourMove ? " you" : ""}`}>
              <Icon name={yourMove ? "arrow" : "user"} />
              {yourMove ? "Your move" : r.next.responsibleName}
            </span>
          )}
        </div>
        <div className="row" style={{ marginTop: "0.25rem" }}>
          <span className="small muted">Status: {STATUS_LABELS[r.status]}</span>
          {actor.role !== "PROVIDER" && <Sla due={r.expectedResponseBy} status={r.status} />}
        </div>
        {r.status === "CANCELLED" && r.cancelReason && <p className="small" style={{ margin: "0.5rem 0 0" }}>Reason: {r.cancelReason}</p>}
      </section>

      <div className="detail-layout">
        <div className="area-main">
          {r.status === "NEEDS_INFO" && r.infoRequest && (
            <div className="alert alert-warn" role="note">
              <Icon name="message" />
              <div>
                <b>The operations desk asked:</b> {r.infoRequest}
              </div>
            </div>
          )}

          <section className="card" aria-labelledby="details-h">
            <h2 id="details-h">The problem</h2>
            <p style={{ whiteSpace: "pre-wrap" }}>{r.description}</p>
            {photos.length > 0 && (
              <div style={{ margin: "1rem 0" }}>
                <Attachments items={photos} />
              </div>
            )}
            <hr className="sep" />
            <dl className="facts">
              <dt>Flat</dt>
              <dd>{unitLabel(r.unit)}</dd>
              <dt>Resident</dt>
              <dd>
                {r.resident.name}
                {r.resident.phone && <> · {formatIndianMobile(r.resident.phone)}</>}
              </dd>
              <dt>Preferred visit</dt>
              <dd>
                {formatCalendarDate(r.preferredDate)} · {VISIT_WINDOW_LABELS[r.preferredWindow as VisitWindow]}
              </dd>
              {r.accessNotes && (
                <>
                  <dt>Access notes</dt>
                  <dd>{r.accessNotes}</dd>
                </>
              )}
              <dt>Raised</dt>
              <dd>{formatDateTimeIST(r.createdAt)}</dd>
              <dt>Billing</dt>
              <dd>
                {r.priority === null && (r.status === "SUBMITTED" || r.status === "NEEDS_INFO" || r.status === "CANCELLED")
                  ? "Decided when operations reviews the request"
                  : r.isChargeable
                    ? "Paid job: quote approval required before work"
                    : "No-charge job"}
              </dd>
              {r.escalationReason && (
                <>
                  <dt>Escalation</dt>
                  <dd>{r.escalationReason}</dd>
                </>
              )}
            </dl>
          </section>

          {latestQuote && (
            <section className="card" aria-labelledby="quote-h">
              <div className="card-head">
                <h2 id="quote-h">{actor.role === "PROVIDER" ? "Approved scope of work" : "Quote"}</h2>
                <span className={`badge tone-${QUOTE_LABEL[latestQuote.status].tone}`}>{QUOTE_LABEL[latestQuote.status].text}</span>
              </div>
              <QuoteView q={latestQuote} />
              {olderQuotes.length > 0 && (
                <details style={{ marginTop: "1rem" }}>
                  <summary className="small" style={{ cursor: "pointer" }}>
                    Earlier quotes ({olderQuotes.length})
                  </summary>
                  <div style={{ marginTop: "0.75rem" }}>
                    {olderQuotes.map((q) => (
                      <div key={q.id} className="quote superseded">
                        <div className="quote-head">
                          <b className="small">Version {q.version}</b>
                          <span className={`badge tone-${QUOTE_LABEL[q.status].tone}`}>{QUOTE_LABEL[q.status].text}</span>
                        </div>
                        <QuoteView q={q} compact />
                      </div>
                    ))}
                  </div>
                </details>
              )}
              <p className="small muted" style={{ margin: "1rem 0 0" }}>
                Payment is settled outside this app. Amounts here are for approval only.
              </p>
            </section>
          )}

          {a && (
            <section className="card" aria-labelledby="assign-h">
              <div className="card-head">
                <h2 id="assign-h">Service provider</h2>
                <VerificationBadge status={a.provider.verificationStatus} />
              </div>
              <p style={{ fontWeight: 650, fontSize: "1.05rem", margin: "0 0 0.5rem" }}>{a.provider.name}</p>
              {a.provider.verificationStatus !== "VERIFIED" && actor.role === "RESIDENT" && (
                <p className="small muted">Your community has not verified this provider. Ask the operations desk if you have concerns.</p>
              )}
              <dl className="facts">
                <dt>Assignment</dt>
                <dd>{ASSIGNMENT_STATUS_LABELS[a.status]}</dd>
                {a.provider.phone && (
                  <>
                    <dt>Phone</dt>
                    <dd>
                      <a href={`tel:${a.provider.phone}`}>{formatIndianMobile(a.provider.phone)}</a>
                    </dd>
                  </>
                )}
                {a.proposedVisitAt && a.status === "OFFERED" && (
                  <>
                    <dt>Suggested visit</dt>
                    <dd>{formatDateTimeIST(a.proposedVisitAt)}</dd>
                  </>
                )}
                {a.scheduledVisitAt && (
                  <>
                    <dt>Visit</dt>
                    <dd>
                      <b>{formatDateTimeIST(a.scheduledVisitAt)}</b>
                    </dd>
                  </>
                )}
                {a.startedAt && (
                  <>
                    <dt>Started</dt>
                    <dd>{formatDateTimeIST(a.startedAt)}</dd>
                  </>
                )}
                {a.completedAt && (
                  <>
                    <dt>Completed</dt>
                    <dd>{formatDateTimeIST(a.completedAt)}</dd>
                  </>
                )}
                {a.workSummary && (
                  <>
                    <dt>Work done</dt>
                    <dd style={{ whiteSpace: "pre-wrap" }}>{a.workSummary}</dd>
                  </>
                )}
                {a.materialsUsed && (
                  <>
                    <dt>Materials</dt>
                    <dd>{a.materialsUsed}</dd>
                  </>
                )}
              </dl>
              {evidence.length > 0 && (
                <>
                  <h3 style={{ marginTop: "1rem" }}>Completion evidence</h3>
                  <Attachments items={evidence} />
                </>
              )}
              {r.assignmentHistory.length > 1 && actor.role !== "RESIDENT" && (
                <details style={{ marginTop: "1rem" }}>
                  <summary className="small" style={{ cursor: "pointer" }}>
                    Assignment history ({r.assignmentHistory.length})
                  </summary>
                  <ul className="small" style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem" }}>
                    {r.assignmentHistory.map((h) => (
                      <li key={h.id}>
                        {h.providerName}: {ASSIGNMENT_STATUS_LABELS[h.status]} ({formatDateTimeIST(h.createdAt)})
                        {h.declineReason && <> · declined: {h.declineReason}</>}
                        {h.endReason && <> · {h.endReason}</>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          {r.feedback && (
            <section className="card" aria-labelledby="fb-h">
              <h2 id="fb-h">Resident feedback</h2>
              <p style={{ margin: 0 }}>
                <span aria-label={`${r.feedback.rating} out of 5 stars`} style={{ color: "var(--marigold-ink)", letterSpacing: "0.1em" }}>
                  {"★".repeat(r.feedback.rating)}
                  <span style={{ color: "var(--sand-2)" }}>{"★".repeat(5 - r.feedback.rating)}</span>
                </span>{" "}
                {r.feedback.comment}
              </p>
            </section>
          )}

          <section className="card" aria-labelledby="msg-h">
            <h2 id="msg-h">Messages</h2>
            {r.comments.length === 0 ? (
              <p className="muted small" style={{ margin: 0 }}>
                No messages yet. Use “Send a message” to contact everyone on this request.
              </p>
            ) : (
              r.comments.map((c) => (
                <div key={c.id} className={`comment${c.internal ? " internal" : c.isMine ? " mine" : ""}`}>
                  <div className="small muted">
                    <b>{c.isMine ? "You" : c.authorName}</b> · {formatDateTimeIST(c.createdAt)}
                    {c.internal && " · internal note (staff only)"}
                  </div>
                  <div style={{ whiteSpace: "pre-wrap" }}>{c.body}</div>
                </div>
              ))
            )}
          </section>
        </div>

        <div className="area-actions">
          <section className="card" aria-labelledby="actions-h">
            <h2 id="actions-h">{yourMove ? "Your next step" : "Actions"}</h2>
            <ActionPanel
              requestId={r.id}
              role={actor.role}
              status={r.status}
              actions={r.actions}
              sentQuote={r.quotes.find((q) => q.status === "SENT") ?? null}
              providerOptions={r.providerOptions}
              proposedVisitAt={a?.status === "OFFERED" ? (a.proposedVisitAt?.toISOString() ?? null) : null}
              scheduledVisitAt={a?.scheduledVisitAt?.toISOString() ?? null}
              quoteGate={r.quoteGate}
              currentProviderId={a && a.status !== "COMPLETED" ? a.provider.id : null}
              maxMb={getConfig().MAX_UPLOAD_MB}
            />
          </section>
        </div>

        <div className="area-history">
          <section className="card" aria-labelledby="hist-h">
            <h2 id="hist-h">History</h2>
            <ol className="timeline">
              {r.events.map((e) => (
                <li key={e.id}>
                  <span className={`tl-dot ${ROLE_DOT[e.actorRole] ?? ""}`} aria-hidden>
                    <Icon name={EVENT_ICON[e.action] ?? "info"} />
                  </span>
                  <div className="what">{e.summary}</div>
                  <div className="when">
                    {e.actorName} · {ROLE_SHORT[e.actorRole] ?? e.actorRole} · <time dateTime={new Date(e.createdAt).toISOString()}>{formatDateTimeIST(e.createdAt)}</time>
                  </div>
                  {e.fromStatus !== e.toStatus && e.toStatus && (
                    <div className="transition">
                      {e.fromStatus && <span>{STATUS_LABELS[e.fromStatus as RequestStatus]}</span>}
                      {e.fromStatus && <Icon name="arrow" />}
                      <b>{STATUS_LABELS[e.toStatus as RequestStatus]}</b>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}

function QuoteView({ q, compact = false }: { q: RequestDetail["quotes"][number]; compact?: boolean }) {
  return (
    <>
      {!compact && (
        <div style={{ marginBottom: "0.75rem" }}>
          <div className="amount-hero">{formatINR(q.totalPaise)}</div>
          <div className="small muted">
            Version {q.version} · including GST {q.taxRateBps / 100}% · sent {formatDateTimeIST(q.createdAt)}
          </div>
        </div>
      )}
      <div className={compact ? "" : "quote"}>
        <div className="table-wrap">
          <table className="quote-table">
            <caption className="sr-only">Quote version {q.version} line items</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col" className="num">
                  Qty
                </th>
                <th scope="col" className="num">
                  Rate
                </th>
                <th scope="col" className="num">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {q.items.map((it, j) => (
                <tr key={j}>
                  <td>{it.description}</td>
                  <td className="num">{it.quantity}</td>
                  <td className="num">{formatINR(it.unitPricePaise)}</td>
                  <td className="num">{formatINR(it.amountPaise)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={3}>Subtotal</td>
                <td className="num">{formatINR(q.subtotalPaise)}</td>
              </tr>
              <tr>
                <td colSpan={3}>GST {q.taxRateBps / 100}%</td>
                <td className="num">{formatINR(q.taxPaise)}</td>
              </tr>
              <tr className="quote-total">
                <td colSpan={3}>Total</td>
                <td className="num">{formatINR(q.totalPaise)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      {q.notes && (
        <p className="small" style={{ margin: "0.75rem 0 0" }}>
          <b>Note:</b> {q.notes}
        </p>
      )}
      {q.responseNote && (
        <p className="small muted" style={{ margin: "0.5rem 0 0" }}>
          Resident response ({formatDateTimeIST(q.respondedAt)}): {q.responseNote}
        </p>
      )}
    </>
  );
}

function Attachments({ items }: { items: { id: string; originalName: string; mimeType: string }[] }) {
  return (
    <div className="thumbs">
      {items.map((f) => (
        <a key={f.id} href={`/api/attachments/${f.id}`} target="_blank" rel="noreferrer" title={f.originalName} aria-label={`Open ${f.originalName}`}>
          {f.mimeType.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/attachments/${f.id}`} alt={f.originalName} loading="lazy" />
          ) : (
            <span className="file">
              <Icon name="file" /> PDF
              <br />
              {f.originalName}
            </span>
          )}
        </a>
      ))}
    </div>
  );
}
