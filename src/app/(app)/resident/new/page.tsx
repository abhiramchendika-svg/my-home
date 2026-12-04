import Link from "next/link";
import { getConfig } from "@/server/config";
import { requirePageActor } from "@/server/auth/current";
import { prisma } from "@/server/db";
import { listCategoriesForActor } from "@/server/services/requests";
import { NewRequestForm } from "@/components/NewRequestForm";
import { EmptyState } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { unitLabel } from "@/lib/domain";
import { todayIST } from "@/lib/format";

export const metadata = { title: "New request" };

export default async function NewRequestPage() {
  const actor = await requirePageActor(["RESIDENT"]);
  const [categories, unit, community] = await Promise.all([
    listCategoriesForActor(actor),
    actor.unitId ? prisma.unit.findUnique({ where: { id: actor.unitId } }) : null,
    prisma.community.findUniqueOrThrow({ where: { id: actor.communityId }, select: { consentText: true, privacyNoticeUrl: true } }),
  ]);
  return (
    <>
      <div className="crumbs">
        <Link href="/resident">
          <Icon name="back" /> My requests
        </Link>
      </div>
      <div className="page-head">
        <div>
          <p className="eyebrow">{unit ? unitLabel(unit) : "Your flat"}</p>
          <h1>What needs fixing?</h1>
          <p>The operations desk reviews every request and tells you what happens next.</p>
        </div>
      </div>
      {categories.length === 0 ? (
        <EmptyState title="No service categories yet">
          <p>Your community admin hasn&apos;t set up any service categories. Please contact them.</p>
        </EmptyState>
      ) : (
        <div className="card" style={{ maxWidth: 760 }}>
          <NewRequestForm
            categories={categories}
            minDate={todayIST()}
            maxDate={todayIST(new Date(Date.now() + 60 * 86_400_000))}
            maxMb={getConfig().MAX_UPLOAD_MB}
            consentText={community.consentText}
            privacyNoticeUrl={community.privacyNoticeUrl}
          />
        </div>
      )}
    </>
  );
}
