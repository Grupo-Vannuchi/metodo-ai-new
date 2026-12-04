import "server-only";
import type { ObraStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant-db";
import { companyOptions } from "@/lib/queries/companies";
import { contactOptions } from "@/lib/queries/contacts";
import type { ObraStatusFilter } from "@/lib/validations/obra";
import { PURCHASE_OPEN_STATUSES } from "@/lib/supplies/purchase-status";

export type ObraRow = {
  id: string;
  code: string;
  name: string;
  status: ObraStatus;
  city: string | null;
  uf: string | null;
  startDate: Date | null;
  endDate: Date | null;
  companyName: string | null;
  technicalLeadName: string | null;
};

const present = (ids: (string | null)[]) => [...new Set(ids.filter((id): id is string => Boolean(id)))];

/** userId → name, only for users who are members of this company (Membership is not in TENANT_MODELS). */
export async function memberNames(organizationId: string, userIds: (string | null)[]): Promise<Map<string, string>> {
  const ids = present(userIds);
  if (ids.length === 0) return new Map();
  const rows = await prisma.membership.findMany({
    where: { organizationId, userId: { in: ids } },
    select: { user: { select: { id: true, name: true } } },
  });
  return new Map(rows.map((r) => [r.user.id, r.user.name]));
}

/** id → name of this company's clients. */
async function companyNames(organizationId: string, companyIds: (string | null)[]): Promise<Map<string, string>> {
  const ids = present(companyIds);
  if (ids.length === 0) return new Map();
  const rows = await tenantDb(organizationId).company.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

function statusWhere(filter: ObraStatusFilter) {
  if (filter === "ALL") return {};
  if (filter === "CURRENT") return { status: { not: "ARCHIVED" as const } };
  if (filter === "AWAITING") {
    return { status: { not: "ARCHIVED" as const }, rdos: { some: { status: "SUBMITTED" as const } } };
  }
  return { status: filter };
}

/** The obras of the list. `personId` matches the technical lead or the foreman. */
export async function listObras(
  organizationId: string,
  opts: { status: ObraStatusFilter; companyId?: string; personId?: string; q?: string },
): Promise<ObraRow[]> {
  const term = opts.q?.trim();
  const and = [
    ...(opts.personId ? [{ OR: [{ technicalLeadId: opts.personId }, { foremanId: opts.personId }] }] : []),
    ...(term
      ? [{ OR: [{ name: { contains: term, mode: "insensitive" as const } }, { code: { contains: term } }] }]
      : []),
  ];
  const rows = await tenantDb(organizationId).obra.findMany({
    where: {
      ...statusWhere(opts.status),
      ...(opts.companyId ? { companyId: opts.companyId } : {}),
      ...(and.length > 0 ? { AND: and } : {}),
    },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 300,
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
      city: true,
      uf: true,
      startDate: true,
      endDate: true,
      companyId: true,
      technicalLeadId: true,
    },
  });
  const [companies, members] = await Promise.all([
    companyNames(organizationId, rows.map((r) => r.companyId)),
    memberNames(organizationId, rows.map((r) => r.technicalLeadId)),
  ]);
  return rows.map(({ companyId, technicalLeadId, ...r }) => ({
    ...r,
    companyName: companyId ? (companies.get(companyId) ?? null) : null,
    technicalLeadName: technicalLeadId ? (members.get(technicalLeadId) ?? null) : null,
  }));
}

/** The clients and people that appear in this company's obras: the options of the list filters. */
export async function obraFilterOptions(organizationId: string) {
  const rows = await tenantDb(organizationId).obra.findMany({
    select: { companyId: true, technicalLeadId: true, foremanId: true },
    take: 2000,
  });
  const [companies, members] = await Promise.all([
    companyNames(organizationId, rows.map((r) => r.companyId)),
    memberNames(organizationId, rows.flatMap((r) => [r.technicalLeadId, r.foremanId])),
  ]);
  const sorted = (m: Map<string, string>) =>
    [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { companies: sorted(companies), people: sorted(members) };
}

/** One obra with the names it points to; null when it is not this company's. */
export async function getObra(organizationId: string, id: string) {
  const db = tenantDb(organizationId);
  const obra = await db.obra.findFirst({ where: { id } });
  if (!obra) return null;
  const [companies, contact, members] = await Promise.all([
    companyNames(organizationId, [obra.companyId]),
    obra.contactId ? db.contact.findFirst({ where: { id: obra.contactId }, select: { name: true } }) : null,
    memberNames(organizationId, [obra.technicalLeadId, obra.foremanId]),
  ]);
  return {
    ...obra,
    contractValue: obra.contractValue == null ? null : Number(obra.contractValue),
    companyName: obra.companyId ? (companies.get(obra.companyId) ?? null) : null,
    contactName: contact?.name ?? null,
    technicalLeadName: obra.technicalLeadId ? (members.get(obra.technicalLeadId) ?? null) : null,
    foremanName: obra.foremanId ? (members.get(obra.foremanId) ?? null) : null,
  };
}
export type ObraDetail = NonNullable<Awaited<ReturnType<typeof getObra>>>;

/** Options of the obra form: this company's clients, contacts and members. */
export async function obraFormOptions(organizationId: string) {
  const [companies, contacts, memberships] = await Promise.all([
    companyOptions(organizationId),
    contactOptions(organizationId),
    prisma.membership.findMany({
      where: { organizationId },
      select: { user: { select: { id: true, name: true } } },
    }),
  ]);
  const members = memberships
    .map((m) => ({ id: m.user.id, name: m.user.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { companies, contacts, members };
}
export type ObraFormOptions = Awaited<ReturnType<typeof obraFormOptions>>;

export type ObraDocumentRow = {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: Date;
  uploadedById: string | null;
  uploadedByName: string | null;
};

/** Documents of an obra (never the `private:` reference). */
export async function listObraDocuments(organizationId: string, obraId: string): Promise<ObraDocumentRow[]> {
  const rows = await tenantDb(organizationId).obraFile.findMany({
    where: { obraId, kind: "DOCUMENT", deletedAt: null },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, name: true, mime: true, size: true, createdAt: true, uploadedById: true },
  });
  const members = await memberNames(organizationId, rows.map((r) => r.uploadedById));
  return rows.map((r) => ({
    ...r,
    uploadedByName: r.uploadedById ? (members.get(r.uploadedById) ?? null) : null,
  }));
}

/** Obras to link a task, entry or purchase to: the ones not archived, "code · name", at most 500. */
export async function obraOptions(organizationId: string): Promise<{ id: string; name: string }[]> {
  const rows = await tenantDb(organizationId).obra.findMany({
    where: { status: { not: "ARCHIVED" } },
    // By creation, not by code: as text, "0005/25" sorts after "0001/26".
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, code: true, name: true },
  });
  return rows.map((o) => ({ id: o.id, name: `${o.code} · ${o.name}` }));
}

/** The label of one obra, for a select that must show the current value (archived ones included). */
export async function obraLabel(organizationId: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const o = await tenantDb(organizationId).obra.findFirst({ where: { id }, select: { code: true, name: true } });
  return o ? `${o.code} · ${o.name}` : null;
}

/** The obra created from this opportunity, if any (the "Abrir obra" link instead of a second "Criar obra"). */
export async function obraOfOpportunity(
  organizationId: string,
  opportunityId: string,
): Promise<{ id: string; code: string } | null> {
  return tenantDb(organizationId).obra.findFirst({
    where: { opportunityId },
    orderBy: { createdAt: "asc" },
    select: { id: true, code: true },
  });
}

/**
 * The numbers of the obra's Geral tab, each block only when the member has its screen (`show`, resolved by the page):
 * Finance (received, receivable, paid, payable), open purchases not yet posted to Finance, and open tasks.
 */
export async function obraLinkNumbers(
  organizationId: string,
  obraId: string,
  show: { finance: boolean; supplies: boolean; tasks: boolean },
) {
  const db = tenantDb(organizationId);
  const sum = (type: "INCOME" | "EXPENSE", status: "SETTLED" | "PENDING") =>
    db.financeEntry
      .aggregate({ where: { obraId, type, status }, _sum: { amount: true } })
      .then((r) => Number(r._sum.amount ?? 0));
  const [finance, purchases, openTasks] = await Promise.all([
    show.finance
      ? Promise.all([
          sum("INCOME", "SETTLED"),
          sum("INCOME", "PENDING"),
          sum("EXPENSE", "SETTLED"),
          sum("EXPENSE", "PENDING"),
        ]).then(([received, receivable, paid, payable]) => ({ received, receivable, paid, payable }))
      : null,
    show.supplies
      ? db.purchaseOrder
          .aggregate({
            // Open purchases NOT yet posted to Finance (financeEntryId is set once posted): a posted one is counted in
            // "a pagar" only, so the cards add up without counting anything twice.
            where: { obraId, status: { in: PURCHASE_OPEN_STATUSES }, financeEntryId: null },
            _count: true,
            _sum: { total: true },
          })
          .then((r) => ({ count: r._count, total: Number(r._sum.total ?? 0) }))
      : null,
    show.tasks ? db.task.count({ where: { obraId, doneAt: null } }) : null,
  ]);
  return { finance, purchases, openTasks };
}
export type ObraLinkNumbers = Awaited<ReturnType<typeof obraLinkNumbers>>;
