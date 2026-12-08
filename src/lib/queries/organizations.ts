import "server-only";
import { prisma } from "@/lib/prisma";
import type { SessionRole } from "@/lib/session";
import { isInvitationExpired } from "@/lib/invitations";

export type PendingInvitation = {
  id: string;
  email: string;
  role: string;
  expiresAt: Date;
  createdAt: Date;
  expired: boolean;
};

/** Pending (not-yet-accepted) invitations for the team screen. */
export async function listPendingInvitations(
  organizationId: string,
): Promise<PendingInvitation[]> {
  const rows = await prisma.invitation.findMany({
    where: { organizationId, acceptedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });
  return rows.map((r) => ({ ...r, expired: isInvitationExpired(r.expiresAt) }));
}

export type UserOrganization = {
  id: string;
  name: string;
  slug: string;
  role: SessionRole;
};

/**
 * All organizations the user belongs to, with the user's role in each. Drives
 * the org switcher. Identity-level read (not tenant-scoped): it is filtered by
 * `userId`, which is the natural boundary here.
 */
export async function listOrganizationsForUser(
  userId: string,
): Promise<UserOrganization[]> {
  const memberships = await prisma.membership.findMany({
    where: { userId },
    select: {
      role: true,
      organization: { select: { id: true, name: true, slug: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  return memberships.map((m) => ({
    id: m.organization.id,
    name: m.organization.name,
    slug: m.organization.slug,
    role: m.role,
  }));
}

/**
 * Count current members of an organization — used to enforce `seatLimit` before
 * accepting an invitation.
 */
export function countMembers(organizationId: string): Promise<number> {
  return prisma.membership.count({ where: { organizationId } });
}

export type MemberProfile = {
  phone: string | null;
  documentType: "CPF" | "CNPJ" | null;
  document: string | null;
  position: string | null;
  birthDate: Date | null;
  avatarUrl: string | null;
  addressZip: string | null;
  addressStreet: string | null;
  addressNumber: string | null;
  addressCity: string | null;
  addressState: string | null;
};

export type OrgMember = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: SessionRole;
  accessTemplateId: string | null;
  accessTemplateName: string | null;
  joinedAt: Date;
  profile: MemberProfile | null;
};

/**
 * List the members of an organization. Tenant-scoped: filtered by
 * `organizationId` (the security boundary). Pass `ctx.organizationId`.
 */
export async function listMembers(
  organizationId: string,
): Promise<OrgMember[]> {
  const memberships = await prisma.membership.findMany({
    where: { organizationId },
    select: {
      id: true,
      role: true,
      createdAt: true,
      accessTemplateId: true,
      accessTemplate: { select: { name: true } },
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          profile: {
            select: {
              phone: true,
              documentType: true,
              document: true,
              position: true,
              birthDate: true,
              avatarUrl: true,
              addressZip: true,
              addressStreet: true,
              addressNumber: true,
              addressCity: true,
              addressState: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return memberships.map((m) => ({
    membershipId: m.id,
    userId: m.user.id,
    name: m.user.name,
    email: m.user.email,
    role: m.role,
    accessTemplateId: m.accessTemplateId,
    accessTemplateName: m.accessTemplate?.name ?? null,
    joinedAt: m.createdAt,
    profile: m.user.profile ?? null,
  }));
}

export type RosterMember = { id: string; name: string; role: SessionRole };

/**
 * The members of this company for the copilot (list_members): the user id, the name and the role, sorted by name.
 * Never the e-mail, the phone or the document. Tenant-scoped by `organizationId`.
 */
export async function memberRoster(organizationId: string): Promise<RosterMember[]> {
  const rows = await prisma.membership.findMany({
    where: { organizationId },
    select: { role: true, user: { select: { id: true, name: true } } },
  });
  return rows
    .map((r) => ({ id: r.user.id, name: r.user.name, role: r.role as SessionRole }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.id.localeCompare(b.id));
}

/** The name of a member of this company, or null when the user is not one. */
export async function memberName(organizationId: string, userId: string): Promise<string | null> {
  if (!userId) return null;
  const m = await prisma.membership.findFirst({
    where: { organizationId, userId },
    select: { user: { select: { name: true } } },
  });
  return m?.user.name ?? null;
}
