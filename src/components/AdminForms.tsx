"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ROLE_LABELS, ROLES, VERIFICATION_LABELS, VERIFICATION_STATUSES, type Role } from "@/lib/domain";
import { api } from "./api";

function useSubmit() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(fn: () => Promise<unknown>, success: string | null, form?: HTMLFormElement) {
    setPending(true);
    setError(null);
    setOk(null);
    try {
      await fn();
      setOk(success);
      form?.reset();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  const messages = (
    <>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {ok && (
        <div className="alert alert-success" role="status">
          {ok}
        </div>
      )}
    </>
  );
  return { submit, pending, messages };
}

export function UnitForm() {
  const { submit, pending, messages } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const floor = fd.get("floor") as string;
        submit(
          () =>
            api("/api/admin/units", {
              body: { tower: fd.get("tower"), flatNumber: fd.get("flatNumber"), floor: floor ? Number(floor) : undefined },
            }),
          "Flat added.",
          e.currentTarget,
        );
      }}
    >
      {messages}
      <div className="field-row">
        <div className="field">
          <label htmlFor="u-tower">Tower / block</label>
          <input id="u-tower" name="tower" type="text" required maxLength={10} placeholder="A" />
        </div>
        <div className="field">
          <label htmlFor="u-flat">Flat number</label>
          <input id="u-flat" name="flatNumber" type="text" required maxLength={10} placeholder="1203" />
        </div>
      </div>
      <div className="field">
        <label htmlFor="u-floor">Floor (optional)</label>
        <input id="u-floor" name="floor" type="number" min={-3} max={120} />
      </div>
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Add flat"}
      </button>
    </form>
  );
}

export function MemberForm({ units, providers }: { units: { id: string; label: string }[]; providers: { id: string; name: string }[] }) {
  const { submit, pending, messages } = useSubmit();
  const [role, setRole] = useState<Role>("RESIDENT");
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        submit(
          async () => {
            setIssued(null);
            const res = await api<{ temporaryPassword: string }>("/api/admin/members", {
              body: {
                name: fd.get("name"),
                email: fd.get("email"),
                phone: (fd.get("phone") as string) || undefined,
                role,
                unitId: role === "RESIDENT" ? fd.get("unitId") : undefined,
                providerId: role === "PROVIDER" ? fd.get("providerId") : undefined,
              },
            });
            setIssued({ email: String(fd.get("email")), password: res.temporaryPassword });
          },
          "Member added.",
          e.currentTarget,
        );
      }}
    >
      {messages}
      <div className="field-row">
        <div className="field">
          <label htmlFor="m-name">Full name</label>
          <input id="m-name" name="name" type="text" required maxLength={80} />
        </div>
        <div className="field">
          <label htmlFor="m-role">Role</label>
          <select id="m-role" name="role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="m-email">Email (used to sign in)</label>
          <input id="m-email" name="email" type="email" required />
        </div>
        <div className="field">
          <label htmlFor="m-phone">
            Mobile <span className="hint">(optional, +91)</span>
          </label>
          <input id="m-phone" name="phone" type="tel" placeholder="+91 98450 12345" />
        </div>
      </div>
      {role === "RESIDENT" && (
        <div className="field">
          <label htmlFor="m-unit">Flat</label>
          <select id="m-unit" name="unitId" required defaultValue="">
            <option value="" disabled>
              Choose a flat
            </option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {role === "PROVIDER" && (
        <div className="field">
          <label htmlFor="m-provider">Provider record</label>
          <select id="m-provider" name="providerId" required defaultValue="">
            <option value="" disabled>
              Choose a provider
            </option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {issued && <OneTimePassword email={issued.email} password={issued.password} />}
      <p className="small muted">
        A one-time password is generated for the new member; they must choose their own at first sign-in. Do not collect Aadhaar or
        other government ID numbers here.
      </p>
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Add member"}
      </button>
    </form>
  );
}

export function CategoryForm() {
  const { submit, pending, messages } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        submit(
          () =>
            api("/api/admin/categories", {
              body: {
                name: fd.get("name"),
                description: (fd.get("description") as string) || undefined,
                defaultResponseHours: Number(fd.get("hours")),
              },
            }),
          "Category added.",
          e.currentTarget,
        );
      }}
    >
      {messages}
      <div className="field-row">
        <div className="field">
          <label htmlFor="c-name">Name</label>
          <input id="c-name" name="name" type="text" required maxLength={60} />
        </div>
        <div className="field">
          <label htmlFor="c-hours">Target response (hours)</label>
          <input id="c-hours" name="hours" type="number" min={1} max={720} defaultValue={24} required />
        </div>
      </div>
      <div className="field">
        <label htmlFor="c-desc">Description (optional)</label>
        <input id="c-desc" name="description" type="text" maxLength={300} />
      </div>
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Add category"}
      </button>
    </form>
  );
}

export function ProviderCreateForm({ categories }: { categories: { id: string; name: string }[] }) {
  const { submit, pending, messages } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        submit(
          () =>
            api("/api/admin/providers", {
              body: {
                name: fd.get("name"),
                contactName: fd.get("contactName"),
                phone: fd.get("phone"),
                categoryIds: fd.getAll("categoryIds"),
              },
            }),
          "Provider added as “Not verified”. Record verification separately once checks are done.",
          e.currentTarget,
        );
      }}
    >
      {messages}
      <div className="field-row">
        <div className="field">
          <label htmlFor="p-name">Business name</label>
          <input id="p-name" name="name" type="text" required maxLength={100} />
        </div>
        <div className="field">
          <label htmlFor="p-contact">Contact person</label>
          <input id="p-contact" name="contactName" type="text" required maxLength={80} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="p-phone">Mobile (+91)</label>
        <input id="p-phone" name="phone" type="tel" required placeholder="+91 98450 12345" />
      </div>
      <fieldset>
        <legend>Trades</legend>
        <div className="row">
          {categories.map((c) => (
            <label key={c.id} className="check" style={{ fontWeight: 500 }}>
              <input type="checkbox" name="categoryIds" value={c.id} /> {c.name}
            </label>
          ))}
        </div>
      </fieldset>
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Add provider"}
      </button>
    </form>
  );
}

export function VerificationForm({ providerId, current }: { providerId: string; current: string }) {
  const { submit, pending, messages } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        submit(
          () => api(`/api/admin/providers/${providerId}`, { body: { status: fd.get("status"), note: fd.get("note") } }),
          "Verification status updated and recorded in history.",
          e.currentTarget,
        );
      }}
    >
      {messages}
      <div className="field-row">
        <div className="field">
          <label htmlFor={`v-status-${providerId}`}>New status</label>
          <select id={`v-status-${providerId}`} name="status" defaultValue={current}>
            {VERIFICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {VERIFICATION_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`v-note-${providerId}`}>What was checked / why</label>
          <input id={`v-note-${providerId}`} name="note" type="text" required minLength={3} maxLength={500} placeholder="e.g. Police verification certificate sighted" />
        </div>
      </div>
      <button className="btn btn-secondary btn-small" disabled={pending}>
        {pending ? "Saving…" : "Record verification change"}
      </button>
    </form>
  );
}

export function ToggleActive({ resource, id, active, label }: { resource: string; id: string; active: boolean; label: string }) {
  const { submit, pending, messages } = useSubmit();
  return (
    <div>
      <button
        type="button"
        className={`btn btn-small ${active ? "btn-danger" : "btn-secondary"}`}
        disabled={pending}
        aria-label={`${active ? "Deactivate" : "Activate"} ${label}`}
        // No success banner: the row itself re-renders with the new status.
        onClick={() => submit(() => api(`/api/admin/${resource}/${id}`, { method: "PATCH", body: { active: !active } }), null)}
      >
        {pending ? "…" : active ? "Deactivate" : "Activate"}
      </button>
      {messages}
    </div>
  );
}

export function SettingsForm({
  settings,
}: {
  settings: { privacyNoticeUrl: string | null; consentText: string | null; dataRetentionDays: number; shareResidentPhoneWithProvider: boolean };
}) {
  const { submit, pending, messages } = useSubmit();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        submit(
          () =>
            api("/api/admin/settings", {
              method: "PUT",
              body: {
                privacyNoticeUrl: (fd.get("privacyNoticeUrl") as string) || undefined,
                consentText: (fd.get("consentText") as string) || undefined,
                dataRetentionDays: Number(fd.get("dataRetentionDays")),
                shareResidentPhoneWithProvider: fd.get("sharePhone") === "on",
              },
            }),
          "Settings saved.",
        );
      }}
    >
      {messages}
      <div className="field">
        <label htmlFor="s-url">
          Privacy notice link <span className="hint">(https:// – shown on the request form)</span>
        </label>
        <input id="s-url" name="privacyNoticeUrl" type="url" defaultValue={settings.privacyNoticeUrl ?? ""} placeholder="https://" />
      </div>
      <div className="field">
        <label htmlFor="s-consent">Consent text shown to residents</label>
        <textarea id="s-consent" name="consentText" maxLength={2000} defaultValue={settings.consentText ?? ""} />
      </div>
      <div className="field">
        <label htmlFor="s-retention">
          Data retention (days) <span className="hint">– placeholder: automatic purge is not implemented yet</span>
        </label>
        <input id="s-retention" name="dataRetentionDays" type="number" min={30} max={3650} defaultValue={settings.dataRetentionDays} required />
      </div>
      <div className="field">
        <label className="check">
          <input type="checkbox" name="sharePhone" defaultChecked={settings.shareResidentPhoneWithProvider} />
          <span>
            Share resident mobile number with the assigned provider after they accept a job
            <br />
            <span className="hint">Off by default – providers coordinate through the operations desk.</span>
          </span>
        </label>
      </div>
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Save settings"}
      </button>
    </form>
  );
}

function OneTimePassword({ email, password }: { email: string; password: string }) {
  return (
    <div className="alert alert-warn" role="status">
      <b>Temporary password for {email}:</b> <span className="mono">{password}</span>
      <br />
      Shown only once. Hand it over in person or by phone (not in a group chat). It must be changed at first sign-in.
    </div>
  );
}

export function ResetPassword({ id, name }: { id: string; name: string }) {
  const [issued, setIssued] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div>
      <button
        type="button"
        className="btn btn-secondary btn-small"
        disabled={pending}
        aria-label={`Reset password for ${name}`}
        onClick={async () => {
          if (!window.confirm(`Issue a new temporary password for ${name}? They will be signed out everywhere.`)) return;
          setPending(true);
          setError(null);
          try {
            const res = await api<{ temporaryPassword: string }>(`/api/admin/members/${id}`, { body: { action: "reset_password" } });
            setIssued(res.temporaryPassword);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "…" : "Reset password"}
      </button>
      {issued && <OneTimePassword email={name} password={issued} />}
      {error && (
        <div className="small" role="alert" style={{ color: "var(--danger)" }}>
          {error}
        </div>
      )}
    </div>
  );
}

export function RetryOutbox() {
  const { submit, pending, messages } = useSubmit();
  return (
    <div>
      <button
        type="button"
        className="btn btn-secondary btn-small"
        disabled={pending}
        onClick={() =>
          submit(async () => {
            await api("/api/admin/outbox/retry");
          }, "Failed messages requeued for delivery.")
        }
      >
        {pending ? "Requeuing…" : "Retry failed messages"}
      </button>
      {messages}
    </div>
  );
}
