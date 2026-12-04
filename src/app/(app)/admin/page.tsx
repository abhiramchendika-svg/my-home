import Link from "next/link";
import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { queueSummary } from "@/server/services/requests";
import { recentAdminEvents } from "@/server/services/admin";
import { OPEN_STATUSES } from "@/lib/domain";
import { formatDateTimeIST } from "@/lib/format";
import { outboxSummary } from "@/server/services/channels";
import { RetryOutbox } from "@/components/AdminForms";
import { Icon } from "@/components/Icon";

export const metadata = { title: "Admin" };

export default async function AdminHome() {
  const actor = await requirePageActor(["ADMIN"]);
  const cid = actor.communityId;
  const [units, members, categories, providers, unverified, summary, events, outbox] = await Promise.all([
    prisma.unit.count({ where: { communityId: cid, active: true } }),
    prisma.membership.count({ where: { communityId: cid, active: true } }),
    prisma.category.count({ where: { communityId: cid, active: true } }),
    prisma.provider.count({ where: { communityId: cid, active: true } }),
    prisma.provider.count({ where: { communityId: cid, active: true, verificationStatus: { not: "VERIFIED" } } }),
    queueSummary(actor),
    recentAdminEvents(actor),
    outboxSummary(cid),
  ]);
  const open = OPEN_STATUSES.reduce((s, st) => s + (summary.counts[st] ?? 0), 0);
  const failed = outbox.counts.FAILED ?? 0;
  // The single most important thing for an admin to look at, from real data.
  const attention =
    failed > 0
      ? { eyebrow: "Delivery problem", title: `${failed} email/SMS notification${failed > 1 ? "s" : ""} failed`, body: "In-app notifications were delivered; the external copies were not. Review the errors below and retry.", href: "#outbox-h", cta: "Review failures" }
      : summary.escalated > 0
        ? { eyebrow: "Escalations", title: `${summary.escalated} escalated request${summary.escalated > 1 ? "s" : ""} still open`, body: "The operations desk flagged these as urgent.", href: "/ops?status=open", cta: "Open the request list" }
        : unverified > 0
          ? { eyebrow: "Provider verification", title: `${unverified} active provider${unverified > 1 ? "s are" : " is"} not verified`, body: "Residents see an honest “not verified” label until you record the checks you've done.", href: "/admin/providers", cta: "Review providers" }
          : null;
  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">{actor.communityName}</p>
          <h1>Community admin</h1>
        </div>
      </div>
      {attention ? (
        <section className="spotlight" aria-labelledby="attn-h">
          <p className="eyebrow">{attention.eyebrow}</p>
          <h2 id="attn-h">{attention.title}</h2>
          <p>{attention.body}</p>
          <Link href={attention.href} className="btn btn-primary">
            {attention.cta} <Icon name="arrow" />
          </Link>
        </section>
      ) : (
        <div className="alert alert-success" role="status">
          <Icon name="check" />
          <div>Nothing needs your attention: no failed notifications, open escalations or unverified providers.</div>
        </div>
      )}
      <div className="stats">
        <Link className="stat" href="/admin/units">
          <b>{units}</b>
          <span>Active flats</span>
        </Link>
        <Link className="stat" href="/admin/members">
          <b>{members}</b>
          <span>Active members</span>
        </Link>
        <Link className="stat" href="/admin/categories">
          <b>{categories}</b>
          <span>Service categories</span>
        </Link>
        <Link className="stat" href="/admin/providers">
          <b>{providers}</b>
          <span>Active providers ({unverified} not verified)</span>
        </Link>
        <Link className="stat" href="/ops">
          <b>{open}</b>
          <span>Open requests (read-only)</span>
        </Link>
        <div className="stat">
          <b>{summary.escalated}</b>
          <span>Escalated</span>
        </div>
      </div>
      <section className="card" aria-labelledby="outbox-h">
        <h2 id="outbox-h">External notifications (email / SMS)</h2>
        {outbox.channels.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No email or SMS provider is configured. Members receive in-app notifications only.
          </p>
        ) : (
          <>
            <p className="small">
              Channels: {outbox.channels.join(", ")} · Sent {outbox.counts.SENT ?? 0} · Pending {outbox.counts.PENDING ?? 0} · Failed{" "}
              <b style={{ color: outbox.counts.FAILED ? "var(--danger)" : undefined }}>{outbox.counts.FAILED ?? 0}</b> · Not delivered
              (development adapter) {outbox.counts.NOT_DELIVERED ?? 0}
            </p>
            {outbox.recentFailures.length > 0 && (
              <>
                <ul className="small">
                  {outbox.recentFailures.map((f) => (
                    <li key={f.id}>
                      {f.channel}: {f.title} – {f.lastError} ({f.attempts} attempts, {formatDateTimeIST(f.updatedAt)})
                    </li>
                  ))}
                </ul>
                <RetryOutbox />
              </>
            )}
          </>
        )}
      </section>
      <section className="card" aria-labelledby="recent-h">
        <h2 id="recent-h">Recent directory changes</h2>
        {events.length === 0 ? (
          <p className="muted small">No changes yet.</p>
        ) : (
          <ol className="timeline">
            {events.map((e) => (
              <li key={e.id}>
                <div className="when">
                  {formatDateTimeIST(e.createdAt)} · {e.actorName}
                </div>
                <div className="small">{e.summary}</div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
