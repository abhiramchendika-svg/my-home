import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { listMembers } from "@/server/services/admin";
import { ROLE_LABELS, formatIndianMobile, unitLabel, type Role } from "@/lib/domain";
import { DemoBadge } from "@/components/ui";
import { MemberForm, ResetPassword, ToggleActive } from "@/components/AdminForms";

export const metadata = { title: "Members" };

export default async function MembersPage() {
  const actor = await requirePageActor(["ADMIN"]);
  const [members, units, providers] = await Promise.all([
    listMembers(actor),
    prisma.unit.findMany({ where: { communityId: actor.communityId, active: true }, orderBy: [{ tower: "asc" }, { flatNumber: "asc" }] }),
    prisma.provider.findMany({ where: { communityId: actor.communityId }, orderBy: { name: "asc" } }),
  ]);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Community members</h1>
          <p>Residents, operations staff, provider logins and admins.</p>
        </div>
      </div>
      <div className="admin-layout">
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Linked to</th>
                <th>Contact</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    {m.user.name} <DemoBadge show={m.user.isDemo} />
                  </td>
                  <td className="small">{ROLE_LABELS[m.role as Role]}</td>
                  <td className="small">{m.unit ? unitLabel(m.unit) : m.provider?.name ?? "—"}</td>
                  <td className="small">
                    {m.user.email}
                    <div className="muted">{formatIndianMobile(m.user.phone)}</div>
                  </td>
                  <td>{m.active ? "Active" : "Inactive"}</td>
                  <td>
                    {m.userId !== actor.userId && (
                      <div className="stack">
                        <ToggleActive resource="members" id={m.id} active={m.active} label={m.user.name} />
                        {m.active && <ResetPassword id={m.id} name={m.user.name} />}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <section className="card" aria-labelledby="add-member">
          <h2 id="add-member">Add a member</h2>
          <MemberForm units={units.map((u) => ({ id: u.id, label: unitLabel(u) }))} providers={providers.map((p) => ({ id: p.id, name: p.name }))} />
        </section>
      </div>
    </>
  );
}
