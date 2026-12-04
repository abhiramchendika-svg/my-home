"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "./api";

export function MarkAllRead() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <button
        className="btn btn-secondary btn-small"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            await api("/api/notifications", { body: { ids: "all" } });
            router.refresh();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Marking…" : "Mark all as read"}
      </button>
      {error && <div className="small" role="alert" style={{ color: "var(--danger)" }}>{error}</div>}
    </div>
  );
}

/** Marks the notification read, then navigates to its request. */
export function NotificationLink({
  id,
  href,
  unread,
  children,
}: {
  id: string;
  href: string;
  unread: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  return (
    <a
      href={href}
      className={`notif ${unread ? "unread" : "read"}`}
      onClick={async (e) => {
        // Let the browser handle new-tab / new-window clicks natively.
        if (!unread || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        await api("/api/notifications", { body: { ids: [id] } }).catch(() => undefined);
        router.push(href);
        router.refresh();
      }}
    >
      {children}
    </a>
  );
}
