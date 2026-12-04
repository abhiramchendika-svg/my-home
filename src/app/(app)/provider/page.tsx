import Link from "next/link";
import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { listRequests, type RequestListItem } from "@/server/services/requests";
import { EmptyState, RequestCard, StatusBadge, VerificationBadge } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { unitLabel } from "@/lib/domain";
import { formatDateTimeIST } from "@/lib/format";

export const metadata = { title: "My jobs" };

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
          <RequestCard key={r.id} r={r} viewer="provider" />
        ))}
      </ul>
    </section>
  );
}

export default async function ProviderHome() {
  const actor = await requirePageActor(["PROVIDER"]);
  const [items, provider] = await Promise.all([
    listRequests(actor),
    actor.providerId ? prisma.provider.findUnique({ where: { id: actor.providerId } }) : null,
  ]);
  const offers = items.filter((r) => r.status === "ASSIGNED");
  const active = items
    .filter((r) => r.status === "SCHEDULED" || r.status === "IN_PROGRESS")
    .sort((a, b) => new Date(a.scheduledVisitAt ?? 0).getTime() - new Date(b.scheduledVisitAt ?? 0).getTime());
  const done = items.filter((r) => !["ASSIGNED", "SCHEDULED", "IN_PROGRESS"].includes(r.status));
  const inProgress = active.find((r) => r.status === "IN_PROGRESS");
  const spot = offers[0] ?? inProgress ?? active[0];
  const spotText = !spot
    ? null
    : spot.status === "ASSIGNED"
      ? { eyebrow: "New job offered", body: "Accept it and confirm a visit time, or decline with a reason.", cta: "Review the job" }
      : spot.status === "IN_PROGRESS"
        ? { eyebrow: "Work in progress", body: "Record the work done and add photos or an invoice when you finish.", cta: "Complete the job" }
        : spot.scheduledVisitAt && new Date(spot.scheduledVisitAt) < new Date()
          ? {
              eyebrow: "Visit overdue",
              body: `This visit was due ${formatDateTimeIST(spot.scheduledVisitAt)}. Start the work, or propose a new time so the resident knows.`,
              cta: "Update the job",
            }
          : {
              eyebrow: "Next visit",
              body: spot.scheduledVisitAt ? `Scheduled for ${formatDateTimeIST(spot.scheduledVisitAt)}.` : "Visit time confirmed.",
              cta: "Open job",
            };

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">{provider?.name ?? "Provider"}</p>
          <h1>My jobs</h1>
        </div>
        {provider && <VerificationBadge status={provider.verificationStatus} />}
      </div>

      {spot && spotText && (
        <section className="spotlight" aria-labelledby="spot-h">
          <p className="eyebrow">{spotText.eyebrow}</p>
          <h2 id="spot-h">{spot.title}</h2>
          <p>
            {spotText.body}{" "}
            <span className="meta">
              {unitLabel(spot.unit)} · {spot.category} · {spot.refCode}
            </span>
          </p>
          <div className="row" style={{ position: "relative", zIndex: 1 }}>
            <Link href={`/requests/${spot.id}`} className="btn btn-primary">
              {spotText.cta} <Icon name="arrow" />
            </Link>
            <StatusBadge status={spot.status} />
          </div>
        </section>
      )}

      {items.length === 0 && (
        <EmptyState title="No jobs assigned yet">
          <p>When the operations desk assigns you a job, it appears here and in your alerts.</p>
        </EmptyState>
      )}

      <Section title="New offers" items={offers.filter((r) => r !== spot)} />
      <Section title="Scheduled & in progress" items={active.filter((r) => r !== spot)} />
      <Section title="Completed" items={done} />
    </>
  );
}
