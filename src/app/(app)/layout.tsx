import Link from "next/link";
import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { unreadCount } from "@/server/services/notifications";
import { BrandMark } from "@/components/ui";
import { PRODUCT_NAME, ROLE_HOME, ROLE_LABELS, type Role } from "@/lib/domain";
import { NavLinks, SubNav, type NavItem } from "@/components/NavLinks";

export const dynamic = "force-dynamic";

const NAV: Record<Role, NavItem[]> = {
  RESIDENT: [
    { href: "/resident", label: "My requests", icon: "home" },
    { href: "/resident/new", label: "New request", icon: "plus" },
  ],
  OPS_MANAGER: [
    { href: "/ops", label: "Queue", icon: "inbox" },
    { href: "/ops/providers", label: "Providers", icon: "wrench" },
  ],
  PROVIDER: [{ href: "/provider", label: "My jobs", icon: "wrench" }],
  ADMIN: [
    { href: "/admin", label: "Overview", icon: "home" },
    { href: "/ops", label: "Requests", icon: "inbox" },
    { href: "/admin/units", label: "Flats", icon: "building" },
    { href: "/admin/members", label: "Members", icon: "users" },
    { href: "/admin/categories", label: "Categories", icon: "tag" },
    { href: "/admin/providers", label: "Providers", icon: "wrench" },
    { href: "/admin/settings", label: "Privacy", icon: "shield" },
  ],
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Pages enforce the forced password change themselves; the shell must still render the change screen.
  const actor = await requirePageActor(undefined, { allowPendingPasswordChange: true });
  const [unread, community] = await Promise.all([
    unreadCount(actor),
    prisma.community.findUnique({ where: { id: actor.communityId }, select: { isDemo: true } }),
  ]);
  const links = actor.mustChangePassword ? [] : NAV[actor.role];
  const usesTabBar = links.length > 0 && links.length <= 3;
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {community?.isDemo && (
        <div className="demo-banner" role="note">
          <div>
            <b>Demo</b> All people, flats and requests in this community are fictional seed data.
          </div>
        </div>
      )}
      <header className="topbar">
        <div className="topbar-inner">
          <Link href={ROLE_HOME[actor.role]} className="brand">
            <BrandMark />
            <span>
              <span className="brand-name">{PRODUCT_NAME}</span>
              <span className="brand-sub">
                {actor.communityName} · {ROLE_LABELS[actor.role]}
              </span>
            </span>
          </Link>
          <NavLinks
            links={links}
            unread={unread}
            userName={actor.name}
            roleLabel={ROLE_LABELS[actor.role]}
            communityName={actor.communityName}
            restricted={actor.mustChangePassword}
          />
        </div>
        {!usesTabBar && links.length > 0 && <SubNav links={links} />}
      </header>
      <main id="main" className={`page${usesTabBar ? " with-tabbar" : ""}`}>
        {children}
      </main>
    </>
  );
}
