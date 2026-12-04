import Link from "next/link";
import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { listRequests, queueSummary } from "@/server/services/requests";
import { PRIORITIES, PRIORITY_LABELS, REQUEST_STATUSES, STATUS_LABELS, unitLabel, type RequestStatus } from "@/lib/domain";
import { formatDateTimeIST, relativeAge } from "@/lib/format";
import { DemoBadge, EmptyState, MiniJourney, PriorityBadge, Sla, StatusBadge } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { FilterPanel } from "@/components/FilterPanel";

export const metadata = { title: "Operations queue" };

type SP = Promise<Record<string, string | undefined>>;

export default async function OpsQueue({ searchParams }: { searchParams: SP }) {
  const actor = await requirePageActor(["OPS_MANAGER", "ADMIN"]);
  const sp = await searchParams;
  const filters = {
    status: sp.status ?? "open",
    priority: sp.priority || undefined,
    categoryId: sp.category || undefined,
    providerId: sp.provider || undefined,
    age: sp.age || undefined,
    q: sp.q || undefined,
  };
  const [items, summary, categories, providers] = await Promise.all([
    listRequests(actor, filters),
    queueSummary(actor),
    prisma.category.findMany({ where: { communityId: actor.communityId }, orderBy: { name: "asc" } }),
    prisma.provider.findMany({ where: { communityId: actor.communityId }, orderBy: { name: "asc" } }),
  ]);
  const c = summary.counts;
  const now = new Date();
  const activeFilters = [filters.priority, filters.categoryId, filters.providerId, filters.age, filters.q].filter(Boolean).length;
  const isOps = actor.role === "OPS_MANAGER";

  // Quick views, ordered by what the desk should look at first.
  const chips: { label: string; status: string; n: number }[] = [
    { label: "To review", status: "SUBMITTED", n: c.SUBMITTED ?? 0 },
    { label: "Quote to send", status: "TRIAGED,QUOTE_DECLINED", n: (c.TRIAGED ?? 0) + (c.QUOTE_DECLINED ?? 0) },
    { label: "To assign", status: "READY_TO_ASSIGN,REOPENED", n: (c.READY_TO_ASSIGN ?? 0) + (c.REOPENED ?? 0) },
    { label: "With resident", status: "NEEDS_INFO,QUOTED,WORK_COMPLETED", n: (c.NEEDS_INFO ?? 0) + (c.QUOTED ?? 0) + (c.WORK_COMPLETED ?? 0) },
    { label: "With provider", status: "ASSIGNED,SCHEDULED,IN_PROGRESS", n: (c.ASSIGNED ?? 0) + (c.SCHEDULED ?? 0) + (c.IN_PROGRESS ?? 0) },
  ];
  const deskTodo = (c.SUBMITTED ?? 0) + (c.TRIAGED ?? 0) + (c.QUOTE_DECLINED ?? 0) + (c.READY_TO_ASSIGN ?? 0) + (c.REOPENED ?? 0);

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">{actor.communityName}</p>
          <h1>{isOps ? "Operations queue" : "Requests"}</h1>
          <p>{isOps ? "Everything waiting on the desk, newest activity first. Times in IST." : "Read-only view of every request in your community."}</p>
        </div>
      </div>

      <div className="stats">
        <Link className={`stat${deskTodo ? " attention" : ""}`} href="/ops?status=SUBMITTED,TRIAGED,QUOTE_DECLINED,READY_TO_ASSIGN,REOPENED">
          <b>{deskTodo}</b>
          <span>Waiting on the desk</span>
        </Link>
        <div className={`stat${summary.overdue ? " alert" : ""}`}>
          <b>{summary.overdue}</b>
          <span>Past response target (marked in the list)</span>
        </div>
        <div className="stat">
          <b>{summary.escalated}</b>
          <span>Escalated, still open</span>
        </div>
        <Link className="stat" href="/ops?status=closed">
          <b>{(c.RESOLVED ?? 0) + (c.CANCELLED ?? 0)}</b>
          <span>Closed (all time)</span>
        </Link>
      </div>

      <nav className="chips" aria-label="Quick views">
        <Link className="chip" href="/ops?status=open" aria-current={filters.status === "open" ? "true" : undefined}>
          All open
        </Link>
        {chips.map((ch) => (
          <Link key={ch.label} className="chip" href={`/ops?status=${ch.status}`} aria-current={filters.status === ch.status ? "true" : undefined}>
            {ch.label} <span className="n">{ch.n}</span>
          </Link>
        ))}
      </nav>

      <FilterPanel active={activeFilters}>
        <form className="card filters" method="get" aria-label="Filter requests">
          <div>
            <label htmlFor="f-status">Status</label>
            <select id="f-status" name="status" defaultValue={filters.status}>
              <option value="open">All open</option>
              <option value="closed">Closed</option>
              <option value="all">Everything</option>
              {filters.status.includes(",") && (
                <option value={filters.status}>
                  {filters.status
                    .split(",")
                    .map((s) => STATUS_LABELS[s as RequestStatus] ?? s)
                    .join(" + ")}
                </option>
              )}
              {REQUEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="f-priority">Priority</label>
            <select id="f-priority" name="priority" defaultValue={filters.priority ?? ""}>
              <option value="">Any</option>
              <option value="UNSET">Not set</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="f-category">Category</label>
            <select id="f-category" name="category" defaultValue={filters.categoryId ?? ""}>
              <option value="">Any</option>
              {categories.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="f-provider">Provider</label>
            <select id="f-provider" name="provider" defaultValue={filters.providerId ?? ""}>
              <option value="">Any</option>
              {providers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="f-age">Raised</label>
            <select id="f-age" name="age" defaultValue={filters.age ?? ""}>
              <option value="">Any time</option>
              <option value="24h">Last 24 hours</option>
              <option value="3d">Last 3 days</option>
              <option value="7d">Last 7 days</option>
              <option value="older7d">Older than 7 days</option>
            </select>
          </div>
          <div>
            <label htmlFor="f-q">Search</label>
            <input id="f-q" name="q" type="text" placeholder="SR code or title" defaultValue={filters.q ?? ""} />
          </div>
          <div className="row">
            <button className="btn btn-ink btn-small">
              <Icon name="filter" /> Apply
            </button>
            <Link href="/ops" className="btn btn-secondary btn-small">
              Reset
            </Link>
          </div>
        </form>
      </FilterPanel>

      <p className="small muted" aria-live="polite" style={{ margin: "0 0 0.5rem" }}>
        Showing {items.length} request{items.length === 1 ? "" : "s"}
        {items.length === 200 ? " (first 200, refine the filters to see more)" : ""}
      </p>

      {items.length === 0 ? (
        <EmptyState title="Nothing matches these filters">
          <p>{filters.status === "open" && !activeFilters ? "The desk is clear. New requests appear here as residents raise them." : "Try a wider status or time range."}</p>
          {(activeFilters > 0 || filters.status !== "open") && (
            <Link href="/ops" className="btn btn-secondary">
              Clear filters
            </Link>
          )}
        </EmptyState>
      ) : (
        <div className="card table-wrap" style={{ padding: 0 }}>
          <table className="table queue-table">
            <caption className="sr-only">Service requests</caption>
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col">Flat</th>
                <th scope="col">Status</th>
                <th scope="col">Priority · target</th>
                <th scope="col">Provider</th>
                <th scope="col">Next</th>
                <th scope="col">Age</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => {
                const deskMove = r.next.responsible === "OPS_MANAGER";
                return (
                  <tr key={r.id} className={r.priority === "URGENT" ? "row-urgent" : r.escalated ? "row-escalated" : undefined}>
                    <td className="cell-title">
                      <Link href={`/requests/${r.id}`}>{r.title}</Link>
                      <div className="small muted">
                        <span className="mono">{r.refCode}</span> · {r.category} <DemoBadge show={r.isDemo} />
                      </div>
                    </td>
                    <td className="small" data-label="Flat">
                      {unitLabel(r.unit)}
                      <div className="muted">{r.residentName}</div>
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={r.status} />
                      <div style={{ marginTop: 6 }}>
                        <MiniJourney status={r.status} />
                      </div>
                      {r.escalated && (
                        <div style={{ marginTop: 4 }}>
                          <span className="badge tone-danger">Escalated</span>
                        </div>
                      )}
                    </td>
                    <td data-label="Priority">
                      <PriorityBadge priority={r.priority} />
                      <div style={{ marginTop: 4 }}>
                        <Sla due={r.expectedResponseBy} status={r.status} now={now} />
                      </div>
                    </td>
                    <td className="small" data-label="Provider">
                      {r.provider?.name ?? <span className="muted">Not assigned</span>}
                    </td>
                    <td className="small" data-label="Next">
                      {deskMove ? <b>{r.next.label}</b> : r.next.label}
                      <div className="muted">{deskMove ? "Desk" : r.next.responsibleName}</div>
                    </td>
                    <td className="small" data-label="Raised" title={formatDateTimeIST(r.createdAt)}>
                      {relativeAge(r.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
