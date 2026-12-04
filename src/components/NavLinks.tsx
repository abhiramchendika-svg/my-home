"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Icon, type IconName } from "./Icon";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
}

const ROOTS = new Set(["/resident", "/admin", "/ops", "/provider"]);

export function NavLinks({
  links,
  unread,
  userName,
  roleLabel,
  communityName,
  restricted = false,
}: {
  links: NavItem[];
  unread: number;
  userName: string;
  roleLabel: string;
  communityName: string;
  /** While a temporary password must be replaced, only the password screen and sign-out are usable. */
  restricted?: boolean;
}) {
  const path = usePathname();
  const [signingOut, setSigningOut] = useState(false);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const isActive = (href: string) => path === href || (!ROOTS.has(href) && path.startsWith(href + "/"));
  const initials = userName
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  // Close the account menu on outside click, Escape, or navigation.
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const onDoc = (e: MouseEvent) => {
      if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menu.open) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  useEffect(() => {
    if (menuRef.current) menuRef.current.open = false;
  }, [path]);

  async function signOut() {
    setSigningOut(true);
    try {
      await api("/api/auth/logout");
    } finally {
      window.location.href = "/login";
    }
  }

  const alerts: NavItem = { href: "/notifications", label: "Alerts", icon: "bell" };
  const mobileTabs = restricted ? [] : links.length <= 3 ? [...links, alerts] : [];
  const badge = unread > 0 ? <span className="count" aria-hidden>{unread > 99 ? "99+" : unread}</span> : null;

  return (
    <>
      <nav className="nav" aria-label="Main">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="nav-primary" aria-current={isActive(l.href) ? "page" : undefined}>
            {l.label}
          </Link>
        ))}
        {!restricted && (
          <Link
            href="/notifications"
            className={mobileTabs.length ? "nav-primary" : undefined}
            aria-current={path === "/notifications" ? "page" : undefined}
            aria-label={`Notifications, ${unread} unread`}
          >
            <Icon name="bell" />
            {badge}
          </Link>
        )}
        <details className="account" ref={menuRef}>
          <summary aria-label={`Account menu for ${userName}`}>
            <span className="avatar" aria-hidden>
              {initials}
            </span>
          </summary>
          <div className="account-menu">
            <div className="who">
              <b>{userName}</b>
              <div className="small muted">
                {roleLabel} · {communityName}
              </div>
            </div>
            <Link href="/account/password">
              <Icon name="key" /> Change password
            </Link>
            <button type="button" onClick={signOut} disabled={signingOut}>
              <Icon name="logout" /> {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </details>
      </nav>

      {mobileTabs.length > 0 && (
        <nav className="tabbar has-items" aria-label="Main (mobile)">
          {mobileTabs.map((l) => (
            <Link key={l.href} href={l.href} aria-current={isActive(l.href) ? "page" : undefined}>
              <Icon name={l.icon} />
              <span>{l.label}</span>
              {l.href === "/notifications" && badge}
              {l.href === "/notifications" && unread > 0 && <span className="sr-only">, {unread} unread</span>}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}

/** Scrollable section strip used on phones when a role has more sections than fit in a tab bar. */
export function SubNav({ links }: { links: NavItem[] }) {
  const path = usePathname();
  const isActive = (href: string) => path === href || (!ROOTS.has(href) && path.startsWith(href + "/"));
  return (
    <nav className="subnav" aria-label="Sections">
      {links.map((l) => (
        <Link key={l.href} href={l.href} aria-current={isActive(l.href) ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
