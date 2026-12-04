import { requirePageActor } from "@/server/auth/current";
import { listUnits } from "@/server/services/admin";
import { DemoBadge, EmptyState } from "@/components/ui";
import { ToggleActive, UnitForm } from "@/components/AdminForms";

export const metadata = { title: "Units" };

export default async function UnitsPage() {
  const actor = await requirePageActor(["ADMIN"]);
  const units = await listUnits(actor);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Flats</h1>
          <p>{units.length} flats in {actor.communityName}</p>
        </div>
      </div>
      <div className="admin-layout">
        <div>
          {units.length === 0 ? (
            <EmptyState title="No flats yet">Add the first flat using the form.</EmptyState>
          ) : (
            <div className="card table-wrap" style={{ padding: 0 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Tower</th>
                    <th>Flat</th>
                    <th>Floor</th>
                    <th>Residents</th>
                    <th>Status</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {units.map((u) => (
                    <tr key={u.id}>
                      <td>{u.tower}</td>
                      <td>
                        {u.flatNumber} <DemoBadge show={u.isDemo} />
                      </td>
                      <td>{u.floor ?? "—"}</td>
                      <td className="small">{u.memberships.map((m) => m.user.name).join(", ") || <span className="muted">None</span>}</td>
                      <td>{u.active ? "Active" : "Inactive"}</td>
                      <td>
                        <ToggleActive resource="units" id={u.id} active={u.active} label={`flat ${u.tower}-${u.flatNumber}`} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <section className="card" aria-labelledby="add-unit">
          <h2 id="add-unit">Add a flat</h2>
          <UnitForm />
        </section>
      </div>
    </>
  );
}
