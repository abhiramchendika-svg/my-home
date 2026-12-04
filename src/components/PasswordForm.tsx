"use client";
import { useState } from "react";
import { api } from "./api";

export function PasswordForm({ next }: { next: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    const newPassword = String(fd.get("newPassword") ?? "");
    if (newPassword !== String(fd.get("confirmPassword") ?? "")) {
      setError("The new passwords don't match.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api("/api/account/password", { body: { currentPassword: fd.get("currentPassword"), newPassword } });
      window.location.href = next;
    } catch (err) {
      setError((err as Error).message);
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <div className="field">
        <label htmlFor="pw-current">Current (or temporary) password</label>
        <input id="pw-current" name="currentPassword" type="password" autoComplete="current-password" required />
      </div>
      <div className="field">
        <label htmlFor="pw-new">
          New password <span className="hint">(at least 10 characters; avoid common passwords)</span>
        </label>
        <input id="pw-new" name="newPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
      </div>
      <div className="field">
        <label htmlFor="pw-confirm">Confirm new password</label>
        <input id="pw-confirm" name="confirmPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
      </div>
      <button className="btn btn-primary btn-block" disabled={pending}>
        {pending ? "Saving…" : "Save password"}
      </button>
    </form>
  );
}
