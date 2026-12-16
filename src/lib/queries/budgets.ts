import "server-only";
import type { BudgetVersionStatus, SinapiRegime } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { BUDGET_LIST_MAX } from "@/lib/budget/rules";
import { getBudgetDefaults } from "@/lib/budget/budgets";
import { companyOptions } from "@/lib/queries/companies";
import { contactOptions } from "@/lib/queries/contacts";

/** The SINAPI table of a version, as the screen labels it ("SP · 10/2026 · Onerado"). */
export type BudgetTableRef = { id: string; month: Date; uf: string; regime: SinapiRegime };

/** A CRM link read through tenantDb: its name, or "removed" when the record is gone (spec §3). */
export type CrmLink = { id: string; name: string } | { id: string; removed: true };

/** The client the list shows (plan 7c-1, D5): with the CRM, the company, else the opportunity, else the contact, else
 *  the typed name; without the CRM, the typed name, or just "linked to the CRM". */
export type BudgetClient =
  | { kind: "name"; text: string }
  | { kind: "removed"; what: "opportunity" | "company" | "contact" }
  | { kind: "crm" }
  | null;

export type BudgetListRow = {
  id: string;
  code: string;
  title: string;
  client: BudgetClient;
  table: BudgetTableRef;
  latest: { number: number; status: BudgetVersionStatus; totalPrice: string };
  createdAt: Date;
};

export type BudgetVersionView = {
  id: string;
  number: number;
  status: BudgetVersionStatus;
  version: number;
  bdi: string;
  tax: string;
  totalCost: string;
  totalPrice: string;
  table: BudgetTableRef;
  /** Who approved and when (plan 7c-3b-1, D8); null in a draft. */
  approvedAt: Date | null;
  approvedById: string | null;
};

export type BudgetDetail = {
  id: string;
  code: string;
  title: string;
  clientName: string | null;
  /** Null without the CRM, or without a link. */
  opportunity: CrmLink | null;
  company: CrmLink | null;
  contact: CrmLink | null;
  /** Without the CRM, but the budget points to it: the screen says so, without names. */
  crmHidden: boolean;
  /** Newest first. */
  versions: BudgetVersionView[];
  /** The open draft, if any (at most one: 7c-3). */
  draft: BudgetVersionView | null;
};

const TABLE = { select: { id: true, month: true, uf: true, regime: true } } as const;

/** Names of the CRM records, read in the company only: an id of another company or a deleted one never resolves. */
async function crmNames(organizationId: string, ids: { opportunity: string[]; company: string[]; contact: string[] }) {
  const db = tenantDb(organizationId);
  const [opportunities, companies, contacts] = await Promise.all([
    ids.opportunity.length
      ? db.opportunity.findMany({
          where: { id: { in: ids.opportunity } },
          select: { id: true, title: true, code: true },
        })
      : [],
    ids.company.length
      ? db.company.findMany({ where: { id: { in: ids.company } }, select: { id: true, name: true } })
      : [],
    ids.contact.length
      ? db.contact.findMany({ where: { id: { in: ids.contact } }, select: { id: true, name: true } })
      : [],
  ]);
  return {
    opportunity: new Map(opportunities.map((o) => [o.id, o.code ? `${o.code} · ${o.title}` : o.title])),
    company: new Map(companies.map((c) => [c.id, c.name])),
    contact: new Map(contacts.map((c) => [c.id, c.name])),
  };
}

const link = (id: string | null, names: Map<string, string>): CrmLink | null =>
  id === null ? null : names.has(id) ? { id, name: names.get(id)! } : { id, removed: true };

const ids = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => v !== null))];

/** The company's budgets, newest first (at most BUDGET_LIST_MAX), each with its newest version and its table. */
export async function listBudgets(organizationId: string, crm: boolean): Promise<BudgetListRow[]> {
  const rows = await tenantDb(organizationId).budget.findMany({
    orderBy: { createdAt: "desc" },
    take: BUDGET_LIST_MAX,
    select: {
      id: true,
      code: true,
      title: true,
      clientName: true,
      opportunityId: true,
      companyId: true,
      contactId: true,
      createdAt: true,
      versions: {
        orderBy: { number: "desc" },
        take: 1,
        select: { number: true, status: true, totalPrice: true, sinapiTable: TABLE },
      },
    },
  });
  const names = crm
    ? await crmNames(organizationId, {
        opportunity: ids(rows.map((r) => r.opportunityId)),
        company: ids(rows.map((r) => r.companyId)),
        contact: ids(rows.map((r) => r.contactId)),
      })
    : null;
  return rows.flatMap((r) => {
    const v = r.versions[0];
    if (!v) return [];
    return [
      {
        id: r.id,
        code: r.code,
        title: r.title,
        client: clientOf(r, names),
        table: v.sinapiTable,
        latest: { number: v.number, status: v.status, totalPrice: v.totalPrice.toFixed(2) },
        createdAt: r.createdAt,
      },
    ];
  });
}

function clientOf(
  r: { clientName: string | null; opportunityId: string | null; companyId: string | null; contactId: string | null },
  names: Awaited<ReturnType<typeof crmNames>> | null,
): BudgetClient {
  const linked = r.opportunityId !== null || r.companyId !== null || r.contactId !== null;
  if (!names) return r.clientName ? { kind: "name", text: r.clientName } : linked ? { kind: "crm" } : null;
  const order = [
    ["company", r.companyId, names.company],
    ["opportunity", r.opportunityId, names.opportunity],
    ["contact", r.contactId, names.contact],
  ] as const;
  for (const [what, id, map] of order) {
    if (id === null) continue;
    const name = map.get(id);
    return name ? { kind: "name", text: name } : { kind: "removed", what };
  }
  return r.clientName ? { kind: "name", text: r.clientName } : null;
}

/** One budget of the company with all its versions, newest first; null when it is not this company's. */
export async function getBudget(organizationId: string, budgetId: string, crm: boolean): Promise<BudgetDetail | null> {
  const b = await tenantDb(organizationId).budget.findFirst({
    where: { id: budgetId },
    select: {
      id: true,
      code: true,
      title: true,
      clientName: true,
      opportunityId: true,
      companyId: true,
      contactId: true,
      versions: {
        orderBy: { number: "desc" },
        select: {
          id: true,
          number: true,
          status: true,
          version: true,
          bdi: true,
          tax: true,
          totalCost: true,
          totalPrice: true,
          sinapiTable: TABLE,
          approvedAt: true,
          approvedById: true,
        },
      },
    },
  });
  if (!b) return null;
  const versions: BudgetVersionView[] = b.versions.map((v) => ({
    id: v.id,
    number: v.number,
    status: v.status,
    version: v.version,
    bdi: v.bdi.toFixed(2),
    tax: v.tax.toFixed(2),
    totalCost: v.totalCost.toFixed(2),
    totalPrice: v.totalPrice.toFixed(2),
    table: v.sinapiTable,
    approvedAt: v.approvedAt,
    approvedById: v.approvedById,
  }));
  const linked = b.opportunityId !== null || b.companyId !== null || b.contactId !== null;
  const names = crm
    ? await crmNames(organizationId, {
        opportunity: ids([b.opportunityId]),
        company: ids([b.companyId]),
        contact: ids([b.contactId]),
      })
    : null;
  return {
    id: b.id,
    code: b.code,
    title: b.title,
    clientName: b.clientName,
    opportunity: names ? link(b.opportunityId, names.opportunity) : null,
    company: names ? link(b.companyId, names.company) : null,
    contact: names ? link(b.contactId, names.contact) : null,
    crmHidden: !crm && linked,
    versions,
    draft: versions.find((v) => v.status === "DRAFT") ?? null,
  };
}

export type BudgetFormOptions = {
  tables: BudgetTableRef[];
  defaults: { bdi: string; tax: string };
  /** Empty without the CRM (plan D5). The opportunity carries its company and contact, to fill the form. */
  opportunities: { id: string; name: string; companyId: string | null; contactId: string | null }[];
  companies: { id: string; name: string }[];
  contacts: { id: string; name: string }[];
};

/** What the header form needs: the ready tables (newest month first), the company defaults and, with the CRM, the
 *  opportunities (the 500 newest), companies and contacts of the company. The companies and contacts come from the
 *  CRM's own helpers; the opportunities do not use `opportunityOptions` (src/lib/queries/crm.ts), which lists only the
 *  open ones and without their company and contact, the two that fill the form. */
export async function budgetFormOptions(organizationId: string, crm: boolean): Promise<BudgetFormOptions> {
  const db = tenantDb(organizationId);
  const [tables, defaults, opportunities, companies, contacts] = await Promise.all([
    db.sinapiTable.findMany({
      where: { ready: true },
      orderBy: [{ month: "desc" }, { uf: "asc" }, { regime: "asc" }],
      select: { id: true, month: true, uf: true, regime: true },
    }),
    getBudgetDefaults(organizationId),
    crm
      ? db.opportunity.findMany({
          orderBy: { createdAt: "desc" },
          take: 500,
          select: { id: true, title: true, code: true, companyId: true, contactId: true },
        })
      : [],
    crm ? companyOptions(organizationId) : [],
    crm ? contactOptions(organizationId) : [],
  ]);
  return {
    tables,
    defaults,
    opportunities: opportunities.map((o) => ({
      id: o.id,
      name: o.code ? `${o.code} · ${o.title}` : o.title,
      companyId: o.companyId,
      contactId: o.contactId,
    })),
    companies,
    contacts,
  };
}
