import { requirePageActor } from "@/server/auth/current";
import { listNotifications } from "@/server/services/notifications";
import { activeChannels } from "@/server/services/channels";
import { formatDateTimeIST } from "@/lib/format";
import { EmptyState } from "@/components/ui";
import { MarkAllRead, NotificationLink } from "@/components/NotificationControls";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const actor = await requirePageActor();
  const items = await listNotifications(actor, 100);
  const unread = items.filter((n) => !n.readAt).length;
  const channels = activeChannels();
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p>
            {unread} unread · In-app only
            {channels.length ? ` (+ ${channels.join(", ")} adapter)` : " – email/SMS not configured"}
          </p>
        </div>
        {unread > 0 && <MarkAllRead />}
      </div>
      {items.length === 0 ? (
        <EmptyState title="You're all caught up">
          <p>Updates about your requests and jobs will appear here.</p>
        </EmptyState>
      ) : (
        <div className="card" style={{ padding: 0 }}>
          {items.map((n) => (
            <NotificationLink key={n.id} id={n.id} href={n.link ?? "#"} unread={!n.readAt}>
              <span className="dot" aria-hidden />
              <span>
                <b>{n.title}</b>
                {!n.readAt && <span className="sr-only"> (unread)</span>}
                <div className="small">{n.body}</div>
                <div className="small muted">{formatDateTimeIST(n.createdAt)}</div>
              </span>
            </NotificationLink>
          ))}
        </div>
      )}
    </>
  );
}
