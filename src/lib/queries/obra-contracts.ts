import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { brasiliaDay, dateToDay, paymentDay } from "@/lib/obras/dates";
import { centsOf } from "@/lib/obras/contract-rules";

export type ContractInstallmentView = {
  id: string;
  number: number;
  dueDate: string;
  amountCents: number;
  entryId: string | null;
  /** "none" = no receivable in Finance (Finance off when it was saved, spec §5.5). */
  state: "pending" | "settled" | "none";
  /** The Brasília day of the receipt (paymentDay), when settled. */
  settledDay: string | null;
};

export type ObraContractView = {
  id: string;
  version: number;
  kind: "DATES" | "MEASUREMENT";
  signedAt: string;
  startDate: string;
  endDate: string;
  notes: string;
  originalCents: number;
  /** The original + Σ of the amendments' deltas (§4.2). */
  currentCents: number;
  receivedCents: number;
  pendingCents: number;
  proposal: { id: string; label: string } | null;
  installments: ContractInstallmentView[];
};

const dayOf = (d: Date | null) => (d ? dateToDay(d) : "");
const proposalLabel = (p: { code: string | null; title: string }) => (p.code ? `${p.code} · ${p.title}` : p.title);

/**
 * The Contrato tab (spec §5.7): the contract, its installments by due date and, from Finance, each one's state; the
 * receivables in one read (`id in`), never one per installment. Only for a member with showValue (the page decides).
 */
export async function getObraContract(organizationId: string, obraId: string): Promise<ObraContractView | null> {
  const db = tenantDb(organizationId);
  const c = await db.obraContract.findFirst({
    where: { obraId },
    select: { id: true, version: true, kind: true, signedAt: true, startDate: true, endDate: true, notes: true, originalValue: true, proposalId: true },
  });
  if (!c) return null;
  const [rows, amendments, proposal] = await Promise.all([
    db.obraContractInstallment.findMany({
      where: { contractId: c.id },
      orderBy: [{ dueDate: "asc" }, { number: "asc" }],
      select: { id: true, number: true, dueDate: true, amount: true, financeEntryId: true },
    }),
    db.obraContractAmendment.aggregate({ where: { contractId: c.id }, _sum: { valueDelta: true } }),
    c.proposalId ? db.proposal.findFirst({ where: { id: c.proposalId }, select: { id: true, code: true, title: true } }) : null,
  ]);
  const ids = rows.flatMap((r) => (r.financeEntryId ? [r.financeEntryId] : []));
  const entries =
    ids.length > 0
      ? await db.financeEntry.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, settledAt: true, dueDate: true } })
      : [];
  const byId = new Map(entries.map((e) => [e.id, e]));
  let receivedCents = 0;
  let totalCents = 0;
  const installments = rows.map((r): ContractInstallmentView => {
    const e = r.financeEntryId ? byId.get(r.financeEntryId) : undefined;
    const amountCents = centsOf(r.amount);
    const state = !e ? "none" : e.status === "SETTLED" ? "settled" : "pending";
    totalCents += amountCents;
    if (state === "settled") receivedCents += amountCents;
    return {
      id: r.id,
      number: r.number,
      dueDate: dateToDay(r.dueDate),
      amountCents,
      entryId: e?.id ?? null,
      state,
      settledDay: e && state === "settled" ? paymentDay(e.settledAt ?? e.dueDate) : null,
    };
  });
  const originalCents = centsOf(c.originalValue);
  return {
    id: c.id,
    version: c.version,
    kind: c.kind,
    signedAt: dayOf(c.signedAt),
    startDate: dayOf(c.startDate),
    endDate: dayOf(c.endDate),
    notes: c.notes ?? "",
    originalCents,
    currentCents: originalCents + (amendments._sum.valueDelta === null ? 0 : centsOf(amendments._sum.valueDelta)),
    receivedCents,
    pendingCents: totalCents - receivedCents,
    proposal: proposal ? { id: proposal.id, label: proposalLabel(proposal) } : null,
    installments,
  };
}

export type ContractProposalOption = { id: string; label: string; totalCents: number; signedAt: string };

/**
 * The accepted proposals a new contract may take (E8, spec §5.2): the obra's opportunity's; without one, the obra's
 * company's; never one that already serves a contract. The caller passes the obra only with the CRM (server-resolved).
 */
export async function contractProposalOptions(
  organizationId: string,
  obra: { opportunityId: string | null; companyId: string | null },
): Promise<ContractProposalOption[]> {
  const of = obra.opportunityId ? { opportunityId: obra.opportunityId } : obra.companyId ? { companyId: obra.companyId } : null;
  if (!of) return [];
  const rows = await tenantDb(organizationId).proposal.findMany({
    where: { ...of, status: "ACCEPTED", obraContract: { is: null } },
    orderBy: [{ decidedAt: "desc" }, { id: "asc" }],
    take: 50,
    select: { id: true, code: true, title: true, total: true, decidedAt: true },
  });
  return rows.map((p) => ({
    id: p.id,
    label: proposalLabel(p),
    totalCents: centsOf(p.total),
    signedAt: p.decidedAt ? brasiliaDay(p.decidedAt) : "",
  }));
}

/** The obra of a contract's receivable (Finance's form, spec §6): its id and code. */
export async function contractEntryObra(
  organizationId: string,
  obraContractId: string,
): Promise<{ obraId: string; code: string } | null> {
  const db = tenantDb(organizationId);
  const c = await db.obraContract.findFirst({ where: { id: obraContractId }, select: { obraId: true } });
  if (!c) return null;
  const obra = await db.obra.findFirst({ where: { id: c.obraId }, select: { id: true, code: true } });
  return obra ? { obraId: obra.id, code: obra.code } : null;
}

/** Whether the obra has a contract (the obra form shows the value read-only, spec §4.2). */
export async function obraHasContract(organizationId: string, obraId: string): Promise<boolean> {
  return (await tenantDb(organizationId).obraContract.findFirst({ where: { obraId }, select: { id: true } })) !== null;
}
