import { requirePageActor } from "@/server/auth/current";
import { getSettings } from "@/server/services/admin";
import { SettingsForm } from "@/components/AdminForms";

export const metadata = { title: "Privacy settings" };

export default async function SettingsPage() {
  const actor = await requirePageActor(["ADMIN"]);
  const s = await getSettings(actor);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Privacy, consent & retention</h1>
          <p>Operator-configurable placeholders. Review with your legal adviser (e.g. for the DPDP Act, 2023) before going live.</p>
        </div>
      </div>
      <div className="detail-grid">
        <section className="card">
          <SettingsForm settings={s} />
        </section>
        <section className="card">
          <h2>What this MVP stores</h2>
          <ul className="small" style={{ paddingLeft: "1.1rem", margin: 0 }}>
            <li>Name, email, optional mobile number and flat for each member.</li>
            <li>Request details, photos and completion evidence (private files, served only to permitted users).</li>
            <li>No Aadhaar, PAN or other government ID numbers – do not add them in free-text fields.</li>
            <li>Providers see the resident&apos;s first name and flat; mobile numbers only if the option on the left is enabled.</li>
            <li>Audit history of every workflow and directory change.</li>
          </ul>
          <p className="small muted" style={{ marginTop: "0.75rem" }}>
            The retention period is recorded but automatic deletion is not yet implemented.
          </p>
        </section>
      </div>
    </>
  );
}
