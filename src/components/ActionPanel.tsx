"use client";
// Renders only the workflow actions the server reports as available for this
// user right now. Every form posts to /api/requests/[id]/actions, where the
// same rules are enforced again.
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { PRIORITIES, PRIORITY_LABELS, VERIFICATION_LABELS, type ActionType, type RequestStatus, type Role, type VerificationStatus } from "@/lib/domain";
import { formatINR, toISTLocalInput } from "@/lib/format";
import { api, ApiError, newIdempotencyKey } from "./api";
import { Icon } from "./Icon";

interface Props {
  requestId: string;
  role: Role;
  status: RequestStatus;
  actions: ActionType[];
  sentQuote: { id: string; version: number; totalPaise: number } | null;
  providerOptions: { id: string; name: string; verificationStatus: string; matchesCategory: boolean }[];
  proposedVisitAt: string | null;
  scheduledVisitAt: string | null;
  quoteGate: boolean;
  currentProviderId: string | null;
  maxMb: number;
}

const PHOTO_STATUSES: RequestStatus[] = ["SUBMITTED", "NEEDS_INFO", "TRIAGED", "REOPENED"];

export function ActionPanel(p: Props) {
  const router = useRouter();
  const [flash, setFlash] = useState<string | null>(null);
  const has = (a: ActionType) => p.actions.includes(a);
  const nowLocal = toISTLocalInput(new Date());

  async function run(body: Record<string, unknown>, done: string, idempotencyKey?: string) {
    try {
      await api(`/api/requests/${p.requestId}/actions`, { body, idempotencyKey });
    } catch (e) {
      // Someone else changed this request: reload it so the visible actions match reality.
      if (e instanceof ApiError && e.isStale) {
        setFlash(null);
        router.refresh();
        throw new ApiError(`${e.message} The page has been refreshed with the latest status.`, e.code, e.status);
      }
      throw e;
    }
    setFlash(done);
    router.refresh();
  }

  const canUploadPhotos = p.role === "RESIDENT" && PHOTO_STATUSES.includes(p.status);
  if (p.actions.length === 0 && !canUploadPhotos) {
    return (
      <>
        {flash && <Flash text={flash} />}
        <p className="muted small" style={{ margin: 0 }}>
          {p.role === "ADMIN"
            ? "Admins have read-only access to requests. Workflow actions are handled by operations managers."
            : p.status === "RESOLVED" || p.status === "CANCELLED"
              ? "This request is closed. Its full history is kept below."
              : "Nothing for you to do right now. You'll get a notification when it's your turn."}
        </p>
      </>
    );
  }

  return (
    <div>
      {flash && <Flash text={flash} />}

      {has("triage") && (
        <ActionForm
          title="Review & set priority"
          primary
          submitLabel="Save review"
          onSubmit={(fd, k) =>
            run(
              {
                type: "triage",
                priority: fd.get("priority"),
                expectedResponseHours: Number(fd.get("hours")),
                isChargeable: fd.get("chargeable") === "on",
                note: fd.get("note") || undefined,
              },
              "Review saved.",
              k,
            )
          }
        >
          <div className="field-row">
            <div className="field">
              <label htmlFor="tr-priority">Priority</label>
              <select id="tr-priority" name="priority" defaultValue="NORMAL">
                {PRIORITIES.map((x) => (
                  <option key={x} value={x}>
                    {PRIORITY_LABELS[x]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="tr-hours">Expected response within</label>
              <select id="tr-hours" name="hours" defaultValue="24">
                {[2, 4, 6, 8, 24, 48, 72].map((h) => (
                  <option key={h} value={h}>
                    {h < 24 ? `${h} hours` : `${h / 24} day${h > 24 ? "s" : ""}`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label className="check">
              <input type="checkbox" name="chargeable" defaultChecked />
              <span>
                Paid job – resident must approve a quote first
                <br />
                <span className="hint">Untick for no-charge work (warranty, society AMC).</span>
              </span>
            </label>
          </div>
          <TextArea name="note" label="Note to resident (optional)" required={false} />
        </ActionForm>
      )}

      {has("request_info") && (
        <ActionForm
          title="Ask resident for more info"
          submitLabel="Send question"
          onSubmit={(fd, k) =>
            run({ type: "request_info", question: fd.get("question") }, "Question sent to the resident.", k)}
        >
          <TextArea name="question" label="What do you need to know?" minLength={5} />
        </ActionForm>
      )}

      {has("provide_info") && (
        <ActionForm
          title="Reply to operations"
          primary
          submitLabel="Send reply"
          onSubmit={(fd, k) =>
            run({ type: "provide_info", answer: fd.get("answer") }, "Reply sent. The request is back with operations.", k)}
        >
          <TextArea name="answer" label="Your answer" minLength={2} />
        </ActionForm>
      )}

      {has("send_quote") && (
        <QuoteBuilder
          revising={p.status === "QUOTED"}
          onSend={(body, k) => run(body, p.status === "QUOTED" ? "Revised quote sent; the previous one is superseded." : "Quote sent to the resident.", k)}
        />
      )}

      {has("approve_quote") && p.sentQuote && (
        <ActionForm
          title={`Approve quote (${formatINR(p.sentQuote.totalPaise)})`}
          primary
          submitLabel={`Approve ${formatINR(p.sentQuote.totalPaise)}`}
          onSubmit={(fd, k) =>
            run({ type: "approve_quote", quoteId: p.sentQuote!.id, note: fd.get("note") || undefined }, "Quote approved. Operations will assign a provider.", k)
          }
        >
          <p className="small">By approving you agree to pay this amount for the work described. Payment is settled outside this app.</p>
          <TextArea name="note" label="Note (optional)" required={false} />
        </ActionForm>
      )}

      {has("decline_quote") && p.sentQuote && (
        <ActionForm
          title="Decline quote"
          danger
          submitLabel="Decline quote"
          onSubmit={(fd, k) =>
            run({ type: "decline_quote", quoteId: p.sentQuote!.id, reason: fd.get("reason") }, "Quote declined.", k)}
        >
          <TextArea name="reason" label="Why are you declining?" />
        </ActionForm>
      )}

      {(has("assign") || has("reassign")) && (
        <ProviderForm
          mode={has("assign") ? "assign" : "reassign"}
          options={p.providerOptions.filter((o) => o.id !== p.currentProviderId)}
          quoteGate={p.quoteGate}
          onSubmit={(body, k) => run(body, has("assign") ? "Provider assigned." : "Provider reassigned.", k)}
        />
      )}

      {has("schedule") && (
        <ActionForm
          title={p.status === "SCHEDULED" ? "Reschedule visit" : "Suggest a visit time"}
          submitLabel="Save visit time"
          onSubmit={(fd, k) =>
            run({ type: "schedule", visitAt: fd.get("visitAt"), note: fd.get("note") || undefined }, "Visit time saved.", k)}
        >
          <DateTime name="visitAt" min={nowLocal} defaultValue={toISTLocalInput(p.scheduledVisitAt)} />
          <TextArea name="note" label="Note (optional)" required={false} />
        </ActionForm>
      )}

      {has("accept_job") && (
        <ActionForm
          title="Accept job & confirm visit"
          primary
          submitLabel="Accept job"
          onSubmit={(fd, k) =>
            run({ type: "accept_job", visitAt: fd.get("visitAt"), note: fd.get("note") || undefined }, "Job accepted and visit scheduled.", k)}
        >
          {p.proposedVisitAt && <p className="small">Operations suggested this time; change it if needed.</p>}
          <DateTime name="visitAt" min={nowLocal} defaultValue={toISTLocalInput(p.proposedVisitAt)} />
          <TextArea name="note" label="Note (optional)" required={false} />
        </ActionForm>
      )}

      {has("decline_job") && (
        <ActionForm
          title="Decline job"
          danger
          submitLabel="Decline job"
          onSubmit={(fd, k) =>
            run({ type: "decline_job", reason: fd.get("reason") }, "Job declined. Operations will reassign it.", k)}
        >
          <TextArea name="reason" label="Reason" />
        </ActionForm>
      )}

      {has("start_work") && (
        <ActionForm
          title="Start work"
          primary
          submitLabel="Mark work started"
          onSubmit={(fd, k) =>
            run({ type: "start_work", note: fd.get("note") || undefined }, "Work marked as started.", k)}
        >
          <TextArea name="note" label="Note (optional)" required={false} />
        </ActionForm>
      )}

      {has("propose_time") && (
        <ActionForm
          title="Change visit time"
          submitLabel="Propose new time"
          onSubmit={(fd, k) =>
            run({ type: "propose_time", visitAt: fd.get("visitAt"), reason: fd.get("reason") }, "Visit time updated.", k)}
        >
          <DateTime name="visitAt" min={nowLocal} defaultValue={toISTLocalInput(p.scheduledVisitAt)} />
          <TextArea name="reason" label="Reason for the change" />
        </ActionForm>
      )}

      {has("complete_work") && (
        <ActionForm
          title="Complete job"
          primary
          submitLabel="Submit completion"
          onSubmit={async (fd, k) => {
            const files = fd.getAll("evidence").filter((f) => f instanceof File && f.size > 0);
            if (files.length) {
              const up = new FormData();
              files.forEach((f) => up.append("files", f));
              await api(`/api/requests/${p.requestId}/attachments`, { form: up });
            }
            await run(
              { type: "complete_work", workSummary: fd.get("workSummary"), materialsUsed: fd.get("materials") || undefined },
              "Completion submitted. The resident has been asked to confirm.",
              k,
            );
          }}
        >
          <TextArea name="workSummary" label="Work performed" minLength={10} />
          <div className="field">
            <label htmlFor="cw-materials">Materials used (optional)</label>
            <input id="cw-materials" name="materials" type="text" maxLength={1000} />
          </div>
          <div className="field">
            <label htmlFor="cw-evidence">
              Evidence <span className="hint">(optional) – photos or PDF invoice, up to 4 files, {p.maxMb} MB each</span>
            </label>
            <input id="cw-evidence" name="evidence" type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" />
          </div>
        </ActionForm>
      )}

      {has("confirm_resolution") && (
        <ActionForm
          title="Confirm it's fixed"
          primary
          submitLabel="Confirm resolved"
          onSubmit={(fd, k) =>
            run(
              {
                type: "confirm_resolution",
                rating: fd.get("rating") ? Number(fd.get("rating")) : undefined,
                comment: fd.get("comment") || undefined,
              },
              "Thanks! The request is resolved.",
              k,
            )
          }
        >
          <Rating required={false} />
          <TextArea name="comment" label="Comment (optional)" required={false} />
        </ActionForm>
      )}

      {has("reopen") && (
        <ActionForm
          title="Not fixed – reopen"
          danger
          submitLabel="Reopen request"
          onSubmit={(fd, k) =>
            run({ type: "reopen", reason: fd.get("reason") }, "Request reopened. Operations will follow up.", k)}
        >
          <TextArea name="reason" label="What is still wrong?" minLength={5} />
        </ActionForm>
      )}

      {has("feedback") && (
        <ActionForm
          title="Rate this service"
          primary
          submitLabel="Submit rating"
          onSubmit={(fd, k) =>
            run({ type: "feedback", rating: Number(fd.get("rating")), comment: fd.get("comment") || undefined }, "Thanks for your feedback!", k)}
        >
          <Rating required />
          <TextArea name="comment" label="Comment (optional)" required={false} />
        </ActionForm>
      )}

      {canUploadPhotos && (
        <ActionForm
          title="Add photos"
          submitLabel="Upload photos"
          onSubmit={async (fd) => {
            const files = fd.getAll("files").filter((f) => f instanceof File && f.size > 0);
            if (!files.length) throw new Error("Choose at least one photo.");
            const up = new FormData();
            files.forEach((f) => up.append("files", f));
            await api(`/api/requests/${p.requestId}/attachments`, { form: up });
            setFlash("Photos uploaded.");
            router.refresh();
          }}
        >
          <div className="field">
            <label htmlFor="ph-files">Photos (JPEG/PNG/WebP, up to 4, {p.maxMb} MB each)</label>
            <input id="ph-files" name="files" type="file" multiple accept="image/jpeg,image/png,image/webp" required />
          </div>
        </ActionForm>
      )}

      {has("comment") && (
        <ActionForm
          title="Send a message"
          submitLabel="Send"
          onSubmit={(fd, k) =>
            run({ type: "comment", body: fd.get("body"), internal: fd.get("internal") === "on" }, "Message posted.", k)}
        >
          <TextArea name="body" label="Message" minLength={1} />
          {p.role === "OPS_MANAGER" && (
            <div className="field">
              <label className="check">
                <input type="checkbox" name="internal" /> Internal note (visible to operations only)
              </label>
            </div>
          )}
        </ActionForm>
      )}

      {has("escalate") && (
        <ActionForm
          title="Escalate"
          danger
          submitLabel="Escalate to urgent"
          onSubmit={(fd, k) =>
            run({ type: "escalate", reason: fd.get("reason") }, "Escalated. Admins have been notified.", k)}
        >
          <TextArea name="reason" label="Reason for escalation" />
        </ActionForm>
      )}

      {has("cancel") && (
        <ActionForm
          title="Cancel request"
          danger
          submitLabel="Cancel request"
          onSubmit={(fd, k) =>
            run({ type: "cancel", reason: fd.get("reason") }, "Request cancelled.", k)}
        >
          <TextArea name="reason" label="Reason for cancelling" />
        </ActionForm>
      )}
    </div>
  );
}

function Flash({ text }: { text: string }) {
  return (
    <div className="alert alert-success" role="status">
      <Icon name="check" />
      <div>{text}</div>
    </div>
  );
}

function ActionForm({
  title,
  primary,
  danger,
  submitLabel,
  onSubmit,
  children,
}: {
  title: string;
  primary?: boolean;
  danger?: boolean;
  submitLabel: string;
  onSubmit: (fd: FormData, idempotencyKey: string) => Promise<unknown>;
  children: React.ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Same key for retries of one submission (e.g. after a network error), new key after success.
  const [attemptKey, setAttemptKey] = useState(newIdempotencyKey);
  return (
    <details className={`action${primary ? " primary" : ""}${danger ? " danger" : ""}`} open={primary}>
      <summary>{title}</summary>
      <div className="body">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            if (pending) return;
            setPending(true);
            setError(null);
            try {
              await onSubmit(new FormData(form), attemptKey);
              setAttemptKey(newIdempotencyKey());
              form.reset();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setPending(false);
            }
          }}
        >
          {error && (
            <div className="alert alert-error" role="alert">
              <Icon name="alert" />
              <div>{error}</div>
            </div>
          )}
          {children}
          <button className={`btn ${danger ? "btn-danger" : primary ? "btn-primary" : "btn-secondary"} btn-block`} disabled={pending}>
            {pending ? (
              <>
                <span className="spin" aria-hidden /> Working…
              </>
            ) : (
              submitLabel
            )}
          </button>
        </form>
      </div>
    </details>
  );
}

function TextArea({
  name,
  label,
  required = true,
  minLength,
}: {
  name: string;
  label: string;
  required?: boolean;
  minLength?: number;
}) {
  const id = useId();
  // Mirrors the server's minimums (src/server/validation.ts) so bad input is caught before any upload happens.
  const min = minLength ?? (required ? 3 : undefined);
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {min && min > 1 ? <span className="hint"> (at least {min} characters)</span> : null}
      </label>
      <textarea id={id} name={name} required={required} minLength={min} maxLength={2000} />
    </div>
  );
}

function DateTime({ name, min, defaultValue }: { name: string; min: string; defaultValue?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Visit date & time (IST)</label>
      {/* `min` is computed from the current time, which differs between server render and hydration. */}
      <input id={id} name={name} type="datetime-local" required min={min} defaultValue={defaultValue || undefined} suppressHydrationWarning />
    </div>
  );
}

function Rating({ required }: { required: boolean }) {
  return (
    <fieldset>
      <legend>Rating{required ? "" : " (optional)"}</legend>
      <div className="row">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="check" style={{ fontWeight: 500 }}>
            <input type="radio" name="rating" value={n} required={required} aria-label={`${n} star${n > 1 ? "s" : ""}`} /> {n}★
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ProviderForm({
  mode,
  options,
  quoteGate,
  onSubmit,
}: {
  mode: "assign" | "reassign";
  options: Props["providerOptions"];
  quoteGate: boolean;
  onSubmit: (body: Record<string, unknown>, idempotencyKey: string) => Promise<void>;
}) {
  return (
    <ActionForm
      title={mode === "assign" ? "Assign provider" : "Reassign to another provider"}
      primary={mode === "assign"}
      submitLabel={mode === "assign" ? "Assign" : "Reassign"}
      onSubmit={(fd, k) =>
        onSubmit(
          mode === "assign"
            ? { type: "assign", providerId: fd.get("providerId"), note: fd.get("note") || undefined }
            : { type: "reassign", providerId: fd.get("providerId"), reason: fd.get("reason") },
          k,
        )
      }
    >
      {quoteGate && (
        <div className="alert alert-warn">This is a paid job without an approved quote. Assignment will be refused until the resident approves.</div>
      )}
      {options.length === 0 ? (
        <p className="small">No eligible providers. Add or activate providers in the admin screens.</p>
      ) : (
        <div className="field">
          <label htmlFor={`${mode}-provider`}>Provider</label>
          <select id={`${mode}-provider`} name="providerId" required defaultValue="">
            <option value="" disabled>
              Choose a provider
            </option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} – {VERIFICATION_LABELS[o.verificationStatus as VerificationStatus]}
                {o.matchesCategory ? "" : " (other trade)"}
              </option>
            ))}
          </select>
        </div>
      )}
      {mode === "assign" ? <TextArea name="note" label="Note for provider (optional)" required={false} /> : <TextArea name="reason" label="Reason for reassignment" />}
    </ActionForm>
  );
}

interface Line {
  description: string;
  quantity: string;
  unitPrice: string;
}

function toPaise(rupees: string): number {
  const n = Number(rupees);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

function QuoteBuilder({
  onSend,
  revising,
}: {
  onSend: (body: Record<string, unknown>, idempotencyKey: string) => Promise<void>;
  revising: boolean;
}) {
  const [lines, setLines] = useState<Line[]>([{ description: "", quantity: "1", unitPrice: "" }]);
  const [gst, setGst] = useState(18);
  const items = lines.map((l) => ({
    description: l.description,
    quantity: Number(l.quantity),
    unitPricePaise: toPaise(l.unitPrice),
  }));
  const valid = items.every((i) => i.description.trim().length >= 2 && Number.isInteger(i.quantity) && i.quantity >= 1 && i.unitPricePaise >= 0);
  const subtotal = valid ? items.reduce((s, i) => s + i.quantity * i.unitPricePaise, 0) : 0;
  const tax = Math.round((subtotal * gst * 100) / 10_000);
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <ActionForm
      title={revising ? "Send a revised quote" : "Send quote"}
      primary={!revising}
      submitLabel={valid && subtotal > 0 ? `Send quote (${formatINR(subtotal + tax)})` : "Send quote"}
      onSubmit={async (fd, k) => {
        if (!valid) throw new Error("Each line needs a description, a whole-number quantity and a price.");
        await onSend(
          {
          type: "send_quote",
          items,
          taxRatePercent: gst,
          expectedTotalPaise: subtotal + tax,
          notes: fd.get("notes") || undefined,
          },
          k,
        );
        setLines([{ description: "", quantity: "1", unitPrice: "" }]);
      }}
    >
      {lines.map((l, i) => (
        <fieldset key={i}>
          <legend>Item {i + 1}</legend>
          <div className="field">
            <label htmlFor={`q-desc-${i}`}>Description</label>
            <input id={`q-desc-${i}`} type="text" value={l.description} onChange={(e) => set(i, { description: e.target.value })} required maxLength={200} />
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor={`q-qty-${i}`}>Qty</label>
              <input id={`q-qty-${i}`} type="number" min={1} max={999} step={1} value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor={`q-price-${i}`}>Rate (₹)</label>
              <input id={`q-price-${i}`} type="number" min={0} step="0.01" inputMode="decimal" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} required />
            </div>
          </div>
          {lines.length > 1 && (
            <button type="button" className="linklike small" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
              Remove item {i + 1}
            </button>
          )}
        </fieldset>
      ))}
      <button type="button" className="btn btn-secondary btn-small" onClick={() => setLines((ls) => [...ls, { description: "", quantity: "1", unitPrice: "" }])} disabled={lines.length >= 20}>
        + Add item
      </button>
      <div className="field" style={{ marginTop: "0.75rem" }}>
        <label htmlFor="q-gst">GST</label>
        <select id="q-gst" value={gst} onChange={(e) => setGst(Number(e.target.value))}>
          {[0, 5, 12, 18, 28].map((g) => (
            <option key={g} value={g}>
              {g}%
            </option>
          ))}
        </select>
      </div>
      <dl className="facts small" style={{ marginBottom: "0.75rem" }} aria-live="polite">
        <dt>Subtotal</dt>
        <dd>{formatINR(subtotal)}</dd>
        <dt>GST {gst}%</dt>
        <dd>{formatINR(tax)}</dd>
        <dt>
          <b>Total</b>
        </dt>
        <dd>
          <b>{formatINR(subtotal + tax)}</b>
        </dd>
      </dl>
      <div className="field">
        <label htmlFor="q-notes">Notes for resident (optional)</label>
        <textarea id="q-notes" name="notes" maxLength={1000} />
      </div>
    </ActionForm>
  );
}
