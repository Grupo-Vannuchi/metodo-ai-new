/**
 * Database check of the client's contract (Obras etapa 5, plan 8a): what only the real Postgres proves. The contract by
 * dates (src/lib/obras/contract.ts): create, edit, delete and "Lançar no Financeiro" against real transactions, the
 * coherence between installment and receivable after each step (spec §3.2), Finance active and DORMANT, the double
 * click, the receipt in the middle and the proposal taken at the same time; the obra's edit under the contract's lock
 * (src/lib/obras/obra-update.ts); the Finance lock on deleting (src/lib/finance/delete-entry.ts); the reads of the
 * Contrato tab (src/lib/queries/obra-contracts.ts) and Finance's tag (listFinanceEntries). The 7e refusal
 * (budgetToObra) lives in check:orcamentos:db, with its budget helpers. The raw batches of the edit and of "Lançar"
 * (the auditor's B1) are re-read for the due date at UTC midnight, the cents and updatedAt, and a watcher on the `pg`
 * driver fails any UPDATE or DELETE on the contract's tables or on finance_entries without the company in its WHERE.
 *
 * Creates two companies (`CONTRATOS-DB-A/B-<stamp>`) and ALWAYS deletes them with all they hold, even when a check
 * fails. A run that is killed leaves them behind: delete by hand the organizations whose `slug` starts with
 * `contratos-db-` (their contracts first, then the finance entries, proposals, obras, contacts and companies).
 *
 * Run: npm run check:contratos:db   (local only: the local Postgres up and a valid .env)
 */
import assert from "node:assert/strict";
import pg from "pg";
import { PrismaClient, type Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import { dateToDay } from "@/lib/obras/dates";
import {
  createContract,
  deleteContract,
  postContractEntries,
  updateContract,
  type ContractActor,
} from "@/lib/obras/contract";
import { updateObraRow } from "@/lib/obras/obra-update";
import { deleteFinanceEntry } from "@/lib/finance/delete-entry";
import { centsOf, splitInstallments } from "@/lib/obras/contract-rules";
import { contractEntryObra, contractProposalOptions, getObraContract, obraHasContract } from "@/lib/queries/obra-contracts";
import { getFinanceEntry, listFinanceEntries } from "@/lib/queries/finance";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:contratos:db", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** The SQL text of every statement the `pg` driver sends while `on`, from both clients (the script's and the app's). */
const watch = { on: false, sql: [] as string[] };
const clientProto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
const sendQuery = clientProto.query;
clientProto.query = function (this: unknown, ...args: unknown[]) {
  if (watch.on) {
    const q = args[0];
    const text = typeof q === "string" ? q : (q as { text?: unknown } | null)?.text;
    if (typeof text === "string") watch.sql.push(text);
  }
  return sendQuery.apply(this, args);
};

const stamp = Date.now().toString(36);
const ctx = { orgA: "", orgB: "" };
const FIN: ContractActor = { userId: null, finance: true, crm: true };
const NOFIN: ContractActor = { ...FIN, finance: false };
let seq = 0;

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Whether a promise is still pending after `ms`. */
async function stillPending(p: Promise<unknown>, ms = 400): Promise<boolean> {
  let settled = false;
  p.then(
    () => (settled = true),
    () => (settled = true),
  );
  await sleep(ms);
  return !settled;
}
const day = (d: Date) => d.toISOString().slice(0, 10);

async function newObra(org: string, data: Partial<Prisma.ObraUncheckedCreateInput> = {}) {
  seq++;
  return prisma.obra.create({
    data: { organizationId: org, code: `${String(seq).padStart(4, "0")}/26`, name: `Obra ${seq}`, ...data },
    select: { id: true, code: true },
  });
}

/** A create input by dates: `n` installments of `total` cents, monthly from `first`. */
function dates(totalCents: number, n: number, extra: Record<string, unknown> = {}, first = "2027-01-31") {
  return {
    kind: "DATES",
    signedAt: "",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
    originalCents: totalCents,
    notes: "",
    proposalId: null,
    installments: splitInstallments(totalCents, n, first, 1),
    ...extra,
  };
}

async function contractOf(org: string, obraId: string) {
  return prisma.obraContract.findFirstOrThrow({
    where: { organizationId: org, obraId },
    select: { id: true, version: true, installmentSeq: true, originalValue: true },
  });
}
async function rowsOf(org: string, contractId: string) {
  return prisma.obraContractInstallment.findMany({ where: { organizationId: org, contractId }, orderBy: { number: "asc" } });
}
/** What is stored, as the edit form sends it: every installment with its id, and the version read. */
async function current(org: string, obraId: string) {
  const contract = await contractOf(org, obraId);
  const rows = await rowsOf(org, contract.id);
  const input = {
    kind: "DATES" as const,
    signedAt: "",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
    originalCents: Math.round(Number(contract.originalValue) * 100),
    notes: "",
    version: contract.version,
    installments: rows.map((r) => ({
      id: r.id as string | undefined,
      dueDate: day(r.dueDate),
      amountCents: Math.round(Number(r.amount) * 100),
    })),
  };
  return { contract, rows, input };
}
/** Spec §3.2: every installment's receivable has this contract, the obra, INCOME, its amount and due date; every
 *  receivable of the contract is pointed at by exactly one installment. */
async function coherent(org: string, contractId: string) {
  const c = await prisma.obraContract.findFirstOrThrow({ where: { id: contractId, organizationId: org }, select: { obraId: true } });
  const rows = await rowsOf(org, contractId);
  const entries = await prisma.financeEntry.findMany({ where: { organizationId: org, obraContractId: contractId } });
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const r of rows) {
    if (!r.financeEntryId) continue;
    const e = byId.get(r.financeEntryId);
    assert.ok(e, `installment ${r.number}: its receivable carries the contract`);
    assert.equal(e.obraId, c.obraId, `installment ${r.number}: the obra`);
    assert.equal(e.type, "INCOME");
    assert.equal(e.amount.toFixed(2), r.amount.toFixed(2), `installment ${r.number}: the amount`);
    assert.equal(e.dueDate.toISOString(), r.dueDate.toISOString(), `installment ${r.number}: the due date`);
  }
  const pointed = rows.flatMap((r) => (r.financeEntryId ? [r.financeEntryId] : []));
  assert.equal(new Set(pointed).size, pointed.length, "no receivable pointed at twice");
  assert.deepEqual(entries.map((e) => e.id).sort(), [...pointed].sort(), "every receivable pointed at by one installment");
}
async function settle(id: string, settled = true) {
  await prisma.financeEntry.updateMany({
    where: { id },
    data: { status: settled ? "SETTLED" : "PENDING", settledAt: settled ? new Date() : null },
  });
}
/** Holds the contract's lock (src/lib/obras/contract.ts) in a transaction of this script's own client until release. */
async function holdingContractLock(org: string, obraId: string) {
  const taken = deferred();
  const release = deferred();
  const done = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`obra_contract:${org}:${obraId}`}))`;
      taken.resolve();
      await release.promise;
    },
    { timeout: 20_000 },
  );
  await Promise.race([taken.promise, done]);
  return { release: release.resolve, done };
}

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("C1 create by dates with Finance: the installments, the coherent receivables, the obra's value and client", async () => {
  const company = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente C1" }, select: { id: true } });
  const o = await newObra(ctx.orgA, { companyId: company.id });
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 3), FIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(c.installmentSeq, 3);
  assert.equal(c.version, 0);
  assert.deepEqual(
    (await rowsOf(ctx.orgA, c.id)).map((r) => [r.number, day(r.dueDate), r.amount.toFixed(2)]),
    [
      [1, "2027-01-31", "33.33"],
      [2, "2027-02-28", "33.33"],
      [3, "2027-03-31", "33.34"],
    ],
  );
  await coherent(ctx.orgA, c.id);
  const entries = await prisma.financeEntry.findMany({
    where: { organizationId: ctx.orgA, obraContractId: c.id },
    orderBy: { dueDate: "asc" },
  });
  assert.deepEqual(
    entries.map((e) => [e.description, e.status, e.companyId, e.contactId, e.opportunityId, e.activityId, e.categoryId, e.method, e.installmentGroupId]),
    [1, 2, 3].map((n) => [`Contrato da obra ${o.code} · parcela ${n}`, "PENDING", company.id, null, null, null, null, null, null]),
  );
  assert.equal(entries[0].dueDate.toISOString(), "2027-01-31T00:00:00.000Z", "the due date at UTC midnight");
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { contractValue: true } });
  assert.equal(obra.contractValue?.toFixed(2), "100.00");
});

check("C2 without Finance: no receivable; 'Lançar no Financeiro' creates them once; stale and no_finance", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), NOFIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 0);
  assert.ok((await rowsOf(ctx.orgA, c.id)).every((r) => r.financeEntryId === null));
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, c.version, NOFIN), { ok: false, error: "no_finance" });
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, c.version, FIN), { ok: true });
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 3);
  await coherent(ctx.orgA, c.id);
  const v = (await contractOf(ctx.orgA, o.id)).version;
  assert.equal(v, c.version + 1);
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, v, FIN), { ok: true }, "nothing left: nothing new");
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 3);
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, c.version, FIN), { ok: false, error: "stale" });
});

check("C3 double click on 'Criar contrato': the second waits for the lock and gets exists; one set of receivables", async () => {
  const o = await newObra(ctx.orgA);
  const reached = deferred();
  const gate = deferred();
  const first = createContract(ctx.orgA, o.id, dates(20_000, 2), FIN, {
    afterRead: async () => {
      reached.resolve();
      await gate.promise;
    },
  });
  await reached.promise;
  const second = createContract(ctx.orgA, o.id, dates(20_000, 2), FIN);
  assert.equal(await stillPending(second), true, "the second click waits for the contract's lock");
  gate.resolve();
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(await second, { ok: false, error: "exists" });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 2);
  await coherent(ctx.orgA, c.id);
});

check("C4 edit: the receivable follows, a removed one leaves with its receivable, a new number is never reused, stale", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  let { input, rows } = await current(ctx.orgA, o.id);
  const wrong = structuredClone(input);
  wrong.installments[0].amountCents = 5_000;
  assert.deepEqual(await updateContract(ctx.orgA, o.id, wrong, FIN), { ok: false, error: "sum_mismatch" });
  const goneEntry = rows[2].financeEntryId!;
  const movedEntry = rows[0].financeEntryId!;
  const before = await prisma.financeEntry.findFirstOrThrow({ where: { id: movedEntry }, select: { updatedAt: true } });
  const beforeRow = rows[0].updatedAt;
  input.installments = [
    { ...input.installments[0], amountCents: 5_000, dueDate: "2027-01-15" },
    input.installments[1],
    { id: undefined, dueDate: "2027-04-30", amountCents: 15_000 },
  ];
  await sleep(20);
  assert.deepEqual(await updateContract(ctx.orgA, o.id, input, FIN), { ok: true });
  // B1: the raw batch keeps the due date at UTC midnight and the cents, and moves updatedAt (Finance orders by it).
  const moved = await prisma.financeEntry.findFirstOrThrow({ where: { id: movedEntry } });
  assert.equal(dateToDay(moved.dueDate), "2027-01-15", "the receivable's day, sent by the raw batch");
  assert.equal(moved.dueDate.toISOString(), "2027-01-15T00:00:00.000Z", "at UTC midnight, as dayToDate stores it");
  assert.equal(centsOf(moved.amount), 5_000, "the receivable's cents");
  assert.ok(moved.updatedAt > before.updatedAt, "the receivable's updatedAt moved");
  ({ input, rows } = await current(ctx.orgA, o.id));
  assert.ok(rows[0].updatedAt > beforeRow, "the installment's updatedAt moved");
  assert.deepEqual(
    rows.map((r) => [r.number, day(r.dueDate), r.amount.toFixed(2)]),
    [
      [1, "2027-01-15", "50.00"],
      [2, "2027-02-28", "100.00"],
      [4, "2027-04-30", "150.00"],
    ],
    "the new one is number 4: 3 was given before",
  );
  assert.equal(await prisma.financeEntry.count({ where: { id: goneEntry } }), 0, "the removed one's receivable left");
  await coherent(ctx.orgA, (await contractOf(ctx.orgA, o.id)).id);
  const old = input.version;
  input.originalCents = 40_000;
  input.installments.push({ id: undefined, dueDate: "2027-05-31", amountCents: 10_000 });
  assert.deepEqual(await updateContract(ctx.orgA, o.id, input, FIN), { ok: true });
  const after = await current(ctx.orgA, o.id);
  assert.deepEqual(after.rows.map((r) => r.number), [1, 2, 4, 5]);
  assert.equal(after.contract.version, old + 1);
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { contractValue: true } });
  assert.equal(obra.contractValue?.toFixed(2), "400.00", "the obra follows the value");
  await coherent(ctx.orgA, after.contract.id);
  assert.deepEqual(await updateContract(ctx.orgA, o.id, { ...after.input, version: old }, FIN), { ok: false, error: "stale" });
});

check("C5 a received installment neither changes nor leaves; the contract with a receipt is not deleted", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  const { input, rows } = await current(ctx.orgA, o.id);
  await settle(rows[0].financeEntryId!);
  const changed = structuredClone(input);
  changed.installments[0].amountCents = 5_000;
  changed.installments[1].amountCents = 15_000;
  assert.deepEqual(await updateContract(ctx.orgA, o.id, changed, FIN), { ok: false, error: "received" });
  const removed = structuredClone(input);
  removed.installments = [{ ...removed.installments[1], amountCents: 20_000 }, removed.installments[2]];
  assert.deepEqual(await updateContract(ctx.orgA, o.id, removed, FIN), { ok: false, error: "received" });
  const kept = structuredClone(input);
  kept.installments[1].amountCents = 5_000;
  kept.installments[2].amountCents = 15_000;
  assert.deepEqual(await updateContract(ctx.orgA, o.id, kept, FIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  await coherent(ctx.orgA, c.id);
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: false, error: "has_receipts" });
  await settle(rows[0].financeEntryId!, false);
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: true });
  assert.equal(await prisma.obraContract.count({ where: { id: c.id } }), 0);
  assert.equal(await prisma.obraContractInstallment.count({ where: { contractId: c.id } }), 0, "the installments in cascade");
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 0, "the pending receivables left");
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { contractValue: true } });
  assert.equal(obra.contractValue?.toFixed(2), "300.00", "the obra keeps the last value");
});

check("C6 a receipt in the middle (after the reads, before the writes): received, and the whole write undone", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  const { input, rows } = await current(ctx.orgA, o.id);
  input.installments[0].amountCents = 5_000;
  input.installments[1].amountCents = 15_000;
  const r = await updateContract(ctx.orgA, o.id, input, FIN, { afterRead: () => settle(rows[0].financeEntryId!) });
  assert.deepEqual(r, { ok: false, error: "received" });
  const entry = await prisma.financeEntry.findFirstOrThrow({ where: { id: rows[0].financeEntryId! } });
  assert.equal(entry.amount.toFixed(2), "100.00", "the received receivable keeps its value");
  assert.equal((await contractOf(ctx.orgA, o.id)).version, 0, "the header undone too");
  await settle(rows[0].financeEntryId!, false);
  const d = await deleteContract(ctx.orgA, o.id, 0, { afterRead: () => settle(rows[1].financeEntryId!) });
  assert.deepEqual(d, { ok: false, error: "received" });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 3, "nothing deleted");
  await coherent(ctx.orgA, c.id);
});

check("C7 delete refused with an amendment or a closed measurement; a draft measurement goes in cascade; stale", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 1), FIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version + 1), { ok: false, error: "stale" });
  const amendment = await prisma.obraContractAmendment.create({
    data: { organizationId: ctx.orgA, contractId: c.id, number: 1, date: new Date("2027-02-01T00:00:00Z"), reason: "Prazo" },
  });
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: false, error: "has_amendments" });
  await prisma.obraContractAmendment.deleteMany({ where: { id: amendment.id } });
  const m = await prisma.obraMeasurement.create({
    data: { organizationId: ctx.orgA, contractId: c.id, number: 1, cutoffDate: new Date("2027-02-01T00:00:00Z"), status: "CLOSED", total: "10.00" },
  });
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: false, error: "has_measurements" });
  await prisma.obraMeasurement.updateMany({ where: { id: m.id }, data: { status: "DRAFT" } });
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: true });
  assert.equal(await prisma.obraMeasurement.count({ where: { id: m.id } }), 0, "the draft in cascade");
});

check("C8 an ARCHIVED obra is read-only (closed), a DONE one is not; another company's obra is not found", async () => {
  const archived = await newObra(ctx.orgA, { status: "ARCHIVED" });
  assert.deepEqual(await createContract(ctx.orgA, archived.id, dates(10_000, 1), FIN), { ok: false, error: "closed" });
  const done = await newObra(ctx.orgA, { status: "DONE" });
  assert.deepEqual(await createContract(ctx.orgA, done.id, dates(10_000, 1), FIN), { ok: true });
  const { input } = await current(ctx.orgA, done.id);
  assert.deepEqual(await createContract(ctx.orgB, done.id, dates(10_000, 1), FIN), { ok: false, error: "not_found" });
  assert.deepEqual(await updateContract(ctx.orgB, done.id, input, FIN), { ok: false, error: "not_found" });
  assert.deepEqual(await deleteContract(ctx.orgB, done.id, input.version), { ok: false, error: "not_found" });
  assert.deepEqual(await postContractEntries(ctx.orgB, done.id, input.version, FIN), { ok: false, error: "not_found" });
  assert.equal(await updateObraRow(ctx.orgB, done.id, { name: "x", contractValue: 100 }), "not_found");
  await prisma.obra.updateMany({ where: { id: done.id }, data: { status: "ARCHIVED" } });
  assert.deepEqual(await updateContract(ctx.orgA, done.id, input, FIN), { ok: false, error: "closed" });
  assert.deepEqual(await deleteContract(ctx.orgA, done.id, input.version), { ok: false, error: "closed" });
});

check("C9 the obra's edit (§4.2): has_contract with a different value, nothing written; the same value passes; it waits for the lock", async () => {
  const free = await newObra(ctx.orgA);
  assert.equal(await updateObraRow(ctx.orgA, free.id, { name: "Livre", contractValue: 1234.56 }), "ok");
  let row = await prisma.obra.findFirstOrThrow({ where: { id: free.id }, select: { name: true, contractValue: true } });
  assert.deepEqual([row.name, row.contractValue?.toFixed(2)], ["Livre", "1234.56"]);
  const o = await newObra(ctx.orgA, { contractValue: "50.00" });
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(20_000, 2), FIN), { ok: true });
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Outro nome", contractValue: 300 }), "has_contract");
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Outro nome", contractValue: null }), "has_contract");
  row = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { name: true, contractValue: true } });
  assert.deepEqual([row.name, row.contractValue?.toFixed(2)], [`Obra ${seq}`, "200.00"], "nothing written");
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Outro nome", contractValue: 200 }), "ok");
  row = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { name: true, contractValue: true } });
  assert.deepEqual([row.name, row.contractValue?.toFixed(2)], ["Outro nome", "200.00"]);
  const held = await holdingContractLock(ctx.orgA, o.id);
  const edit = updateObraRow(ctx.orgA, o.id, { name: "Depois", contractValue: 200 });
  assert.equal(await stillPending(edit), true, "the edit waits for the contract's lock");
  held.release();
  await held.done;
  assert.equal(await edit, "ok");
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, (await contractOf(ctx.orgA, o.id)).version), { ok: true });
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Depois", contractValue: 999 }), "ok", "free again");
});

check("C10 Finance never deletes a contract's receivable; a plain entry goes as before", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 1), FIN), { ok: true });
  const [row] = await rowsOf(ctx.orgA, (await contractOf(ctx.orgA, o.id)).id);
  assert.equal(await deleteFinanceEntry(ctx.orgA, row.financeEntryId!), "contract");
  assert.equal(await prisma.financeEntry.count({ where: { id: row.financeEntryId! } }), 1);
  const plain = await prisma.financeEntry.create({
    data: { organizationId: ctx.orgA, type: "EXPENSE", description: "Avulsa", amount: "10.00", dueDate: new Date("2027-01-01T00:00:00Z") },
  });
  assert.equal(await deleteFinanceEntry(ctx.orgA, plain.id), "ok");
  assert.equal(await prisma.financeEntry.count({ where: { id: plain.id } }), 0);
});

check("C11 Finance DORMANT: the existing receivables still follow, a new installment has none; back, only it is posted", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  const { input } = await current(ctx.orgA, o.id);
  input.installments = [
    { ...input.installments[0], amountCents: 5_000 },
    input.installments[1],
    input.installments[2],
    { id: undefined, dueDate: "2027-04-30", amountCents: 5_000 },
  ];
  assert.deepEqual(await updateContract(ctx.orgA, o.id, input, NOFIN), { ok: true });
  const { rows, contract } = await current(ctx.orgA, o.id);
  const first = await prisma.financeEntry.findFirstOrThrow({ where: { id: rows[0].financeEntryId! } });
  assert.equal(first.amount.toFixed(2), "50.00", "the receivable followed");
  assert.equal(rows[3].financeEntryId, null, "the new installment has none");
  await coherent(ctx.orgA, contract.id);
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, contract.version, FIN), { ok: true });
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: contract.id } }), 4);
  await coherent(ctx.orgA, contract.id);
});

check("C12 the proposal: the client only into an obra without one; one contract per proposal; refused; taken at the same time", async () => {
  const company = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente C12" }, select: { id: true } });
  const contact = await prisma.contact.create({ data: { organizationId: ctx.orgA, name: "Contato C12" }, select: { id: true } });
  const accepted = (data: Partial<Prisma.ProposalUncheckedCreateInput> = {}, org = ctx.orgA) =>
    prisma.proposal.create({
      data: { organizationId: org, title: "Proposta", status: "ACCEPTED", total: "250.00", decidedAt: new Date(), ...data },
      select: { id: true },
    });
  const p = await accepted({ companyId: company.id, contactId: contact.id });
  const bare = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, bare.id, dates(25_000, 1, { proposalId: p.id }), FIN), { ok: true });
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: bare.id }, select: { companyId: true, contactId: true } });
  assert.deepEqual(obra, { companyId: company.id, contactId: contact.id }, "the proposal's client");
  const [entry] = await prisma.financeEntry.findMany({ where: { obraContractId: (await contractOf(ctx.orgA, bare.id)).id } });
  assert.deepEqual([entry.companyId, entry.contactId], [company.id, contact.id], "the receivable takes the obra's client now");
  const other = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, other.id, dates(25_000, 1, { proposalId: p.id }), FIN), {
    ok: false,
    error: "proposal_invalid",
  });
  const own = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente da obra" }, select: { id: true } });
  const withClient = await newObra(ctx.orgA, { companyId: own.id });
  const p2 = await accepted({ companyId: company.id });
  assert.deepEqual(await createContract(ctx.orgA, withClient.id, dates(25_000, 1, { proposalId: p2.id }), FIN), { ok: true });
  const kept = await prisma.obra.findFirstOrThrow({ where: { id: withClient.id }, select: { companyId: true, contactId: true } });
  assert.deepEqual(kept, { companyId: own.id, contactId: null }, "never overwritten");
  const draft = await accepted({ status: "DRAFT" });
  const theirs = await accepted({}, ctx.orgB);
  const p3 = await accepted();
  for (const [id, actor] of [
    [draft.id, FIN],
    [theirs.id, FIN],
    [p3.id, { ...FIN, crm: false }],
  ] as const) {
    assert.deepEqual(await createContract(ctx.orgA, other.id, dates(25_000, 1, { proposalId: id }), actor), {
      ok: false,
      error: "proposal_invalid",
    });
  }
  const o1 = await newObra(ctx.orgA);
  const o2 = await newObra(ctx.orgA);
  let inner: unknown = null;
  const r = await createContract(ctx.orgA, o1.id, dates(25_000, 1, { proposalId: p3.id }), FIN, {
    afterRead: async () => {
      inner = await createContract(ctx.orgA, o2.id, dates(25_000, 1, { proposalId: p3.id }), FIN);
    },
  });
  assert.deepEqual(inner, { ok: true });
  assert.deepEqual(r, { ok: false, error: "proposal_taken" });
  assert.equal(await prisma.obraContract.count({ where: { obraId: o1.id } }), 0, "nothing of the loser");
});

const WATCHED_TABLE = /"(obra_contract\w*|obra_measurement\w*|finance_entries)"/;
const WRITE = /^\s*(UPDATE|DELETE)\b/i;
const COMPANY_IN_WHERE = /\bWHERE\b[\s\S]*"organizationId"\s*=/i;

check("C13 the SQL watcher (B1): every UPDATE and DELETE on the contract's tables and on finance_entries carries the company in its WHERE, the raw batches too", async () => {
  const o = await newObra(ctx.orgA);
  const late = await newObra(ctx.orgA);
  watch.sql = [];
  watch.on = true;
  try {
    assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
    const { input } = await current(ctx.orgA, o.id);
    input.installments = [
      { ...input.installments[0], amountCents: 5_000, dueDate: "2027-01-15" },
      { ...input.installments[1], amountCents: 15_000 },
      { id: undefined, dueDate: "2027-04-30", amountCents: 10_000 },
    ];
    assert.deepEqual(await updateContract(ctx.orgA, o.id, input, FIN), { ok: true });
    assert.deepEqual(await deleteContract(ctx.orgA, o.id, input.version + 1), { ok: true });
    assert.deepEqual(await createContract(ctx.orgA, late.id, dates(20_000, 2), NOFIN), { ok: true });
    assert.deepEqual(await postContractEntries(ctx.orgA, late.id, 0, FIN), { ok: true });
  } finally {
    watch.on = false;
  }
  const writes = watch.sql.filter((s) => WRITE.test(s) && WATCHED_TABLE.test(s));
  for (const s of writes) assert.ok(COMPANY_IN_WHERE.test(s), `an UPDATE/DELETE without the company in its WHERE:\n${s}`);
  const seen = (what: string, re: RegExp) => assert.ok(writes.some((s) => re.test(s)), `the watcher saw ${what}`);
  seen("the installments' batch of the edit", /SET "dueDate" = v\.due::date/);
  seen("the receivables' batch of the edit", /"finance_entries"[\s\S]*FROM \(VALUES/);
  seen("the links' batch of 'Lançar'", /SET "financeEntryId" = v\.entry/);
  seen("the edit's DELETE of the removed installment", /^\s*DELETE[\s\S]*"obra_contract_installments"/i);
  seen("the DELETE of the contract", /^\s*DELETE[\s\S]*"obra_contracts"/i);
  const entryDeletes = writes.filter((s) => /^\s*DELETE[\s\S]*"finance_entries"/i.test(s)).length;
  assert.ok(entryDeletes >= 2, `the receivables' DELETE of the edit and of the delete (saw ${entryDeletes})`);
});

check("C14 the tab's reads: the sums, each installment's state, the proposals offered; nothing of another company", async () => {
  const company = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente C14" }, select: { id: true } });
  const opp = await prisma.proposal.create({
    data: { organizationId: ctx.orgA, title: "Livre", code: "PROP-0014/26", status: "ACCEPTED", total: "300.00", companyId: company.id, decidedAt: new Date("2026-12-20T15:00:00Z") },
    select: { id: true },
  });
  await prisma.proposal.create({ data: { organizationId: ctx.orgA, title: "Rascunho", status: "DRAFT", total: "1.00", companyId: company.id } });
  const o = await newObra(ctx.orgA, { companyId: company.id });
  assert.deepEqual(
    (await contractProposalOptions(ctx.orgA, { opportunityId: null, companyId: company.id })).map((p) => [p.id, p.label, p.totalCents, p.signedAt]),
    [[opp.id, "PROP-0014/26 · Livre", 30_000, "2026-12-20"]],
  );
  assert.equal(await getObraContract(ctx.orgA, o.id), null);
  assert.equal(await obraHasContract(ctx.orgA, o.id), false);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3, { proposalId: opp.id }), FIN), { ok: true });
  assert.deepEqual(await contractProposalOptions(ctx.orgA, { opportunityId: null, companyId: company.id }), [], "taken: no longer offered");
  const { rows } = await current(ctx.orgA, o.id);
  await settle(rows[0].financeEntryId!);
  const view = await getObraContract(ctx.orgA, o.id);
  assert.ok(view);
  assert.deepEqual(
    [view.originalCents, view.currentCents, view.receivedCents, view.pendingCents, view.proposal?.label],
    [30_000, 30_000, 10_000, 20_000, "PROP-0014/26 · Livre"],
  );
  assert.deepEqual(view.installments.map((i) => [i.number, i.state]), [[1, "settled"], [2, "pending"], [3, "pending"]]);
  assert.ok(view.installments[0].settledDay, "the receipt's day");
  assert.equal(await obraHasContract(ctx.orgA, o.id), true);
  const c = await contractOf(ctx.orgA, o.id);
  assert.deepEqual(await contractEntryObra(ctx.orgA, c.id), { obraId: o.id, code: o.code });
  assert.equal(await getObraContract(ctx.orgB, o.id), null);
  assert.equal(await obraHasContract(ctx.orgB, o.id), false);
  assert.equal(await contractEntryObra(ctx.orgB, c.id), null);
});

check("C15 Finance's reads: the contract's receivable carries the tag with the obra's code; a plain one does not", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 1), FIN), { ok: true });
  const [row] = await rowsOf(ctx.orgA, (await contractOf(ctx.orgA, o.id)).id);
  const list = await listFinanceEntries(ctx.orgA);
  assert.deepEqual(list.find((e) => e.id === row.financeEntryId)?.contract, { obraId: o.id, obraCode: o.code });
  assert.ok(list.filter((e) => e.id !== row.financeEntryId && !e.description.startsWith("Contrato")).every((e) => e.contract === null));
  assert.equal((await getFinanceEntry(ctx.orgA, row.financeEntryId!))?.obraContractId, (await contractOf(ctx.orgA, o.id)).id);
});

async function wipe(orgs: string[]) {
  if (orgs.length === 0) return;
  const where = { organizationId: { in: orgs } };
  // The contracts first (RESTRICT to the obra); the rest of each contract goes in cascade.
  await prisma.obraContract.deleteMany({ where });
  await prisma.financeEntry.deleteMany({ where });
  await prisma.proposal.deleteMany({ where });
  await prisma.obra.deleteMany({ where });
  await prisma.contact.deleteMany({ where });
  await prisma.company.deleteMany({ where });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

async function main() {
  try {
    const a = await prisma.organization.create({ data: { name: `CONTRATOS-DB-A-${stamp}`, slug: `contratos-db-a-${stamp}` } });
    const b = await prisma.organization.create({ data: { name: `CONTRATOS-DB-B-${stamp}`, slug: `contratos-db-b-${stamp}` } });
    ctx.orgA = a.id;
    ctx.orgB = b.id;
    for (const c of cases) {
      try {
        await c.fn();
      } catch (e) {
        console.error(`  ✗ ${c.name}`);
        throw e;
      }
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Contratos (database): ${cases.length} checks passed.`);
  } finally {
    await wipe([ctx.orgA, ctx.orgB].filter(Boolean));
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    if (e instanceof Error && e.stack) console.error(e.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
