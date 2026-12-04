import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { listProviders } from "@/server/services/admin";
import { formatIndianMobile } from "@/lib/domain";
import { formatDateTimeIST } from "@/lib/format";
import { DemoBadge, EmptyState, VerificationBadge } from "@/components/ui";
import { ProviderCreateForm, ToggleActive, VerificationForm } from "@/components/AdminForms";

export const metadata = { title: "Providers" };

export default async function ProvidersPage() {
  const actor = await requirePageActor(["ADMIN"]);
  const [providers, categories] = await Promise.all([
    listProviders(actor),
    prisma.category.findMany({ where: { communityId: actor.communityId, active: true }, orderBy: { name: "asc" } }),
  ]);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Service providers</h1>
          <p>
            A provider record does not mean the person has been background-checked. Verification status is set explicitly and every change is
            recorded below.
          </p>
        </div>
      </div>
      <div className="admin-layout">
        <div>
          {providers.length === 0 && <EmptyState title="No providers yet" />}
          {providers.map((p) => (
            <section key={p.id} className="card" aria-labelledby={`prov-${p.id}`}>
              <div className="spread">
                <h2 id={`prov-${p.id}`} style={{ margin: 0 }}>
                  {p.name} <DemoBadge show={p.isDemo} />
                </h2>
                <VerificationBadge status={p.verificationStatus} />
              </div>
              <dl className="facts small" style={{ margin: "0.75rem 0" }}>
                <dt>Contact</dt>
                <dd>
                  {p.contactName} · {formatIndianMobile(p.phone)}
                </dd>
                <dt>Trades</dt>
                <dd>{p.categories.map((c) => c.category.name).join(", ") || "—"}</dd>
                <dt>Logins</dt>
                <dd>{p.memberships.map((m) => m.user.email).join(", ") || "None – add one under Members"}</dd>
                <dt>Jobs</dt>
                <dd>{p._count.assignments} assignment(s)</dd>
                <dt>Status</dt>
                <dd className="row">
                  {p.active ? "Active" : "Inactive"} <ToggleActive resource="providers" id={p.id} active={p.active} label={p.name} />
                </dd>
              </dl>
              <VerificationForm providerId={p.id} current={p.verificationStatus} />
              <details style={{ marginTop: "0.75rem" }}>
                <summary className="small">Verification & audit history ({p.history.length})</summary>
                <ol className="timeline" style={{ marginTop: "0.5rem" }}>
                  {p.history.map((h) => (
                    <li key={h.id}>
                      <div className="when">
                        {formatDateTimeIST(h.createdAt)} · {h.actorName}
                      </div>
                      <div className="small">{h.summary}</div>
                    </li>
                  ))}
                </ol>
              </details>
            </section>
          ))}
        </div>
        <section className="card" aria-labelledby="add-prov">
          <h2 id="add-prov">Add a provider</h2>
          <ProviderCreateForm categories={categories.map((c) => ({ id: c.id, name: c.name }))} />
        </section>
      </div>
    </>
  );
}
