/**
 * Measures the client's contract (Obras etapa 5, plan 8a): for each operation, the time, the round trips to the
 * database (every statement the `pg` driver sends, BEGIN and COMMIT included), the rows read back and the rows written.
 * The operations: the obra's edit, now in a transaction under the contract's lock (without and with a contract);
 * creating a contract of 120 installments with Finance; reading the Contrato tab; editing all 120 (the worst edit:
 * every installment and every receivable rewritten); deleting it; creating it without Finance and "Lançar no
 * Financeiro" for the 120; and the Finance list with 500 entries, half of them a contract's. Prints only numbers.
 *
 * Writes only to the local Postgres, in a temporary company (`CONTRATOS-MEDIR-<stamp>`) that is ALWAYS deleted with all
 * it holds, even when a run fails. A run that is killed leaves it behind: delete by hand the organization whose `slug`
 * starts with `contratos-medir-` (its contracts first, then its finance entries and obras).
 *
 * Run: npm run measure:contratos   (local only: the local Postgres up and a valid .env)
 */
import assert from "node:assert/strict";
import pg from "pg";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import {
  createContract,
  deleteContract,
  postContractEntries,
  updateContract,
  type ContractActor,
} from "@/lib/obras/contract";
import { updateObraRow } from "@/lib/obras/obra-update";
import { addMonthsClamped, splitInstallments } from "@/lib/obras/contract-rules";
import { getObraContract } from "@/lib/queries/obra-contracts";
import { listFinanceEntries } from "@/lib/queries/finance";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("measure:contratos", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Every statement the pg driver sends while `on`, from both clients: the round trips, the rows read back and the rows
 *  an INSERT, UPDATE or DELETE touched (the meter of scripts/measure-budget.ts). */
const meter = { on: false, queries: 0, rows: 0, written: 0 };
const clientProto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
const sendQuery = clientProto.query;
type QueryResult = { rows?: unknown[]; command?: string; rowCount?: number | null } | undefined;
const count = (r: QueryResult) => {
  meter.rows += r?.rows?.length ?? 0;
  if (r?.command === "INSERT" || r?.command === "UPDATE" || r?.command === "DELETE") meter.written += r.rowCount ?? 0;
};
clientProto.query = function (this: unknown, ...args: unknown[]) {
  if (!meter.on) return sendQuery.apply(this, args);
  meter.queries++;
  const last = args.length - 1;
  if (typeof args[last] === "function") {
    const callback = args[last] as (this: unknown, error: unknown, r: QueryResult) => void;
    args[last] = function (this: unknown, error: unknown, r: QueryResult) {
      if (!error) count(r);
      return callback.call(this, error, r);
    };
    return sendQuery.apply(this, args);
  }
  const out = sendQuery.apply(this, args);
  if (out instanceof Promise) void out.then(count, () => undefined);
  return out;
};

type Sample = { ms: number; queries: number; rows: number; written: number };
const table: Record<string, Sample[]> = {};
async function measured<T>(name: string, fn: () => Promise<T>): Promise<T> {
  Object.assign(meter, { on: true, queries: 0, rows: 0, written: 0 });
  const t0 = performance.now();
  try {
    const value = await fn();
    (table[name] ??= []).push({ ms: performance.now() - t0, queries: meter.queries, rows: meter.rows, written: meter.written });
    return value;
  } finally {
    meter.on = false;
  }
}

const stamp = Date.now().toString(36);
const ctx = { org: "" };
const N = 120;
const ROUNDS = 3;
const TOTAL = N * 1_000_000; // R$ 10.000,00 per installment
const FIN: ContractActor = { userId: null, finance: true, crm: false };
const NOFIN: ContractActor = { ...FIN, finance: false };
const input = (first: string) => ({
  kind: "DATES",
  signedAt: "",
  startDate: "2027-01-01",
  endDate: "2036-12-31",
  originalCents: TOTAL,
  notes: "",
  proposalId: null,
  installments: splitInstallments(TOTAL, N, first, 1),
});
const ok = (r: { ok: boolean }, what: string) => assert.ok(r.ok, `${what}: ${JSON.stringify(r)}`);

async function main() {
  const org = await prisma.organization.create({
    data: { name: `CONTRATOS-MEDIR-${stamp}`, slug: `contratos-medir-${stamp}` },
  });
  ctx.org = org.id;
  const free = await prisma.obra.create({ data: { organizationId: org.id, code: "0001/26", name: "Sem contrato" } });
  const obra = await prisma.obra.create({ data: { organizationId: org.id, code: "0002/26", name: "Com contrato" } });
  for (let r = 0; r < ROUNDS; r++) {
    ok({ ok: (await measured("updateObra, sem contrato", () => updateObraRow(org.id, free.id, { name: `Sem ${r}`, contractValue: 1000 }))) === "ok" }, "edit");
    ok(await measured("criar, 120 parcelas, com o Financeiro", () => createContract(org.id, obra.id, input("2027-01-31"), FIN)), "create");
    ok({ ok: (await measured("updateObra, com contrato", () => updateObraRow(org.id, obra.id, { name: `Com ${r}`, contractValue: TOTAL / 100 }))) === "ok" }, "edit");
    await measured("ler a aba Contrato (120)", () => getObraContract(org.id, obra.id));
    const c = await prisma.obraContract.findFirstOrThrow({ where: { organizationId: org.id, obraId: obra.id } });
    const rows = await prisma.obraContractInstallment.findMany({ where: { organizationId: org.id, contractId: c.id }, orderBy: { number: "asc" } });
    const edit = {
      ...input("2027-01-31"),
      version: c.version,
      installments: rows.map((x) => ({
        id: x.id,
        dueDate: addMonthsClamped(x.dueDate.toISOString().slice(0, 10), 1),
        amountCents: Math.round(Number(x.amount) * 100),
      })),
    };
    ok(await measured("editar as 120 (data de todas)", () => updateContract(org.id, obra.id, edit, FIN)), "update");
    ok(await measured("apagar (120 contas)", () => deleteContract(org.id, obra.id, c.version + 1)), "delete");
    ok(await createContract(org.id, obra.id, input("2027-01-31"), NOFIN), "create without Finance");
    ok(await measured("Lançar no Financeiro (120)", () => postContractEntries(org.id, obra.id, 0, FIN)), "post");
    ok(await deleteContract(org.id, obra.id, 1), "delete");
  }
  ok(await createContract(org.id, obra.id, input("2027-01-31"), FIN), "create");
  await prisma.financeEntry.createMany({
    data: Array.from({ length: 380 }, (_, i) => ({
      organizationId: org.id,
      type: "EXPENSE" as const,
      description: `Avulsa ${i + 1}`,
      amount: "10.00",
      dueDate: new Date(Date.UTC(2027, i % 12, 1)),
    })),
  });
  for (let r = 0; r < ROUNDS; r++) await measured("lista do Financeiro (500, 120 do contrato)", () => listFinanceEntries(org.id));
  const n = (v: number) => Math.round(v).toLocaleString("pt-BR");
  for (const [name, samples] of Object.entries(table)) {
    const each = (f: (s: Sample) => number) => samples.map((s) => n(f(s))).join(" / ");
    console.log(`${name}: ${each((s) => s.ms)} ms · idas ao banco ${each((s) => s.queries)} · linhas lidas ${each((s) => s.rows)} · linhas gravadas ${each((s) => s.written)}`);
  }
}

async function cleanup() {
  if (!ctx.org) return;
  const where = { organizationId: ctx.org };
  await prisma.obraContract.deleteMany({ where });
  await prisma.financeEntry.deleteMany({ where });
  await prisma.obra.deleteMany({ where });
  await prisma.organization.deleteMany({ where: { id: ctx.org } });
  console.log(`sobra: ${await prisma.organization.count({ where: { slug: { startsWith: "contratos-medir-" } } })} empresa(s) contratos-medir-`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
  });
