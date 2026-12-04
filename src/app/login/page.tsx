import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentActor } from "@/server/auth/current";
import { demoAllowed, getConfig } from "@/server/config";
import { BrandMark } from "@/components/ui";
import { HomeFigure } from "@/components/HomeFigure";
import { Icon } from "@/components/Icon";
import { PRODUCT_NAME, ROLE_HOME } from "@/lib/domain";
import { LoginForm } from "@/components/LoginForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

const DEMO = [
  { email: "ananya.rao@demo.myhome.test", role: "Resident", label: "Ananya Rao · A-1203" },
  { email: "rohan.mehta@demo.myhome.test", role: "Resident", label: "Rohan Mehta · B-0704" },
  { email: "kavitha.ops@demo.myhome.test", role: "Operations", label: "Kavitha Ramesh" },
  { email: "ravi@demo.myhome.test", role: "Provider", label: "Ravi Electricals" },
  { email: "suresh@demo.myhome.test", role: "Provider", label: "Shree Ganesh Plumbing" },
  { email: "imran@demo.myhome.test", role: "Provider", label: "Fixwell Carpentry" },
  { email: "arjun.admin@demo.myhome.test", role: "Admin", label: "Arjun Iyer" },
  { email: "meera.reddy@demo.myhome.test", role: "Resident", label: "Meera Reddy · other community" },
];

export default async function LoginPage() {
  const actor = await getCurrentActor();
  if (actor) redirect(actor.mustChangePassword ? "/account/password" : ROLE_HOME[actor.role]);
  // getConfig() refuses SHOW_DEMO_LOGINS=true in production; demoAllowed() is a second guard.
  const showDemo = getConfig().SHOW_DEMO_LOGINS && demoAllowed();
  return (
    <div className="auth">
      <aside className="auth-art" aria-hidden>
        <Link href="/" className="brand" tabIndex={-1}>
          <BrandMark />
          <span className="brand-name">{PRODUCT_NAME}</span>
        </Link>
        <HomeFigure className="auth-figure" />
        <div>
          <h2>Welcome home.</h2>
          <p>Raise a request, approve the quote, and confirm the fix, all from one place.</p>
        </div>
      </aside>
      <main className="auth-panel" id="main">
        <div className="auth-card">
          <Link href="/" className="crumbs" style={{ display: "inline-flex", gap: "0.3rem", alignItems: "center" }}>
            <Icon name="back" /> {PRODUCT_NAME}
          </Link>
          <p className="eyebrow accent" style={{ marginTop: "1.5rem" }}>
            Resident services
          </p>
          <h1>Sign in</h1>
          <p className="muted">Use the email your community admin registered. Times are shown in IST.</p>
          <LoginForm demoAccounts={showDemo ? DEMO : []} />
        </div>
      </main>
    </div>
  );
}
