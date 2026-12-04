"use client";
import { useState } from "react";
import { api } from "./api";
import { Icon } from "./Icon";

type Demo = { email: string; role: string; label: string };

export function LoginForm({ demoAccounts }: { demoAccounts: Demo[] }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [pending, setPending] = useState<string | null>(null);

  async function signIn(e?: React.FormEvent, override?: { email: string; password: string }) {
    e?.preventDefault();
    if (!override) {
      const fe: typeof fieldErrors = {};
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) fe.email = "Enter the email address you were registered with.";
      if (!password) fe.password = "Enter your password.";
      setFieldErrors(fe);
      if (fe.email || fe.password) return;
    }
    setPending(override?.email ?? "form");
    setError(null);
    try {
      const res = await api<{ redirectTo: string }>("/api/auth/login", { body: override ?? { email, password } });
      window.location.href = res.redirectTo;
    } catch (err) {
      setError((err as Error).message);
      setPending(null);
    }
  }

  return (
    <>
      <form onSubmit={signIn} noValidate style={{ marginTop: "1.5rem" }}>
        {error && (
          <div className="alert alert-error" role="alert">
            <Icon name="alert" />
            <div>{error}</div>
          </div>
        )}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? "email-err" : undefined}
          />
          {fieldErrors.email && (
            <p id="email-err" className="small" style={{ color: "var(--danger)", margin: "0.35rem 0 0" }}>
              {fieldErrors.email}
            </p>
          )}
        </div>
        <div className="field">
          <div className="spread" style={{ alignItems: "baseline" }}>
            <label htmlFor="password">Password</label>
            <button type="button" className="linklike small" onClick={() => setShow((s) => !s)} aria-controls="password" aria-pressed={show}>
              {show ? "Hide" : "Show"} password
            </button>
          </div>
          <input
            id="password"
            type={show ? "text" : "password"}
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? "password-err" : "password-help"}
          />
          {fieldErrors.password ? (
            <p id="password-err" className="small" style={{ color: "var(--danger)", margin: "0.35rem 0 0" }}>
              {fieldErrors.password}
            </p>
          ) : (
            <p id="password-help" className="hint" style={{ margin: "0.35rem 0 0" }}>
              Forgot it? Ask your community admin to issue a new temporary password.
            </p>
          )}
        </div>
        <button className="btn btn-primary btn-block" disabled={pending !== null}>
          {pending === "form" ? (
            <>
              <span className="spin" aria-hidden /> Signing in…
            </>
          ) : (
            <>
              Sign in <Icon name="arrow" />
            </>
          )}
        </button>
      </form>
      {demoAccounts.length > 0 && (
        <section aria-labelledby="demo-h" style={{ marginTop: "2rem" }}>
          <div className="spread" style={{ marginBottom: "0.5rem" }}>
            <h2 id="demo-h" className="eyebrow" style={{ margin: 0 }}>
              Demo accounts
            </h2>
            <span className="badge tone-demo">Fictional data</span>
          </div>
          <p className="small muted">
            One click signs you in (password <span className="mono">demo1234</span>). Not available in production.
          </p>
          <ul className="demo-list">
            {demoAccounts.map((d) => (
              <li key={d.email}>
                <button type="button" disabled={pending !== null} onClick={() => signIn(undefined, { email: d.email, password: "demo1234" })}>
                  <span>
                    <span className="role">{d.role}</span>
                    <br />
                    {d.label}
                  </span>
                  {pending === d.email ? <span className="spin" aria-label="Signing in" /> : <Icon name="arrow" />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
