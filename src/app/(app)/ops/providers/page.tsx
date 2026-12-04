import { requirePageActor } from "@/server/auth/current";
import { listProviders } from "@/server/services/admin";
import { formatIndianMobile } from "@/lib/domain";
import { DemoBadge, EmptyState, VerificationBadge } from "@/components/ui";

export const metadata = { title: "Providers" };

export default async function OpsProviders() {
  const actor = await requirePageActor(["OPS_MANAGER"]);
  const providers = await listProviders(actor);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Service providers</h1>
          <p>Read-only directory. Community admins manage provider records and verification.</p>
        </div>
      </div>
      {providers.length === 0 ? (
        <EmptyState title="No providers yet" />
      ) : (
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table className="table">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Trades</th>
                <th>Phone</th>
                <th>Verification</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {providers.map((p) => (
                <tr key={p.id}>
                  <td>
                    <b>{p.name}</b> <DemoBadge show={p.isDemo} />
                    <div className="small muted">{p.contactName}</div>
                  </td>
                  <td className="small">{p.categories.map((c) => c.category.name).join(", ") || "—"}</td>
                  <td className="small">{formatIndianMobile(p.phone)}</td>
                  <td>
                    <VerificationBadge status={p.verificationStatus} />
                    {p.verificationNote && <div className="small muted">{p.verificationNote}</div>}
                  </td>
                  <td>{p.active ? "Active" : "Inactive"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
