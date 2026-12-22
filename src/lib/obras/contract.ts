import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { dateToDay, dayToDate } from "@/lib/obras/dates";
import {
  centsOf,
  checkContractInput,
  contractCreateSchema,
  contractEntryDescription,
  contractUpdateSchema,
  moneyOf,
  type ContractInputError,
  type InstallmentDraft,
} from "@/lib/obras/contract-rules";

/**
 * The client's contract by dates (Obras etapa 5, plan 8a; spec §5): create, edit, delete and "Lançar no Financeiro",
 * each in one transaction under the contract's lock: the lock, then the contract, then the installments, and the
 * receivables last (§5.1). Every change to a receivable is guarded by `status: PENDING` and by the contract in its
 * WHERE; a count off by one undoes the whole transaction (`received`). The gate (OWNER/ADMIN with the obras
 * screen) and Finance/CRM are the action's (src/app/actions/obra-contract.ts); these trust the company id they get.
 * The per-row writes go in one statement each (the auditor's B1: the worst case is 120 installments): the three raw
 * UPDATEs below, Prisma.sql only, every value a parameter, the company and the contract explicit in the WHERE (raw SQL
 * passes outside tenantDb); check:contratos:db watches every UPDATE and DELETE these send for the company.
 */

/** The installments' new due dates and amounts (the edit, §5.3), one statement. The count is the caller's check. */
async function rewriteInstallments(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  organizationId: string,
  contractId: string,
  rows: readonly { id: string; dueDate: string; amountCents: number }[],
): Promise<number> {
  const values = Prisma.join(rows.map((r) => Prisma.sql`(${r.id}, ${r.dueDate}, ${moneyOf(r.amountCents)})`));
  return tx.$executeRaw`
    UPDATE "obra_contract_installments" AS i
    SET "dueDate" = v.due::date, "amount" = v.amount::numeric(12, 2), "updatedAt" = (now() AT TIME ZONE 'UTC')
    FROM (VALUES ${values}) AS v(id, due, amount)
    WHERE i."id" = v.id AND i."organizationId" = ${organizationId} AND i."contractId" = ${contractId}`;
}

/** Their receivables follow (§5.3), one statement, only while PENDING: a count short means one was received meanwhile.
 *  The due date at UTC midnight, as dayToDate stores it; updatedAt by hand (Prisma's @updatedAt does not reach raw SQL,
 *  and Finance orders by it). */
async function rewriteReceivables(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  organizationId: string,
  contractId: string,
  rows: readonly { entryId: string; dueDate: string; amountCents: number }[],
): Promise<number> {
  const values = Prisma.join(rows.map((r) => Prisma.sql`(${r.entryId}, ${r.dueDate}, ${moneyOf(r.amountCents)})`));
  return tx.$executeRaw`
    UPDATE "finance_entries" AS e
    SET "dueDate" = v.due::timestamp(3), "amount" = v.amount::numeric(12, 2), "updatedAt" = (now() AT TIME ZONE 'UTC')
    FROM (VALUES ${values}) AS v(id, due, amount)
    WHERE e."id" = v.id AND e."organizationId" = ${organizationId} AND e."obraContractId" = ${contractId}
      AND e."status" = 'PENDING'::"FinanceStatus"`;
}

/** "Lançar no Financeiro" (§5.5): each installment's link to its new receivable, one statement, only where none is set
 *  yet. The count is the caller's check. */
async function linkReceivables(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  organizationId: string,
  contractId: string,
  rows: readonly { id: string; entryId: string }[],
): Promise<number> {
  const values = Prisma.join(rows.map((r) => Prisma.sql`(${r.id}, ${r.entryId})`));
  return tx.$executeRaw`
    UPDATE "obra_contract_installments" AS i
    SET "financeEntryId" = v.entry, "updatedAt" = (now() AT TIME ZONE 'UTC')
    FROM (VALUES ${values}) AS v(id, entry)
    WHERE i."id" = v.id AND i."organizationId" = ${organizationId} AND i."contractId" = ${contractId}
      AND i."financeEntryId" IS NULL`;
}

/**
 * Serializes every write to one obra's contract (§5.1), and the obra's edit and the 7e's value with it: a per-obra
 * advisory lock held until the transaction ends. A path that also needs the schedule's lock takes that one FIRST
 * (lockObraSchedule, then this). `obraId` is the one read from the database, never the client's string.
 */
export async function lockObraContract(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
  obraId: string,
): Promise<void> {
  // `SELECT 1 FROM` avoids returning a void column (as lockObraSchedule).
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`obra_contract:${organizationId}:${obraId}`}))`;
}

export type ContractError =
  | ContractInputError
  | "invalid"
  | "not_found"
  | "closed"
  | "exists"
  | "stale"
  | "received"
  | "proposal_taken"
  | "proposal_invalid"
  | "has_receipts"
  | "has_measurements"
  | "has_amendments"
  | "no_finance";
export type ContractResult = { ok: true } | { ok: false; error: ContractError };
/** Who writes and what the company has, resolved by the action from the session (never from the client). */
export type ContractActor = { userId: string | null; finance: boolean; crm: boolean };
/** check:contratos:db only: runs after the reads under the lock and before the first write. */
export type ContractHooks = { afterRead?: () => Promise<void> };

class Refusal extends Error {
  constructor(readonly code: ContractError) {
    super(code);
  }
}

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";

const validVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** A write that throws a Refusal inside its transaction: the transaction is undone and the refusal is the answer. */
async function refusing(run: () => Promise<unknown>): Promise<ContractResult> {
  try {
    await run();
    return { ok: true };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.code };
    throw e;
  }
}

/** The obra's id from the database: the lock's key never comes from the client (§5.1). */
async function obraIdOf(organizationId: string, obraId: unknown): Promise<string | null> {
  if (typeof obraId !== "string" || obraId.length === 0 || obraId.length > 64) return null;
  const obra = await tenantDb(organizationId).obra.findFirst({ where: { id: obraId }, select: { id: true } });
  return obra?.id ?? null;
}

type LockedObra = { id: string; code: string; companyId: string | null; contactId: string | null };

/** The obra again, after the lock: an ARCHIVED one keeps its contract read-only (decision c); a DONE one does not. */
async function lockedObra(tx: Pick<TenantDb, "obra">, organizationId: string, obraId: string): Promise<LockedObra> {
  const obra = await tx.obra.findFirst({
    where: { id: obraId, organizationId },
    select: { id: true, code: true, status: true, companyId: true, contactId: true },
  });
  if (!obra) throw new Refusal("not_found");
  if (obra.status === "ARCHIVED") throw new Refusal("closed");
  return { id: obra.id, code: obra.code, companyId: obra.companyId, contactId: obra.contactId };
}

const dayOrNull = (s: string) => (s ? dayToDate(s) : null);

function headerData(v: { signedAt: string; startDate: string; endDate: string; originalCents: number; notes: string }) {
  return {
    signedAt: dayOrNull(v.signedAt),
    startDate: dayOrNull(v.startDate),
    endDate: dayOrNull(v.endDate),
    originalValue: moneyOf(v.originalCents),
    notes: v.notes || null,
  };
}

/** An installment's receivable (§5.4): the obra's client at this moment; no category, method, opportunity nor group. */
function receivable(
  organizationId: string,
  contractId: string,
  obra: LockedObra,
  userId: string | null,
  id: string,
  number: number,
  row: InstallmentDraft,
): Prisma.FinanceEntryCreateManyInput {
  return {
    id,
    organizationId,
    type: "INCOME",
    status: "PENDING",
    description: contractEntryDescription(obra.code, number),
    amount: moneyOf(row.amountCents),
    dueDate: dayToDate(row.dueDate),
    settledAt: null,
    method: null,
    categoryId: null,
    companyId: obra.companyId,
    contactId: obra.contactId,
    opportunityId: null,
    obraId: obra.id,
    obraContractId: contractId,
    activityId: null,
    installmentGroupId: null,
    installmentNo: null,
    installmentTotal: null,
    createdById: userId,
  };
}

/** Create (§5.2): the contract, its installments, the obra's value (and client, from the proposal), the receivables. */
export async function createContract(
  organizationId: string,
  obraId: unknown,
  input: unknown,
  actor: ContractActor,
  hooks: ContractHooks = {},
): Promise<ContractResult> {
  const parsed = contractCreateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const bad = checkContractInput(v);
  if (bad) return { ok: false, error: bad };
  if (v.proposalId && !actor.crm) return { ok: false, error: "proposal_invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  try {
    return await refusing(() =>
      tenantDb(organizationId).$transaction(async (tx) => {
        await lockObraContract(tx, organizationId, id);
        const obra = await lockedObra(tx, organizationId, id);
        const existing = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true } });
        if (existing) throw new Refusal("exists");
        // P8: this company's, ACCEPTED and free. Another obra's contract taking it at the same time trips the unique
        // proposalId at the insert below (proposal_taken).
        const proposal = v.proposalId
          ? await tx.proposal.findFirst({
              where: { id: v.proposalId, organizationId, status: "ACCEPTED", obraContract: { is: null } },
              select: { companyId: true, contactId: true },
            })
          : null;
        if (v.proposalId && !proposal) throw new Refusal("proposal_invalid");
        await hooks.afterRead?.();
        const contract = await tx.obraContract.create({
          data: {
            organizationId,
            obraId: obra.id,
            kind: "DATES",
            ...headerData(v),
            proposalId: v.proposalId,
            installmentSeq: v.installments.length,
            createdById: actor.userId,
          },
          select: { id: true },
        });
        // The receivables' ids first, so each installment is written already pointing at its own (D5).
        const entryIds = v.installments.map(() => (actor.finance ? randomUUID() : null));
        await tx.obraContractInstallment.createMany({
          data: v.installments.map((row, i) => ({
            organizationId,
            contractId: contract.id,
            number: i + 1,
            dueDate: dayToDate(row.dueDate),
            amount: moneyOf(row.amountCents),
            financeEntryId: entryIds[i],
          })),
        });
        // §4.1: the proposal's client only when the obra has neither a company nor a contact; never overwritten.
        const fill = proposal && obra.companyId === null && obra.contactId === null ? proposal : null;
        const client: LockedObra = fill ? { ...obra, companyId: fill.companyId, contactId: fill.contactId } : obra;
        await tx.obra.updateMany({
          where: { id: obra.id, organizationId },
          data: {
            contractValue: moneyOf(v.originalCents),
            ...(fill ? { companyId: fill.companyId, contactId: fill.contactId } : {}),
          },
        });
        if (actor.finance) {
          await tx.financeEntry.createMany({
            data: v.installments.map((row, i) =>
              receivable(organizationId, contract.id, client, actor.userId, entryIds[i]!, i + 1, row),
            ),
          });
        }
      }),
    );
  } catch (e) {
    // Under the lock the obra's contract was read first: a unique violation here is the proposal's (D11).
    if (v.proposalId && isUniqueViolation(e)) return { ok: false, error: "proposal_taken" };
    throw e;
  }
}

/** Edit (§5.3): the header and the whole list; a received installment is fixed; Σ = the current value to the cent. */
export async function updateContract(
  organizationId: string,
  obraId: unknown,
  input: unknown,
  actor: ContractActor,
  hooks: ContractHooks = {},
): Promise<ContractResult> {
  const parsed = contractUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const sentIds = v.installments.flatMap((r) => (r.id ? [r.id] : []));
  if (new Set(sentIds).size !== sentIds.length) return { ok: false, error: "invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  return refusing(() =>
    tenantDb(organizationId).$transaction(async (tx) => {
      await lockObraContract(tx, organizationId, id);
      const obra = await lockedObra(tx, organizationId, id);
      const contract = await tx.obraContract.findFirst({
        where: { organizationId, obraId: obra.id },
        select: { id: true, version: true, installmentSeq: true },
      });
      if (!contract) throw new Refusal("not_found");
      if (contract.version !== v.version) throw new Refusal("stale");
      const amendments = await tx.obraContractAmendment.aggregate({
        where: { organizationId, contractId: contract.id },
        _sum: { valueDelta: true },
      });
      const delta = amendments._sum.valueDelta === null ? 0 : centsOf(amendments._sum.valueDelta);
      const bad = checkContractInput(v, delta);
      if (bad) throw new Refusal(bad);
      const stored = await tx.obraContractInstallment.findMany({
        where: { organizationId, contractId: contract.id },
        select: { id: true, dueDate: true, amount: true, financeEntryId: true },
      });
      const sent = new Map(v.installments.flatMap((r) => (r.id ? [[r.id, r] as const] : [])));
      if (sentIds.some((sid) => !stored.some((s) => s.id === sid))) throw new Refusal("invalid");
      const linked = stored.flatMap((s) => (s.financeEntryId ? [s.financeEntryId] : []));
      const settled = new Set(
        linked.length > 0
          ? (
              await tx.financeEntry.findMany({
                where: { organizationId, id: { in: linked }, status: "SETTLED" },
                select: { id: true },
              })
            ).map((e) => e.id)
          : [],
      );
      const removed: typeof stored = [];
      const changed: { row: (typeof stored)[number]; to: InstallmentDraft }[] = [];
      for (const s of stored) {
        const to = sent.get(s.id);
        const same = to !== undefined && to.dueDate === dateToDay(s.dueDate) && to.amountCents === centsOf(s.amount);
        if (s.financeEntryId && settled.has(s.financeEntryId)) {
          // §5.3: a received installment neither changes nor leaves.
          if (!same) throw new Refusal("received");
        } else if (!to) removed.push(s);
        else if (!same) changed.push({ row: s, to });
      }
      const added = v.installments.filter((r) => !r.id);
      await hooks.afterRead?.();
      const head = await tx.obraContract.updateMany({
        where: { id: contract.id, organizationId, version: contract.version },
        data: { ...headerData(v), version: { increment: 1 }, installmentSeq: { increment: added.length } },
      });
      if (head.count !== 1) throw new Refusal("stale");
      // A removed installment: its receivable first, guarded by PENDING (§5.3), then the installment.
      const gone = removed.flatMap((s) => (s.financeEntryId ? [s.financeEntryId] : []));
      if (gone.length > 0) {
        const out = await tx.financeEntry.deleteMany({
          where: { organizationId, id: { in: gone }, obraContractId: contract.id, status: "PENDING" },
        });
        if (out.count !== gone.length) throw new Refusal("received");
      }
      if (removed.length > 0) {
        await tx.obraContractInstallment.deleteMany({
          where: { organizationId, contractId: contract.id, id: { in: removed.map((s) => s.id) } },
        });
      }
      if (changed.length > 0) {
        // One statement for the installments and one for their receivables (B1); a count off undoes everything.
        const rewritten = await rewriteInstallments(
          tx,
          organizationId,
          contract.id,
          changed.map(({ row, to }) => ({ id: row.id, dueDate: to.dueDate, amountCents: to.amountCents })),
        );
        if (rewritten !== changed.length) throw new Refusal("stale");
        const follow = changed.flatMap(({ row, to }) =>
          row.financeEntryId ? [{ entryId: row.financeEntryId, dueDate: to.dueDate, amountCents: to.amountCents }] : [],
        );
        if (follow.length > 0 && (await rewriteReceivables(tx, organizationId, contract.id, follow)) !== follow.length) {
          throw new Refusal("received");
        }
      }
      if (added.length > 0) {
        // The next numbers after the last one given, never one used before (D4).
        const number = (i: number) => contract.installmentSeq + i + 1;
        const entryIds = added.map(() => (actor.finance ? randomUUID() : null));
        await tx.obraContractInstallment.createMany({
          data: added.map((row, i) => ({
            organizationId,
            contractId: contract.id,
            number: number(i),
            dueDate: dayToDate(row.dueDate),
            amount: moneyOf(row.amountCents),
            financeEntryId: entryIds[i],
          })),
        });
        if (actor.finance) {
          await tx.financeEntry.createMany({
            data: added.map((row, i) => receivable(organizationId, contract.id, obra, actor.userId, entryIds[i]!, number(i), row)),
          });
        }
      }
      // §4.2: the obra's value is the current value.
      await tx.obra.updateMany({
        where: { id: obra.id, organizationId },
        data: { contractValue: moneyOf(v.originalCents + delta) },
      });
    }),
  );
}

/** Delete (§5.6): only a contract made by mistake. The pending receivables leave; the rest goes in cascade. */
export async function deleteContract(
  organizationId: string,
  obraId: unknown,
  version: unknown,
  hooks: ContractHooks = {},
): Promise<ContractResult> {
  if (!validVersion(version)) return { ok: false, error: "invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  return refusing(() =>
    tenantDb(organizationId).$transaction(async (tx) => {
      await lockObraContract(tx, organizationId, id);
      const obra = await lockedObra(tx, organizationId, id);
      const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true, version: true } });
      if (!contract) throw new Refusal("not_found");
      if (contract.version !== version) throw new Refusal("stale");
      const rows = await tx.obraContractInstallment.findMany({
        where: { organizationId, contractId: contract.id },
        select: { financeEntryId: true },
      });
      const linked = rows.flatMap((r) => (r.financeEntryId ? [r.financeEntryId] : []));
      if (linked.length > 0 && (await tx.financeEntry.count({ where: { organizationId, id: { in: linked }, status: "SETTLED" } })) > 0) {
        throw new Refusal("has_receipts");
      }
      if ((await tx.obraMeasurement.count({ where: { organizationId, contractId: contract.id, status: "CLOSED" } })) > 0) {
        throw new Refusal("has_measurements");
      }
      if ((await tx.obraContractAmendment.count({ where: { organizationId, contractId: contract.id } })) > 0) {
        throw new Refusal("has_amendments");
      }
      await hooks.afterRead?.();
      if (linked.length > 0) {
        const out = await tx.financeEntry.deleteMany({
          where: { organizationId, id: { in: linked }, obraContractId: contract.id, status: "PENDING" },
        });
        if (out.count !== linked.length) throw new Refusal("received");
      }
      // The installments, a draft measurement and its lines go in cascade; the obra keeps the last value (§4.2).
      await tx.obraContract.deleteMany({ where: { id: contract.id, organizationId } });
    }),
  );
}

/** "Lançar no Financeiro" (§5.5): a receivable for each installment without one; each link guarded by null (§5.1). */
export async function postContractEntries(
  organizationId: string,
  obraId: unknown,
  version: unknown,
  actor: ContractActor,
): Promise<ContractResult> {
  if (!actor.finance) return { ok: false, error: "no_finance" };
  if (!validVersion(version)) return { ok: false, error: "invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  return refusing(() =>
    tenantDb(organizationId).$transaction(async (tx) => {
      await lockObraContract(tx, organizationId, id);
      const obra = await lockedObra(tx, organizationId, id);
      const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true, version: true } });
      if (!contract) throw new Refusal("not_found");
      if (contract.version !== version) throw new Refusal("stale");
      const rows = await tx.obraContractInstallment.findMany({
        where: { organizationId, contractId: contract.id, financeEntryId: null },
        orderBy: { number: "asc" },
        select: { id: true, number: true, dueDate: true, amount: true },
      });
      if (rows.length === 0) return;
      const ids = rows.map(() => randomUUID());
      await tx.financeEntry.createMany({
        data: rows.map((r, i) =>
          receivable(organizationId, contract.id, obra, actor.userId, ids[i], r.number, {
            dueDate: dateToDay(r.dueDate),
            amountCents: centsOf(r.amount),
          }),
        ),
      });
      // One statement for every link (B1); a count short undoes the receivables just created (§5.1).
      const linked = await linkReceivables(
        tx,
        organizationId,
        contract.id,
        rows.map((r, i) => ({ id: r.id, entryId: ids[i] })),
      );
      if (linked !== rows.length) throw new Refusal("stale");
      await tx.obraContract.updateMany({ where: { id: contract.id, organizationId }, data: { version: { increment: 1 } } });
    }),
  );
}
