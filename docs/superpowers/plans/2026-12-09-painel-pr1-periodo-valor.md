# Painel — PR 1: período de/até e Valor pelo produto — plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o Painel ganha o período personalizado (de/até, pelo calendário) em todas as consultas que hoje seguem o
período. Na oportunidade, escolher um produto com preço preenche o Valor, sem nunca trocar um valor digitado.

**Architecture:**
- **Período.**
  - Uma definição só do dia de Brasília (`brasiliaDayEnd`, `brasiliaDayInterval`) em `src/lib/obras/dates.ts`.
  - Um resolvedor puro, `src/lib/dashboard-period.ts`, transforma `period`/`from`/`to` num intervalo `{ gte?, lt? }`.
  - As cinco consultas do Painel trocam o `SalesPeriod` por esse intervalo.
  - O botão "Personalizado" reaproveita o `DateRangePicker` do quadro do CRM.
- **Valor.** Uma função pura (`valueFromProduct`) decide de quem é o Valor. Os dois formulários a usam por um `ref`, e
  uma `key` remonta o `MoneyInput`, que não é controlado.

**Tech Stack:** Next.js 16 (App Router), Prisma 6 (PrismaPg), next-intl, Tailwind 4, tsx nos checks.

**Spec:** [2026-12-09-painel-periodo-ganhas-design.md](../specs/2026-12-09-painel-periodo-ganhas-design.md), §1, §2
e §5 (linha do PR 1), com os ajustes do auditor.

## Global Constraints

- **Pacote global:** o Painel do CRM. Nada de obra, nem de SINAPI.
- **Sem migration.**
- **Uma definição só do dia de Brasília:**
  - `brasiliaDayInterval(from, to)` → `{ gte, lt } | null`;
  - `brasiliaDayRange` continua com a mesma saída, mas tira o `lte` de `brasiliaDayEnd(to) − 1 ms`.
- **Precedência na URL:**
  - com `from` ou `to` presentes, o personalizado decide e o `period` é ignorado; um par inválido cai no padrão da tela;
  - sem eles, vale o `period`, e um desconhecido cai no padrão;
  - o padrão do Painel é `MONTH`.
- **Os botões fixos não mudam de regra:** Mês e Ano de Brasília, 30 dias corridos até agora, Tudo sem limite.
- **Metas e tendência não seguem o período**, e aparece um aviso quando o período não é Mês.
- **Legendas:**
  - "mais orçados" conta as propostas criadas no período;
  - "cidades" conta as oportunidades criadas no período;
  - o relatório conta pela data de fechamento.
- **Valor:**
  - a tabela da spec §2 (`empty`/`product`/`user`);
  - um valor digitado nunca muda sozinho;
  - na edição, um valor salvo maior que 0 é `user`.
- **i18n:** `pt.json` e `en.json` com as mesmas chaves; o CLAUDE.md passa de 4374 para 4379.
- **Toda leitura pelo `tenantDb`.**
- **Antes de cada commit:** `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`, mais
  `npm run check:painel` e `npm run check:dashboard-funnel:db`. A partir da Task 2, também
  `npm run check:datas-brasilia:db`.
- **O nome do ERP de referência nunca aparece.** Os dados de teste são sintéticos.

## Como é hoje

- [sales-report.ts:7](../../../src/lib/queries/sales-report.ts) tem `SalesPeriod = "30D" | "MONTH" | "YEAR" | "ALL"`.
  O `rangeStart(period)` (:32) dá só o início do período, e o fim é agora.
- Quem usa o período:
  - [page.tsx](../../../src/app/[locale]/app/page.tsx): `asPeriod` (:36) e as 5 consultas (:68–76);
  - [insights.ts:122](../../../src/lib/queries/insights.ts) e [dashboard-extra.ts](../../../src/lib/queries/dashboard-extra.ts)
    (leaderboard, topProducts e topLocations);
  - o Copiloto, em [tools.ts:197 e :289](../../../src/lib/assistant/tools.ts);
  - [check-dashboard-funnel-db.ts](../../../scripts/check-dashboard-funnel-db.ts).
- O [DashboardPeriod](../../../src/components/dashboard/dashboard-period.tsx) só escreve `?period=`.
- O [DateRangePicker](../../../src/components/crm/date-range-picker.tsx):
  - só aplica com início e fim (:84–85), e tem atalhos e o "limpar";
  - é usado só no `board-toolbar.tsx`.
- O Valor nos dois formulários é um `MoneyInput` não controlado:
  - nova oportunidade: [new-opportunity-form.tsx:359](../../../src/components/crm/new-opportunity-form.tsx);
  - edição: [opportunity-form.tsx:173](../../../src/components/crm/opportunity-form.tsx).
- O produto se escolhe no `SearchSelect` (:461 e :242). O cadastro rápido usa `pPrice`/`pPriceKey` (:101–102, :284).

---

### Task 1: o dia de Brasília, o resolvedor do período e o check puro

**Files:**
- Modify: `src/lib/obras/dates.ts` (ao lado do `brasiliaDayStart`, ~:114, e no `brasiliaDayRange`, ~:132)
- Create: `src/lib/dashboard-period.ts`
- Create: `scripts/check-painel.ts`
- Modify: `package.json` (script `check:painel`), `.github/workflows/ci.yml` (passo novo depois do `check:obras`)
- Modify: `docs/guia/06-antes-de-commitar.md` (parágrafo do `check:painel`, depois do `check:dashboard-funnel:db`)

**Interfaces:**
- Produces:
  - `brasiliaDayEnd(day: string): Date`;
  - `brasiliaDayInterval(from?: string | null, to?: string | null): { gte: Date; lt: Date } | null`;
  - `DASHBOARD_PRESETS`, `type DashboardPreset`, `type PeriodRange = { gte?: Date; lt?: Date }`,
    `type DashboardPeriod`;
  - `presetRange(preset, now?)`, `isDashboardPreset(v)`, `resolveDashboardPeriod(sp, fallback, now?)` e
    `instantFilter(range)`.

- [ ] **Step 1: escrever o check puro (vai falhar: as funções não existem)**

`scripts/check-painel.ts`:

```ts
/**
 * Self-check of the dashboard package's pure parts: the Brasília day (src/lib/obras/dates.ts), the period of the URL
 * (src/lib/dashboard-period.ts) and, from Task 3, who owns the opportunity's Valor (src/lib/crm/value-from-product.ts).
 * No database, network or `.env`. Runs with TZ=UTC, like the production server.
 *
 * Run: npm run check:painel
 */
import assert from "node:assert/strict";
import { brasiliaDayEnd, brasiliaDayInterval, brasiliaDayRange } from "../src/lib/obras/dates";
import { instantFilter, presetRange, resolveDashboardPeriod } from "../src/lib/dashboard-period";

process.env.TZ = "UTC";

const iso = (d: Date | undefined) => d?.toISOString();
const NOW = new Date("2026-12-09T15:00:00Z"); // 12:00 of 09/12/2026 in Brasília

const cases: { name: string; fn: () => void }[] = [
  {
    name: "a Brasília day ends at 00:00 of the next day in Brasília (03:00Z), exclusive",
    fn: () => {
      assert.equal(iso(brasiliaDayEnd("2026-12-09")), "2026-12-10T03:00:00.000Z");
      assert.equal(iso(brasiliaDayEnd("2026-12-31")), "2027-01-01T03:00:00.000Z");
      assert.throws(() => brasiliaDayEnd("2026-02-31"));
    },
  },
  {
    name: "brasiliaDayInterval: the whole 'to' day counts; null unless both days are real and from <= to",
    fn: () => {
      const r = brasiliaDayInterval("2026-12-01", "2026-12-09");
      assert.equal(iso(r?.gte), "2026-12-01T03:00:00.000Z");
      assert.equal(iso(r?.lt), "2026-12-10T03:00:00.000Z");
      const one = brasiliaDayInterval("2026-12-09", "2026-12-09");
      assert.equal(iso(one?.gte), "2026-12-09T03:00:00.000Z");
      assert.equal(iso(one?.lt), "2026-12-10T03:00:00.000Z");
      assert.equal(iso(brasiliaDayInterval("2028-02-29", "2028-02-29")?.lt), "2028-03-01T03:00:00.000Z");
      assert.equal(brasiliaDayInterval("2026-12-09", "2026-12-01"), null, "from > to");
      assert.equal(brasiliaDayInterval("2026-02-29", "2026-03-01"), null, "29/02 of a common year");
      assert.equal(brasiliaDayInterval("2026-02-01", "2026-02-31"), null, "31/02");
      assert.equal(brasiliaDayInterval("2026-12-01", null), null, "one side");
      assert.equal(brasiliaDayInterval(undefined, "2026-12-01"), null, "one side");
      assert.equal(brasiliaDayInterval("", ""), null, "empty");
      assert.equal(brasiliaDayInterval("abc", "2026-12-01"), null, "garbage");
    },
  },
  {
    name: "brasiliaDayRange (the CRM board) gives the same output as before: lte = the day's last millisecond",
    fn: () => {
      const r = brasiliaDayRange("2026-12-01", "2026-12-09");
      assert.equal(iso(r.gte), "2026-12-01T03:00:00.000Z");
      assert.equal(iso(r.lte), "2026-12-10T02:59:59.999Z");
      assert.deepEqual(Object.keys(brasiliaDayRange("2026-12-01", null)), ["gte"]);
      assert.equal(iso(brasiliaDayRange(null, "2026-12-09").lte), "2026-12-10T02:59:59.999Z");
      assert.deepEqual(brasiliaDayRange("2026-02-31", "x"), {});
    },
  },
  {
    name: "the fixed buttons keep today's rule: Brasília month and year, 30 rolling days, all time",
    fn: () => {
      assert.equal(iso(presetRange("MONTH", NOW).gte), "2026-12-01T03:00:00.000Z");
      assert.equal(iso(presetRange("YEAR", NOW).gte), "2026-01-01T03:00:00.000Z");
      assert.equal(iso(presetRange("30D", NOW).gte), "2026-11-09T15:00:00.000Z");
      assert.deepEqual(presetRange("ALL", NOW), {});
      for (const p of ["MONTH", "30D", "YEAR", "ALL"] as const) assert.equal(presetRange(p, NOW).lt, undefined);
      // 23:30 of 31/03 in Brasília is already April in UTC: still March.
      assert.equal(iso(presetRange("MONTH", new Date("2025-04-01T02:30:00Z")).gte), "2025-03-01T03:00:00.000Z");
    },
  },
  {
    name: "precedence: from/to decide when present; an invalid pair falls back to the screen's default, never to period",
    fn: () => {
      const custom = resolveDashboardPeriod({ from: "2026-12-01", to: "2026-12-09" }, "MONTH", NOW);
      assert.equal(custom.kind, "CUSTOM");
      assert.equal(custom.from, "2026-12-01");
      assert.equal(iso(custom.range.lt), "2026-12-10T03:00:00.000Z");
      const both = resolveDashboardPeriod({ period: "YEAR", from: "2026-12-01", to: "2026-12-09" }, "MONTH", NOW);
      assert.equal(both.kind, "CUSTOM", "from/to win over period");
      for (const bad of [
        { period: "YEAR", from: "2026-12-01" },
        { period: "YEAR", to: "2026-12-09" },
        { period: "YEAR", from: "2026-12-09", to: "2026-12-01" },
        { period: "YEAR", from: "2026-02-31", to: "2026-03-01" },
        { period: "YEAR", from: "", to: "" },
        { period: "YEAR", from: ["2026-12-01", "2026-12-02"], to: "2026-12-09" },
      ]) {
        const r = resolveDashboardPeriod(bad, "MONTH", NOW);
        assert.equal(r.kind, "MONTH", `invalid pair falls back to MONTH, not YEAR: ${JSON.stringify(bad)}`);
        assert.equal(r.from, null);
        assert.equal(iso(r.range.gte), "2026-12-01T03:00:00.000Z");
      }
      assert.equal(resolveDashboardPeriod({ from: "2026-12-09", to: "2026-12-01" }, "ALL", NOW).kind, "ALL");
    },
  },
  {
    name: "without from/to, period decides; unknown or missing falls back",
    fn: () => {
      assert.equal(resolveDashboardPeriod({ period: "YEAR" }, "MONTH", NOW).kind, "YEAR");
      assert.equal(resolveDashboardPeriod({ period: "30D" }, "MONTH", NOW).kind, "30D");
      assert.equal(resolveDashboardPeriod({ period: "ALL" }, "MONTH", NOW).kind, "ALL");
      assert.equal(resolveDashboardPeriod({ period: "WEEK" }, "MONTH", NOW).kind, "MONTH");
      assert.equal(resolveDashboardPeriod({}, "MONTH", NOW).kind, "MONTH");
      assert.equal(resolveDashboardPeriod({}, "ALL", NOW).kind, "ALL");
      assert.deepEqual(resolveDashboardPeriod({}, "ALL", NOW).range, {});
    },
  },
  {
    name: "instantFilter: only the sides that exist; undefined for all time",
    fn: () => {
      assert.equal(instantFilter({}), undefined);
      const gte = new Date("2026-12-01T03:00:00Z");
      const lt = new Date("2026-12-10T03:00:00Z");
      assert.deepEqual(instantFilter({ gte }), { gte });
      assert.deepEqual(instantFilter({ gte, lt }), { gte, lt });
      assert.deepEqual(Object.keys(instantFilter({ gte, lt: undefined }) ?? {}), ["gte"]);
    },
  },
];

for (const c of cases) {
  c.fn();
  console.log(`  ✓ ${c.name}`);
}
console.log(`\n✅ Painel (pure parts): ${cases.length} checks passed.`);
```

`package.json`, depois de `check:datas-brasilia:db`:

```json
    "check:painel": "tsx --tsconfig scripts/tsconfig.server.json scripts/check-painel.ts",
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:painel`
Expected: falha de import, porque `brasiliaDayEnd` e `../src/lib/dashboard-period` ainda não existem.

- [ ] **Step 3: o dia de Brasília em `dates.ts`**

Depois do `brasiliaDayStart` (~:114), acrescentar:

```ts
/**
 * The instant Brasília day "AAAA-MM-DD" ends, exclusive: 00:00 in Brasília of the next day. The one definition of a
 * day's end: brasiliaDayInterval uses it as `lt`, and brasiliaDayRange as `lte` (minus 1 ms).
 */
export function brasiliaDayEnd(day: string): Date {
  return new Date(brasiliaDayStart(day).getTime() + DAY_MS);
}

/**
 * Brasília days "AAAA-MM-DD" as an instant interval `{ gte, lt }`, for a timestamp column: from 00:00 of `from` to
 * 00:00 of the day after `to` (exclusive), so the whole `to` day counts. Null unless both sides are real days
 * ("2026-02-31" is not) and from <= to: the caller falls back to its default, an edited URL never throws.
 */
export function brasiliaDayInterval(from?: string | null, to?: string | null): { gte: Date; lt: Date } | null {
  if (!from || !to || !isDay(from) || !isDay(to) || from > to) return null;
  return { gte: brasiliaDayStart(from), lt: brasiliaDayEnd(to) };
}
```

No `brasiliaDayRange` (~:132), trocar a linha do `lte`:

```ts
  if (to && isDay(to)) range.lte = new Date(brasiliaDayEnd(to).getTime() - 1);
```

O comentário do `brasiliaDayRange` ganha a frase: "One side may be open (the board's filter); for a closed interval
`{ gte, lt }` use brasiliaDayInterval."

- [ ] **Step 4: o resolvedor `src/lib/dashboard-period.ts`**

```ts
/**
 * The dashboard's period (spec 2026-12-09-painel-periodo-ganhas, §1): the fixed buttons (Mês, 30 dias, Ano, Tudo) or a
 * custom interval of Brasília days from the calendar. Pure (no server-only): the period buttons, the Copiloto and
 * check:painel import it. The closed-deals screen (/app/crm/closed) resolves the same URL, with "ALL" as its default.
 */
import { brasiliaDayInterval, brasiliaMonthStart, brasiliaYearStart } from "@/lib/obras/dates";

export const DASHBOARD_PRESETS = ["MONTH", "30D", "YEAR", "ALL"] as const;
export type DashboardPreset = (typeof DASHBOARD_PRESETS)[number];

/** An instant interval: `gte` inclusive, `lt` exclusive; a side left out is open ({} = all time). */
export type PeriodRange = { gte?: Date; lt?: Date };

export type DashboardPeriod =
  | { kind: DashboardPreset; from: null; to: null; range: PeriodRange }
  | { kind: "CUSTOM"; from: string; to: string; range: PeriodRange };

const DAY_MS = 86_400_000;

export function isDashboardPreset(v: unknown): v is DashboardPreset {
  return typeof v === "string" && (DASHBOARD_PRESETS as readonly string[]).includes(v);
}

/**
 * A fixed button as an interval up to now. The month and the year are Brasília's: the server runs in UTC, and from
 * 21:00 on the last day it would already count the next month. 30 days are rolling (now − 30 × 24 h).
 */
export function presetRange(preset: DashboardPreset, now: Date = new Date()): PeriodRange {
  if (preset === "30D") return { gte: new Date(now.getTime() - 30 * DAY_MS) };
  if (preset === "MONTH") return { gte: brasiliaMonthStart(now) };
  if (preset === "YEAR") return { gte: brasiliaYearStart(now) };
  return {};
}

type Param = string | string[] | undefined;

/**
 * The period of the URL. With `from` or `to` present, the custom interval decides and `period` is ignored: a valid pair
 * (brasiliaDayInterval) is the interval, anything else falls back to the screen's default. Without them, `period`
 * decides, and an unknown one falls back too. Never throws.
 */
export function resolveDashboardPeriod(
  sp: { period?: Param; from?: Param; to?: Param },
  fallback: DashboardPreset,
  now: Date = new Date(),
): DashboardPeriod {
  const preset = (p: DashboardPreset): DashboardPeriod => ({ kind: p, from: null, to: null, range: presetRange(p, now) });
  if (sp.from !== undefined || sp.to !== undefined) {
    const from = typeof sp.from === "string" ? sp.from : null;
    const to = typeof sp.to === "string" ? sp.to : null;
    const interval = brasiliaDayInterval(from, to);
    return interval && from && to ? { kind: "CUSTOM", from, to, range: interval } : preset(fallback);
  }
  return preset(isDashboardPreset(sp.period) ? sp.period : fallback);
}

/** The `where` of a timestamp column (createdAt) for the interval, or undefined when both sides are open. */
export function instantFilter(range: PeriodRange): { gte?: Date; lt?: Date } | undefined {
  if (!range.gte && !range.lt) return undefined;
  return { ...(range.gte ? { gte: range.gte } : {}), ...(range.lt ? { lt: range.lt } : {}) };
}
```

- [ ] **Step 5: rodar e ver passar**

Run: `npm run check:painel`
Expected: `✅ Painel (pure parts): 7 checks passed.`

Run também: `npm run check:datas-brasilia:db`. Ele usa o `brasiliaDayRange` e precisa continuar verde.

- [ ] **Step 6: CI e guia 06**

`.github/workflows/ci.yml`, logo depois do passo "Obras (partes puras)":

```yaml
      - name: Painel (partes puras)
        run: npm run check:painel
```

Guia 06, depois do parágrafo do `check:dashboard-funnel:db`:

> `npm run check:painel` testa sem banco as partes puras do pacote do Painel
> ([scripts/check-painel.ts](../../scripts/check-painel.ts)):
> - o fim do dia de Brasília (`brasiliaDayEnd`, 00:00 do dia seguinte, exclusivo);
> - o intervalo de/até (`brasiliaDayInterval`), que é nulo se faltar um lado, se a data não existir ou se `from > to`;
> - a saída do `brasiliaDayRange`, a mesma de antes;
> - os botões fixos;
> - a precedência da URL: `from/to` vencem o `period`, e um par inválido cai no padrão da tela, nunca no `period`.
>
> Roda com `TZ=UTC` e também no CI. Rode sempre que mexer em `dates.ts` ou no período do Painel.

- [ ] **Step 7: commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:datas-brasilia:db` (com `</dev/null`)

```bash
git add src/lib/obras/dates.ts src/lib/dashboard-period.ts scripts/check-painel.ts package.json .github/workflows/ci.yml docs/guia/06-antes-de-commitar.md
git commit -m "[Painel] - Define o dia de Brasília e o período de/até do Painel" -m "<corpo estruturado>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: as consultas pelo intervalo, a tela e o check de banco

**Files:**
- Modify: `src/lib/crm/closed-in.ts` (função nova `closedInPeriod`)
- Modify: `src/lib/queries/sales-report.ts` (sai o `SalesPeriod` e o `rangeStart`; o `getSalesReport` recebe o intervalo)
- Modify: `src/lib/queries/insights.ts:122-137`, `src/lib/queries/dashboard-extra.ts` (leaderboard, topProducts e
  topLocations)
- Modify: `src/lib/assistant/tools.ts:11, :197-199, :289`
- Modify: `src/app/[locale]/app/page.tsx` (o período, a barra, as legendas e o aviso)
- Modify: `src/components/dashboard/dashboard-period.tsx`, `src/components/crm/date-range-picker.tsx`
- Modify: `src/messages/pt.json`, `src/messages/en.json` (5 chaves em `app.dashboard`), `CLAUDE.md` (4374 → 4379)
- Modify: `scripts/check-dashboard-funnel-db.ts` (as chamadas e o caso 9)
- Modify: `README.md` (o parágrafo do Painel, ~:248–262), guia 06 (o caso 9 na lista do `check:dashboard-funnel:db`)

**Interfaces:**
- Consumes: `PeriodRange`, `presetRange`, `resolveDashboardPeriod`, `instantFilter`, `isDashboardPreset`,
  `DASHBOARD_PRESETS` e `brasiliaDayInterval`, todos da Task 1.
- Produces:
  - `closedInPeriod(range: PeriodRange): Prisma.OpportunityWhereInput`;
  - `getSalesReport(org, range: PeriodRange, pipelineId?)`;
  - `getDashboardInsights(org, { pipelineId, range })`;
  - `getSalesLeaderboard(org, range, pipelineId)`, `getTopProducts(org, range, pipelineId, limit?)` e
    `getTopLocations(org, range, pipelineId, limit?)`.
  - O PR 2 e o PR 3 usam as mesmas assinaturas.

- [ ] **Step 1: o caso 9 no check de banco (vai falhar: as consultas ainda recebem `SalesPeriod`)**

Em `scripts/check-dashboard-funnel-db.ts`:
- os imports trocam `rangeStart` por
  `import { presetRange, resolveDashboardPeriod } from "@/lib/dashboard-period";` e
  `import { brasiliaDayInterval } from "@/lib/obras/dates";`;
- troca mecânica em todas as chamadas:
  - `{ pipelineId: X, period: "MONTH" }` → `{ pipelineId: X, range: presetRange("MONTH") }`, e o mesmo com `"ALL"`;
  - `getSalesReport(s.orgA, "MONTH", …)` → `getSalesReport(s.orgA, presetRange("MONTH"), …)`, e o mesmo em
    `getSalesLeaderboard`, `getTopProducts` e `getTopLocations`;
  - no caso 8, `rangeStart("MONTH", at)?.toISOString()` → `presetRange("MONTH", at).gte?.toISOString()`, e o mesmo
    com `"YEAR"`.

O caso novo, depois do 8:

```ts
check("9. a custom period counts the whole \"to\" day in Brasília: 23:30 in, 00:00 of the next day out", async () => {
  const range = brasiliaDayInterval("2025-05-01", "2025-05-10");
  assert.ok(range);
  assert.deepEqual(resolveDashboardPeriod({ from: "2025-05-01", to: "2025-05-10" }, "MONTH").range, range);
  const inside = new Date("2025-05-11T02:30:00Z"); // 23:30 of 10/05 in Brasília
  const outside = new Date("2025-05-11T03:00:00Z"); // 00:00 of 11/05 in Brasília
  const before = new Date("2025-05-01T02:59:59Z"); // 23:59:59 of 30/04 in Brasília
  const fechamento = await prisma.stage.findFirstOrThrow({
    where: { organizationId: s.orgA, pipelineId: s.obras, name: "Fechamento" },
    select: { id: true },
  });
  const santos = await prisma.company.findFirstOrThrow({
    where: { organizationId: s.orgA, name: "Cliente Santos" },
    select: { id: true },
  });
  const ids: string[] = [];
  try {
    for (const [label, at, value] of [
      ["Dentro", inside, 111],
      ["Fora", outside, 222],
      ["Antes", before, 444],
    ] as const) {
      const id = await opp(s.orgA, s.obras, fechamento.id, `Período ${label}`, value, {
        status: "WON",
        closedAt: at,
        ownerId: s.userA,
        companyId: santos.id,
      });
      ids.push(id);
      // Created at the same instant: the cities and the proposals count by createdAt.
      await prisma.opportunity.updateMany({ where: { id }, data: { createdAt: at } });
      const p = await prisma.proposal.create({
        data: { organizationId: s.orgA, title: `Proposta ${label}`, opportunityId: id, createdAt: at },
      });
      await prisma.proposalItem.create({
        data: { organizationId: s.orgA, proposalId: p.id, name: `Item ${label}`, quantity: 1, unitPrice: value, total: value },
      });
    }

    const ins = await getDashboardInsights(s.orgA, { pipelineId: s.obras, range });
    assert.equal(ins.pipeline.wonCount, 1, "cartão: só a das 23:30");
    near(ins.pipeline.wonValue, 111, "cartão, valor");
    const report = await getSalesReport(s.orgA, range, s.obras);
    assert.equal(report.won, 1, "relatório");
    near(report.wonValue, 111, "relatório, valor");
    const ranking = await getSalesLeaderboard(s.orgA, range, s.obras);
    near(ranking.find((r) => r.name === "Ana Teste")?.wonValue ?? -1, 111, "ranking");
    const products = await getTopProducts(s.orgA, range, s.obras);
    assert.deepEqual(products.map((p) => p.name), ["Item Dentro"], "mais orçados, pelo createdAt da proposta");
    const cities = await getTopLocations(s.orgA, range, s.obras);
    assert.deepEqual(cities.map((c) => `${c.label}:${c.count}`), ["Santos/SP:1"], "cidades, pelo createdAt");
    // "Tudo" has no bounds: the three, plus the seeded "Obra ganha" (900).
    const all = await getDashboardInsights(s.orgA, { pipelineId: s.obras, range: presetRange("ALL") });
    near(all.pipeline.wonValue, 900 + 111 + 222 + 444, "tudo");
  } finally {
    await prisma.proposalItem.deleteMany({ where: { proposal: { opportunityId: { in: ids } } } });
    await prisma.proposal.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.opportunity.deleteMany({ where: { id: { in: ids } } });
  }
});
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:dashboard-funnel:db`
Expected: erro de tipo ou de execução, porque `getSalesReport(s.orgA, presetRange(...))` ainda espera `SalesPeriod`.
No tsx, a falha aparece como `rangeStart` recebendo um objeto e devolvendo `null`. O caso 9 cai em
"cartão: só a das 23:30".

- [ ] **Step 3: `closedInPeriod` em `closed-in.ts`**

```ts
import { instantFilter, type PeriodRange } from "@/lib/dashboard-period";

/** closedIn for a dashboard interval (gte inclusive, lt exclusive), or no filter when both sides are open ("Tudo"). */
export function closedInPeriod(range: PeriodRange): Prisma.OpportunityWhereInput {
  const r = instantFilter(range);
  return r ? closedIn(r) : {};
}
```

- [ ] **Step 4: as consultas**

`sales-report.ts`:
- saem `SalesPeriod`, `rangeStart` e o import de `brasiliaMonthStart`/`brasiliaYearStart`;
- entram `import { closedIn, closedInPeriod } from "@/lib/crm/closed-in";` (o `closedIn` sai se não sobrar uso) e
  `import type { PeriodRange } from "@/lib/dashboard-period";`.

```ts
export async function getSalesReport(
  organizationId: string,
  range: PeriodRange,
  pipelineId?: string | null,
): Promise<SalesReport> {
  const db = tenantDb(organizationId);

  // The funnel only filters once found in this company: the raw id never becomes a filter.
  const scope = pipelineId ? await db.pipeline.findFirst({ where: { id: pipelineId }, select: { id: true } }) : null;
  const closedWhere = { ...closedInPeriod(range), ...(scope ? { pipelineId: scope.id } : {}) };
```

O resto da função não muda. O comentário da função troca "over a period" por "over an interval (PeriodRange: gte
inclusive, lt exclusive)".

`insights.ts`:
- o import de `rangeStart`/`SalesPeriod` dá lugar a `import { closedInPeriod } from "@/lib/crm/closed-in";` e
  `import type { PeriodRange } from "@/lib/dashboard-period";`;
- o `closedIn` sai do import se não sobrar uso.

```ts
export async function getDashboardInsights(
  organizationId: string,
  opts: { pipelineId: string | null; range: PeriodRange },
): Promise<DashboardInsights> {
  const db = tenantDb(organizationId);
  const { pipelineId, range } = opts;
  // … stageRows como hoje …
  const closed = { ...closedInPeriod(range), ...(pipelineId ? { pipelineId } : {}) };
```

`dashboard-extra.ts`:
- o import de `rangeStart`/`SalesPeriod` dá lugar a
  `import { instantFilter, type PeriodRange } from "@/lib/dashboard-period";`;
- `closedInPeriod` entra no import de `closed-in`.

Na assinatura das três funções, `period: SalesPeriod` → `range: PeriodRange`, e os corpos ficam:
- leaderboard: `...(start ? closedIn({ gte: start }) : {}),` → `...closedInPeriod(range),`;
- topProducts:
  ```ts
  const created = instantFilter(range);
  // With a funnel, only proposals of that funnel's opportunities (a proposal without one is "Geral" only).
  const proposal = {
    ...(created ? { createdAt: created } : {}),
    ...(pipelineId ? { opportunity: { is: { pipelineId } } } : {}),
  };
  ```
- topLocations:
  ```ts
  const created = instantFilter(range);
  const opps = await db.opportunity.findMany({
    where: { ...(created ? { createdAt: created } : {}), ...inFunnel(pipelineId) },
  ```
- os comentários de "created in the period" e "closed in it" continuam valendo.

`tools.ts`:
- o import troca `type SalesPeriod` por
  `import { isDashboardPreset, presetRange, type DashboardPreset } from "@/lib/dashboard-period";`;
- o resto:
  ```ts
  function asPeriod(v: unknown): DashboardPreset {
    return isDashboardPreset(v) ? v : "MONTH";
  }
  // …
  const r = await getSalesReport(ctx.organizationId, presetRange(period));
  ```

- [ ] **Step 5: a tela**

`page.tsx`:
- some o `asPeriod` (:36–38), e `type SalesPeriod` sai do import;
- entra `import { resolveDashboardPeriod } from "@/lib/dashboard-period";`.

```ts
  searchParams: Promise<{ period?: string; funnel?: string; from?: string; to?: string }>;
  // …
  const sp = await searchParams;
  // The period: the fixed buttons or the calendar's from/to (which win when present); an invalid URL shows Mês.
  const period = resolveDashboardPeriod(sp, "MONTH");
  const { range } = period;
  // …
    getDashboardInsights(ctx.organizationId, { pipelineId, range }),
    getSalesReport(ctx.organizationId, range, pipelineId),
    getSalesLeaderboard(ctx.organizationId, range, pipelineId),
    // …
    getTopProducts(ctx.organizationId, range, pipelineId),
    getTopLocations(ctx.organizationId, range, pipelineId),
```

A barra do período (:195–200) vira:

```tsx
        <div className="flex flex-wrap items-center gap-2">
          <span id="dashboard-period" className="text-sm text-muted-foreground">
            {t("periodPick")}
          </span>
          <DashboardPeriod value={period.kind} from={period.from} to={period.to} labelledBy="dashboard-period" />
        </div>
        {/* The goals are monthly and the trend is the last 6 months: they don't follow another period (spec §1). */}
        {period.kind !== "MONTH" ? (
          <p className="w-full text-xs text-muted-foreground">{t("fixedWindowsNote")}</p>
        ) : null}
```

As legendas:
- o título do relatório (:342) passa de `<h2 className="mb-4 text-sm font-semibold">{tr("title")}</h2>` para:
  ```tsx
  <h2 className="text-sm font-semibold">{tr("title")}</h2>
  <p className="mb-4 mt-0.5 text-xs text-muted-foreground">{t("wonBase")}</p>
  ```
- cada título de ranking (:380 e :406) ganha, logo depois:
  ```tsx
  <p className="-mt-1 mb-2 text-[11px] text-muted-foreground">{t("topProductsBase")}</p>
  ```
  e o mesmo com `t("topLocationsBase")`.

`date-range-picker.tsx`: dois props opcionais, com o board sem mudança.

```ts
export function DateRangePicker({
  from,
  to,
  onApply,
  presets = true,
  emptyLabel,
}: {
  from: string;
  to: string;
  onApply: (from: string | null, to: string | null) => void;
  /** The quick presets under the calendar. The dashboard hides them: its own buttons are the presets. */
  presets?: boolean;
  /** The button's text with no range picked (default: the board's "Período"). */
  emptyLabel?: string;
}) {
```

- `label` termina em `: (emptyLabel ?? t("periodLabel"))`;
- o `<div className="mt-3 flex flex-wrap …">` dos atalhos fica dentro de `{presets ? (…) : null}`.

`dashboard-period.tsx`:

```tsx
"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { DateRangePicker } from "@/components/crm/date-range-picker";
import { DASHBOARD_PRESETS, type DashboardPreset } from "@/lib/dashboard-period";

/**
 * Period of the dashboard: the fixed buttons write `?period=` and drop the custom interval; the calendar writes
 * `?from=&to=` and drops `period` (from/to win anyway: resolveDashboardPeriod). The funnel stays. `labelledBy` names the
 * group (the bar's "Período").
 */
export function DashboardPeriod({
  value,
  from,
  to,
  labelledBy,
}: {
  value: DashboardPreset | "CUSTOM";
  from: string | null;
  to: string | null;
  labelledBy?: string;
}) {
  const t = useTranslations("app.dashboard");
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  function go(change: (p: URLSearchParams) => void) {
    const params = new URLSearchParams(sp.toString());
    change(params);
    router.push(`${pathname}?${params.toString()}`);
  }
  function setPreset(p: DashboardPreset) {
    go((params) => {
      params.set("period", p);
      params.delete("from");
      params.delete("to");
    });
  }
  function setRange(f: string | null, tt: string | null) {
    go((params) => {
      params.delete("period");
      if (f && tt) {
        params.set("from", f);
        params.set("to", tt);
      } else {
        params.delete("from");
        params.delete("to");
      }
    });
  }

  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap items-center gap-1">
      {DASHBOARD_PRESETS.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => setPreset(p)}
          aria-pressed={value === p}
          className={cn(
            "rounded-lg px-2.5 py-1 text-xs transition-colors max-md:min-h-11 max-md:px-3",
            value === p ? "bg-brand/10 font-medium text-brand" : "text-muted-foreground hover:bg-muted",
          )}
        >
          {t(`period.${p}`)}
        </button>
      ))}
      <DateRangePicker from={from ?? ""} to={to ?? ""} onApply={setRange} presets={false} emptyLabel={t("periodCustom")} />
    </div>
  );
}
```

i18n: em `app.dashboard`, depois de `periodPick` (linha 389+; não mexe na `#L322` citada pelo guia 01):

| chave | pt | en |
|---|---|---|
| `periodCustom` | Personalizado | Custom |
| `fixedWindowsNote` | As metas são do mês atual e a tendência, dos últimos 6 meses. | Goals are for the current month and the trend covers the last 6 months. |
| `wonBase` | Ganhos e perdas contam pela data de fechamento. | Won and lost deals count by their close date. |
| `topProductsBase` | Propostas criadas no período | Proposals created in the period |
| `topLocationsBase` | Oportunidades criadas no período | Opportunities created in the period |

`CLAUDE.md`: "(4374 hoje)" → "(4379 hoje)".

- [ ] **Step 6: rodar e ver passar**

Run: `npm run check:dashboard-funnel:db`
Expected: `✅ Dashboard by funnel (database): 10 checks passed.` São 9 casos com o 3b.

Run: `npm run check:painel && npm run typecheck`
Expected: verdes. O `git grep -n "SalesPeriod\|rangeStart" -- src scripts` tem que voltar vazio.

- [ ] **Step 7: README e guia 06**

- No README, no parágrafo do Painel:
  - "e 'Período' (Mês, 30 dias, Ano, Tudo)" passa a "e 'Período' (Mês, 30 dias, Ano, Tudo ou 'Personalizado': de/até
    pelo calendário, em dias de Brasília com o 'até' inteiro; `resolveDashboardPeriod`, em
    `src/lib/dashboard-period.ts`)";
  - entra a frase: "Com `from`/`to` na URL, eles vencem o `period`, e um par inválido volta a Mês. As metas (do mês) e a
    tendência (6 meses) não seguem o período, e a tela avisa. Os 'mais orçados' contam as propostas criadas no período,
    as 'cidades' as oportunidades criadas, e os ganhos pela data de fechamento; cada cartão diz isso".
- No guia 06, a lista do `check:dashboard-funnel:db` ganha o item: "um período personalizado conta o dia 'até'
  inteiro, em Brasília: 23:30 entra e 00:00 do dia seguinte fica fora, nos cartões, no relatório, no ranking, nos
  'mais orçados' e nas cidades".

- [ ] **Step 8: commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:dashboard-funnel:db && npm run check:datas-brasilia:db` (com `</dev/null`)

```bash
git add src/lib/crm/closed-in.ts src/lib/queries/sales-report.ts src/lib/queries/insights.ts src/lib/queries/dashboard-extra.ts src/lib/assistant/tools.ts "src/app/[locale]/app/page.tsx" src/components/dashboard/dashboard-period.tsx src/components/crm/date-range-picker.tsx src/messages/pt.json src/messages/en.json CLAUDE.md scripts/check-dashboard-funnel-db.ts README.md docs/guia/06-antes-de-commitar.md
git commit -m "[Painel] - Filtra o Painel por um período de/até escolhido no calendário" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: o Valor pelo preço do produto

**Files:**
- Create: `src/lib/crm/value-from-product.ts`
- Modify: `scripts/check-painel.ts` (2 casos), `src/components/crm/new-opportunity-form.tsx` (~:3, :101, :284–300,
  :359, :461), `src/components/crm/opportunity-form.tsx` (~:3, :81, :173–178, :242)
- Modify: guia 06 (o parágrafo do `check:painel` cita o Valor)

**Interfaces:**
- Produces:
  - `type ValueOwner = "empty" | "product" | "user"` e `type ValueState = { value: number; owner: ValueOwner }`;
  - `valueFromProduct(state, price)`, `valueFromTyping(value)` e `initialValueState(saved)`.

- [ ] **Step 1: os casos no `check-painel.ts` (vão falhar: o módulo não existe)**

Import:

```ts
import { initialValueState, valueFromProduct, valueFromTyping } from "../src/lib/crm/value-from-product";
```

Os casos, no fim do array:

```ts
  {
    name: "the Valor from the product: the spec's table (empty fills, product corrects or clears, user never changes)",
    fn: () => {
      const empty = { value: 0, owner: "empty" } as const;
      assert.deepEqual(valueFromProduct(empty, 1500), { value: 1500, owner: "product" }, "empty → fills");
      assert.deepEqual(valueFromProduct({ value: 1500, owner: "product" }, 900), { value: 900, owner: "product" }, "autofilled → another price");
      assert.deepEqual(valueFromProduct({ value: 1500, owner: "product" }, null), { value: 0, owner: "empty" }, "autofilled → product without price clears");
      assert.deepEqual(valueFromProduct({ value: 1500, owner: "product" }, 0), { value: 0, owner: "empty" }, "price 0 is no price");
      assert.deepEqual(valueFromProduct({ value: 2000, owner: "user" }, 1500), { value: 2000, owner: "user" }, "typed → kept");
      assert.deepEqual(valueFromProduct({ value: 2000, owner: "user" }, null), { value: 2000, owner: "user" }, "typed → kept on clear");
      assert.deepEqual(valueFromProduct(empty, null), empty, "empty + no price → nothing");
      assert.deepEqual(valueFromProduct(empty, Number.NaN), empty, "NaN is no price");
    },
  },
  {
    name: "typing makes the Valor the person's; erasing it makes it empty again; a saved value above 0 is the person's",
    fn: () => {
      assert.deepEqual(valueFromTyping(1200), { value: 1200, owner: "user" });
      assert.deepEqual(valueFromTyping(0), { value: 0, owner: "empty" });
      assert.deepEqual(valueFromProduct(valueFromTyping(0), 1500), { value: 1500, owner: "product" });
      assert.deepEqual(initialValueState(3000), { value: 3000, owner: "user" });
      assert.deepEqual(initialValueState(0), { value: 0, owner: "empty" });
      assert.deepEqual(initialValueState(Number.NaN), { value: 0, owner: "empty" });
    },
  },
```

O comentário do topo do script já cita o `value-from-product.ts`.

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:painel`
Expected: falha de import (`../src/lib/crm/value-from-product`).

- [ ] **Step 3: `src/lib/crm/value-from-product.ts`**

```ts
/**
 * Who the opportunity's Valor belongs to (spec 2026-12-09-painel-periodo-ganhas, §2): "empty" (blank or 0), "product"
 * (filled from the chosen product's price and not touched since) or "user" (typed). A product fills, corrects or clears
 * only a value it filled itself — so picking the wrong product and then the right one leaves the right price — and a
 * typed value never changes on its own. Pure: check:painel imports it.
 */
export type ValueOwner = "empty" | "product" | "user";
export type ValueState = { value: number; owner: ValueOwner };

/** The Valor after the product changes to one with `price` (null, 0 or NaN: no price, or the product was cleared). */
export function valueFromProduct(state: ValueState, price: number | null | undefined): ValueState {
  if (state.owner === "user") return state;
  const p = typeof price === "number" && Number.isFinite(price) && price > 0 ? price : 0;
  if (p > 0) return { value: p, owner: "product" };
  return state.owner === "product" ? { value: 0, owner: "empty" } : state;
}

/** The Valor after the person types: theirs above 0, empty again when erased (the next product fills it). */
export function valueFromTyping(value: number): ValueState {
  return Number.isFinite(value) && value > 0 ? { value, owner: "user" } : { value: 0, owner: "empty" };
}

/** The Valor of a saved opportunity when its form opens: a saved value above 0 is the person's. */
export function initialValueState(saved: number): ValueState {
  return valueFromTyping(saved);
}
```

- [ ] **Step 4: rodar e ver passar**

Run: `npm run check:painel`
Expected: `✅ Painel (pure parts): 9 checks passed.`

- [ ] **Step 5: o formulário de nova oportunidade**

`new-opportunity-form.tsx`:
- `useRef` entra no import do React, mais
  `import { valueFromProduct, valueFromTyping, type ValueState } from "@/lib/crm/value-from-product";`;
- depois do `pPriceKey` (~:102):

```ts
  // Who owns the Valor (value-from-product.ts): a product fills or corrects only a value it filled; a typed one is the
  // person's. The ref is read in handlers only; the key restarts the uncontrolled MoneyInput with the new value, and the
  // restart never calls onValueChange, so it never marks the value as typed.
  const valueOwner = useRef<ValueState>({ value: 0, owner: "empty" });
  const [valueShown, setValueShown] = useState({ key: 0, value: 0 });
  function applyProductPrice(price: number | null) {
    const prev = valueOwner.current;
    const next = valueFromProduct(prev, price);
    valueOwner.current = next;
    if (next.value !== prev.value) {
      setValue("value", next.value > 0 ? String(next.value) : "");
      setValueShown((s) => ({ key: s.key + 1, value: next.value }));
    }
  }
```

  A função fica depois do `useForm`, porque usa o `setValue`. O `ref` e o `useState` ficam junto dela.

- o Valor (~:359):

```tsx
            <MoneyInput
              key={valueShown.key}
              id="value"
              defaultValue={valueShown.value}
              onValueChange={(n) => {
                setValue("value", String(n));
                valueOwner.current = valueFromTyping(n);
              }}
            />
```

- o produto (~:461):

```tsx
              onChange={(next) => {
                setValue("productServiceId", next, { shouldDirty: true });
                applyProductPrice(productOpts.find((p) => p.id === next)?.price ?? null);
              }}
```

- o cadastro rápido (`addProduct`, ~:297), logo depois do `setValue("productServiceId", r.id, …)`:

```ts
        applyProductPrice(pPrice > 0 ? pPrice : null);
```

- [ ] **Step 6: o formulário de edição**

`opportunity-form.tsx`:
- `useRef` entra no import do React, mais
  `import { initialValueState, valueFromProduct, valueFromTyping, type ValueState } from "@/lib/crm/value-from-product";`;
- depois do `useForm` (~:74):

```ts
  // Who owns the Valor (value-from-product.ts): a saved value above 0 is the person's; a 0 is filled by the product.
  const savedValue = Number(defaultValues.value) || 0;
  const valueOwner = useRef<ValueState>(initialValueState(savedValue));
  const [valueShown, setValueShown] = useState({ key: 0, value: savedValue });
  function applyProductPrice(price: number | null) {
    const prev = valueOwner.current;
    const next = valueFromProduct(prev, price);
    valueOwner.current = next;
    if (next.value !== prev.value) {
      setValue("value", next.value > 0 ? String(next.value) : "0");
      setValueShown((s) => ({ key: s.key + 1, value: next.value }));
    }
  }
```

- o Valor (~:173):

```tsx
            <MoneyInput
              key={valueShown.key}
              id="value"
              defaultValue={valueShown.value}
              onValueChange={(n) => {
                setValue("value", String(n));
                valueOwner.current = valueFromTyping(n);
              }}
            />
```

- o produto (~:242):

```tsx
              onChange={(next) => {
                setValue("productServiceId", next, { shouldDirty: true });
                applyProductPrice(productServices.find((p) => p.id === next)?.price ?? null);
              }}
```

- conferir no `updateOpportunity` como o `value` vazio é lido. Se ele faz `Number(values.value || 0)`, o `"0"` e o `""`
  dão 0.

- [ ] **Step 7: guia 06 e commit**

O parágrafo do `check:painel` ganha o item: "de quem é o Valor da oportunidade (`valueFromProduct`): vazio é preenchido;
o preenchido pelo produto troca ou limpa; o digitado nunca muda; um valor salvo maior que 0 é da pessoa".

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:dashboard-funnel:db` (com `</dev/null`)

```bash
git add src/lib/crm/value-from-product.ts scripts/check-painel.ts src/components/crm/new-opportunity-form.tsx src/components/crm/opportunity-form.tsx docs/guia/06-antes-de-commitar.md
git commit -m "[CRM] - Preenche o Valor da oportunidade pelo preço do produto escolhido" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: conferência na tela, mutações e PR em rascunho

- [ ] **Step 1: conferência local, no Chrome de automação, com o OK do Eduardo pela caixa**

O servidor local é a porta 3000, e a empresa é a de testes local.
- **Painel:**
  - "Personalizado" abre o calendário sem os atalhos;
  - escolher 01 → 09 põe `?from=…&to=…` na URL, sem o `period`;
  - o botão mostra "01/12 – 09/12", e nenhum botão fixo fica marcado;
  - o aviso das metas e da tendência aparece;
  - clicar em "Mês" apaga o intervalo, e o "x" do calendário também;
  - `?from=2026-12-09&to=2026-12-01` mostra Mês, sem erro;
  - as legendas aparecem;
  - medir a 375, 1024 e 1440 px e tirar os prints, com a janela à frente (`visibilityState` "visible").
- **Valor:** é só escolher, sem salvar, então não grava nada.
  - escolher um produto com preço → o Valor recebe o preço;
  - trocar o produto → o Valor troca;
  - limpar o produto → o Valor volta a vazio;
  - digitar um valor → trocar o produto não muda o Valor;
  - na edição de uma oportunidade com Valor salvo, trocar o produto não muda o Valor.
- O cadastro rápido grava um produto, então só entra com o OK pela caixa, dado para aquele clique.

- [ ] **Step 2: mutações**

Cada mutação no alvo derruba o seu check. O script fica em `$S/fix/mut-painel.js`, com `ONLY=Mx`, e devolve o arquivo
original no fim.

| # | Mutação | Cai em |
|---|---|---|
| M1 | `brasiliaDayInterval` sem o `from > to` | check:painel (from > to) |
| M2 | `brasiliaDayEnd` sem o `+ DAY_MS` | check:painel (fim 03:00Z do dia seguinte) e o caso 9 |
| M3 | `brasiliaDayRange` com `lte = brasiliaDayEnd(to)`, sem o − 1 ms | check:painel (saída igual) |
| M4 | resolvedor: o `period` vence o `from/to` | check:painel (precedência) |
| M5 | resolvedor: o par inválido cai no `period` em vez do padrão | check:painel ("not YEAR") |
| M6 | `closedInPeriod` ignorando o `lt` | caso 9 (cartão: só a das 23:30) |
| M7 | `getTopProducts` ignorando o `lt` | caso 9 (mais orçados) |
| M8 | `getTopLocations` ignorando o `lt` | caso 9 (cidades) |
| M9 | `valueFromProduct`: `product` não troca para o novo preço | check:painel (autofilled → another price) |
| M10 | `valueFromProduct`: sem o `if (state.owner === "user")` | check:painel (typed → kept) |

- [ ] **Step 3: PR em rascunho**

```bash
git push -u origin feature/painel-periodo-ganhas
gh pr create --draft --base main --title "[Painel] - Período de/até e Valor pelo preço do produto" --body-file "$S/fix/pr-body-painel1.md"
```

O corpo do PR:
- o que muda, para quem usa;
- a precedência;
- a tabela do Valor;
- os checks, com as saídas;
- as mutações;
- os prints (sem dados reais, sem id de empresa);
- "Sem migration".

Ele vai ao auditor. O `gh pr ready` só sai com o APROVADO e o validate verde.

---

## Self-review

- **Cobertura da spec:**
  - §1 está nas Tasks 1 e 2: o dia único, a precedência, os botões, as 5 consultas, o Copiloto, as legendas e o aviso;
  - §2 está na Task 3: a tabela, a digitação, a edição e o cadastro rápido;
  - a linha do PR 1 em §5 está nos checks e nas mutações;
  - os docs e o i18n (nit b) estão nas Tasks 1 a 3;
  - os ajustes 1 e 2 do auditor estão cobertos; o ajuste 3 e os nits a e c são do PR 2 e do PR 3.
- **Nomes conferidos entre as tasks:**
  - `PeriodRange`, `presetRange`, `resolveDashboardPeriod`, `instantFilter` e `closedInPeriod`;
  - `ValueState` e `valueFromProduct`;
  - as assinaturas `getX(org, range, pipelineId)`.
