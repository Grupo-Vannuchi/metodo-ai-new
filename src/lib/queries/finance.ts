import "server-only";
import { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { withCurrentOption } from "@/lib/forms/with-current-option";
import { brasiliaMonth, monthDayBounds, shiftMonth } from "@/lib/obras/dates";

export type EntryType = "INCOME" | "EXPENSE";
export type EntryStatus = "PENDING" | "SETTLED";

const dec = (v: Prisma.Decimal | null | undefined): number => (v ? Number(v) : 0);

/**
 * The current Brasília month as date-only bounds (dueDate is stored as UTC midnight of the chosen day). From 21:00 on the
 * last day the UTC server is already in the next month: Brasília's decides.
 */
function monthRange(now = new Date()) {
  return monthDayBounds(brasiliaMonth(now));
}

/** Optional CRM-client filter for the reports (by contact or company). */
export type FinanceFilter = { contactId?: string; companyId?: string };
function clientWhere(f: FinanceFilter): Prisma.FinanceEntryWhereInput {
  if (f.contactId) return { contactId: f.contactId };
  if (f.companyId) return { companyId: f.companyId };
  return {};
}

// ── Overview KPIs ──────────────────────────────────────────────────────────

export type FinanceSummary = {
  receivable: number; // a receber (INCOME pendente)
  payable: number; // a pagar (EXPENSE pendente)
  balance: number; // saldo realizado (recebido − pago, acumulado)
  monthIncome: number; // receita do mês (competência)
  monthExpense: number; // despesa do mês (competência)
  monthResult: number; // resultado do mês
};

export async function getFinanceSummary(organizationId: string, now: Date = new Date()): Promise<FinanceSummary> {
  const db = tenantDb(organizationId);
  const { start, end } = monthRange(now);

  const [recv, pay, sIncome, sExpense, mIncome, mExpense] = await Promise.all([
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { type: "INCOME", status: "PENDING" } }),
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { type: "EXPENSE", status: "PENDING" } }),
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { type: "INCOME", status: "SETTLED" } }),
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { type: "EXPENSE", status: "SETTLED" } }),
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { type: "INCOME", dueDate: { gte: start, lt: end } } }),
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { type: "EXPENSE", dueDate: { gte: start, lt: end } } }),
  ]);

  const monthIncome = dec(mIncome._sum.amount);
  const monthExpense = dec(mExpense._sum.amount);
  return {
    receivable: dec(recv._sum.amount),
    payable: dec(pay._sum.amount),
    balance: dec(sIncome._sum.amount) - dec(sExpense._sum.amount),
    monthIncome,
    monthExpense,
    monthResult: monthIncome - monthExpense,
  };
}

// ── Entries (lançamentos) ────────────────────────────────────────────────────

export type EntryFilter = {
  type?: EntryType;
  status?: EntryStatus;
  from?: Date;
  to?: Date;
};

export type EntryRow = {
  id: string;
  type: EntryType;
  description: string;
  amount: number;
  status: EntryStatus;
  dueDate: Date;
  settledAt: Date | null;
  method: string | null;
  categoryName: string | null;
  contactName: string | null;
  companyName: string | null;
  opportunityTitle: string | null;
  /** A contract's receivable (Obras etapa 5): the obra and its code, for the tag. */
  contract: { obraId: string; obraCode: string } | null;
};

export async function listFinanceEntries(
  organizationId: string,
  filter: EntryFilter = {},
): Promise<EntryRow[]> {
  const db = tenantDb(organizationId);
  const where: Prisma.FinanceEntryWhereInput = {};
  if (filter.type) where.type = filter.type;
  if (filter.status) where.status = filter.status;
  if (filter.from || filter.to) {
    where.dueDate = { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) };
  }

  const entries = await db.financeEntry.findMany({
    where,
    orderBy: [{ dueDate: "desc" }, { createdAt: "desc" }],
    take: 500,
    select: {
      id: true,
      type: true,
      description: true,
      amount: true,
      status: true,
      dueDate: true,
      settledAt: true,
      method: true,
      contactId: true,
      companyId: true,
      opportunityId: true,
      obraId: true,
      obraContractId: true,
      category: { select: { name: true } },
    },
  });

  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter(Boolean))] as string[];
  const contactIds = uniq(entries.map((e) => e.contactId));
  const companyIds = uniq(entries.map((e) => e.companyId));
  const oppIds = uniq(entries.map((e) => e.opportunityId));
  const contractObraIds = uniq(entries.map((e) => (e.obraContractId ? e.obraId : null)));

  const [contacts, companies, opps, obras] = await Promise.all([
    contactIds.length ? db.contact.findMany({ where: { id: { in: contactIds } }, select: { id: true, name: true } }) : [],
    companyIds.length ? db.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [],
    oppIds.length ? db.opportunity.findMany({ where: { id: { in: oppIds } }, select: { id: true, title: true } }) : [],
    contractObraIds.length ? db.obra.findMany({ where: { id: { in: contractObraIds } }, select: { id: true, code: true } }) : [],
  ]);
  const cMap = new Map(contacts.map((c) => [c.id, c.name]));
  const coMap = new Map(companies.map((c) => [c.id, c.name]));
  const oMap = new Map(opps.map((o) => [o.id, o.title]));
  const obraCodes = new Map(obras.map((o) => [o.id, o.code]));

  return entries.map((e) => ({
    id: e.id,
    type: e.type,
    description: e.description,
    amount: Number(e.amount),
    status: e.status,
    dueDate: e.dueDate,
    settledAt: e.settledAt,
    method: e.method,
    categoryName: e.category?.name ?? null,
    contactName: e.contactId ? cMap.get(e.contactId) ?? null : null,
    companyName: e.companyId ? coMap.get(e.companyId) ?? null : null,
    opportunityTitle: e.opportunityId ? oMap.get(e.opportunityId) ?? null : null,
    contract: e.obraContractId && e.obraId ? { obraId: e.obraId, obraCode: obraCodes.get(e.obraId) ?? "—" } : null,
  }));
}

export async function getFinanceEntry(organizationId: string, id: string) {
  const db = tenantDb(organizationId);
  const e = await db.financeEntry.findFirst({
    where: { id },
    select: {
      id: true,
      type: true,
      description: true,
      amount: true,
      status: true,
      dueDate: true,
      settledAt: true,
      method: true,
      notes: true,
      categoryId: true,
      contactId: true,
      companyId: true,
      opportunityId: true,
      obraId: true,
      activityId: true,
      obraContractId: true,
    },
  });
  if (!e) return null;
  return { ...e, amount: Number(e.amount) };
}

// ── Form options ─────────────────────────────────────────────────────────────

export async function financeFormOptions(organizationId: string) {
  const db = tenantDb(organizationId);
  const [contacts, companies, opportunities, categories] = await Promise.all([
    db.contact.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true }, take: 1000 }),
    db.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true }, take: 1000 }),
    db.opportunity.findMany({ orderBy: { title: "asc" }, select: { id: true, title: true }, take: 1000 }),
    db.financeCategory.findMany({
      orderBy: [{ type: "asc" }, { name: "asc" }],
      select: { id: true, name: true, type: true },
    }),
  ]);
  return { contacts, companies, opportunities, categories };
}

/**
 * The options of an entry's EDIT form: financeFormOptions plus the entry's current contact, company and opportunity
 * when they are not in the lists (cut at 1000), so the selects never fall back to "—" and clear them on save. A
 * record that is gone shows with `removedLabel` and keeps its id. The category stays as it is: its select is
 * controlled and filtered by type, and changing the type clears it on purpose.
 */
export async function financeEditOptions(
  organizationId: string,
  current: { contactId: string | null; companyId: string | null; opportunityId: string | null },
  removedLabel: string,
) {
  const options = await financeFormOptions(organizationId);
  const db = tenantDb(organizationId);
  const missing = (list: { id: string }[], id: string | null): id is string => !!id && !list.some((o) => o.id === id);
  const [contact, company, opportunity] = await Promise.all([
    missing(options.contacts, current.contactId)
      ? db.contact.findFirst({ where: { id: current.contactId }, select: { id: true, name: true } })
      : null,
    missing(options.companies, current.companyId)
      ? db.company.findFirst({ where: { id: current.companyId }, select: { id: true, name: true } })
      : null,
    missing(options.opportunities, current.opportunityId)
      ? db.opportunity.findFirst({ where: { id: current.opportunityId }, select: { id: true, title: true } })
      : null,
  ]);
  return {
    ...options,
    contacts: withCurrentOption(
      options.contacts,
      current.contactId ? (contact ?? { id: current.contactId, name: removedLabel }) : null,
    ),
    companies: withCurrentOption(
      options.companies,
      current.companyId ? (company ?? { id: current.companyId, name: removedLabel }) : null,
    ),
    opportunities: withCurrentOption(
      options.opportunities,
      current.opportunityId ? (opportunity ?? { id: current.opportunityId, title: removedLabel }) : null,
    ),
  };
}

// ── Cash flow (regime de caixa) ──────────────────────────────────────────────

export type CashflowMonth = {
  key: string;
  income: number; // realizado (recebido) no mês
  expense: number; // realizado (pago) no mês
  result: number; // income − expense
  cumulative: number; // saldo acumulado ao fim do mês
  pendingIncome: number; // a receber com vencimento no mês
  pendingExpense: number; // a pagar com vencimento no mês
};

export async function getCashflow(
  organizationId: string,
  months = 6,
  filter: FinanceFilter = {},
  now: Date = new Date(),
): Promise<CashflowMonth[]> {
  const db = tenantDb(organizationId);
  const f = clientWhere(filter);
  // The window ends in Brasília's month; its bounds are date-only values (UTC midnight), like dueDate.
  const current = brasiliaMonth(now);
  const first = shiftMonth(current, -(months - 1));
  const start = monthDayBounds(first).start;
  const end = monthDayBounds(current).end;

  const [opening, settled, pending] = await Promise.all([
    // realized balance before the window → opening cumulative
    db.financeEntry.groupBy({
      by: ["type"],
      where: { status: "SETTLED", settledAt: { lt: start }, ...f },
      _sum: { amount: true },
    }),
    db.financeEntry.findMany({
      where: { status: "SETTLED", settledAt: { gte: start, lt: end }, ...f },
      select: { type: true, amount: true, settledAt: true },
    }),
    db.financeEntry.findMany({
      where: { status: "PENDING", dueDate: { gte: start, lt: end }, ...f },
      select: { type: true, amount: true, dueDate: true },
    }),
  ]);

  let cumulative = opening.reduce(
    (acc, g) => acc + (g.type === "INCOME" ? dec(g._sum.amount) : -dec(g._sum.amount)),
    0,
  );

  const buckets: CashflowMonth[] = Array.from({ length: months }, (_, i) => {
    return {
      key: shiftMonth(first, i),
      income: 0,
      expense: 0,
      result: 0,
      cumulative: 0,
      pendingIncome: 0,
      pendingExpense: 0,
    };
  });
  // The UTC month of the stored value, as in production so far (settledAt can be an instant: see paymentDay).
  const keyIndex = new Map(buckets.map((b, i) => [b.key, i]));
  const indexOf = (d: Date) => keyIndex.get(d.toISOString().slice(0, 7)) ?? -1;

  for (const e of settled) {
    const idx = e.settledAt ? indexOf(e.settledAt) : -1;
    if (idx < 0 || idx >= buckets.length) continue;
    if (e.type === "INCOME") buckets[idx].income += Number(e.amount);
    else buckets[idx].expense += Number(e.amount);
  }
  for (const e of pending) {
    const idx = indexOf(e.dueDate);
    if (idx < 0 || idx >= buckets.length) continue;
    if (e.type === "INCOME") buckets[idx].pendingIncome += Number(e.amount);
    else buckets[idx].pendingExpense += Number(e.amount);
  }
  for (const b of buckets) {
    b.result = b.income - b.expense;
    cumulative += b.result;
    b.cumulative = cumulative;
  }
  return buckets;
}

// ── DRE (regime de competência) ──────────────────────────────────────────────

export type DreLine = { categoryName: string; total: number };
export type Dre = {
  income: DreLine[];
  expense: DreLine[];
  totalIncome: number;
  totalExpense: number;
  result: number;
};

export async function getDre(
  organizationId: string,
  from: Date,
  to: Date,
  filter: FinanceFilter = {},
): Promise<Dre> {
  const db = tenantDb(organizationId);
  const grouped = await db.financeEntry.groupBy({
    by: ["type", "categoryId"],
    where: { dueDate: { gte: from, lt: to }, ...clientWhere(filter) },
    _sum: { amount: true },
  });

  const catIds = [...new Set(grouped.map((g) => g.categoryId).filter(Boolean))] as string[];
  const cats = catIds.length
    ? await db.financeCategory.findMany({ where: { id: { in: catIds } }, select: { id: true, name: true } })
    : [];
  const catMap = new Map(cats.map((c) => [c.id, c.name]));

  const income: DreLine[] = [];
  const expense: DreLine[] = [];
  for (const g of grouped) {
    const line = { categoryName: g.categoryId ? catMap.get(g.categoryId) ?? "—" : "—", total: dec(g._sum.amount) };
    (g.type === "INCOME" ? income : expense).push(line);
  }
  income.sort((a, b) => b.total - a.total);
  expense.sort((a, b) => b.total - a.total);

  const totalIncome = income.reduce((s, l) => s + l.total, 0);
  const totalExpense = expense.reduce((s, l) => s + l.total, 0);
  return { income, expense, totalIncome, totalExpense, result: totalIncome - totalExpense };
}

// ── Per-client finance (contact/company view) ────────────────────────────────

export type EntityFinance = {
  received: number; // receita realizada
  receivable: number; // a receber
  payable: number; // a pagar
  recent: { id: string; description: string; amount: number; type: EntryType; status: EntryStatus; dueDate: Date }[];
};

export async function getEntityFinance(
  organizationId: string,
  link: FinanceFilter,
): Promise<EntityFinance> {
  const where = clientWhere(link);
  if (!link.contactId && !link.companyId) return { received: 0, receivable: 0, payable: 0, recent: [] };
  const db = tenantDb(organizationId);
  const [received, receivable, payable, recent] = await Promise.all([
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { ...where, type: "INCOME", status: "SETTLED" } }),
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { ...where, type: "INCOME", status: "PENDING" } }),
    db.financeEntry.aggregate({ _sum: { amount: true }, where: { ...where, type: "EXPENSE", status: "PENDING" } }),
    db.financeEntry.findMany({
      where,
      orderBy: { dueDate: "desc" },
      take: 5,
      select: { id: true, description: true, amount: true, type: true, status: true, dueDate: true },
    }),
  ]);
  return {
    received: dec(received._sum.amount),
    receivable: dec(receivable._sum.amount),
    payable: dec(payable._sum.amount),
    recent: recent.map((e) => ({ ...e, amount: Number(e.amount) })),
  };
}

/** Finance entries linked to an opportunity (for the deal view). */
export async function entriesForOpportunity(organizationId: string, opportunityId: string) {
  const db = tenantDb(organizationId);
  const entries = await db.financeEntry.findMany({
    where: { opportunityId },
    orderBy: [{ dueDate: "asc" }],
    select: {
      id: true,
      description: true,
      amount: true,
      type: true,
      status: true,
      dueDate: true,
      installmentNo: true,
      installmentTotal: true,
    },
  });
  const now = Date.now();
  return entries.map((e) => ({
    ...e,
    amount: Number(e.amount),
    overdue: e.status === "PENDING" && e.dueDate.getTime() < now,
  }));
}
