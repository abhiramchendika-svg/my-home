import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentActor } from "@/server/auth/current";
import { PRODUCT_NAME, ROLE_HOME } from "@/lib/domain";
import { BrandMark } from "@/components/ui";
import { Icon, type IconName } from "@/components/Icon";
import { HomeParticles } from "@/components/HomeParticles";
import { Reveal } from "@/components/Reveal";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: `${PRODUCT_NAME} · Home repairs, handled with care` } };

// Every statement on this page describes how the product actually behaves.
const BENEFITS: { icon: IconName; title: string; body: string }[] = [
  {
    icon: "list",
    title: "Every request in one place",
    body: "Raise a repair from your phone with photos and a preferred visit window. Track it from first report to final fix, without chasing anyone on a group chat.",
  },
  {
    icon: "rupee",
    title: "You approve the price first",
    body: "Paid work needs your approval of an itemised quote in rupees, GST shown separately, before a provider is assigned. No surprise bills.",
  },
  {
    icon: "shield",
    title: "Know who is coming",
    body: "See the assigned provider and whether your community has verified them. If they haven't been verified, the app says so plainly.",
  },
  {
    icon: "check",
    title: "Closed only when you say so",
    body: "When work is done you confirm the fix, or reopen it with a reason. Every step is recorded with who acted and when, in IST.",
  },
];

const STEPS = [
  { title: "Raise a request", body: "Pick the category, describe the problem, add photos and choose a visit window.", who: "Resident" },
  { title: "Review & quote", body: "The operations desk sets priority and a response target, and sends an itemised quote when the work is paid.", who: "Operations desk" },
  { title: "Visit & repair", body: "A provider accepts the job, confirms a visit time, records the work done and attaches evidence.", who: "Service provider" },
  { title: "Confirm the fix", body: "You confirm it's resolved and rate the service, or reopen it if something isn't right.", who: "Resident" },
];

const TRUST: { title: string; body: string }[] = [
  { title: "Your number stays private", body: "Providers see your first name and flat. Sharing your mobile number with them is off unless your community turns it on." },
  { title: "No Aadhaar, no ID uploads", body: "The app asks only for what a repair needs: name, contact, flat and the details of the problem." },
  {
    title: "Photos stay within the job",
    body: "Attachments are visible only to residents of your flat, your community's operations desk and admins, and the provider assigned to the job.",
  },
  { title: "A complete history", body: "Every status change, quote and message is time-stamped in IST with the person who made it." },
];

const ROLES = [
  { title: "Residents", body: "Raise requests, approve quotes, confirm fixes and rate the service." },
  { title: "Operations desk", body: "Triage the queue, quote, schedule, assign providers and keep residents updated." },
  { title: "Service providers", body: "See only the jobs assigned to them, accept, schedule and record completed work." },
  { title: "Community admins", body: "Manage flats, members, service categories, provider verification and privacy settings." },
];

export default async function Landing() {
  const actor = await getCurrentActor();
  if (actor) redirect(actor.mustChangePassword ? "/account/password" : ROLE_HOME[actor.role]);

  return (
    <div className="landing" id="landing">
      <Reveal rootId="landing" />
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="lp-nav">
        <div className="inner">
          <Link href="/" className="brand" aria-label={`${PRODUCT_NAME} home`}>
            <BrandMark />
            <span className="brand-name">{PRODUCT_NAME}</span>
          </Link>
          <nav className="links" aria-label="Site">
            <a className="text" href="#how">
              How it works
            </a>
            <a className="text" href="#privacy">
              Privacy
            </a>
            <Link href="/login" className="btn btn-primary btn-small">
              Sign in
            </Link>
          </nav>
        </div>
      </header>

      <main id="main">
        <section className="hero" aria-labelledby="hero-title">
          <HomeParticles />
          <div className="hero-inner">
            <div>
              <p className="eyebrow accent">Resident services for gated communities</p>
              <h1 id="hero-title">
                Home repairs, <em>handled</em> with care.
              </h1>
              <p className="lede">
                Report a leaking tap or a tripping switch from your phone. Your community&apos;s operations desk reviews it, shares a clear
                quote in rupees, sends a provider you can see, and closes it only when you confirm it&apos;s fixed.
              </p>
              <div className="ctas">
                <Link href="/login" className="btn btn-primary">
                  Sign in to your community <Icon name="arrow" />
                </Link>
                <a href="#how" className="btn btn-ghost">
                  See how it works
                </a>
              </div>
            </div>
            <aside className="hero-caption" aria-label="The service path">
              <p className="eyebrow">The service path</p>
              <ol>
                {["Request raised", "Quote approved", "Visit completed", "Resolved by you"].map((s, i) => (
                  <li key={s}>
                    <span>{i + 1}</span>
                    {s}
                  </li>
                ))}
              </ol>
            </aside>
          </div>
        </section>

        <section className="lp-section" aria-labelledby="why-title">
          <header className="reveal">
            <p className="eyebrow accent">Why residents use it</p>
            <h2 id="why-title">The calm way to get things fixed at home.</h2>
          </header>
          <div className="lp-grid reveal">
            {BENEFITS.map((b) => (
              <div className="lp-cell" key={b.title}>
                <span className="glyph">
                  <Icon name={b.icon} />
                </span>
                <h3>{b.title}</h3>
                <p>{b.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="lp-section" id="how" aria-labelledby="how-title">
          <header className="reveal">
            <p className="eyebrow accent">How it works</p>
            <h2 id="how-title">Four steps, one clear owner at each.</h2>
            <p className="muted">At every stage the app shows what happens next and who is responsible for it.</p>
          </header>
          <ol className="steps reveal">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <span className="n">0{i + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
                <span className="who">{s.who}</span>
              </li>
            ))}
          </ol>
        </section>

        <div className="trust" id="privacy">
          <section className="lp-section" aria-labelledby="trust-title">
            <header className="reveal">
              <p className="eyebrow accent">Privacy by default</p>
              <h2 id="trust-title">Built for the people who live there.</h2>
            </header>
            <ul className="trust-list reveal">
              {TRUST.map((t) => (
                <li key={t.title}>
                  <Icon name="shield" />
                  <span>
                    <b>{t.title}</b>
                    {t.body}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section className="lp-section" aria-labelledby="roles-title">
          <header className="reveal">
            <p className="eyebrow accent">One desk, four roles</p>
            <h2 id="roles-title">Everyone sees exactly what they need.</h2>
          </header>
          <div className="roles reveal">
            {ROLES.map((r) => (
              <div className="role-card" key={r.title}>
                <h3>{r.title}</h3>
                <p>{r.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="lp-section" aria-labelledby="cta-title">
          <div className="cta-band reveal">
            <div>
              <h2 id="cta-title">Already a member of your community?</h2>
              <p className="muted" style={{ margin: 0 }}>
                Sign in with the email your community admin registered. First time? Use the temporary password they gave you.
              </p>
            </div>
            <Link href="/login" className="btn btn-ink">
              Sign in <Icon name="arrow" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="inner">
          <span>
            <b>{PRODUCT_NAME}</b> · Resident services for gated communities in India
          </span>
          <span>Times in IST · Prices in ₹ with GST shown separately</span>
        </div>
      </footer>
    </div>
  );
}
