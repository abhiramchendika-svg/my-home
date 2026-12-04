import { requirePageActor } from "@/server/auth/current";
import { listCategories } from "@/server/services/admin";
import { DemoBadge, EmptyState } from "@/components/ui";
import { CategoryForm, ToggleActive } from "@/components/AdminForms";

export const metadata = { title: "Categories" };

export default async function CategoriesPage() {
  const actor = await requirePageActor(["ADMIN"]);
  const cats = await listCategories(actor);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Service categories</h1>
          <p>Residents choose from active categories when raising a request.</p>
        </div>
      </div>
      <div className="admin-layout">
        <div>
          {cats.length === 0 ? (
            <EmptyState title="No categories yet" />
          ) : (
            <div className="card table-wrap" style={{ padding: 0 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="num">Target response</th>
                    <th className="num">Requests</th>
                    <th className="num">Providers</th>
                    <th>Status</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {cats.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <b>{c.name}</b> <DemoBadge show={c.isDemo} />
                        {c.description && <div className="small muted">{c.description}</div>}
                      </td>
                      <td className="num">{c.defaultResponseHours} h</td>
                      <td className="num">{c._count.requests}</td>
                      <td className="num">{c._count.providers}</td>
                      <td>{c.active ? "Active" : "Disabled"}</td>
                      <td>
                        <ToggleActive resource="categories" id={c.id} active={c.active} label={c.name} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <section className="card" aria-labelledby="add-cat">
          <h2 id="add-cat">Add a category</h2>
          <CategoryForm />
        </section>
      </div>
    </>
  );
}
