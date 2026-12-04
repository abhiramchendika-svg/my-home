// Community admin: units, members, categories, providers and privacy settings.
// Every function is scoped to the admin's own community.
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import type { Actor } from "@/server/auth/session";
import { hashPassword } from "@/server/auth/password";
import { generateTemporaryPassword } from "@/server/auth/session";
import { requireRole } from "@/server/access";
import { AppError, invalid, notFound } from "@/server/errors";
import {
  categorySchema,
  memberSchema,
  parse,
  providerSchema,
  settingsSchema,
  unitSchema,
  verificationSchema,
} from "@/server/validation";
import { VERIFICATION_LABELS, type VerificationStatus } from "@/lib/domain";
import { recordEvent } from "./events";

function uniqueViolation(e: unknown, message: string): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AppError("CONFLICT", message);
  throw e;
}

// ---- Units ---------------------------------------------------------------

export async function listUnits(actor: Actor) {
  requireRole(actor, "ADMIN");
  return prisma.unit.findMany({
    where: { communityId: actor.communityId },
    include: { memberships: { where: { active: true, role: "RESIDENT" }, include: { user: { select: { name: true } } } } },
    orderBy: [{ tower: "asc" }, { flatNumber: "asc" }],
  });
}

export async function createUnit(actor: Actor, raw: unknown) {
  requireRole(actor, "ADMIN");
  const input = parse(unitSchema, raw);
  const tower = input.tower.toUpperCase();
  try {
    return await prisma.$transaction(async (tx) => {
      const unit = await tx.unit.create({ data: { ...input, tower, communityId: actor.communityId } });
      await recordEvent(tx, {
        actor,
        entityType: "UNIT",
        entityId: unit.id,
        action: "unit_created",
        summary: `Added Tower ${unit.tower}, Flat ${unit.flatNumber}`,
      });
      return unit;
    });
  } catch (e) {
    uniqueViolation(e, `Tower ${tower}, Flat ${input.flatNumber} already exists.`);
  }
}

export async function setUnitActive(actor: Actor, unitId: string, active: boolean) {
  requireRole(actor, "ADMIN");
  const unit = await prisma.unit.findFirst({ where: { id: unitId, communityId: actor.communityId } });
  if (!unit) throw notFound("Unit");
  return prisma.$transaction(async (tx) => {
    await tx.unit.update({ where: { id: unit.id }, data: { active } });
    await recordEvent(tx, {
      actor,
      entityType: "UNIT",
      entityId: unit.id,
      action: active ? "unit_activated" : "unit_deactivated",
      summary: `${active ? "Activated" : "Deactivated"} Tower ${unit.tower}, Flat ${unit.flatNumber}`,
    });
  });
}

// ---- Members -------------------------------------------------------------

export async function listMembers(actor: Actor) {
  requireRole(actor, "ADMIN");
  return prisma.membership.findMany({
    where: { communityId: actor.communityId },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true, isDemo: true } },
      unit: true,
      provider: { select: { name: true } },
    },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
  });
}

export async function createMember(actor: Actor, raw: unknown) {
  requireRole(actor, "ADMIN");
  const input = parse(memberSchema, raw);
  if (input.role === "RESIDENT") {
    if (!input.unitId) throw invalid("Residents must be linked to a flat.");
    const unit = await prisma.unit.findFirst({ where: { id: input.unitId, communityId: actor.communityId, active: true } });
    if (!unit) throw invalid("Choose an active flat in this community.");
  }
  if (input.role === "PROVIDER") {
    if (!input.providerId) throw invalid("Provider logins must be linked to a provider record.");
    const p = await prisma.provider.findFirst({ where: { id: input.providerId, communityId: actor.communityId } });
    if (!p) throw invalid("Choose a provider record in this community.");
  }
  // The server generates a one-time password; the member must replace it at first sign-in.
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name: input.name, email: input.email, phone: input.phone || null, passwordHash, mustChangePassword: true },
      });
      const m = await tx.membership.create({
        data: {
          userId: user.id,
          communityId: actor.communityId,
          role: input.role,
          unitId: input.role === "RESIDENT" ? input.unitId : null,
          providerId: input.role === "PROVIDER" ? input.providerId : null,
        },
      });
      await recordEvent(tx, {
        actor,
        entityType: "MEMBER",
        entityId: m.id,
        action: "member_created",
        summary: `Added ${user.name} as ${input.role.toLowerCase().replace("_", " ")}`,
        data: { role: input.role, unitId: m.unitId, providerId: m.providerId },
      });
      return { id: m.id, userId: user.id, temporaryPassword };
    });
  } catch (e) {
    uniqueViolation(e, "A user with this email already exists.");
  }
}

export async function setMemberActive(actor: Actor, membershipId: string, active: boolean) {
  requireRole(actor, "ADMIN");
  const m = await prisma.membership.findFirst({
    where: { id: membershipId, communityId: actor.communityId },
    include: { user: true },
  });
  if (!m) throw notFound("Member");
  if (m.userId === actor.userId && !active) throw invalid("You cannot deactivate your own admin account.");
  return prisma.$transaction(async (tx) => {
    await tx.membership.update({ where: { id: m.id }, data: { active } });
    if (!active) await tx.session.deleteMany({ where: { userId: m.userId } });
    await recordEvent(tx, {
      actor,
      entityType: "MEMBER",
      entityId: m.id,
      action: active ? "member_activated" : "member_deactivated",
      summary: `${active ? "Reactivated" : "Deactivated"} ${m.user.name}`,
    });
  });
}

/** Issue a new one-time password, sign the member out everywhere, and audit it (never the password). */
export async function resetMemberPassword(actor: Actor, membershipId: string): Promise<string> {
  requireRole(actor, "ADMIN");
  const m = await prisma.membership.findFirst({
    where: { id: membershipId, communityId: actor.communityId },
    include: { user: true },
  });
  if (!m) throw notFound("Member");
  if (m.userId === actor.userId) throw invalid("Use your account page to change your own password.");
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: m.userId }, data: { passwordHash, mustChangePassword: true, passwordChangedAt: new Date() } });
    await tx.session.deleteMany({ where: { userId: m.userId } });
    await recordEvent(tx, {
      actor,
      entityType: "MEMBER",
      entityId: m.id,
      action: "member_password_reset",
      summary: `Issued a new temporary password for ${m.user.name}`,
    });
  });
  return temporaryPassword;
}

// ---- Categories ----------------------------------------------------------

export async function listCategories(actor: Actor) {
  requireRole(actor, "ADMIN", "OPS_MANAGER");
  return prisma.category.findMany({
    where: { communityId: actor.communityId },
    include: { _count: { select: { requests: true, providers: true } } },
    orderBy: { name: "asc" },
  });
}

export async function createCategory(actor: Actor, raw: unknown) {
  requireRole(actor, "ADMIN");
  const input = parse(categorySchema, raw);
  try {
    return await prisma.$transaction(async (tx) => {
      const c = await tx.category.create({ data: { ...input, communityId: actor.communityId } });
      await recordEvent(tx, {
        actor,
        entityType: "CATEGORY",
        entityId: c.id,
        action: "category_created",
        summary: `Added category ${c.name}`,
      });
      return c;
    });
  } catch (e) {
    uniqueViolation(e, "A category with this name already exists.");
  }
}

export async function setCategoryActive(actor: Actor, categoryId: string, active: boolean) {
  requireRole(actor, "ADMIN");
  const c = await prisma.category.findFirst({ where: { id: categoryId, communityId: actor.communityId } });
  if (!c) throw notFound("Category");
  return prisma.$transaction(async (tx) => {
    await tx.category.update({ where: { id: c.id }, data: { active } });
    await recordEvent(tx, {
      actor,
      entityType: "CATEGORY",
      entityId: c.id,
      action: active ? "category_activated" : "category_deactivated",
      summary: `${active ? "Enabled" : "Disabled"} category ${c.name}`,
    });
  });
}

// ---- Providers -----------------------------------------------------------

export async function listProviders(actor: Actor) {
  requireRole(actor, "ADMIN", "OPS_MANAGER");
  const providers = await prisma.provider.findMany({
    where: { communityId: actor.communityId },
    include: {
      categories: { include: { category: { select: { name: true } } } },
      memberships: { where: { active: true }, include: { user: { select: { name: true, email: true } } } },
      _count: { select: { assignments: true } },
    },
    orderBy: { name: "asc" },
  });
  const history = await prisma.auditEvent.findMany({
    where: { communityId: actor.communityId, entityType: "PROVIDER", entityId: { in: providers.map((p) => p.id) } },
    orderBy: { createdAt: "desc" },
  });
  return providers.map((p) => ({ ...p, history: history.filter((h) => h.entityId === p.id) }));
}

async function validCategoryIds(actor: Actor, ids: string[]) {
  if (!ids.length) return [];
  const found = await prisma.category.findMany({ where: { id: { in: ids }, communityId: actor.communityId } });
  if (found.length !== new Set(ids).size) throw invalid("One or more categories are not valid for this community.");
  return found.map((c) => c.id);
}

export async function createProvider(actor: Actor, raw: unknown) {
  requireRole(actor, "ADMIN");
  const input = parse(providerSchema, raw);
  const categoryIds = await validCategoryIds(actor, input.categoryIds);
  return prisma.$transaction(async (tx) => {
    const p = await tx.provider.create({
      data: {
        communityId: actor.communityId,
        name: input.name,
        contactName: input.contactName,
        phone: input.phone,
        verificationStatus: "UNVERIFIED",
        categories: { create: categoryIds.map((categoryId) => ({ categoryId })) },
      },
    });
    await recordEvent(tx, {
      actor,
      entityType: "PROVIDER",
      entityId: p.id,
      action: "provider_created",
      toStatus: "UNVERIFIED",
      summary: `Added provider ${p.name} (not verified)`,
    });
    return p;
  });
}

export async function updateProviderVerification(actor: Actor, providerId: string, raw: unknown) {
  requireRole(actor, "ADMIN");
  const input = parse(verificationSchema, raw);
  const p = await prisma.provider.findFirst({ where: { id: providerId, communityId: actor.communityId } });
  if (!p) throw notFound("Provider");
  if (p.verificationStatus === input.status) throw invalid(`Provider is already "${VERIFICATION_LABELS[input.status]}".`);
  return prisma.$transaction(async (tx) => {
    await tx.provider.update({
      where: { id: p.id },
      data: { verificationStatus: input.status, verificationNote: input.note, verificationAt: new Date() },
    });
    await recordEvent(tx, {
      actor,
      entityType: "PROVIDER",
      entityId: p.id,
      action: "verification_changed",
      fromStatus: p.verificationStatus,
      toStatus: input.status,
      summary: `Verification: ${VERIFICATION_LABELS[p.verificationStatus as VerificationStatus]} → ${VERIFICATION_LABELS[input.status]}. ${input.note}`,
      data: { note: input.note },
    });
  });
}

export async function setProviderActive(actor: Actor, providerId: string, active: boolean) {
  requireRole(actor, "ADMIN");
  const p = await prisma.provider.findFirst({ where: { id: providerId, communityId: actor.communityId } });
  if (!p) throw notFound("Provider");
  return prisma.$transaction(async (tx) => {
    await tx.provider.update({ where: { id: p.id }, data: { active } });
    if (!active) {
      const staff = await tx.membership.findMany({ where: { providerId: p.id }, select: { userId: true } });
      await tx.session.deleteMany({ where: { userId: { in: staff.map((s) => s.userId) } } });
    }
    await recordEvent(tx, {
      actor,
      entityType: "PROVIDER",
      entityId: p.id,
      action: active ? "provider_activated" : "provider_deactivated",
      summary: `${active ? "Activated" : "Deactivated"} provider ${p.name}`,
    });
  });
}

// ---- Privacy / consent / retention placeholders ----------------------------

export async function getSettings(actor: Actor) {
  requireRole(actor, "ADMIN");
  return prisma.community.findUniqueOrThrow({
    where: { id: actor.communityId },
    select: {
      name: true,
      city: true,
      privacyNoticeUrl: true,
      consentText: true,
      dataRetentionDays: true,
      shareResidentPhoneWithProvider: true,
    },
  });
}

export async function updateSettings(actor: Actor, raw: unknown) {
  requireRole(actor, "ADMIN");
  const input = parse(settingsSchema, raw);
  return prisma.$transaction(async (tx) => {
    const before = await tx.community.findUniqueOrThrow({ where: { id: actor.communityId } });
    await tx.community.update({
      where: { id: actor.communityId },
      data: {
        privacyNoticeUrl: input.privacyNoticeUrl ?? null,
        consentText: input.consentText ?? null,
        dataRetentionDays: input.dataRetentionDays,
        shareResidentPhoneWithProvider: input.shareResidentPhoneWithProvider,
      },
    });
    await recordEvent(tx, {
      actor,
      entityType: "COMMUNITY",
      entityId: actor.communityId,
      action: "settings_updated",
      summary: "Updated privacy & retention settings",
      data: {
        before: {
          dataRetentionDays: before.dataRetentionDays,
          shareResidentPhoneWithProvider: before.shareResidentPhoneWithProvider,
        },
        after: { dataRetentionDays: input.dataRetentionDays, shareResidentPhoneWithProvider: input.shareResidentPhoneWithProvider },
      },
    });
  });
}

export async function recentAdminEvents(actor: Actor) {
  requireRole(actor, "ADMIN");
  return prisma.auditEvent.findMany({
    where: { communityId: actor.communityId, entityType: { not: "REQUEST" } },
    orderBy: { createdAt: "desc" },
    take: 15,
  });
}
