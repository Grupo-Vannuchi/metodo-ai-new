# Obras, etapa 4, PR 6b: o custo da obra, previsto × comprometido × gasto (plano de implementação)

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução inline nesta sessão, combinada
> com o Eduardo). Os passos usam caixas (`- [ ]`) para o acompanhamento.

**Objetivo:** a ficha da obra ganha a aba **Custos**, com o previsto, o comprometido, o gasto, o saldo e o % usado de
cada atividade do cronograma, a linha "Sem atividade" e o total, e o que compõe cada linha. O Geral ganha o card
**Custo**. Tudo só para quem tem a tela `finance`.

**Arquitetura:**
- **Uma regra pura faz as contas** (`obraCost`, em `src/lib/obras/cost.ts`): recebe as linhas do cronograma, as
  compras e as despesas já lidas e devolve, em centavos, as contas de cada linha, de "Sem atividade" e do total, com
  os itens de cada linha. Os status que comprometem ficam numa constante própria, `PURCHASE_COMMITTED_STATUSES`.
- **Uma consulta lê** (`src/lib/queries/obra-cost.ts`): o cronograma (`readActivityRecords` + `buildSchedule`), as
  compras da obra que comprometem e não foram lançadas e as despesas da obra, cada modelo à parte pelo `tenantDb`, sem
  `take` no dinheiro. O nome do fornecedor vem à parte, por `id in`.
- **A tela é de servidor** (`src/components/obras/obra-costs.tsx`): a árvore numa grade, e cada linha com itens abre
  num `<details>` nativo (sem código de cliente). A página só lê com a tela `finance`.

**Stack:** Next.js 16 (componentes de servidor), Prisma 6 com `@prisma/adapter-pg`, next-intl, Tailwind 4, tsx nos
scripts.

**Spec:** [docs/superpowers/specs/2026-12-07-obras-etapa-4-custo-design.md](../specs/2026-12-07-obras-etapa-4-custo-design.md),
§2, §3, §4 e §7 (PR 6b). Aprovada pelo auditor com 1 ajuste (`5cae918`), incorporado em `972f1c0`. O 6a está no
ar desde 07/12 (#342, merge `e3ac0cc`, com a migration aplicada em produção). Esta branch,
`feature/obras-etapa-4-pr6b`, sai da `main` (`6ac91f8`). As decisões que a spec não fixa estão no fim, em
"Decisões fora da spec, para o auditor".

## Global Constraints

Regras que valem para todas as tarefas:

**Isolamento e dados**
- **Isolamento multi-tenant** (CLAUDE.md, regra 1): toda leitura pelo `tenantDb(orgId)`; nada de `select` aninhado
  to-one entre compra, despesa, fornecedor, obra e atividade: cada um à parte, com `id in`.
- **Sem `take` no dinheiro:** um corte daria um total errado em silêncio (a regra do `readPayments`). O cronograma tem
  no máximo `SCHEDULE_MAX_ITEMS`.
- **Nenhuma tabela nova, nenhuma migration, nenhuma rota nova** em `src/app/api/` (os guias 05 e 07 não mudam).

**Permissões**
- **A aba Custos, o card Custo e as listas pedem a tela `finance`** (`canUseScreen`, que exige o Financeiro
  instalado), mesmo para OWNER/ADMIN. Sem ela, a página não lê as contas (a consulta nem roda).
- **O link da compra** nas listas só com a tela `supplies`; sem ela, a compra aparece sem link.
- A página já chama `guardArea` logo depois do `requireOrgContext` e continua assim (`npm run check:page-guards`).
- Gating cross-módulo: o servidor resolve `canUseScreen`/`hasModule` e passa por prop; nunca o cliente.

**Textos e nomes**
- **i18n:** `pt.json` e `en.json` com as mesmas chaves; 18 chaves novas (4335 → 4353), a contagem vai para o
  `CLAUDE.md`.
- O nome do ERP de referência nunca aparece em código, i18n, commit, PR ou spec. O módulo se chama "Obras".
- `process.env` direto nunca: nada novo aqui precisa de variável.
- Comentários de código em inglês, como no resto do repositório.

**Testes**
- Ponta a ponta só no servidor local, com dados sintéticos no Postgres local, apagados no fim.
- Arquivos de teste ficam no scratchpad, nunca no repositório.

**Commits e PR**
- Antes de **qualquer** commit:
  `bash <scratchpad>/cinco.sh && npm run check:obras && npm run check:page-guards`.
  - O `cinco.sh` roda typecheck, lint, build, `check:isolation` e `check:node`.
  - O `check:obras` e o `check:page-guards` rodam no CI.
- Commits `[Obras] - Verbo + tarefa`, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- PR em **rascunho**. O merge é do Eduardo.
- Repositório público: nenhum id de empresa, telefone ou segredo no PR.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/lib/supplies/purchase-status.ts` | `PURCHASE_COMMITTED_STATUSES`, lista própria. |
| `src/lib/obras/cost.ts` (novo, puro) | `obraCost`, `costNumbers`, `toCents` e os tipos `CostScheduleRow`, `CostPurchase`, `CostExpense`, `CostNumbers`, `CostItems`, `CostLine`, `ObraCost`. |
| `src/lib/queries/obra-cost.ts` (novo) | `obraCostView` (a aba), `obraCostTotal` (o card) e os tipos `CostPurchaseRow`, `CostExpenseRow`, `ObraCostView`. |
| `src/components/obras/obra-costs.tsx` (novo, servidor) | A aba Custos. |
| `src/app/[locale]/app/obras/[id]/page.tsx` | A aba depois de Planejamento, a leitura e o card do Geral, só com a tela `finance`. |
| `src/messages/pt.json`, `src/messages/en.json` | 18 chaves novas (4335 → 4353). |
| `scripts/check-obras.ts` | 5 casos novos (95 → 100). |
| Guias 03, 04 e 06, `README.md`, `src/config/modules.ts`, `CLAUDE.md` | Documentação (Task 3). |

---

### Task 1: As contas, puras

**Arquivos:**
- Alterar: `src/lib/supplies/purchase-status.ts` (uma constante nova no fim)
- Criar: `src/lib/obras/cost.ts`
- Alterar: `scripts/check-obras.ts` (cabeçalho, imports e 5 casos antes do `checkAsync`, linha 1531)

**Interfaces:**
- Consome: `PurchaseStatusKey` (`src/lib/supplies/purchase-status.ts`) e `ScheduleKind` (`src/lib/obras/schedule.ts`).
- Produz:
  - `PURCHASE_COMMITTED_STATUSES: PurchaseStatusKey[]`;
  - `toCents(reais: number): number`;
  - `costNumbers(planned: number, committed: number, spent: number): CostNumbers`;
  - `obraCost<P extends CostPurchase, E extends CostExpense>(rows: readonly CostScheduleRow[], purchases: readonly P[], expenses: readonly E[]): ObraCost<P, E>`;
  - os tipos:

```ts
type CostScheduleRow = { id: string; code: string; name: string; depth: number; kind: ScheduleKind; budget: number | null };
type CostPurchase = { status: PurchaseStatusKey; financeEntryId: string | null; activityId: string | null; total: number };
type CostExpense = { type: "INCOME" | "EXPENSE"; status: "PENDING" | "SETTLED"; activityId: string | null; amount: number };
type CostNumbers = { planned: number; committed: number; spent: number; balance: number; usedPercent: number | null };
type CostItems<P, E> = { purchases: P[]; expenses: E[] };
type CostLine<P, E> = CostNumbers & CostItems<P, E> & { id: string; code: string; name: string; depth: number; kind: ScheduleKind };
type ObraCost<P, E> = { lines: CostLine<P, E>[]; none: CostNumbers & CostItems<P, E>; total: CostNumbers };
```

- [ ] **Passo 1: os casos do `check:obras` (vão falhar)**

No cabeçalho, a frase "Of the obra's cost (etapa 4): … and what a save does with the activity of a purchase or an
entry." passa a terminar assim:

```ts
 * … and what a save does with the activity of a purchase or an entry. And the cost itself: the purchases that
 * commit, each real once (before and after posting), "Sem atividade" (an id that is not of the schedule included), the
 * groups, the cents, the balance and the % used.
```

Nos imports, `PURCHASE_COMMITTED_STATUSES` e `type PurchaseStatusKey` entram no import de
`../src/lib/supplies/purchase-status`, e um import novo logo depois dele:

```ts
import {
  costNumbers,
  obraCost,
  toCents,
  type CostNumbers,
  type CostScheduleRow,
  type ObraCost,
} from "../src/lib/obras/cost";
```

Os 5 casos, logo antes de `async function checkAsync`:

```ts
// Written here, never imported from the code under test (the mutations change it).
const COMMITTED = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
const COST_ROWS: CostScheduleRow[] = [
  { id: "g", code: "1", name: "Estrutura", depth: 1, kind: "group", budget: 1500 },
  { id: "t11", code: "1.1", name: "Fundação", depth: 2, kind: "activity", budget: 1000 },
  { id: "t12", code: "1.2", name: "Pilares", depth: 2, kind: "activity", budget: 500 },
  { id: "t2", code: "2", name: "Alvenaria", depth: 1, kind: "activity", budget: 2000 },
  { id: "u3", code: "3", name: "Sem datas", depth: 1, kind: "undated", budget: null },
];
type TP = { id: string; status: PurchaseStatusKey; financeEntryId: string | null; activityId: string | null; total: number };
type TE = { id: string; type: "INCOME" | "EXPENSE"; status: "PENDING" | "SETTLED"; activityId: string | null; amount: number };
const buy = (id: string, status: PurchaseStatusKey, activityId: string | null, total: number, financeEntryId: string | null = null): TP =>
  ({ id, status, financeEntryId, activityId, total });
const pay = (id: string, status: "PENDING" | "SETTLED", activityId: string | null, amount: number, type: "INCOME" | "EXPENSE" = "EXPENSE"): TE =>
  ({ id, type, status, activityId, amount });
/** [planned, committed, spent, balance, usedPercent] in cents, by line id, "none" and "total". */
const nums = (n: CostNumbers) => [n.planned, n.committed, n.spent, n.balance, n.usedPercent];
const costTable = (c: ObraCost<TP, TE>): Record<string, (number | null)[]> =>
  Object.fromEntries([...c.lines.map((l) => [l.id, nums(l)]), ["none", nums(c.none)], ["total", nums(c.total)]]);
const ZERO = [0, 0, 0, 0, null];

check('cost: each line in cents; a group sums every item below it; an undated item takes values; the total closes with "Sem atividade"; the items keep their order', () => {
  const c = obraCost(
    COST_ROWS,
    [buy("p1", "APPROVED", "t11", 200), buy("p2", "RECEIVED", "t11", 100), buy("p3", "ORDERED", "t12", 250), buy("p4", "PARTIAL", "t12", 200)],
    [pay("e1", "SETTLED", "t11", 100), pay("e3", "PENDING", "t11", 200), pay("e4", "SETTLED", "t2", 2500), pay("e5", "SETTLED", "u3", 80)],
  );
  assert.deepEqual(costTable(c), {
    g: [150000, 95000, 10000, 45000, 70],
    t11: [100000, 50000, 10000, 40000, 60],
    t12: [50000, 45000, 0, 5000, 90],
    t2: [200000, 0, 250000, -50000, 125],
    u3: [0, 0, 8000, -8000, null],
    none: ZERO,
    total: [350000, 95000, 268000, -13000, 104],
  });
  assert.deepEqual(c.lines.map((l) => l.id), ["g", "t11", "t12", "t2", "u3"]);
  assert.deepEqual([c.lines[1].purchases.map((p) => p.id), c.lines[1].expenses.map((e) => e.id)], [["p1", "p2"], ["e1", "e3"]]);
  assert.deepEqual([c.lines[0].purchases, c.lines[0].expenses], [[], []]); // a group lists nothing of its own
});

check("cost: purchases commit from approved on, received included (never draft, pending or canceled); a posted purchase leaves and its expense counts, once; income never counts", () => {
  assert.deepEqual(sorted([...PURCHASE_COMMITTED_STATUSES]), sorted(COMMITTED));
  const out = obraCost(
    COST_ROWS,
    [
      buy("d", "DRAFT", "t11", 9999),
      buy("m", "PENDING_MANAGER", "t11", 8888),
      buy("x", "PENDING_DIRECTOR", "t11", 7),
      buy("c", "CANCELED", "t2", 7777),
      buy("posted", "APPROVED", "t11", 400, "e9"),
    ],
    [pay("i1", "SETTLED", "t11", 5000, "INCOME"), pay("i2", "PENDING", "t11", 1, "INCOME")],
  );
  assert.deepEqual(costTable(out).total, [350000, 0, 0, 350000, 0]);
  assert.ok(out.lines.every((l) => l.purchases.length === 0 && l.expenses.length === 0));
  // The same purchase before posting, posted (its expense to pay) and paid: 400 once, on the same activity.
  const before = obraCost(COST_ROWS, [buy("p", "APPROVED", "t11", 400)], []);
  const posted = obraCost(COST_ROWS, [buy("p", "APPROVED", "t11", 400, "e9")], [pay("e9", "PENDING", "t11", 400)]);
  const paid = obraCost(COST_ROWS, [buy("p", "APPROVED", "t11", 400, "e9")], [pay("e9", "SETTLED", "t11", 400)]);
  assert.deepEqual(costTable(before).t11, [100000, 40000, 0, 60000, 40]);
  assert.deepEqual(costTable(posted).t11, [100000, 40000, 0, 60000, 40]);
  assert.deepEqual(costTable(paid).t11, [100000, 0, 40000, 60000, 40]);
  assert.deepEqual([posted.lines[1].purchases, posted.lines[1].expenses.map((e) => e.id)], [[], ["e9"]]);
});

check('cost: "Sem atividade" takes what has no activity, an id that is not of this schedule and a group\'s id; the total is the lines plus it', () => {
  const c = obraCost(
    COST_ROWS,
    [buy("n1", "APPROVED", null, 100), buy("n2", "APPROVED", "g", 50)],
    [pay("n3", "PENDING", null, 30.3), pay("n4", "SETTLED", "gone", 20)],
  );
  assert.deepEqual(costTable(c).none, [0, 18030, 2000, -20030, null]);
  assert.deepEqual(costTable(c).total, [350000, 18030, 2000, 329970, 6]);
  assert.deepEqual([c.none.purchases.map((p) => p.id), c.none.expenses.map((e) => e.id)], [["n1", "n2"], ["n3", "n4"]]);
  assert.ok(c.lines.every((l) => l.committed === 0 && l.spent === 0));
  // Without a schedule: only "Sem atividade" and the total.
  const bare = obraCost([], [buy("n1", "APPROVED", "t11", 100)], [pay("n4", "SETTLED", null, 20)]);
  assert.deepEqual([bare.lines, costTable(bare).total], [[], [0, 10000, 2000, -12000, null]]);
});

check("cost: each amount becomes cents once, as it comes in, and only integers are summed (0.29, 1.13 and 4.35 times 100 are 28.999…, 112.999… and 434.999… in floats)", () => {
  assert.deepEqual([toCents(0.29), toCents(1.13), toCents(4.35), toCents(2500)], [29, 113, 435, 250000]);
  const c = obraCost(
    COST_ROWS,
    [buy("p", "APPROVED", "t12", 1.13)],
    [pay("a", "SETTLED", "t11", 0.29), pay("b", "SETTLED", "t11", 4.35), pay("c", "PENDING", "t11", 0.1), pay("d", "PENDING", "t11", 0.2)],
  );
  assert.deepEqual(costTable(c).t11.slice(0, 3), [100000, 30, 464]);
  assert.deepEqual(costTable(c).t12.slice(0, 3), [50000, 113, 0]);
  assert.ok(Object.values(costTable(c)).flat().every((v) => v === null || Number.isInteger(v)));
});

check('cost: the balance goes negative past the planned value; % used is whole, above 100 when it overruns, and "—" (null) without a planned value, never Infinity', () => {
  assert.deepEqual(costNumbers(200000, 0, 250000), { planned: 200000, committed: 0, spent: 250000, balance: -50000, usedPercent: 125 });
  assert.deepEqual(costNumbers(0, 100, 0), { planned: 0, committed: 100, spent: 0, balance: -100, usedPercent: null });
  assert.equal(costNumbers(0, 0, 0).usedPercent, null);
  assert.equal(costNumbers(300, 100, 0).usedPercent, 33);
  assert.equal(costNumbers(300, 100, 100).usedPercent, 67);
  assert.equal(costNumbers(100000, 0, 0).usedPercent, 0);
  assert.equal(costNumbers(200, 1, 0).usedPercent, 1); // 0.5 rounds half up
});
```

As contas dos casos, para conferir à mão: T11 comprometido = P1 200 + P2 100 + E3 200 = 500; G = T11 + T12 (previsto
1500, comprometido 950, gasto 100, usado 1050 ÷ 1500 = 70%); total usado = 950 + 2680 = 3630 ÷ 3500 = 103,7% → 104.

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm run check:obras`
Esperado: falha de import (`../src/lib/obras/cost` não existe; `PURCHASE_COMMITTED_STATUSES` não é exportada).

- [ ] **Passo 3: `PURCHASE_COMMITTED_STATUSES`**

No fim de `src/lib/supplies/purchase-status.ts`:

```ts
/**
 * Committing the obra's money (etapa 4 §2): approved onward, received included, while not posted to Finance (once
 * posted, its expense counts instead). A draft, a pending or a canceled purchase never counts: it was not decided.
 * The same list as posting and prices, kept apart on purpose (each rule may change alone).
 */
export const PURCHASE_COMMITTED_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
```

- [ ] **Passo 4: `src/lib/obras/cost.ts`**

```ts
/**
 * The obra's cost (etapa 4 §2), pure (no server-only): check:obras, the query and the Custos tab use it.
 * - Planned: an item's budget (none, 0); a group, the sum of the items below it; "Sem atividade", 0.
 * - Committed: purchases in PURCHASE_COMMITTED_STATUSES not posted to Finance (financeEntryId null), by their total,
 *   plus the obra's expenses to pay (PENDING).
 * - Spent: the obra's expenses paid (SETTLED).
 * Each real counts once: a posted purchase leaves the sum and its expense takes its place. A value without an
 * activity, or whose id is not an item without children of this schedule (deleted elsewhere, of another obra, or
 * turned into a group), goes to "Sem atividade"; the total is the items plus "Sem atividade". Income never counts
 * (etapa 5). The query already reads only what counts; the rules are applied here again, so they are tested here.
 * Every amount becomes cents once, as it comes in, and only integers are summed.
 */
import { PURCHASE_COMMITTED_STATUSES, type PurchaseStatusKey } from "@/lib/supplies/purchase-status";
import type { ScheduleKind } from "@/lib/obras/schedule";

/** What the cost needs of a schedule line (a ScheduleRow fits), in display order: a group's items follow it. */
export type CostScheduleRow = {
  id: string;
  code: string;
  name: string;
  depth: number;
  kind: ScheduleKind;
  budget: number | null;
};
export type CostPurchase = {
  status: PurchaseStatusKey;
  financeEntryId: string | null;
  activityId: string | null;
  total: number;
};
export type CostExpense = {
  type: "INCOME" | "EXPENSE";
  status: "PENDING" | "SETTLED";
  activityId: string | null;
  amount: number;
};
/** In cents. usedPercent: (committed + spent) ÷ planned as a whole %, null without a planned value. */
export type CostNumbers = {
  planned: number;
  committed: number;
  spent: number;
  balance: number;
  usedPercent: number | null;
};
export type CostItems<P, E> = { purchases: P[]; expenses: E[] };
export type CostLine<P, E> = CostNumbers &
  CostItems<P, E> & { id: string; code: string; name: string; depth: number; kind: ScheduleKind };
export type ObraCost<P, E> = { lines: CostLine<P, E>[]; none: CostNumbers & CostItems<P, E>; total: CostNumbers };

/** Reais to cents, rounded once: 0.29 * 100 is 28.999… in floats. */
export const toCents = (reais: number): number => Math.round(reais * 100);

export function costNumbers(planned: number, committed: number, spent: number): CostNumbers {
  const used = committed + spent;
  return {
    planned,
    committed,
    spent,
    balance: planned - used,
    usedPercent: planned > 0 ? Math.round((used * 100) / planned) : null,
  };
}

type Bucket<P, E> = { committed: number; spent: number } & CostItems<P, E>;
const bucket = <P, E>(): Bucket<P, E> => ({ committed: 0, spent: 0, purchases: [], expenses: [] });

export function obraCost<P extends CostPurchase, E extends CostExpense>(
  rows: readonly CostScheduleRow[],
  purchases: readonly P[],
  expenses: readonly E[],
): ObraCost<P, E> {
  // An item without children takes values (an activity, and an undated one: spec §3); a group only sums.
  const own = new Map(rows.filter((r) => r.kind !== "group").map((r) => [r.id, bucket<P, E>()]));
  const none = bucket<P, E>();
  const of = (activityId: string | null) => (activityId === null ? undefined : own.get(activityId)) ?? none;

  for (const p of purchases) {
    if (!PURCHASE_COMMITTED_STATUSES.includes(p.status) || p.financeEntryId !== null) continue;
    const b = of(p.activityId);
    b.committed += toCents(p.total);
    b.purchases.push(p);
  }
  for (const e of expenses) {
    if (e.type !== "EXPENSE") continue;
    const b = of(e.activityId);
    if (e.status === "SETTLED") b.spent += toCents(e.amount);
    else b.committed += toCents(e.amount);
    b.expenses.push(e);
  }

  const planned = (r: CostScheduleRow) => toCents(r.budget ?? 0);
  const lines = rows.map((r, i): CostLine<P, E> => {
    const head = { id: r.id, code: r.code, name: r.name, depth: r.depth, kind: r.kind };
    const b = own.get(r.id);
    if (b) return { ...head, ...costNumbers(planned(r), b.committed, b.spent), purchases: b.purchases, expenses: b.expenses };
    // A group: the items without children below it (the rows after it, until one at its depth or above).
    let p = 0;
    let c = 0;
    let s = 0;
    for (let j = i + 1; j < rows.length && rows[j].depth > r.depth; j++) {
      const k = own.get(rows[j].id);
      if (!k) continue;
      p += planned(rows[j]);
      c += k.committed;
      s += k.spent;
    }
    return { ...head, ...costNumbers(p, c, s), purchases: [], expenses: [] };
  });

  let p = 0;
  let c = none.committed;
  let s = none.spent;
  for (const r of rows) {
    const k = own.get(r.id);
    if (!k) continue;
    p += planned(r);
    c += k.committed;
    s += k.spent;
  }
  return {
    lines,
    none: { ...costNumbers(0, none.committed, none.spent), purchases: none.purchases, expenses: none.expenses },
    total: costNumbers(p, c, s),
  };
}
```

- [ ] **Passo 5: rodar e ver passar**

Run: `npm run check:obras`
Esperado: `100 verificações do módulo Obras passaram.`

- [ ] **Passo 6: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

```bash
git add src/lib/supplies/purchase-status.ts src/lib/obras/cost.ts scripts/check-obras.ts
git commit -F $S/commit-6b-contas.txt
```

Mensagem: `[Obras] - Calcula o custo da obra por atividade`, com o corpo (o que entra em cada coluna, os centavos, os
5 casos novos do `check:obras`) e a linha de co-autoria.

---

### Task 2: A consulta, a aba Custos e o card do Geral

**Arquivos:**
- Criar: `src/lib/queries/obra-cost.ts`
- Criar: `src/components/obras/obra-costs.tsx`
- Alterar: `src/app/[locale]/app/obras/[id]/page.tsx` (imports; `TABS`, linha 40; o filtro das abas, linha 63; as
  leituras depois de `plan`, linha 86; a grade do Geral, linhas 186–219; o ramo da aba, depois do `planejamento`,
  linha 263)
- Alterar: `src/messages/pt.json`, `src/messages/en.json`

**Interfaces:**
- Consome: `obraCost`, `CostNumbers`, `CostItems`, `ObraCost` (Task 1); `PURCHASE_COMMITTED_STATUSES` (Task 1);
  `readActivityRecords` (`src/lib/queries/obra-activities.ts`); `buildSchedule` (`src/lib/obras/schedule.ts`);
  `statusBadgeCls` (`src/components/supplies/purchase-status`).
- Produz:
  - `obraCostView(organizationId: string, obraId: string): Promise<ObraCostView>`;
  - `obraCostTotal(organizationId: string, obraId: string): Promise<CostNumbers>`;
  - `<ObraCosts cost={ObraCostView} canOpenPurchases={boolean} />`;
  - os tipos `CostPurchaseRow`, `CostExpenseRow`, `ObraCostView = ObraCost<CostPurchaseRow, CostExpenseRow> & { hasSchedule: boolean }`.

- [ ] **Passo 1: a consulta (`src/lib/queries/obra-cost.ts`)**

```ts
import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { brasiliaDay } from "@/lib/obras/dates";
import { buildSchedule } from "@/lib/obras/schedule";
import { obraCost, type CostNumbers, type ObraCost } from "@/lib/obras/cost";
import { PURCHASE_COMMITTED_STATUSES, type PurchaseStatusKey } from "@/lib/supplies/purchase-status";
import { readActivityRecords } from "@/lib/queries/obra-activities";

export type CostPurchaseRow = {
  id: string;
  code: string | null;
  status: PurchaseStatusKey;
  financeEntryId: string | null;
  activityId: string | null;
  total: number;
  supplierName: string | null;
};
export type CostExpenseRow = {
  id: string;
  type: "INCOME" | "EXPENSE";
  status: "PENDING" | "SETTLED";
  activityId: string | null;
  amount: number;
  description: string;
  dueDate: Date;
};
export type ObraCostView = ObraCost<CostPurchaseRow, CostExpenseRow> & { hasSchedule: boolean };

/**
 * What the obra's cost is computed from (etapa 4 §2), each model read on its own by tenantDb (no nested to-one
 * select, guide 03): the schedule, the obra's purchases that commit and are not posted yet (newest first), and its
 * expenses (latest due first). No `take` on the money: a cut would give a wrong total in silence.
 */
async function readCostInputs(organizationId: string, obraId: string) {
  const db = tenantDb(organizationId);
  const [records, purchases, expenses] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    db.purchaseOrder.findMany({
      where: { obraId, status: { in: PURCHASE_COMMITTED_STATUSES }, financeEntryId: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, code: true, status: true, financeEntryId: true, activityId: true, total: true, supplierId: true },
    }),
    db.financeEntry.findMany({
      where: { obraId, type: "EXPENSE" },
      orderBy: [{ dueDate: "desc" }, { id: "desc" }],
      select: { id: true, type: true, status: true, activityId: true, amount: true, description: true, dueDate: true },
    }),
  ]);
  return {
    db,
    rows: buildSchedule(records, brasiliaDay()),
    purchases: purchases.map((p) => ({ ...p, total: Number(p.total) })),
    expenses: expenses.map((e) => ({ ...e, amount: Number(e.amount) })),
  };
}

/** The Geral's "Custo" card (spec §3): the obra's totals. Only for whoever has the finance screen (the page decides). */
export async function obraCostTotal(organizationId: string, obraId: string): Promise<CostNumbers> {
  const { rows, purchases, expenses } = await readCostInputs(organizationId, obraId);
  return obraCost(rows, purchases, expenses).total;
}

/**
 * The Custos tab (spec §3): every line with what makes it up. The supplier's name is read apart, by `id in`. Only
 * for whoever has the finance screen (the page decides): it shows the code, the supplier, the status and the total of
 * the purchases not posted yet, never their lines nor unit prices (spec §4).
 */
export async function obraCostView(organizationId: string, obraId: string): Promise<ObraCostView> {
  const { db, rows, purchases, expenses } = await readCostInputs(organizationId, obraId);
  const supplierIds = [...new Set(purchases.map((p) => p.supplierId).filter((v): v is string => v !== null))];
  const suppliers = supplierIds.length
    ? await db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  const withNames: CostPurchaseRow[] = purchases.map(({ supplierId, ...p }) => ({
    ...p,
    supplierName: supplierId ? (names.get(supplierId) ?? null) : null,
  }));
  return { ...obraCost(rows, withNames, expenses), hasSchedule: rows.length > 0 };
}
```

- [ ] **Passo 2: a aba (`src/components/obras/obra-costs.tsx`)**

```tsx
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { statusBadgeCls } from "@/components/supplies/purchase-status";
import type { CostItems, CostNumbers } from "@/lib/obras/cost";
import type { CostExpenseRow, CostPurchaseRow, ObraCostView } from "@/lib/queries/obra-cost";

/** At most this many expenses and purchases listed under a line; its numbers always count every one. */
const LIST_MAX = 100;
const GRID = "grid grid-cols-[minmax(13rem,1fr)_repeat(5,7.5rem)] items-center gap-x-3";
const OVER = "font-semibold text-red-600 dark:text-red-400";
const brl = (cents: number) => formatBRL(cents / 100);
type Items = CostItems<CostPurchaseRow, CostExpenseRow>;

/**
 * The Custos tab of the obra (etapa 4 §3): the schedule's tree with planned, committed, spent, balance and % used,
 * then "Sem atividade" and the total. A line with expenses or purchases opens (a native <details>, no client code) on
 * what makes it up: each expense links to its entry; a purchase links only with the supplies screen
 * (`canOpenPurchases`). Rendered only for whoever has the finance screen: without it the page does not even read the
 * cost. Amounts arrive in cents; the data-* attributes are for the e2e.
 */
export async function ObraCosts({ cost, canOpenPurchases }: { cost: ObraCostView; canOpenPurchases: boolean }) {
  const t = await getTranslations("obras.costs");
  const tp = await getTranslations("supplies.purchases");
  const tf = await getTranslations("finance.status");

  const cells = (n: CostNumbers) =>
    (
      [
        [t("planned"), brl(n.planned)],
        [t("committed"), brl(n.committed)],
        [t("spent"), brl(n.spent)],
        [t("balance"), brl(n.balance), n.balance < 0 ? OVER : ""],
        [t("used"), n.usedPercent === null ? "—" : `${n.usedPercent}%`, (n.usedPercent ?? 0) > 100 ? OVER : ""],
      ] as [string, string, string?][]
    ).map(([label, value, cls]) => (
      <span key={label} className={cn("text-right tabular-nums", cls)}>
        <span className="sr-only">{label}: </span>
        {value}
      </span>
    ));

  const items = ({ expenses, purchases }: Items) => (
    <div className="flex flex-col gap-3 px-3 pb-3 pl-9">
      {expenses.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">{t("expenses")}</p>
          <ul className="flex flex-col">
            {expenses.slice(0, LIST_MAX).map((e) => (
              <li key={e.id}>
                <Link
                  href={`/app/finance/entries/${e.id}`}
                  data-cost-expense={e.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm hover:bg-muted/40 max-md:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate">{e.description}</span>
                  <span className="text-xs text-muted-foreground">{t("due", { day: formatDay(e.dueDate) })}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-medium",
                      e.status === "SETTLED" ? "bg-green-500/10 text-green-600" : "bg-amber-500/10 text-amber-600",
                    )}
                  >
                    {tf(`${e.status}.EXPENSE`)}
                  </span>
                  <span className="font-semibold tabular-nums">{formatBRL(e.amount)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {expenses.length > LIST_MAX ? (
            <p className="text-xs text-muted-foreground">{t("more", { n: expenses.length - LIST_MAX })}</p>
          ) : null}
        </div>
      ) : null}
      {purchases.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">{t("purchases")}</p>
          <ul className="flex flex-col">
            {purchases.slice(0, LIST_MAX).map((p) => {
              const body = (
                <>
                  <span className="font-medium">{p.code ? `OC ${p.code}` : tp("noCode")}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {p.supplierName ?? tp("noSupplier")}
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", statusBadgeCls[p.status])}>
                    {tp(`status.${p.status}`)}
                  </span>
                  <span className="font-semibold tabular-nums">{formatBRL(p.total)}</span>
                </>
              );
              const cls = "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm";
              return (
                <li key={p.id}>
                  {canOpenPurchases ? (
                    <Link
                      href={`/app/supplies/purchases/${p.id}`}
                      data-cost-purchase={p.id}
                      className={cn(cls, "hover:bg-muted/40 max-md:min-h-11")}
                    >
                      {body}
                    </Link>
                  ) : (
                    <div data-cost-purchase={p.id} className={cls}>
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {purchases.length > LIST_MAX ? (
            <p className="text-xs text-muted-foreground">{t("more", { n: purchases.length - LIST_MAX })}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  const line = (key: string, n: CostNumbers, name: ReactNode, opts: { depth?: number; strong?: boolean; items?: Items }) => {
    const list = opts.items && opts.items.expenses.length + opts.items.purchases.length > 0 ? opts.items : null;
    const opens = list !== null;
    const head = (
      <>
        <span
          className="flex min-w-0 items-center gap-1.5"
          style={{ paddingLeft: `${((opts.depth ?? 1) - 1) * 1.25}rem` }}
        >
          {opens ? (
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
          ) : (
            <span aria-hidden className="size-4 shrink-0" />
          )}
          {name}
        </span>
        {cells(n)}
      </>
    );
    return (
      <li
        key={key}
        data-cost-line={key}
        data-planned={n.planned}
        data-committed={n.committed}
        data-spent={n.spent}
        data-balance={n.balance}
        data-used={n.usedPercent ?? ""}
        className={cn("border-b border-border last:border-b-0", opts.strong && "font-semibold")}
      >
        {list ? (
          <details className="group">
            <summary
              className={cn(GRID, "cursor-pointer list-none px-3 py-2 text-sm hover:bg-muted/40 [&::-webkit-details-marker]:hidden")}
            >
              {head}
            </summary>
            {items(list)}
          </details>
        ) : (
          <div className={cn(GRID, "px-3 py-2 text-sm")}>{head}</div>
        )}
      </li>
    );
  };

  return (
    <section className="flex flex-col gap-3" data-section="costs">
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      {cost.hasSchedule ? null : (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground" data-cost-no-schedule>
          {t("noSchedule")}
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <div className="min-w-[52rem]">
          <div aria-hidden className={cn(GRID, "border-b border-border px-3 py-2 text-xs text-muted-foreground")}>
            <span className="pl-6">{t("activity")}</span>
            {[t("planned"), t("committed"), t("spent"), t("balance"), t("used")].map((h) => (
              <span key={h} className="text-right">
                {h}
              </span>
            ))}
          </div>
          <ul aria-label={t("label")}>
            {cost.lines.map((l) =>
              line(
                l.id,
                l,
                <>
                  <span className="tabular-nums text-muted-foreground">{l.code}</span>
                  <span className="truncate">{l.name}</span>
                </>,
                { depth: l.depth, strong: l.kind === "group", items: l.kind === "group" ? undefined : l },
              ),
            )}
            {line("none", cost.none, <span>{t("none")}</span>, { items: cost.none })}
            {line("total", cost.total, <span>{t("total")}</span>, { strong: true })}
          </ul>
        </div>
      </div>
    </section>
  );
}
```

- [ ] **Passo 3: a página (`src/app/[locale]/app/obras/[id]/page.tsx`)**

Imports novos, junto dos outros:

```tsx
import { obraCostTotal, obraCostView } from "@/lib/queries/obra-cost";
import { ObraCosts } from "@/components/obras/obra-costs";
```

`TABS` (linha 40) ganha `"custos"` depois de `"planejamento"`:

```tsx
const TABS = ["geral", "planejamento", "custos", "rdo", "ocorrencias", "compras", "tarefas", "documentos", "linha"] as const;
```

O filtro das abas (linha 63):

```tsx
  // The Custos tab only with the finance screen (etapa 4 §4), even for OWNER/ADMIN: the spent lives in Finance.
  const tabs = TABS.filter(
    (k) => (k !== "tarefas" || canTasks) && (k !== "compras" || hasSupplies) && (k !== "custos" || canFinance),
  );
```

Depois da linha `const plan = …` (linha 86):

```tsx
  // The obra's cost (etapa 4 §3/§4) only with the finance screen: without it the query does not even run.
  const cost = tab === "custos" && canFinance ? await obraCostView(ctx.organizationId, id) : null;
  const costTotal = tab === "geral" && canFinance ? await obraCostTotal(ctx.organizationId, id) : null;
```

A grade do Geral (linhas 186–219): a condição ganha `costTotal ||` na frente, e o card entra como o primeiro filho
da grade, antes do `map` das tuplas:

```tsx
          {costTotal || links?.finance || links?.purchases || links?.openTasks != null || openRequests != null ? (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                {costTotal ? (
                  <Link
                    href={`/app/obras/${obra.id}?tab=custos`}
                    data-card="cost"
                    className="flex flex-col rounded-xl border border-border bg-card p-4 hover:bg-muted/40"
                  >
                    <span className="text-xs text-muted-foreground">{t("general.cost")}</span>
                    <span className="text-xl font-semibold tabular-nums">
                      {formatBRL((costTotal.committed + costTotal.spent) / 100)}
                    </span>
                    {costTotal.usedPercent !== null ? (
                      <span
                        className={cn(
                          "text-xs tabular-nums",
                          costTotal.usedPercent > 100
                            ? "font-semibold text-red-600 dark:text-red-400"
                            : "text-muted-foreground",
                        )}
                      >
                        {t("general.costOf", {
                          planned: formatBRL(costTotal.planned / 100),
                          percent: costTotal.usedPercent,
                        })}
                      </span>
                    ) : null}
                  </Link>
                ) : null}
                {(
                  [
                    ...(links?.finance
```

(o resto da grade fica como está.)

O ramo da aba, logo depois do `tab === "planejamento" ? (…)`:

```tsx
      ) : tab === "custos" ? (
        cost ? <ObraCosts cost={cost} canOpenPurchases={canSupplies} /> : null
      ) : tab === "rdo" ? (
```

- [ ] **Passo 4: o i18n**

18 chaves novas, nas duas línguas. `obras.tabs.custos` entra depois de `planejamento`; `obras.general.cost` e
`obras.general.costOf` no fim de `obras.general` (depois de `requestsOpen`); o bloco `obras.costs` logo depois de
`obras.general`.

| Chave | pt | en |
|---|---|---|
| `obras.tabs.custos` | Custos | Costs |
| `obras.general.cost` | Custo | Cost |
| `obras.general.costOf` | de {planned} previstos ({percent}%) | of {planned} planned ({percent}%) |
| `obras.costs.label` | Custo por atividade | Cost by activity |
| `obras.costs.hint` | Comprometido: compras aprovadas ainda não lançadas no Financeiro e despesas a pagar. Gasto: despesas pagas. Abra uma linha para ver o que a compõe. | Committed: approved purchases not yet posted to Finance, plus expenses to pay. Spent: expenses paid. Open a line to see what makes it up. |
| `obras.costs.noSchedule` | Esta obra ainda não tem cronograma. O previsto vem do valor orçado de cada atividade, na aba Planejamento. | This site has no schedule yet. The planned amount comes from each activity's budget, on the Planning tab. |
| `obras.costs.activity` | Atividade | Activity |
| `obras.costs.planned` | Previsto | Planned |
| `obras.costs.committed` | Comprometido | Committed |
| `obras.costs.spent` | Gasto | Spent |
| `obras.costs.balance` | Saldo | Balance |
| `obras.costs.used` | % usado | % used |
| `obras.costs.none` | Sem atividade | No activity |
| `obras.costs.total` | Total da obra | Site total |
| `obras.costs.expenses` | Despesas | Expenses |
| `obras.costs.purchases` | Compras ainda não lançadas | Purchases not yet posted |
| `obras.costs.due` | Vence {day} | Due {day} |
| `obras.costs.more` | E mais {n}. | And {n} more. |

A situação da despesa reaproveita `finance.status.PENDING.EXPENSE` ("A pagar") e `finance.status.SETTLED.EXPENSE`
("Pago"), e a da compra, `supplies.purchases.status.*`, `noCode` e `noSupplier`.

Inserção por um script no scratchpad (`$S/i18n-6b.js`), que lê cada arquivo, insere as chaves nos lugares acima com
uma função `insertAfter(obj, depoisDe, entradas)` (para com erro se a chave de referência não existir ou se a nova já
existir), grava com `JSON.stringify(j, null, 2)` e devolve o fim de linha e a quebra final do arquivo original. Depois:
`git diff --stat src/messages` só com linhas novas (18 + 18 e as linhas de abertura e fechamento do bloco `costs`) e a
contagem das duas línguas em 4353.

- [ ] **Passo 5: olhar a página no servidor local**

Com o `npm run dev` no ar e um usuário de teste do banco local: `?tab=custos` de uma obra com cronograma abre com as
linhas, o `<details>` abre e fecha, e o Geral mostra o card. Sem navegador de automação (só com a autorização do
Eduardo), a conferência é pelo HTML, no e2e da Task 3.

- [ ] **Passo 6: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde; o `check:isolation` não muda (as leituras são pelo `tenantDb`).

```bash
git add src/lib/queries/obra-cost.ts src/components/obras/obra-costs.tsx "src/app/[locale]/app/obras/[id]/page.tsx" src/messages/pt.json src/messages/en.json
git commit -F $S/commit-6b-aba.txt
```

Mensagem: `[Obras] - Mostra a aba Custos e o card Custo da obra`, com o corpo (a consulta, a aba, o card, quem vê, as
18 chaves) e a linha de co-autoria.

---

### Task 3: Ponta a ponta, mutações, documentação e PR

**Arquivos:**
- Criar (scratchpad, fora do repositório): `obras-6b-e2e.ts`, `mut-6b.js`, `mut-6b.sh`, `pr-6b-body.md`
- Alterar:
  - `docs/guia/03-multi-tenancy.md` (um item novo depois do item da atividade da compra e do lançamento);
  - `docs/guia/04-modulos-e-permissoes.md` (um item na lista "na ficha da obra…" e um parágrafo novo depois do
    parágrafo "A compra no Financeiro");
  - `docs/guia/06-antes-de-commitar.md` (o parágrafo do `check:obras`);
  - `README.md` (§7, item novo depois do do 6a; a linha de `obras` na tabela de módulos);
  - `src/config/modules.ts` (o `tagline`, o `overview` e um item em `features` de Obras);
  - `CLAUDE.md` (4335 → 4353);
  - este plano (o resultado da execução, no fim desta Task).

- [ ] **Passo 1: o ponta a ponta**

`obras-6b-e2e.ts`, na mesma estrutura do `obras-6a-e2e.ts`:
- modos `criar` / `testar` / `limpar`, com os ids num `<scratchpad>/obras-6b-ids.json`;
- grava só no Postgres local: para logo no começo se `DATABASE_URL` ou `DIRECT_URL` não for `localhost:5433`;
- páginas lidas com cookie de `sealSession`; as actions chamadas pelo id do `server-reference-manifest.json`,
  postadas na página cujo bundle tem a action: `postPurchaseToFinance` em `/app/supplies/purchases/<id>` e
  `settleEntry` em `/app/finance/entries`;
- as linhas lidas do HTML pelo `<li … data-cost-line="…">` e os seus `data-planned`, `data-committed`, `data-spent`,
  `data-balance` e `data-used`; o NBSP do `formatBRL` normalizado antes de comparar texto;
- os valores esperados escritos no próprio teste, nunca importados do código testado;
- os casos rodam em ordem (o 9 muda os números e vem por último).

Dados no Postgres local (todos sintéticos; compras com uma linha, fornecedor S1 e almoxarifado W1):
- **Empresa A** com `obras`, `supplies` e `finance`. Pessoas: dono (OWNER), of (MEMBER com `["obras", "finance"]`) e
  ob (MEMBER com `["obras"]`).
- **Obra A1**, cronograma: `1` grupo G com `1.1` T11 (R$ 1.000,00) e `1.2` T12 (R$ 500,00), com datas; `2` T2
  (R$ 2.000,00), com datas; `3` U3, sem datas e sem valor.
- **Compras da A1:** P1 `APPROVED` T11 200,00; P2 `RECEIVED` T11 100,00; P3 `ORDERED` T12 250,00; P4 `PARTIAL` T12
  200,00; P5 `DRAFT` T11 9.999,00; P6 `PENDING_MANAGER` T11 8.888,00; P7 `CANCELED` T2 7.777,00; P8 `APPROVED` T11
  200,00 lançada (a despesa E3); P9 `APPROVED` com a atividade **G** (um grupo) 100,00.
- **Despesas da A1:** E1 `SETTLED` T11 100,00; E2 **receita** `SETTLED` T11 5.000,00; E3 `PENDING` T11 200,00 (da
  P8); E4 `SETTLED` T2 2.500,00; E5 `SETTLED` U3 80,00; E7 `PENDING` sem atividade 30,30; E8 `PENDING` com uma
  atividade que não existe 20,00.
- **Da A, fora da A1:** obra A2 sem cronograma, com P10 (`APPROVED`, sem atividade, 70,00) e E6 (`SETTLED`, atividade
  **T11**, 60,00); EN (`SETTLED`, sem obra, atividade T11, 55,00); FA (`SETTLED`, obra **B1**, atividade TB, 7,77).
- **Empresa B** com os três módulos: dono B; obra B1 com `1` TB (R$ 100,00, com datas); EB (`SETTLED`, B1, TB,
  10,00). Forjadas na B apontando a A1: FB1 (`SETTLED`, obra A1, atividade T11, 9,99) e PB1 (`APPROVED`, obra A1,
  atividade T11, 8,88).
- **Empresa C** com `obras` e `supplies` ativos e `finance` **DORMANT**: dono C; obra C1 com EC (`SETTLED`, C1,
  12,00).

Os números esperados da A1, em centavos:

| Linha | Previsto | Comprometido | Gasto | Saldo | % usado |
|---|---|---|---|---|---|
| G | 150000 | 95000 | 10000 | 45000 | 70 |
| T11 | 100000 | 50000 | 10000 | 40000 | 60 |
| T12 | 50000 | 45000 | 0 | 5000 | 90 |
| T2 | 200000 | 0 | 250000 | −50000 | 125 |
| U3 | 0 | 0 | 8000 | −8000 | — |
| Sem atividade | 0 | 15030 | 0 | −15030 | — |
| Total | 350000 | 110030 | 268000 | −28030 | 108 |

| # | Caso | Esperado |
|---|---|---|
| 1 | O dono abre a aba Custos da A1. | As 7 linhas da tabela, nessa ordem (G, T11, T12, T2, U3, `none`, `total`). |
| 2 | O que compõe cada linha (o mesmo HTML). | T11: E1 e E3 com link `/app/finance/entries/<id>`, P1 e P2 com link `/app/supplies/purchases/<id>` e o nome S1. T12: P3 e P4. T2: E4, sem a P7. U3: E5. `none`: P9, E7 e E8. Fora do HTML: P5, P6, P7, P8, P10, E2, E6, EN, FA, FB1 e PB1. |
| 3 | O dono abre o Geral da A1. | `data-card="cost"` com "R$ 3.780,30" e "de R$ 3.500,00 previstos (108%)"; o link `?tab=custos` no menu, logo depois do `?tab=planejamento`. |
| 4 | O of (sem `supplies`) abre a aba e o Geral da A1. | T11 e o total com os números da tabela; P1 com `data-cost-purchase` e sem link `/app/supplies/purchases/`; E1 com link; o card no Geral. |
| 5 | O ob (sem `finance`) abre `?tab=custos` e o Geral da A1. | Cai no Geral; nenhum `data-cost`, nenhum `data-card="cost"`, nenhum link `?tab=custos` e nenhum "3.780,30" no HTML. |
| 6 | O dono abre a aba e o Geral da A2 (sem cronograma). | `data-cost-no-schedule`; só as linhas `none` (0, 7000, 6000, −13000, —) e `total` (o mesmo); o card com "R$ 130,00" e sem "previstos". |
| 7 | O dono B abre a aba da B1 e a da A1. | B1: TB com 10000, 0, 1000, 9000, 10 (sem a FA da A). A1: 404 e nenhum `data-cost`. |
| 8 | O dono C (Financeiro desinstalado) abre `?tab=custos` e o Geral da C1. | Cai no Geral; nenhum `data-cost`, nenhum `data-card="cost"` e nenhum link `?tab=custos`, mesmo sendo OWNER. |
| 9 | Cada real uma vez, de ponta a ponta: o dono lança a P1 no Financeiro; depois paga a despesa nova. | Lançada: T11 continua 50000/10000, a P1 sai da lista e a despesa nova aparece na T11 (com `activityId` T11 no banco). Paga: T11 com 30000/30000; o total com 90030 e 288000 (saldo −28030 e 108%, os mesmos). |

Cada caso que falha aparece com ✗. No fim, "casos que caíram:" e "de 9 casos". O modo `limpar` apaga tudo o que o
`criar` e os casos gravaram (as despesas antes das compras, as atividades com o pai cortado antes) e as pessoas pelo
e-mail.

Run (com o servidor local no ar, `npm run dev`):

```bash
npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env $S/obras-6b-e2e.ts criar $S/obras-6b-ids.json
npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env $S/obras-6b-e2e.ts testar $S/obras-6b-ids.json
npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env $S/obras-6b-e2e.ts limpar $S/obras-6b-ids.json
```

Esperado: `9 de 9 casos`, e depois do `limpar` nenhuma empresa `ob6b-e2e-*` no banco local.

- [ ] **Passo 2: as mutações**

`mut-6b.js` aplica uma mutação (troca de texto conferida: exatamente uma ocorrência por troca), `mut-6b.sh` roda,
para cada uma, o `check:obras`, o `check:page-guards` e uma rodada inteira do e2e (`criar`, `testar`, `limpar`), e
volta o arquivo. No fim, o diff de `src` e `scripts` tem de ficar vazio.

| # | Mutação | Tem de cair em |
|---|---|---|
| 1 | `PURCHASE_COMMITTED_STATUSES` com `DRAFT` | check:obras; casos 1, 2 e 4 |
| 2 | `PURCHASE_COMMITTED_STATUSES` sem `RECEIVED` | check:obras; casos 1, 2 e 4 |
| 3 | `obraCost` sem o `\|\| p.financeEntryId !== null` | check:obras (a consulta já filtra: o e2e não cai) |
| 4 | `obraCost` sem o `if (e.type !== "EXPENSE") continue` | check:obras (idem) |
| 5 | o grupo recebe valores (o `own` sem o `filter` do grupo) | check:obras; casos 1 e 2 |
| 6 | a folha sem datas fora (`r.kind === "activity"` no `own`) | check:obras; casos 1 e 2 |
| 7 | `toCents` sem o `Math.round` | check:obras |
| 8 | `costNumbers` sem a guarda do previsto | check:obras; caso 1 |
| 9 | o grupo sem somar os itens abaixo (o laço do grupo tirado) | check:obras; caso 1 |
| 10 | o total sem "Sem atividade" (`c` e `s` começando em 0) | check:obras; casos 1, 3 e 6 |
| 11 | a despesa a pagar como gasto (`if (e.status === "SETTLED")` → `if (true)`) | check:obras; casos 1 e 9 |
| 12 | a aba sem o `canFinance` no filtro das abas | caso 5 |
| 13 | a aba com OWNER/ADMIN (`\|\| hasRole(ctx.role, "ADMIN")` no filtro) | caso 8 |
| 14 | o card sem o `canFinance` | casos 5 e 8 |
| 15 | o card só com o comprometido | casos 3 e 6 |
| 16 | o link da compra sem o `canOpenPurchases` | caso 4 |
| 17 | as despesas pelo Prisma cru (`prisma.financeEntry` no lugar de `db.financeEntry`) | casos 1 e 7 (o `check:isolation` pode cair antes) |
| 18 | as despesas sem o filtro de `obraId` | casos 1 e 6 |
| 19 | as compras sem o filtro de `obraId` | casos 1 e 6 |

Se uma cair só às vezes, rodar o caso dela 10 vezes seguidas, como no 5b.

- [ ] **Passo 3: a documentação**

**Guia 03**, um item novo logo depois do item "A atividade da compra e do lançamento…":

```markdown
- O custo da obra ([src/lib/queries/obra-cost.ts](../../src/lib/queries/obra-cost.ts)) lê o cronograma, as compras e
  as despesas da obra pelo `tenantDb`, cada modelo à parte (o fornecedor por `id in`), sem `take` no dinheiro. A conta
  é pura ([src/lib/obras/cost.ts](../../src/lib/obras/cost.ts)) e manda para "Sem atividade" o valor cujo
  `activityId` não é de um item sem filhos do cronograma desta obra: o id de outra obra, de outra empresa ou de um
  grupo nunca soma numa linha.
```

**Guia 04:**
- na lista "na ficha da obra, a aba **Tarefas** pede a tela `tasks`; …", um item novo logo depois dele:

```markdown
- na ficha da obra, a aba **Custos** e o card **Custo** do Geral pedem a tela `finance` (que exige o Financeiro
  instalado), mesmo para OWNER/ADMIN, como o pago da curva S: sem ela, a aba some e a página nem lê as contas
  (`obraCostView` e `obraCostTotal`, em [src/lib/queries/obra-cost.ts](../../src/lib/queries/obra-cost.ts)). Nas
  listas da aba, a compra tem link só com a tela `supplies`;
```

- um parágrafo novo depois do parágrafo "**A compra no Financeiro.** …":

```markdown
**O custo da obra** (etapa 4; aba **Custos**, depois de Planejamento, e o card **Custo** do Geral). As contas são
puras, em centavos ([src/lib/obras/cost.ts](../../src/lib/obras/cost.ts)):

- **previsto:** o valor orçado da atividade; o grupo soma os itens abaixo dele;
- **comprometido:** as compras da obra em `PURCHASE_COMMITTED_STATUSES` (aprovada em diante, recebida inclusive)
  ainda não lançadas no Financeiro, mais as despesas da obra a pagar;
- **gasto:** as despesas da obra pagas;
- **saldo** = previsto − comprometido − gasto; **% usado** = (comprometido + gasto) ÷ previsto, e "—" sem previsto.

Cada real conta uma vez: lançada, a compra sai da conta e vale a despesa. Sem atividade, ou com um id que não é de
item sem filhos do cronograma da obra, o valor vai para "Sem atividade", e o total é a soma de tudo. Receitas ficam
de fora (etapa 5). O card "Compras em aberto" do Geral continua, com a outra pergunta (as abertas ainda não
lançadas, pendentes inclusive). Clicar numa linha da aba abre as despesas (com link para o lançamento) e as compras
não lançadas.
```

**Guia 06**, no parágrafo do `check:obras`, a frase "…e o que a gravação faz com a atividade da compra e do
lançamento (`activityStep`, em [src/lib/obras/cost-activity.ts](../../src/lib/obras/cost-activity.ts))." ganha, no
fim: "E as contas do custo ([src/lib/obras/cost.ts](../../src/lib/obras/cost.ts)): os status que comprometem, cada
real uma vez (antes e depois de lançar), "Sem atividade" (o id que não é do cronograma inclusive), a soma dos grupos,
os centavos, o saldo negativo e o % sem previsto." (O "Rode sempre" já cobre `src/lib/obras/`.)

**README:**
- §7, item novo depois do item do 6a:

```markdown
- **Custo da obra (Obras, etapa 4, parte 1, PR 6b):** plano
  `docs/superpowers/plans/2026-12-07-obras-pr6b-custo-comparativo.md`.
  - Aba Custos (depois de Planejamento): previsto, comprometido, gasto, saldo e % usado por atividade do cronograma,
    com "Sem atividade" e o total; clicar numa linha abre as despesas e as compras não lançadas.
  - No Geral, o card Custo ("R$ X de R$ Y previstos (Z%)"). Os dois só com a tela `finance`.
```

- na tabela de módulos, a linha de `obras`: "…solicitações de compra, linha do tempo…" vira "…solicitações de compra,
  o custo por atividade, linha do tempo…".

**`src/config/modules.ts`** (Obras):
- `tagline`: `"Obras com cronograma, custo por atividade, documentos, diário de obra (RDO), ocorrências,
  solicitações de compra e ligação com tarefas, financeiro e compras."`;
- `overview`: a frase "…e a ficha mostra o recebido, o pago e o que está em aberto." vira "…e a ficha mostra o
  recebido, o pago, o que está em aberto e o custo de cada atividade: previsto, comprometido e gasto.";
- `features`, um item novo depois de "Tarefas, financeiro e compras": `{ title: "Custo da obra", desc: "Com o
  Financeiro, o previsto do cronograma contra o comprometido (compras aprovadas e contas a pagar) e o gasto (contas
  pagas), por atividade, com o saldo de cada uma." }`.

**`CLAUDE.md`**: "(4335 hoje)" vira "(4353 hoje)", conferido com a contagem das duas línguas.

**Este plano:** no fim desta Task, o parágrafo "Resultado" com o e2e, as mutações e o que mudou durante a execução.

- [ ] **Passo 4: conferir, fazer o commit e abrir o PR em rascunho**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

Mensagem: `[Obras] - Documenta o custo da obra`.

```bash
git push -u origin feature/obras-etapa-4-pr6b
gh pr create --draft --base main \
  --title "[Obras] - Custo da obra: previsto, comprometido e gasto por atividade (etapa 4, PR 6b)" \
  --body-file $S/pr-6b-body.md
```

O corpo segue o do 6a: resumo, "sem migration", a validação (as checagens, os 9 casos e a tabela das mutações) e o
que mudou em relação ao plano.

- [ ] **Passo 5: o auditor e o ready**

Mandar o PR ao auditor. O `gh pr ready` só com o APROVADO do auditor, nada pendente e o validate verde (sem
migration, não há print nem label). O merge é do Eduardo.

**Resultado (08/12, depois da execução).** O código das Tasks 1 e 2 saiu igual aos blocos do plano (`f2f4518` e
`d92bd33`, conferidos pelo auditor commit a commit). O e2e fechou 9 de 9. As 19 mutações rodaram, cada uma com o
`check:obras`, o `check:page-guards` e o e2e inteiro, e no fim o diff de `src` e `scripts` ficou vazio. Nenhuma
oscilou, e todas caíram onde a tabela pedia.

| # | Mutação | Caiu em |
|---|---|---|
| 1 | `PURCHASE_COMMITTED_STATUSES` com `DRAFT` | check:obras; casos 1, 2, 3, 4 e 9 |
| 2 | `PURCHASE_COMMITTED_STATUSES` sem `RECEIVED` | check:obras; casos 1, 2, 3, 4 e 9 |
| 3 | `obraCost` sem o `\|\| p.financeEntryId !== null` | check:obras (a consulta já filtra: o e2e não cai) |
| 4 | `obraCost` sem o `if (e.type !== "EXPENSE") continue` | check:obras (idem) |
| 5 | o grupo recebe valores | check:obras; casos 1, 2, 3, 4 e 9 |
| 6 | a folha sem datas fora | check:obras; casos 1 e 2 |
| 7 | `toCents` sem o `Math.round` | check:obras |
| 8 | `costNumbers` sem a guarda do previsto | check:obras; casos 1, 6 e 7 |
| 9 | o grupo sem somar os itens abaixo | check:obras; caso 1 |
| 10 | o total sem "Sem atividade" | check:obras; casos 1, 3, 4, 6 e 9 |
| 11 | a despesa a pagar como gasto | check:obras; casos 1, 4 e 9 |
| 12 | a aba sem o `canFinance` no filtro das abas | casos 5 e 8 |
| 13 | a aba com OWNER/ADMIN | caso 8 |
| 14 | o card sem o `canFinance` | casos 5 e 8 |
| 15 | o card só com o comprometido | casos 3, 4 e 6 |
| 16 | o link da compra sem o `canOpenPurchases` | caso 4 |
| 17 | as despesas pelo Prisma cru | casos 1, 2, 3, 4, 7 e 9 |
| 18 | as despesas sem o filtro de `obraId` | casos 1, 2, 3, 4, 6, 7 e 9 |
| 19 | as compras sem o filtro de `obraId` | casos 1, 2, 3, 4, 6, 7 e 9 |

Os casos a mais, fora do alvo, vêm de os casos 3, 4 e 9 conferirem os mesmos números da A1 que o 1. O que ficou
registrado:
- **O HTML da aba chega em pedaços.** O Next manda o conteúdo dos `Link` (componente de cliente) em blocos escondidos
  no fim da página (`<div hidden id="S:a">`, com ids em hexadecimal, e `$RS("S:a","P:a")`), e o navegador os encaixa
  nos `<template id="P:a">`. A primeira rodada do e2e lia o HTML cru e não achava as despesas dentro das linhas. O
  e2e passou a montar o HTML como o navegador antes de comparar. O código não mudou.
- **O 404 de outra empresa chega com status 200.** A ficha da obra faz streaming (`loading.tsx`), então o
  `notFound()` vem dentro do stream (`NEXT_HTTP_ERROR_FALLBACK;404`). O caso 7 aceita os dois e confere que nada do
  custo vaza (nem os números, nem o nome da atividade).
- **O link da aba é conferido pelo `href`.** O URL da própria página (`?tab=custos`) viaja no payload do RSC, então
  os casos 5 e 8 procuram o `href` da aba, não o texto.
- **A leitura do `data-used` ficou rígida antes das mutações.** Com a regex só de dígitos, um `Infinity` ou `NaN`
  passava como vazio, e a M8 não cairia no e2e. Agora qualquer texto é lido, e a M8 cai nos casos 1, 6 e 7.
- **O passo 5 da Task 2 (olhar a página no navegador) não foi feito:** o navegador de automação só abre com a
  autorização do Eduardo. Os casos 1 a 8 conferem o HTML da aba e do card.
- **O `check:isolation` não roda por mutação** (é a validação do commit). A M17 cai pelos casos 1 e 7: o Prisma cru
  traz a despesa forjada da B para a A1 e a da A para a B1.

---

## Decisões fora da spec, para o auditor

1. **A regra pura filtra de novo o que a consulta já filtra** (o status da compra, o `financeEntryId` nulo e o tipo
   da despesa). A consulta filtra para ler menos; a regra decide e é a que o `check:obras` prova. Consequência: as
   mutações 3 e 4 só caem no `check:obras`, e tirar só o filtro da consulta não muda nada (equivalente, fora da
   tabela).
2. **A folha sem datas recebe valores** (a spec: "atividade sem datas aparece com o valor dela"), com previsto 0: o
   cronograma não guarda valor em item sem datas. O id de um grupo vai para "Sem atividade" (a spec: "ou que virou
   grupo").
3. **O previsto do grupo é somado aqui**, dos itens abaixo dele, em centavos, e não lido do `budget` do grupo que o
   `buildSchedule` calcula: as mesmas contas para as cinco colunas.
4. **"% usado" é arredondado ao inteiro** (meio para cima). O saldo negativo e o % acima de 100 ficam em vermelho e
   em negrito, sempre com o número e o sinal visíveis (a cor nunca sozinha).
5. **Até 100 itens por lista** em cada linha, com "E mais N."; os números contam todos. A leitura não tem `take`.
6. **`<details>` nativo** no componente de servidor: abre sem código de cliente, e a linha sem itens não abre. Os
   grupos não abrem (os itens ficam nas linhas de baixo).
7. **O card Custo é um link para a aba**, em duas linhas: "R$ X" e, embaixo, "de R$ Y previstos (Z%)" (o texto da
   spec). Sem previsto, só "R$ X".
8. **A leitura repete a guarda** (`tab === "custos" && canFinance`), embora a aba só exista com a tela `finance`.
   Tirar só a guarda repetida é equivalente (fora da tabela de mutações).
9. **A ordem das listas:** despesas pelo vencimento, compras pela criação, as mais recentes primeiro.
10. **As situações reaproveitam textos que já existem** ("A pagar" e "Pago" do Financeiro; o status, "Sem código" e
    "Sem fornecedor" da compra), e as cores do Financeiro e da compra. 18 chaves novas.
11. **O caso 9 do e2e junta o 6a e o 6b:** lançar copia a atividade (6a) e o valor muda de compra para despesa sem
    contar duas vezes (6b).
12. **O Geral lê o cronograma duas vezes** (o resumo do planejamento e o custo), cada consulta com a sua leitura,
    como já fazem a aba Planejamento e o Geral. O cronograma tem no máximo 500 itens.
