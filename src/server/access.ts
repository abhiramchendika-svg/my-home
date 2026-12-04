// Server-side access control. Every read or write of a request goes through
// requestScope()/loadRequestForActor(), so a resident cannot reach another
// unit's request, a provider cannot reach an unassigned job, and nobody can
// cross a community boundary - regardless of the URL or API payload used.
import type { Prisma } from "@prisma/client";
import type { Db } from "@/server/db";
import type { Actor } from "@/server/auth/session";
import type { Role } from "@/lib/domain";
import { forbidden, notFound } from "@/server/errors";

/** Assignment statuses that give a provider visibility of a job. */
export const PROVIDER_VISIBLE_ASSIGNMENT = ["OFFERED", "ACCEPTED", "COMPLETED"];
export const ACTIVE_ASSIGNMENT = ["OFFERED", "ACCEPTED"];

const NONE = "__none__";

export function requestScope(actor: Actor): Prisma.ServiceRequestWhereInput {
  const base: Prisma.ServiceRequestWhereInput = { communityId: actor.communityId };
  switch (actor.role) {
    case "RESIDENT":
      return { ...base, unitId: actor.unitId ?? NONE };
    case "PROVIDER":
      return {
        ...base,
        assignments: { some: { providerId: actor.providerId ?? NONE, status: { in: PROVIDER_VISIBLE_ASSIGNMENT } } },
      };
    case "OPS_MANAGER":
    case "ADMIN":
      return base;
  }
}

/** Loads a request the actor may see; responds "not found" otherwise (no existence leak). */
export async function loadRequestForActor(db: Db, actor: Actor, requestId: string) {
  const req = await db.serviceRequest.findFirst({ where: { AND: [{ id: requestId }, requestScope(actor)] } });
  if (!req) throw notFound("Request");
  return req;
}

export function requireRole(actor: Actor, ...roles: Role[]) {
  if (!roles.includes(actor.role)) throw forbidden();
}
