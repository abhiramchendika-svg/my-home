import { requirePageActor } from "@/server/auth/current";
import { ROLE_HOME } from "@/lib/domain";
import { PasswordForm } from "@/components/PasswordForm";

export const metadata = { title: "Change password" };

export default async function ChangePasswordPage() {
  const actor = await requirePageActor(undefined, { allowPendingPasswordChange: true });
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{actor.mustChangePassword ? "Choose your password" : "Change password"}</h1>
          <p>
            {actor.mustChangePassword
              ? "You signed in with a temporary password from your community admin. Choose your own password to continue."
              : "Changing your password signs you out on all your other devices."}
          </p>
        </div>
      </div>
      <div className="card" style={{ maxWidth: 520 }}>
        <PasswordForm next={ROLE_HOME[actor.role]} />
      </div>
    </>
  );
}
