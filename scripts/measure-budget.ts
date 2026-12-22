/**
 * Measures the budget build at its cap (Orçamentos 7c-2, plan Task 5; the auditor's P9): one version with 5,000 nodes
 * and, for each operation, the time, the round trips to the database (every statement the `pg` driver sends, BEGIN and
 * COMMIT included), the rows read back (and their size as JSON) and the rows written. The operations: open the page
 * (getBudget + getBudgetTree), add one SINAPI service (a 6-level recipe with one adjusted input: the engine's longest
 * path, plan Q6), change one quantity (the recompute of the 5,000), change the BDI (the 5,000 rows rewritten in one
 * statement), the search over a catalog the size of a real state (15,700 items), and the input list and the adjustment
 * of the input every recipe has (plan 7c-3a); and deleting a budget of 5,000 lines with budget_nodes at ~50 thousand,
 * then, with it between ~40 and ~20 thousand, approving, the new version (the copy), deleting the draft and deleting a
 * budget never approved (plan 7c-3b-1); and the proposal of an approved version, one line per service: generate,
 * detail, document and edit (plan 7d); and the obra's planned value: the 5,000 lines cut at level 2, the 500 items of
 * the cap into an existing obra and into a new one, and the levels of the approved versions (plan 7e). Prints only
 * numbers.
 *
 * Writes only to the local Postgres, in a temporary company (`ORC-MEDIR-<stamp>`) that is ALWAYS deleted with all it
 * holds, even when a run fails. A run that is killed leaves it behind: delete by hand the organization whose `slug`
 * starts with `orc-medir-` (its contracts first, then its obras and their activities, then proposals, budgets,
 * budget_settings and sinapi_* rows).
 *
 * Run: npm run measure:budget   (local only: the local Postgres up and a valid .env)
 */
import assert from "node:assert/strict";
import pg from "pg";
import { PrismaClient, type Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import { prisma as appPrisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant-db";
import { createBudget, updateBudgetHeader } from "@/lib/budget/budgets";
import { NODE_TX, addService, recompute, updateNode } from "@/lib/budget/nodes";
import { toD } from "@/lib/budget/engine";
import { generateProposal } from "@/lib/budget/proposal";
import { budgetScheduleSource, budgetToObra, insertObraWithSchedule, versionDepthCounts } from "@/lib/budget/obra";
import { scheduleLevels } from "@/lib/budget/obra-schedule";
import { proposalAiStages } from "@/lib/queries/budget-proposal";
import { getProposal } from "@/lib/queries/proposals";
import { renderProposalDocument } from "@/lib/proposals/document";
import { approveVersion, changeTable, deleteBudget, deleteDraft, newVersion } from "@/lib/budget/versions";
import { getBudget } from "@/lib/queries/budgets";
import { getBudgetTree } from "@/lib/queries/budget-tree";
import { searchSinapi } from "@/lib/queries/budget-search";
import { getBudgetInputs } from "@/lib/queries/budget-inputs";
import { resetInputPrice, setInputPrice } from "@/lib/budget/input-prices";
import {
  BUDGET_MAX_NODES,
  budgetHeaderSchema,
  inputPriceSchema,
  newBudgetSchema,
  nodeEditSchema,
  serviceSchema,
} from "@/lib/budget/rules";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("measure:budget", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Every statement the pg driver sends while `on`, from both clients (the app's, which the code measured uses, and
 *  this script's): the round trips, the rows read back and the rows an INSERT, UPDATE or DELETE touched. */
const meter = { on: false, queries: 0, rows: 0, bytes: 0, written: 0 };
const asJson = (rows: unknown) => JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
const clientProto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
const sendQuery = clientProto.query;
type QueryResult = { rows?: unknown[]; command?: string; rowCount?: number | null } | undefined;
const count = (r: QueryResult) => {
  meter.rows += r?.rows?.length ?? 0;
  meter.bytes += Buffer.byteLength(asJson(r?.rows ?? []));
  if (r?.command === "INSERT" || r?.command === "UPDATE" || r?.command === "DELETE") meter.written += r.rowCount ?? 0;
};
clientProto.query = function (this: unknown, ...args: unknown[]) {
  if (!meter.on) return sendQuery.apply(this, args);
  meter.queries++;
  // pg.Pool.query (the adapter's path outside a transaction) calls client.query with a callback, not a promise. In every
  // form — query(text, cb), query(text, values, cb), query(config, cb) — the callback is the last argument.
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

type Sample = { ms: number; queries: number; rows: number; bytes: number; written: number };

async function measured<T>(fn: () => Promise<T>): Promise<{ value: T; sample: Sample }> {
  Object.assign(meter, { on: true, queries: 0, rows: 0, bytes: 0, written: 0 });
  const t0 = performance.now();
  try {
    const value = await fn();
    const { queries, rows, bytes, written } = meter;
    return { value, sample: { ms: performance.now() - t0, queries, rows, bytes, written } };
  } finally {
    meter.on = false;
  }
}

const stamp = Date.now().toString(36);
const ctx = { org: "" };
const MONTH = new Date("2026-10-01T00:00:00Z");
const ACTOR = { userId: "measure-budget", crm: false };
const CATALOG_COMPOSITIONS = 10_700;
const CATALOG_INPUTS = 5_000;
/** The engine's longest path (plan Q6: 6 levels in the real file): 90001 → 90002 → … → 90006, each with 9 inputs and
 *  the next composition; 90006 has 10 inputs. */
const CHAIN = ["90001", "90002", "90003", "90004", "90005", "90006"];
/** The input in every generated recipe (a "servente"): adjusting it touches every composition line, the worst case
 *  of the adjustment (plan 7c-3a, D10). The generated recipes use the other inputs. */
const COMMON = String(10_000 + CATALOG_INPUTS - 1);
/** An input of the chain's last level, adjusted in the version: the engine explodes the whole recipe (plan D1). */
const ADJUSTED = "10055";
const ADDS = 3;
/** The other budgets of 5,000 lines each (plan 7c-3b-1, Task 0): budget_nodes at ~50 thousand lines, so deleting
 *  one shows what the cascade on parentId costs as the table grows. */
const EXTRA = 9;
const nodeId = (s: string, tag = "") => `med-${stamp}-${tag}${s}`;

/** What the planner believes sinapi_prices holds against what it holds ("estimated/live"). Right after the catalog is
 *  written the estimate is stale until the autovacuum analyzes the table: the search's worst case, as after an import. */
async function priceStats(): Promise<string> {
  const [r] = await prisma.$queryRaw<{ est: number; live: bigint }[]>`
    SELECT c.reltuples::float8 AS est, s.n_live_tup AS live
      FROM pg_class c JOIN pg_stat_user_tables s ON s.relid = c.oid
     WHERE c.relname = 'sinapi_prices' AND c.relnamespace = current_schema()::regnamespace`;
  return `${Math.round(r.est)}/${r.live}`;
}

async function inChunks<T>(rows: readonly T[], size: number, write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}

/** A ready SP table of October with a catalog the size of a real state; the chain and generated recipes like real ones.
 *  For the month change (plan 7c-3b-2): another month, the prices × `raise` and every 100th generated composition
 *  left out of the month (its lines become "não encontrado"). */
async function catalog(organizationId: string, month = MONTH, raise = 1, leaveOut = false): Promise<string> {
  const imp = await prisma.sinapiImport.create({
    data: { organizationId, month, ufs: ["SP"], regimes: ["ONERADO"], status: "READY", createdById: ACTOR.userId },
  });
  const table = await prisma.sinapiTable.create({
    data: {
      organizationId,
      month,
      uf: "SP",
      regime: "ONERADO",
      importId: imp.id,
      ready: true,
      inputCount: CATALOG_INPUTS,
      compositionCount: CATALOG_COMPOSITIONS,
      createdById: ACTOR.userId,
    },
  });
  const base = { organizationId, month, unit: "UN", importId: imp.id };
  const chainCodes = new Set(CHAIN);
  const compositions = Array.from({ length: CATALOG_COMPOSITIONS }, (_, i) => ({
    ...base,
    kind: "COMPOSITION" as const,
    code: String(80_000 + i),
    description: i % 500 === 0 ? `ESCAVAÇÃO MANUAL DE VALA ${i}` : `COMPOSICAO MEDIDA ${i}`,
  })).filter((c, i) => !leaveOut || i % 100 !== 99 || chainCodes.has(c.code));
  const inputs = Array.from({ length: CATALOG_INPUTS }, (_, i) => ({
    ...base,
    kind: "INPUT" as const,
    code: String(10_000 + i),
    description: `INSUMO MEDIDO ${i}`,
  }));
  await inChunks([...compositions, ...inputs], 2_000, (data) => prisma.sinapiItem.createMany({ data }));
  const prices = [
    ...compositions.map((c) => ({ code: c.code, kind: c.kind, value: ((((Number(c.code) - 80_000) % 900) + 100) * raise).toFixed(2) })),
    ...inputs.map((c, i) => ({ code: c.code, kind: c.kind, value: (((i % 300) + 1) * raise).toFixed(2) })),
  ].map((p) => ({ organizationId, tableId: table.id, ...p }));
  await inChunks(prices, 2_000, (data) => prisma.sinapiPrice.createMany({ data }));
  const lines = CHAIN.flatMap((code, k) => {
    const last = k === CHAIN.length - 1;
    const own = Array.from({ length: last ? 10 : 9 }, (_, j) => ({
      kind: "INPUT" as const,
      itemCode: String(10_000 + k * 10 + j),
      coefficient: (1 + j / 10).toFixed(7),
    }));
    const next = last ? [] : [{ kind: "COMPOSITION" as const, itemCode: CHAIN[k + 1], coefficient: "0.5000000" }];
    return [...own, ...next].map((l, p) => ({ organizationId, month, compositionCode: code, position: p + 1, importId: imp.id, ...l }));
  });
  await prisma.sinapiRecipeLine.createMany({ data: lines });
  // Every other composition gets a recipe like a real one (plan 7c-3a, Task 6): 8 inputs, the common one and, for the
  // odd ones, the previous composition as a child (2 levels). ~101 thousand lines, about a real month's.
  const chain = new Set(CHAIN);
  const recipes = compositions.flatMap((c, i) => {
    if (chain.has(c.code)) return [];
    const own = Array.from({ length: 8 }, (_, j) => ({
      kind: "INPUT" as const,
      itemCode: String(10_000 + ((i * 8 + j) % (CATALOG_INPUTS - 1))),
      coefficient: ((j + 1) / 4).toFixed(7),
    }));
    const common = { kind: "INPUT" as const, itemCode: COMMON, coefficient: "0.5000000" };
    const child =
      i % 2 === 1 && !chain.has(compositions[i - 1].code)
        ? [{ kind: "COMPOSITION" as const, itemCode: compositions[i - 1].code, coefficient: "0.5000000" }]
        : [];
    return [...own, common, ...child].map((l, p) => ({
      organizationId,
      month,
      compositionCode: c.code,
      position: p + 1,
      importId: imp.id,
      ...l,
    }));
  });
  await inChunks(recipes, 2_000, (data) => prisma.sinapiRecipeLine.createMany({ data }));
  return table.id;
}

/** 10 stages × 10 sub-stages and the services round-robin under the 100 sub-stages, BUDGET_MAX_NODES − ADDS nodes in
 *  all (the measured additions end at the cap). A mix like a real budget: compositions, inputs, free items and some
 *  lines "sem custo" (none when `approvable`: plan 7c-3b-1 approves them). Only the costs: the warm-up's recompute
 *  fills the money. `tag` keeps the ids of the other budgets apart. */
function nodesFor(organizationId: string, versionId: string, tag = "", approvable = false): Prisma.BudgetNodeCreateManyInput[] {
  const rows: Prisma.BudgetNodeCreateManyInput[] = [];
  const subs: string[] = [];
  for (let a = 1; a <= 10; a++) {
    rows.push({ id: nodeId(`g${a}`, tag), organizationId, versionId, position: a, depth: 1, kind: "GROUP", name: `Etapa ${a}` });
    for (let b = 1; b <= 10; b++) {
      subs.push(nodeId(`g${a}.${b}`, tag));
      rows.push({
        id: nodeId(`g${a}.${b}`, tag),
        organizationId,
        versionId,
        parentId: nodeId(`g${a}`, tag),
        position: b,
        depth: 2,
        kind: "GROUP",
        name: `Subetapa ${a}.${b}`,
      });
    }
  }
  const last = new Map<string, number>();
  for (let i = 0; rows.length < BUDGET_MAX_NODES - ADDS; i++) {
    const parentId = subs[i % subs.length];
    const position = (last.get(parentId) ?? 0) + 1;
    last.set(parentId, position);
    const kind = i % 20 === 0 ? "FREE" : i % 4 === 0 ? "INPUT" : "COMPOSITION";
    const noCost = !approvable && kind === "COMPOSITION" && i % 33 === 0;
    rows.push({
      id: nodeId(`s${i}`, tag),
      organizationId,
      versionId,
      parentId,
      position,
      depth: 3,
      kind,
      code: kind === "FREE" ? null : kind === "INPUT" ? String(10_000 + (i % CATALOG_INPUTS)) : String(80_000 + (i % CATALOG_COMPOSITIONS)),
      name: kind === "FREE" ? `Item livre ${i}` : `Serviço medido ${i}`,
      unit: "UN",
      quantity: ((i % 97) + 1 + (i % 8) / 8).toFixed(3),
      unitCost: noCost ? null : (((i * 37) % 50_000) / 100 + 1).toFixed(2),
      noCost,
    });
  }
  return rows;
}

async function main() {
  const org = await prisma.organization.create({
    data: { name: `ORC-MEDIR-${stamp}`, slug: `orc-medir-${stamp}` },
    select: { id: true },
  });
  ctx.org = org.id;
  const tableId = await catalog(org.id);
  // The form's input, parsed by each schema (a parsed header has null links and the percents as text).
  const headerInput = (bdi: number) => ({ title: "Medida 5.000", bdi, tax: 8.65 });
  const header = (bdi: number) => budgetHeaderSchema.parse(headerInput(bdi));
  const made = await createBudget(org.id, ACTOR, newBudgetSchema.parse({ ...headerInput(25), sinapiTableId: tableId }));
  assert.ok(made.ok, JSON.stringify(made));
  const draft = await prisma.budgetVersion.findFirst({
    where: { budgetId: made.id, organizationId: org.id },
    select: { id: true, version: true },
  });
  assert.ok(draft);
  const versionId = draft.id;
  await inChunks(nodesFor(org.id, versionId), 1_000, (data) => prisma.budgetNode.createMany({ data }));
  await prisma.budgetInputPrice.create({ data: { organizationId: org.id, versionId, code: ADJUSTED, price: "999.99" } });

  // Not measured: the first recompute fills every node's money (createMany wrote only the costs).
  const warm = await updateNode(org.id, versionId, draft.version, nodeId("s1"), nodeEditSchema.parse({ quantity: 2 }));
  assert.ok(warm.ok, JSON.stringify(warm));
  let version = warm.version;

  // The counter must see the app's client (the code measured uses it), or every number below would be 0.
  const probe = await measured(() => appPrisma.$queryRaw`SELECT 1`);
  assert.ok(probe.sample.queries >= 1, "the pg counter did not see the app's client");

  const table: Record<string, Sample[]> = {};
  const keep = (name: string, s: Sample) => (table[name] ??= []).push(s);
  const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
    assert.ok(r.ok, JSON.stringify(r));
    version = r.version;
  };

  for (let i = 0; i < ADDS; i++) {
    const add = await measured(() =>
      addService(org.id, versionId, version, serviceSchema.parse({ parentId: nodeId("g1.1"), kind: "COMPOSITION", code: CHAIN[0], quantity: 1 })),
    );
    ok(add.value);
    keep("adicionar 1 serviço SINAPI (receita de 6 níveis, 1 insumo ajustado)", add.sample);
  }
  assert.equal(await prisma.budgetNode.count({ where: { versionId, organizationId: org.id } }), BUDGET_MAX_NODES);

  const n = (x: number) => Math.round(x).toLocaleString("pt-BR");
  let treeBytes = 0;
  let inputRows = 0;
  let listBytes = 0;
  const seen: string[] = [];
  for (let i = 0; i < 3; i++) {
    const open = await measured(async () => {
      const budget = await getBudget(org.id, made.id, false);
      return getBudgetTree(org.id, budget!.draft!.id);
    });
    assert.equal(open.value?.nodes.length, BUDGET_MAX_NODES);
    treeBytes = Buffer.byteLength(JSON.stringify(open.value));
    keep("abrir a página (getBudget + getBudgetTree)", open.sample);

    const qty = await measured(() => updateNode(org.id, versionId, version, nodeId("s1"), nodeEditSchema.parse({ quantity: 3 + i })));
    ok(qty.value);
    keep("mudar 1 quantidade (recálculo dos 5.000)", qty.sample);

    const bdi = await measured(() => updateBudgetHeader(org.id, ACTOR, made.id, version, header(26 + i)));
    ok(bdi.value);
    keep("trocar o BDI (as 5.000 linhas regravadas)", bdi.sample);

    seen.push(await priceStats());
    const many = await measured(() => searchSinapi(org.id, versionId, "medida", null));
    assert.equal(many.value?.length, 30);
    keep("buscar 'medida' (10.678 batem, 30 voltam)", many.sample);

    const few = await measured(() => searchSinapi(org.id, versionId, "escavacao", null));
    assert.equal(few.value?.length, 22);
    keep("buscar 'escavacao' (22 batem)", few.sample);

    const list = await measured(() => getBudgetInputs(org.id, versionId));
    assert.ok(list.value && list.value.rows.length > 0);
    inputRows = list.value.rows.length;
    listBytes = Buffer.byteLength(JSON.stringify(list.value));
    keep("listar os insumos (?insumos=1)", list.sample);

    const set = await measured(() =>
      setInputPrice(org.id, ACTOR.userId, versionId, version, inputPriceSchema.parse({ code: COMMON, price: 250 + i })),
    );
    ok(set.value);
    keep(`ajustar o insumo comum (${COMMON}, em toda receita)`, set.sample);

    const back = await measured(() => resetInputPrice(org.id, versionId, version, COMMON));
    ok(back.value);
    keep("voltar ao preço da Caixa", back.sample);
  }

  // Plan 7c-3b-1, Task 0: deleting 5,000 lines with the table at ~50 thousand (the cascade on parentId looks for the
  // children of every deleted line).
  const extras: string[] = [];
  for (let k = 1; k <= EXTRA; k++) {
    const other = await createBudget(
      org.id,
      ACTOR,
      newBudgetSchema.parse({ ...headerInput(25), title: `Medida extra ${k}`, sinapiTableId: tableId }),
    );
    assert.ok(other.ok, JSON.stringify(other));
    const v = await prisma.budgetVersion.findFirstOrThrow({
      where: { budgetId: other.id, organizationId: org.id },
      select: { id: true },
    });
    await inChunks(nodesFor(org.id, v.id, `x${k}-`, true), 1_000, (data) => prisma.budgetNode.createMany({ data }));
    extras.push(other.id);
  }
  const [{ lines }] = await prisma.$queryRaw<{ lines: bigint }[]>`SELECT count(*) AS lines FROM "budget_nodes"`;
  console.log(`budget_nodes antes de apagar (todas as empresas): ${n(Number(lines))} linhas`);
  for (let i = 0; i < 3; i++) {
    const gone = await measured(() => tenantDb(org.id).budget.deleteMany({ where: { id: extras[EXTRA - 1 - i] } }));
    assert.equal(gone.value.count, 1);
    keep(`apagar um orçamento de ${n(BUDGET_MAX_NODES - ADDS)} linhas (a cascata)`, gone.sample);
  }
  // Plan 7c-3b-1, Task 2: approve, copy and delete a draft, on the first three extra budgets (approvable: no line
  // "sem custo"); delete a budget never approved, on the next three. budget_nodes goes in at ~35 thousand lines (the
  // cascade above took three budgets), up to ~40 with the first copy, and out at ~20.
  for (let i = 0; i < 3; i++) {
    const budgetId = extras[i];
    const draftId = (
      await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId, organizationId: org.id }, select: { id: true } })
    ).id;
    const approve = await measured(() => approveVersion(org.id, ACTOR.userId, budgetId, draftId, 0));
    assert.deepEqual(approve.value, { ok: true });
    keep("aprovar (4.997 linhas conferidas)", approve.sample);
    const copy = await measured(() => newVersion(org.id, ACTOR.userId, budgetId));
    if (!copy.value.ok) throw new Error(JSON.stringify(copy.value));
    keep("nova versão (a cópia das 4.997 linhas e dos ajustes)", copy.sample);
    const copied = copy.value.versionId;
    const drop = await measured(() => deleteDraft(org.id, budgetId, copied, 0));
    assert.deepEqual(drop.value, { ok: true });
    keep("apagar o rascunho (4.997 linhas)", drop.sample);
    const gone = await measured(() => deleteBudget(org.id, extras[3 + i]));
    assert.deepEqual(gone.value, { ok: true });
    keep("apagar um orçamento nunca aprovado (4.997 linhas)", gone.sample);
  }
  // Plan 7c-3b-2, Task 2: the month change of the 5,000-line draft, October → November → October → November (the
  // November table with the prices 10% up and every 100th generated composition out of the month: ~1% "não
  // encontrado"); then the worst case (the auditor's B1): an approved budget without a draft, the copy of its 4,997
  // lines and the change in the same transaction. The slack against NODE_TX's 20 s (A4).
  const november = await catalog(org.id, new Date("2026-11-01T00:00:00Z"), 1.1, true);
  for (const target of [november, tableId, november]) {
    const draftNow = await prisma.budgetVersion.findFirstOrThrow({
      where: { budgetId: made.id, organizationId: org.id, status: "DRAFT" },
      select: { version: true },
    });
    const change = await measured(() => changeTable(org.id, ACTOR.userId, made.id, target, draftNow.version));
    if (!change.value.ok) throw new Error(JSON.stringify(change.value));
    keep("trocar a tabela (5.000 linhas, ~1% não encontrado)", change.sample);
  }
  const copied = await measured(() => changeTable(org.id, ACTOR.userId, extras[0], november, null));
  if (!copied.value.ok) throw new Error(JSON.stringify(copied.value));
  keep("trocar a tabela sem rascunho (a cópia das 4.997 linhas + a troca)", copied.sample);
  const slowest = Math.max(
    ...table["trocar a tabela (5.000 linhas, ~1% não encontrado)"].map((x) => x.ms),
    ...table["trocar a tabela sem rascunho (a cópia das 4.997 linhas + a troca)"].map((x) => x.ms),
  );
  console.log(`troca de mês: a mais lenta ${n(slowest)} ms; folga contra os 20.000 ms do NODE_TX: ${n(20_000 - slowest)} ms`);

  // Plan 7d, Task 2: the proposal of extras[1]'s approved version 1 (no draft), at the services level (the worst case:
  // one line per service). Its lines were written with the costs only and approved without a recompute, so, not
  // measured, the money is filled first, as building the budget on the screen does.
  const approvedV1 = await prisma.budgetVersion.findFirstOrThrow({
    where: { budgetId: extras[1], organizationId: org.id, status: "APPROVED" },
    select: { id: true, bdi: true, tax: true },
  });
  await tenantDb(org.id).$transaction(
    (tx) => recompute(tx, org.id, { id: approvedV1.id, bdi: toD(approvedV1.bdi), tax: toD(approvedV1.tax) }),
    NODE_TX,
  );
  let proposalId = "";
  let lineCount = 0;
  for (let i = 0; i < 3; i++) {
    if (proposalId) await prisma.proposal.deleteMany({ where: { id: proposalId, organizationId: org.id } });
    const made = await measured(() => generateProposal(org.id, ACTOR.userId, approvedV1.id, "SERVICE"));
    if (!made.value.ok || !made.value.created) throw new Error(JSON.stringify(made.value));
    proposalId = made.value.proposalId;
    lineCount = await prisma.proposalItem.count({ where: { proposalId, organizationId: org.id } });
    keep(`gerar a proposta (${n(lineCount)} serviços, uma linha cada)`, made.sample);
  }
  const docs: string[] = [];
  for (let i = 0; i < 3; i++) {
    const detail = await measured(() => getProposal(org.id, proposalId));
    assert.ok(detail.value);
    keep("abrir o detalhe da proposta gerada", detail.sample);
    const proposal = detail.value;
    const t0 = performance.now();
    const html = renderProposalDocument(proposal, { orgName: "Medida" });
    docs.push(`${n(performance.now() - t0)} ms, ${n(Buffer.byteLength(html) / 1024)} KB`);
    const edit = await measured(() => Promise.all([getProposal(org.id, proposalId), proposalAiStages(org.id, approvedV1.id)]));
    keep("abrir a edição da proposta gerada", edit.sample);
  }
  console.log(`proposta gerada: ${n(lineCount)} linhas; o documento (HTML, só a montagem): ${docs.join(" / ")}`);

  // Plan 7e, Task 2 (A10, B3): the obra's planned value. The worst real case: extras[1]'s approved version 1 (4,997
  // lines, its money filled above), cut at level 2 (110 items); the source reads only the nodes down to the level.
  const plan5000 = scheduleLevels((await versionDepthCounts(org.id, [approvedV1.id])).get(approvedV1.id) ?? []);
  assert.equal(plan5000.defaultLevel, 2, JSON.stringify(plan5000));
  const read5000 = await budgetScheduleSource(org.id, approvedV1.id, 2);
  if (!read5000.ok) throw new Error(JSON.stringify(read5000));
  console.log(
    `previsto da obra (5.000 linhas, nível 2): ${n(read5000.source.items.length)} itens; nós lidos pela fonte: ${n(read5000.source.read)}`,
  );
  const rawObra = (code: string) =>
    prisma.obra.create({ data: { organizationId: org.id, code, name: `Medida ${code}`, status: "ACTIVE" }, select: { id: true } });
  const obra1 = await rawObra("MEDIR-1/26");
  for (let i = 0; i < 3; i++) {
    const turned = await measured(() => budgetToObra(org.id, approvedV1.id, obra1.id, 2, { replace: true, setContract: false }));
    if (!turned.value.ok) throw new Error(JSON.stringify(turned.value));
    keep("virar o previsto (5.000 linhas, corte no nível 2: 110 itens)", turned.sample);
  }
  // The cap: 10 stages × 49 free items at depth 2 (500 nodes, whole costs), the money by the recompute, approved raw.
  const capped = await createBudget(
    org.id,
    ACTOR,
    newBudgetSchema.parse({ ...headerInput(25), title: "Medida 500", sinapiTableId: tableId }),
  );
  assert.ok(capped.ok, JSON.stringify(capped));
  const cappedV = await prisma.budgetVersion.findFirstOrThrow({
    where: { budgetId: capped.id, organizationId: org.id },
    select: { id: true, bdi: true, tax: true },
  });
  const capRows: Prisma.BudgetNodeCreateManyInput[] = [];
  for (let a = 1; a <= 10; a++) {
    const stage = nodeId(`c${a}`, "cap-");
    capRows.push({ id: stage, organizationId: org.id, versionId: cappedV.id, position: a, depth: 1, kind: "GROUP", name: `Etapa ${a}` });
    for (let b = 1; b <= 49; b++) {
      capRows.push({
        id: nodeId(`c${a}.${b}`, "cap-"),
        organizationId: org.id,
        versionId: cappedV.id,
        parentId: stage,
        position: b,
        depth: 2,
        kind: "FREE",
        name: `Item ${a}.${b}`,
        unit: "UN",
        quantity: "1.000",
        unitCost: `${a * 100 + b}.00`,
      });
    }
  }
  await prisma.budgetNode.createMany({ data: capRows });
  await tenantDb(org.id).$transaction(
    (tx) => recompute(tx, org.id, { id: cappedV.id, bdi: toD(cappedV.bdi), tax: toD(cappedV.tax) }),
    NODE_TX,
  );
  await prisma.budgetVersion.updateMany({ where: { id: cappedV.id, organizationId: org.id }, data: { status: "APPROVED" } });
  const obra2 = await rawObra("MEDIR-2/26");
  for (let i = 0; i < 3; i++) {
    const turned = await measured(() => budgetToObra(org.id, cappedV.id, obra2.id, 2, { replace: true, setContract: false }));
    if (!turned.value.ok || turned.value.count !== 500) throw new Error(JSON.stringify(turned.value));
    keep("virar o previsto: 500 itens (o teto), obra existente", turned.sample);
  }
  const capSource = await budgetScheduleSource(org.id, cappedV.id, 2);
  if (!capSource.ok || capSource.source.items.length !== 500) throw new Error(JSON.stringify(capSource));
  for (let i = 0; i < 3; i++) {
    const code = `MEDIR-${3 + i}/26`;
    const made = await measured(() =>
      insertObraWithSchedule(org.id, { organizationId: org.id, code, name: `Medida ${code}`, status: "ACTIVE" }, capSource.source),
    );
    keep("obra nova com 500 itens", made.sample);
  }
  // The screen: the levels of every approved version of the company at once (one groupBy).
  const approvedIds = (
    await prisma.budgetVersion.findMany({ where: { organizationId: org.id, status: "APPROVED" }, select: { id: true } })
  ).map((v) => v.id);
  for (let i = 0; i < 3; i++) {
    const levels = await measured(() => versionDepthCounts(org.id, approvedIds));
    keep(`níveis de ${n(approvedIds.length)} versões aprovadas (um groupBy)`, levels.sample);
  }

  console.log(`nós na versão: ${n(BUDGET_MAX_NODES)}; árvore que a página manda à tela (JSON): ${n(treeBytes / 1024)} KB`);
  console.log(`insumos na lista: ${n(inputRows)}; lista que a página manda à tela (JSON): ${n(listBytes / 1024)} KB`);
  console.log(`sinapi_prices antes de cada busca 'medida' (linhas estimadas pelo Postgres/vivas): ${seen.join(" / ")}`);
  for (const [name, samples] of Object.entries(table)) {
    const each = (f: (s: Sample) => number) => samples.map((s) => n(f(s))).join(" / ");
    console.log(
      `${name}: ${each((s) => s.ms)} ms · idas ao banco ${each((s) => s.queries)} · linhas lidas ${each((s) => s.rows)}` +
        ` (${each((s) => s.bytes / 1024)} KB) · linhas gravadas ${each((s) => s.written)}`,
    );
  }
}

async function cleanup() {
  if (!ctx.org) return;
  const where = { organizationId: ctx.org };
  // The obras first (plan 7e: obras.budgetVersionId is RESTRICT): the contracts first (Obras 8a: RESTRICT to the obra),
  // then the schedule (the parent link cut first), then the obra.
  await prisma.obraContract.deleteMany({ where });
  await prisma.obraActivity.updateMany({ where, data: { parentId: null } });
  await prisma.obraActivity.deleteMany({ where });
  await prisma.obra.deleteMany({ where });
  // The proposals next (plan 7d, P1: proposals.budgetVersionId is NO ACTION; their items go in cascade).
  await prisma.proposal.deleteMany({ where });
  // Budgets next: budget_versions.sinapiTableId → sinapi_tables is RESTRICT (versions, nodes and adjusted prices go
  // in cascade).
  await prisma.budget.deleteMany({ where });
  await prisma.budgetSettings.deleteMany({ where });
  await prisma.sinapiPrice.deleteMany({ where });
  await prisma.sinapiTable.deleteMany({ where });
  await prisma.sinapiItem.deleteMany({ where });
  await prisma.sinapiRecipeLine.deleteMany({ where });
  await prisma.sinapiImport.deleteMany({ where });
  await prisma.organization.deleteMany({ where: { id: ctx.org } });
  console.log(`sobra: ${await prisma.organization.count({ where: { slug: { startsWith: "orc-medir-" } } })} empresa(s) orc-medir-`);
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    if (e instanceof Error && e.stack) console.error(e.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
    await appPrisma.$disconnect();
  });
