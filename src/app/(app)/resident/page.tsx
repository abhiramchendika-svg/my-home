import Link from "next/link";
import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { listRequests, type RequestListItem } from "@/server/services/requests";
import { EmptyState, RequestCard, StatusBadge } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { asYourMove, unitLabel, type RequestStatus } from "@/lib/domain";

export const metadata = { title: "My requests" };

/** What the resident should do next, in order of urgency. */
const CTA: Partial<Record<RequestStatus, string>> = {
  QUOTED: "Review the quote",
  WORK_COMPLETED: "Confirm the fix",
  NEEDS_INFO: "Answer the desk's question",
  RESOLVED: "Rate the service",
};
const URGENCY: RequestStatus[] = ["WORK_COMPLETED", "QUOTED", "NEEDS_INFO", "RESOLVED"];

function Section({ title, items }: { title: string; items: RequestListItem[] }) {
  if (!items.length) return null;
  return (
    <section aria-label={title}>
      <div className="section-title">
        <h2>{title}</h2>
        <span className="count-pill">{items.length}</span>
      </div>
      <ul className="req-list">
        {items.map((r) => (
          <RequestCard key={r.id} r={r} viewer="resident" />
        ))}
      </ul>
    </section>
  );
}

export default async function ResidentHome() {
  const actor = await requirePageActor(["RESIDENT"]);
  const [items, unit] = await Promise.all([
    listRequests(actor),
    actor.unitId ? prisma.unit.findUnique({ where: { id: actor.unitId } }) : null,
  ]);
  const needsYou = items
    .filter((r) => r.next.responsible === "RESIDENT")
    .sort((a, b) => URGENCY.indexOf(a.status) - URGENCY.indexOf(b.status));
  const spotlight = needsYou[0];
  const inProgress = items.filter((r) => r.status !== "RESOLVED" && r.status !== "CANCELLED" && r.next.responsible !== "RESIDENT");
  const closed = items.filter((r) => (r.status === "RESOLVED" || r.status === "CANCELLED") && r.next.responsible !== "RESIDENT");
  const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">{unit ? unitLabel(unit) : "No flat linked"}</p>
          <h1>
            {greeting}, {actor.name.split(" ")[0]}
          </h1>
        </div>
        <Link href="/resident/new" className="btn btn-primary">
          <Icon name="plus" /> New request
        </Link>
      </div>

      {spotlight ? (
        <section className="spotlight" aria-labelledby="spot-h">
          <p className="eyebrow">Needs you{needsYou.length > 1 ? ` · 1 of ${needsYou.length}` : ""}</p>
          <h2 id="spot-h">{spotlight.title}</h2>
          <p>
            {asYourMove(spotlight.next.label)}. <span className="meta">{spotlight.refCode}</span>
          </p>
          <div className="row" style={{ position: "relative", zIndex: 1 }}>
            <Link href={`/requests/${spotlight.id}`} className="btn btn-primary">
              {CTA[spotlight.status] ?? "Open request"} <Icon name="arrow" />
            </Link>
            <StatusBadge status={spotlight.status} />
          </div>
        </section>
      ) : (
        items.length > 0 && (
          <div className="alert alert-success" role="status">
            <Icon name="check" />
            <div>You&apos;re all caught up. Nothing needs your action right now.</div>
          </div>
        )
      )}

      {items.length === 0 && (
        <EmptyState title="No requests yet">
          <p>Leaking tap, faulty switch or a stuck door? Raise a request and the operations desk will take it from there.</p>
          <Link href="/resident/new" className="btn btn-primary">
            <Icon name="plus" /> Raise your first request
          </Link>
        </EmptyState>
      )}

      <Section title="Waiting on you" items={needsYou.slice(1)} />
      <Section title="In progress" items={inProgress} />
      <Section title="Closed" items={closed} />

      {inProgress.length > 0 && (
        <p className="small muted" style={{ marginTop: "1.5rem" }}>
          Progress bars show each request&apos;s stage: raised, reviewed, approved, scheduled, work done, resolved.
        </p>
      )}
    </>
  );
}
