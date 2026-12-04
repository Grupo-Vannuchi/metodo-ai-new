# Módulo Obras — PR 4c (curva S e Geral) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a aba Planejamento ganha a curva S física (previsto × realizado) e a financeira (planejado × medido × pago),
com "ver em tabela", e o Geral da obra ganha três números: previsto hoje × realizado, atividades atrasadas e a
programação da semana. Fecha a etapa 2.

**Architecture:** spec em [docs/superpowers/specs/2026-12-03-obras-etapa-2-design.md](../specs/2026-12-03-obras-etapa-2-design.md)
(§3 inteira, §4 e §6). Tudo é **calculado na leitura** por função pura nova, `src/lib/obras/scurve.ts`, a partir das
linhas do `buildSchedule`, das linhas de avanço (só `APPROVED` conta) e, para o pago, das despesas quitadas da obra.
O dia do pagamento sai de `paymentDay` (em `dates.ts`). A consulta monta a curva **com** os valores (os pesos usam) e
tira todo R$ antes de devolver para quem não pode ver. O gráfico é SVG próprio, num componente client, sem
dependência nova. **Sem migration.**

**Tech Stack:** Next.js 16, Prisma 6 (adapter PrismaPg), next-intl, tsx.

## Global Constraints

- Tudo que já vale:
  - `tenantDb`, e `organizationId` à mão dentro de transação (guia 03);
  - i18n pt/en com as mesmas chaves;
  - o nome do módulo é "Obras", e o ERP de referência nunca aparece em código, i18n, commit ou PR.
- **Páginas:** nenhuma página nova. A ficha já chama `guardArea`.
- **Permissões (spec §4), resolvidas na página e passadas por prop:**
  - quem tem a tela `obras` vê a curva física e os números do Geral;
  - planejado e medido em R$: OWNER/ADMIN ou tela `finance` (`showValue`, a regra do valor do contrato);
  - pago: só a tela `finance` (`canUseScreen(ctx, "finance")`, que exige o módulo Financeiro instalado);
  - sem permissão, o R$ **não sai do servidor**: a consulta devolve os pontos com `plannedValue`, `measuredValue` e
    `paidValue` nulos, e não lê as despesas.
- **Fórmulas (spec §3):**
  - fração planejada: 0 antes do início, 1 do fim em diante e `(d − a + 1) / n` no meio;
  - pesos: os de `activityWeights` (pelo valor se **todas** as atividades com datas têm valor > 0, senão pela
    duração), sem mudança;
  - % realizado na data `d` = o do RDO `APPROVED` de dia mais recente **≤ d** (0 antes de qualquer um).
- **Eixo:**
  - do menor início ao maior entre o maior fim e o "hoje" da curva;
  - um ponto por semana (segunda a domingo, valor do domingo);
  - por mês acima de 104 semanas;
  - sem curva acima de 240 meses (20 anos);
  - o "hoje" de obra `DONE`/`ARCHIVED` é o maior entre o maior fim e o último RDO aprovado.
- Commits `[Obras] - …`, com as cinco checagens antes de cada um. PR em rascunho, e o auditor revisa antes do ready.

## Decisões deste plano, para o auditor

1. **Arredondamento.**
   - Pontos da curva: % com uma casa, para baixo (`floor1`, com folga de 1e-6 para o erro do ponto flutuante).
   - "Hoje" da curva e números do Geral: inteiro para baixo, como o % do grupo. O cabeçalho da curva e o Geral mostram
     o mesmo número.
   - R$ em centavos (`Math.round`).
2. **Pontos realizados.** O realizado, o medido e o pago de um ponto usam o dia `min(domingo, hoje da curva)`. O
   ponto cuja semana (ou mês) começa depois do "hoje" fica nulo e não é desenhado.
3. **O último ponto do pago soma todos os pagamentos.** A spec pede isso para obra encerrada ("pagamento posterior
   entra no último ponto"). Generalizei para o último ponto com dia realizado. Assim, o fim da linha do pago bate com
   o cartão "Pago" do Geral, que soma todas as despesas quitadas da obra. Pagamento anterior ao primeiro ponto já
   entra nele, porque a conta é acumulada.
4. **Despesa quitada sem `settledAt`** (só dado antigo; o formulário e o "marcar como pago" sempre gravam): usa o
   `dueDate`, pela mesma regra do `paymentDay`. Assim a linha do pago continua batendo com o cartão do Geral.
5. **Financeira só com valor em alguma atividade** (spec §3). Sem nenhum valor, não há gráfico financeiro, nem a
   linha do pago, mesmo para quem tem `finance`.
6. **Gráfico (skill de visualização):**
   - uma escala por gráfico, nunca dois eixos: por isso são dois gráficos;
   - linhas de 2 px, ponto final de raio 4 com anel da cor do fundo, grade fina e linha fina no "hoje";
   - a cor segue a série nos dois gráficos (previsto/planejado azul, realizado/medido laranja, pago verde-água), as
     três primeiras cores da paleta validada. Rodei o validador contra `#ffffff` e `#111113`: passa em todos os
     pares nos dois temas. No claro, o laranja e o verde-água ficam abaixo de 3:1, e a legenda e a tabela cobrem;
   - legenda sempre visível. O cabeçalho dá os números de hoje. Não há rótulo em cada ponto;
   - cursor vertical com dica (mouse e setas do teclado), e todo valor também está em "Ver em tabela";
   - o SVG é desenhado na largura real da caixa (`ResizeObserver`), para o texto continuar com 11 px no celular.
7. **Os três pontos do auditor no #337:**
   - o espaço em `const same =(a` entra na T3;
   - o `progress_invalid` antes do `locked` entra na T2: com linha inválida, o `saveRdo` reconfere dentro da
     transação se o RDO ainda é o rascunho daquela versão e, se não for, responde `locked`/`conflict` como sem avanço.
     Não tem caso no ponta a ponta, porque a corrida não é determinística; fica a revisão;
   - o "Anterior aprovado" pelo dia **salvo** **fica como está**. A curva não usa essa função: usa `approvedHistory`,
     com `≤ d`, no servidor. Corrigir pediria remontar o editor a cada salvamento (o `key={rdo.version}` já remonta,
     e o foco se perderia no meio da digitação) ou mandar o histórico inteiro para o aparelho. Vai como uma frase no
     guia 04.
8. **Geral de obra encerrada:** previsto e realizado usam o mesmo "hoje" da curva. A programação da semana usa a
   semana de hoje (normalmente vazia numa obra encerrada).

## Parecer do auditor sobre 447f14f (04/12/2026): aprovado com 4 ajustes

As decisões 1 a 8 foram aceitas. Os ajustes entram no código, e o que está escrito abaixo prevalece sobre o código
das tasks:
1. **A dica não arredonda para cima.** O `LineChart` recebe `tickFormat` (o eixo) separado de `valueFormat` (a
   dica). Na física, a dica usa o % com uma casa, como a tabela. Na financeira, usa o `formatBRL` completo, e o
   compacto fica só no eixo.
2. **O "hoje" de obra encerrada nunca passa de hoje:** `min(today, max(maior fim, último aprovado))`. Tem caso no
   `check:obras` e uma linha na §3 da spec, no mesmo commit da T1.
3. **As séries realizadas param em hoje também no desenho:** realizado, medido e pago ficam no x de
   `min(p.day, asOf)`; previsto e planejado continuam no domingo. O valor do ponto não muda.
4. **A M15 cai:** o caso 3b do ponta a ponta usa uma empresa com Obras e **sem** o Financeiro ativo, com uma despesa
   quitada da obra posta direto no banco. O dono vê Planejado e Medido, mas não a coluna Pago, e o payload cru tem
   `"paidValue":null` e nenhum `paidValue` seguido de número.

Nits aceitos:
- a. o rótulo "Hoje" com `textAnchor="end"` (x − 4) na metade direita;
- b. o rótulo "Fim" em obra encerrada (+1 chave; total 25, 4162);
- c. o realizado de hoje (inteiro) e o dos pontos (uma casa) chegam a 100 só com todas as atividades em 100, como o
  % do grupo: senão, no máximo 99 e 99,9.

## Mapa de arquivos

| Arquivo | O quê |
|---|---|
| `src/lib/obras/scurve.ts` (novo) | eixo, fração, histórico do aprovado, curva, `withoutValues`, `curveToday`, `planNumbers` |
| `src/lib/obras/dates.ts` | `paymentDay` |
| `scripts/check-obras.ts` | casos da curva e do dia do pagamento |
| `src/lib/queries/obra-activities.ts` | `readPayments`, `lastApprovedDay`, `listObraSchedule` com a curva, `obraPlanNumbers` |
| `src/app/actions/rdo.ts` | ponto 2 do auditor |
| `src/app/[locale]/app/obras/[id]/page.tsx` | passa as permissões; curva na Planejamento; números no Geral |
| `src/components/obras/obra-curves.tsx` (novo) | os dois gráficos, a legenda, a dica e a tabela |
| `src/components/obras/obra-plan-summary.tsx` (novo) | os três números do Geral |
| `src/components/obras/rdo-editor.tsx` | ponto 1 do auditor |
| `src/messages/pt.json`, `en.json` | `obras.curve.*` (16) e `obras.general.*` (+8) |
| guias 04 e 06, README §7, `modules.ts`, `CLAUDE.md` | documentação |

---

### Task 1: núcleo puro (curva, Geral e dia do pagamento)

**Files:**
- Create: `src/lib/obras/scurve.ts`
- Modify: `src/lib/obras/dates.ts` (fim do arquivo)
- Test: `scripts/check-obras.ts`

**Interfaces:**
- Consumes: `activityWeights`, `scheduleDays`, `ScheduleRow`, `ScheduleSituation`, `WeightBasis` (schedule.ts);
  `ProgressEntry` (progress.ts); `brasiliaDay` (dates.ts).
- Produces:
  - `paymentDay(at: Date): string`;
  - `addDays(day, n)`, `weekOf(day) → { monday, sunday }`, `monthOf(day) → { first, last }`;
  - `plannedFraction(start, end, d): number`;
  - `curveAxis(first, last): { step: "week" | "month"; periods: CurvePeriod[] } | null`;
  - `approvedHistory(entries): (activityId: string, d: string) => number`;
  - `type Payment = { day: string; amount: number }`;
  - `type SCurvePoint`, `type SCurve`, `type SCurveResult = SCurve | { tooLong: true } | null`;
  - `buildSCurve({ rows, entries, payments, asOf }): SCurveResult`;
  - `withoutValues(curve: SCurveResult): SCurveResult`;
  - `curveToday(today, closed, lastApproved, rows): string`;
  - `type PlanNumbers`, `planNumbers(rows, entries, asOf, today): PlanNumbers | null`;
  - `SCURVE_MAX_WEEKS = 104`, `SCURVE_MAX_MONTHS = 240`, `WEEK_PLAN_MAX = 30`.

- [ ] **Step 1: escrever os casos (falham, o módulo não existe)**

No `scripts/check-obras.ts`, acrescentar `paymentDay` ao import de `../src/lib/obras/dates` e um import novo:

```ts
import {
  addDays,
  weekOf,
  monthOf,
  plannedFraction,
  curveAxis,
  approvedHistory,
  buildSCurve,
  withoutValues,
  curveToday,
  planNumbers,
  type SCurve,
} from "../src/lib/obras/scurve";
```

E os casos logo depois do último `check(` do avanço (`"progress labels: …"`), antes da planilha. Eles usam os
auxiliares `act`, `dd`, `dated`, `buildSchedule` e `scheduleProgress` que já estão no arquivo:

```ts
check("payment day: the form's UTC midnight is that day; any other instant is its Brasília day", () => {
  assert.equal(paymentDay(new Date("2026-11-09T00:00:00.000Z")), "2026-11-09");
  assert.equal(paymentDay(new Date("2026-11-09T02:59:59.000Z")), "2026-11-08");
  assert.equal(paymentDay(new Date("2026-11-09T03:00:00.000Z")), "2026-11-09");
  // "Mark as paid" exactly at 21:00:00.000 in Brasília on 09/11 reads as the form's 10/11 (accepted, spec §3).
  assert.equal(paymentDay(new Date("2026-11-10T00:00:00.000Z")), "2026-11-10");
});

check("curve calendar: weeks Monday to Sunday, months to their last day, days across the year", () => {
  for (const d of ["2026-11-30", "2026-12-04", "2026-12-06"]) {
    assert.deepEqual(weekOf(d), { monday: "2026-11-30", sunday: "2026-12-06" });
  }
  assert.deepEqual(monthOf("2024-02-10"), { first: "2024-02-01", last: "2024-02-29" });
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});

check("curve: planned fraction 0 before the start, linear counting both ends, 1 from the end on", () => {
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-01"), 0);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-02"), 1 / 7);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-05"), 4 / 7);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-08"), 1);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-20"), 1);
});

check("curve axis: a point per week up to 104, then per month up to 240, then none", () => {
  const w = curveAxis("2026-11-04", "2026-11-30");
  assert.equal(w?.step, "week");
  assert.deepEqual(w?.periods.map((p) => [p.from, p.day]), [
    ["2026-11-02", "2026-11-08"],
    ["2026-11-09", "2026-11-15"],
    ["2026-11-16", "2026-11-22"],
    ["2026-11-23", "2026-11-29"],
    ["2026-11-30", "2026-12-06"],
  ]);
  assert.equal(curveAxis("2024-01-01", "2025-12-28")?.periods.length, 104);
  const m = curveAxis("2024-01-01", "2025-12-29");
  assert.equal(m?.step, "month");
  assert.equal(m?.periods.length, 24);
  assert.deepEqual(m?.periods[0], { from: "2024-01-01", day: "2024-01-31" });
  assert.equal(m?.periods[23].day, "2025-12-31");
  assert.equal(curveAxis("2000-01-01", "2019-12-31")?.periods.length, 240);
  assert.equal(curveAxis("2000-01-01", "2020-01-01"), null);
});

const pe = (activityId: string, day: string, percent: number, status: ProgressStatus) => ({ activityId, day, percent, status });
const historyEntries = [
  pe("x", "2026-11-05", 50, "APPROVED"),
  pe("x", "2026-11-12", 80, "APPROVED"),
  pe("x", "2026-11-20", 90, "SUBMITTED"),
  pe("x", "2026-11-21", 95, "DRAFT"),
];

check("curve: the % on a day is the approved RDO of the latest day up to it; submitted and draft never count", () => {
  const p = approvedHistory(historyEntries);
  assert.deepEqual(
    ["2026-11-04", "2026-11-05", "2026-11-11", "2026-11-12", "2026-12-31"].map((d) => p("x", d)),
    [0, 50, 50, 80, 80],
  );
  assert.equal(p("nobody", "2026-12-31"), 0);
  // On the last day it is the official % of the schedule.
  assert.equal(p("x", "2026-12-31"), officialProgress(historyEntries).get("x")?.percent);
});

// Two one-week activities: X 02–08/11 (R$ 700) and Y 09–15/11 (R$ 300). Weights by value: 0.7 and 0.3.
const curveRecords = (yBudget: number | null = 300, xBudget: number | null = 700) => [
  act("x", null, 1, dated("2026-11-02", "2026-11-08", xBudget)),
  act("y", null, 2, dated("2026-11-09", "2026-11-15", yBudget)),
];
const curveOf = (
  entries: ProgressEntry[],
  asOf: string,
  payments: { day: string; amount: number }[] | null = null,
  records = curveRecords(),
) => buildSCurve({ rows: buildSchedule(records, asOf, scheduleProgress(entries)), entries, payments, asOf }) as SCurve;
const curveEntries = [pe("x", "2026-11-05", 50, "APPROVED"), pe("y", "2026-11-10", 100, "SUBMITTED")];
const payments = [
  { day: "2026-11-09", amount: 100 },
  { day: "2026-11-03", amount: 50 },
  { day: "2026-11-25", amount: 7 },
];

check("curve: physical planned by the weights, actual only from approved RDOs, up to the curve's today", () => {
  const c = curveOf(curveEntries, "2026-11-18");
  assert.equal(c.step, "week");
  assert.equal(c.weightsBy, "budget");
  assert.deepEqual(c.points.map((p) => p.day), ["2026-11-08", "2026-11-15", "2026-11-22"]);
  assert.deepEqual(c.points.map((p) => p.planned), [70, 100, 100]);
  assert.deepEqual(c.points.map((p) => p.actual), [35, 35, 35]);
  assert.deepEqual(c.now, { planned: 100, actual: 35 });
  const approved = curveOf([curveEntries[0], pe("y", "2026-11-10", 100, "APPROVED")], "2026-11-18");
  assert.deepEqual(approved.points.map((p) => p.actual), [35, 65, 65]);
});

check("curve: a period that starts after the curve's today has no actual, measured nor paid", () => {
  const c = curveOf(curveEntries, "2026-11-06", payments);
  assert.deepEqual(c.points.map((p) => p.day), ["2026-11-08", "2026-11-15"]);
  // The first point is the last one with a real day: it takes every payment (decision 3), the later ones included.
  assert.deepEqual(c.points.map((p) => [p.actual, p.measuredValue, p.paidValue]), [
    [35, 350, 157],
    [null, null, null],
  ]);
});

check("curve: financial planned and measured by value; paid by day, every payment in the last point", () => {
  const c = curveOf(curveEntries, "2026-11-18", payments);
  assert.equal(c.financial, true);
  assert.equal(c.paid, true);
  assert.equal(c.withoutBudget, 0);
  assert.deepEqual(c.points.map((p) => p.plannedValue), [700, 1000, 1000]);
  assert.deepEqual(c.points.map((p) => p.measuredValue), [350, 350, 350]);
  // 03/11 in the first week, the Monday 09/11 in the second, the 25/11 (after today) in the last point.
  assert.deepEqual(c.points.map((p) => p.paidValue), [50, 150, 157]);
  assert.equal(curveOf(curveEntries, "2026-11-18").paid, false);
});

check("curve: one activity without value → weights by duration; the financial counts it zero and says so", () => {
  const c = curveOf(curveEntries, "2026-11-18", null, curveRecords(null));
  assert.equal(c.weightsBy, "duration");
  assert.deepEqual(c.points.map((p) => p.planned), [50, 100, 100]);
  assert.equal(c.withoutBudget, 1);
  assert.deepEqual(c.points.map((p) => p.plannedValue), [700, 700, 700]);
  // Measured by the value, never by the weight (here the duration: 7 days).
  assert.deepEqual(c.points.map((p) => p.measuredValue), [350, 350, 350]);
  const none = curveOf(curveEntries, "2026-11-18", payments, curveRecords(null, null));
  assert.equal(none.financial, false);
  assert.equal(none.paid, false);
  assert.deepEqual(none.points.map((p) => [p.plannedValue, p.measuredValue, p.paidValue]), [
    [null, null, null],
    [null, null, null],
    [null, null, null],
  ]);
});

check("curve: no dated activity → no curve; more than 20 years → too long", () => {
  assert.equal(buildSCurve({ rows: buildSchedule([act("g", null, 1)], "2026-12-04"), entries: [], payments: null, asOf: "2026-12-04" }), null);
  const long = buildSchedule([act("l", null, 1, dated("2000-01-01", "2026-12-31"))], "2026-12-04");
  assert.deepEqual(buildSCurve({ rows: long, entries: [], payments: null, asOf: "2026-12-04" }), { tooLong: true });
});

check("curve: without permission every amount goes, the physical curve stays", () => {
  const c = withoutValues(curveOf(curveEntries, "2026-11-18", payments)) as SCurve;
  assert.equal(c.financial, false);
  assert.equal(c.paid, false);
  assert.equal(c.withoutBudget, 0);
  assert.deepEqual(c.points.map((p) => [p.planned, p.actual, p.plannedValue, p.measuredValue, p.paidValue]), [
    [70, 35, null, null, null],
    [100, 35, null, null, null],
    [100, 35, null, null, null],
  ]);
  assert.equal(withoutValues(null), null);
  assert.deepEqual(withoutValues({ tooLong: true }), { tooLong: true });
});

check("curve today: today for an open obra; a closed one stops at its last end or last approved RDO", () => {
  const rows = buildSchedule([act("c", null, 1, dated("2025-01-06", "2025-01-12", 100))], "2026-12-04");
  assert.equal(curveToday("2026-12-04", false, null, rows), "2026-12-04");
  assert.equal(curveToday("2026-12-04", true, null, rows), "2025-01-12");
  assert.equal(curveToday("2026-12-04", true, "2025-02-03", rows), "2025-02-03");
  const closed = buildSCurve({ rows, entries: [], payments: [{ day: "2026-11-20", amount: 10 }], asOf: "2025-01-12" }) as SCurve;
  assert.deepEqual(closed.points.map((p) => [p.day, p.paidValue]), [["2025-01-12", 10]]);
});

check("Geral: planned × actual today (whole, rounded down), late activities and this week's plan (up to 30)", () => {
  const c = buildSchedule(curveRecords(), "2026-12-04", scheduleProgress(curveEntries));
  const n = planNumbers(c, curveEntries, "2026-12-04", "2026-12-04");
  assert.deepEqual([n?.planned, n?.actual, n?.late], [100, 35, 2]);
  assert.deepEqual(n?.week, { monday: "2026-11-30", sunday: "2026-12-06", items: [], more: 0 });
  const week = [
    act("r", null, 1, dated("2026-11-01", "2026-11-30")), // ends on the Monday: in
    act("p", null, 2, dated("2026-12-06", "2026-12-30")), // starts on the Sunday: in
    act("o", null, 3, dated("2026-11-01", "2026-11-29")), // ended the Sunday before: out
    act("n", null, 4, dated("2026-12-07", "2026-12-10")), // starts the next Monday: out
    ...Array.from({ length: 30 }, (_, i) => act(`z${i}`, null, 5 + i, dated("2026-12-01", "2026-12-02"))),
  ];
  const w = planNumbers(buildSchedule(week, "2026-12-04"), [], "2026-12-04", "2026-12-04");
  assert.deepEqual(w?.week.items.slice(0, 2).map((i) => [i.code, i.name, i.percent, i.situation]), [
    ["1", "R", 0, "late"],
    ["2", "P", 0, "onTime"],
  ]);
  assert.equal(w?.week.items.length, 30);
  assert.equal(w?.week.more, 2);
  assert.equal(planNumbers(buildSchedule([act("g", null, 1)], "2026-12-04"), [], "2026-12-04", "2026-12-04"), null);
});
```

No import de `../src/lib/obras/progress`, acrescentar `officialProgress` (se ainda não estiver), `ProgressEntry` e
`ProgressStatus` como tipos.

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:obras`
Expected: FAIL, porque `../src/lib/obras/scurve` não existe e `paymentDay` não é exportado.

- [ ] **Step 3: `paymentDay` no fim de `src/lib/obras/dates.ts`**

```ts
/**
 * The Brasília day a payment counts on (spec etapa 2 §3). `settledAt` holds two things: the entry form's date input
 * saves UTC midnight of the chosen day (that day), while "mark as paid" and the payroll save an instant (its Brasília
 * day). An instant exactly at UTC midnight (21:00:00.000 in Brasília) reads as the next day: accepted.
 */
export function paymentDay(at: Date): string {
  const iso = at.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : brasiliaDay(at);
}
```

- [ ] **Step 4: criar `src/lib/obras/scurve.ts`**

```ts
/**
 * The S curve of an obra's schedule and the numbers of its Geral tab (spec etapa 2 §3), pure (no server-only):
 * check:obras, the queries and the screen use it. Computed on each read from buildSchedule's rows, the RDO progress
 * lines (only APPROVED counts, as of each day) and, for the paid line, the obra's settled expenses by paymentDay.
 */
import {
  activityWeights,
  scheduleDays,
  type ScheduleRow,
  type ScheduleSituation,
  type WeightBasis,
} from "@/lib/obras/schedule";
import type { ProgressEntry } from "@/lib/obras/progress";

/** Weekly points up to this many; monthly past it (spec §3). */
export const SCURVE_MAX_WEEKS = 104;
/** 20 years of monthly points; past it the curve is not drawn and the screen asks to check the dates. */
export const SCURVE_MAX_MONTHS = 240;
/** Activities listed in the Geral's "this week" (the rest by the link to the Planejamento tab). */
export const WEEK_PLAN_MAX = 30;

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Down to one decimal, with room for floating point (99.99999999 of a sum of 100s is 100). */
const floor1 = (x: number) => Math.floor(x * 10 + 1e-6) / 10;
const floor0 = (x: number) => Math.floor(x + 1e-6);
const cents = (x: number) => Math.round(x * 100) / 100;

export function addDays(day: string, n: number): string {
  return fromMs(toMs(day) + n * DAY_MS);
}

/** Monday and Sunday of the week (Monday to Sunday) of `day`. */
export function weekOf(day: string): { monday: string; sunday: string } {
  const dow = new Date(toMs(day)).getUTCDay(); // 0 = Sunday
  const monday = addDays(day, -((dow + 6) % 7));
  return { monday, sunday: addDays(monday, 6) };
}

/** First and last day of the month of `day`. */
export function monthOf(day: string): { first: string; last: string } {
  const first = `${day.slice(0, 7)}-01`;
  const d = new Date(toMs(first));
  return { first, last: fromMs(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)) };
}

/** The planned share of an activity done on day `d` (spec §3): 0 before its start, 1 from its end on, linear between. */
export function plannedFraction(start: string, end: string, d: string): number {
  if (d < start) return 0;
  if (d >= end) return 1;
  return scheduleDays(start, d) / scheduleDays(start, end);
}

/** One point of the curve: the period it sums up (`from` … `day`), valued on `day`. */
export type CurvePeriod = { from: string; day: string };

/**
 * The points from `first` to `last` (spec §3): one per week, Monday to Sunday, valued on its Sunday; one per month,
 * valued on its last day, past SCURVE_MAX_WEEKS weeks; null past SCURVE_MAX_MONTHS months.
 */
export function curveAxis(first: string, last: string): { step: "week" | "month"; periods: CurvePeriod[] } | null {
  const weeks: CurvePeriod[] = [];
  for (let m = weekOf(first).monday; m <= last && weeks.length <= SCURVE_MAX_WEEKS; m = addDays(m, 7)) {
    weeks.push({ from: m, day: addDays(m, 6) });
  }
  if (weeks.length <= SCURVE_MAX_WEEKS) return { step: "week", periods: weeks };
  const months: CurvePeriod[] = [];
  for (let f = monthOf(first).first; f <= last && months.length <= SCURVE_MAX_MONTHS; f = addDays(monthOf(f).last, 1)) {
    months.push({ from: f, day: monthOf(f).last });
  }
  return months.length <= SCURVE_MAX_MONTHS ? { step: "month", periods: months } : null;
}

/**
 * The approved % of each activity on any day (spec §3, p_i(d)): the APPROVED RDO of the latest day up to `d`
 * included; 0 before any. A submitted or draft RDO never counts. On the last day it is officialProgress's %.
 */
export function approvedHistory(entries: readonly ProgressEntry[]): (activityId: string, d: string) => number {
  const by = new Map<string, { day: string; percent: number }[]>();
  for (const e of entries) {
    if (e.status !== "APPROVED") continue;
    const list = by.get(e.activityId);
    if (list) list.push({ day: e.day, percent: e.percent });
    else by.set(e.activityId, [{ day: e.day, percent: e.percent }]);
  }
  for (const list of by.values()) list.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return (activityId, d) => {
    const list = by.get(activityId);
    if (!list) return 0;
    let lo = 0;
    let hi = list.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].day <= d) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found === -1 ? 0 : list[found].percent;
  };
}

/** A settled expense of the obra on its paymentDay. */
export type Payment = { day: string; amount: number };

export type SCurvePoint = CurvePeriod & {
  /** Physical planned %, one decimal rounded down. */
  planned: number;
  /** Physical actual %, one decimal rounded down; null when the period starts after the curve's today. */
  actual: number | null;
  /** R$ (cents): null without a value in any activity or without permission (spec §4). */
  plannedValue: number | null;
  measuredValue: number | null;
  /** R$ (cents): null without the finance screen. */
  paidValue: number | null;
};

export type SCurve = {
  step: "week" | "month";
  /** The curve's "today" (the vertical line): see curveToday. */
  asOf: string;
  weightsBy: WeightBasis;
  /** Planned and actual on the curve's today, whole % rounded down (the same numbers as the Geral tab). */
  now: { planned: number; actual: number };
  /** Some activity has a value (and the member may see values): the financial chart exists. */
  financial: boolean;
  /** Dated activities without a value: they count zero in the financial curve, and the screen says how many. */
  withoutBudget: number;
  /** The paid line exists (finance screen and a financial chart). */
  paid: boolean;
  points: SCurvePoint[];
};

/** null = no dated activity (no curve); tooLong = more than 20 years (the screen asks to check the dates). */
export type SCurveResult = SCurve | { tooLong: true } | null;

type Dated = ScheduleRow & { start: string; end: string };

function datedActivities(rows: readonly ScheduleRow[]): Dated[] {
  return rows.filter((r): r is Dated => r.kind === "activity" && r.start !== null && r.end !== null);
}

/** The weighted physical planned and actual % on day `d` (raw, not rounded). */
function physicalAt(
  acts: readonly Dated[],
  weight: ReadonlyMap<string, number>,
  total: number,
  p: (activityId: string, d: string) => number,
  d: string,
): { planned: number; actual: number } {
  let planned = 0;
  let actual = 0;
  for (const a of acts) {
    const w = weight.get(a.id) ?? 0;
    planned += w * plannedFraction(a.start, a.end, d);
    actual += w * p(a.id, d);
  }
  return { planned: (planned / total) * 100, actual: actual / total };
}

function weigh(acts: readonly Dated[]) {
  const { by, weight } = activityWeights(acts);
  let total = 0;
  for (const a of acts) total += weight.get(a.id) ?? 0;
  return { by, weight, total };
}

/**
 * The S curve (spec §3). `rows` = buildSchedule's rows WITH the values (the weights and the financial curve use them;
 * withoutValues takes them out for whoever may not see them). `payments` = null without the finance screen. Each
 * point's actual, measured and paid use min(its day, asOf); a period starting after asOf has none. The last point that
 * has them adds every payment, so the paid line ends at the Geral's "Pago".
 */
export function buildSCurve(input: {
  rows: readonly ScheduleRow[];
  entries: readonly ProgressEntry[];
  payments: readonly Payment[] | null;
  asOf: string;
}): SCurveResult {
  const acts = datedActivities(input.rows);
  if (acts.length === 0) return null;
  let first = acts[0].start;
  let lastEnd = acts[0].end;
  for (const a of acts) {
    if (a.start < first) first = a.start;
    if (a.end > lastEnd) lastEnd = a.end;
  }
  const axis = curveAxis(first, lastEnd > input.asOf ? lastEnd : input.asOf);
  if (!axis) return { tooLong: true };

  const { by, weight, total } = weigh(acts);
  const p = approvedHistory(input.entries);
  const financial = acts.some((a) => (a.budget ?? 0) > 0);
  const payments = financial ? input.payments : null;
  const lastReal = axis.periods.findLastIndex((x) => x.from <= input.asOf);

  const points = axis.periods.map((period, i): SCurvePoint => {
    const real = period.from > input.asOf ? null : period.day < input.asOf ? period.day : input.asOf;
    let plannedValue = 0;
    let measuredValue = 0;
    for (const a of acts) {
      const v = a.budget ?? 0;
      plannedValue += v * plannedFraction(a.start, a.end, period.day);
      if (real !== null) measuredValue += (v * p(a.id, real)) / 100;
    }
    const at = physicalAt(acts, weight, total, p, period.day);
    const paid =
      payments && real !== null
        ? payments.reduce((s, x) => s + (x.day <= real || i === lastReal ? x.amount : 0), 0)
        : null;
    return {
      ...period,
      planned: floor1(at.planned),
      actual: real === null ? null : floor1(physicalAt(acts, weight, total, p, real).actual),
      plannedValue: financial ? cents(plannedValue) : null,
      measuredValue: financial && real !== null ? cents(measuredValue) : null,
      paidValue: paid === null ? null : cents(paid),
    };
  });

  const now = physicalAt(acts, weight, total, p, input.asOf);
  return {
    step: axis.step,
    asOf: input.asOf,
    weightsBy: by,
    now: { planned: floor0(now.planned), actual: floor0(now.actual) },
    financial,
    withoutBudget: acts.filter((a) => !(a.budget !== null && a.budget > 0)).length,
    paid: payments !== null,
    points,
  };
}

/** The curve without any amount (spec §4): for whoever sees neither values nor finance. The physical curve stays. */
export function withoutValues(curve: SCurveResult): SCurveResult {
  if (curve === null || "tooLong" in curve) return curve;
  return {
    ...curve,
    financial: false,
    withoutBudget: 0,
    paid: false,
    points: curve.points.map((x) => ({ ...x, plannedValue: null, measuredValue: null, paidValue: null })),
  };
}

/**
 * The curve's "today" (spec §3): today; for a DONE or ARCHIVED obra, the later of its last activity end and its last
 * approved RDO, so a closed obra's axis does not grow forever.
 */
export function curveToday(
  today: string,
  closed: boolean,
  lastApproved: string | null,
  rows: readonly ScheduleRow[],
): string {
  if (!closed) return today;
  let end = lastApproved;
  for (const a of datedActivities(rows)) if (end === null || a.end > end) end = a.end;
  return end ?? today;
}

export type WeekItem = { id: string; code: string; name: string; percent: number; situation: ScheduleSituation };
export type PlanNumbers = {
  /** Physical planned and actual on the curve's today, whole % rounded down. */
  planned: number;
  actual: number;
  /** Activities ended before today below 100%. */
  late: number;
  /** Activities with start ≤ Sunday and end ≥ Monday of today's week, in the schedule's order, up to WEEK_PLAN_MAX. */
  week: { monday: string; sunday: string; items: WeekItem[]; more: number };
};

/** The three numbers of the Geral tab (spec §3); null without a dated activity. Never a value. */
export function planNumbers(
  rows: readonly ScheduleRow[],
  entries: readonly ProgressEntry[],
  asOf: string,
  today: string,
): PlanNumbers | null {
  const acts = datedActivities(rows);
  if (acts.length === 0) return null;
  const { weight, total } = weigh(acts);
  const at = physicalAt(acts, weight, total, approvedHistory(entries), asOf);
  const { monday, sunday } = weekOf(today);
  const inWeek = acts.filter((a) => a.start <= sunday && a.end >= monday);
  const items = inWeek.slice(0, WEEK_PLAN_MAX).map((a) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    percent: a.percent ?? 0,
    situation: a.situation,
  }));
  return {
    planned: floor0(at.planned),
    actual: floor0(at.actual),
    late: acts.filter((a) => a.situation === "late").length,
    week: { monday, sunday, items, more: inWeek.length - items.length },
  };
}
```

O `findLastIndex` está no `lib` do `tsconfig` (`esnext`), e o Node 20 o tem.

- [ ] **Step 5: rodar e ver passar**

Run: `npm run check:obras`
Expected: PASS, com 59 + 13 = 72 verificações.

- [ ] **Step 6: as cinco checagens e o commit**

```bash
bash <scratchpad>/cinco.sh
git add src/lib/obras/scurve.ts src/lib/obras/dates.ts scripts/check-obras.ts
git commit -m "[Obras] - Calcula a curva S e os números do Geral"
```

---

### Task 2: o servidor (consultas, ficha e o ponto 2 do auditor)

**Files:**
- Modify: `src/lib/queries/obra-activities.ts`
- Modify: `src/app/[locale]/app/obras/[id]/page.tsx` (só os dados, nesta task)
- Modify: `src/app/actions/rdo.ts` (o `saveRdo`)

**Interfaces:**
- Consumes: tudo da T1.
- Produces:
  - `listObraSchedule(org, obraId, { withBudget, withPaid, closed }): Promise<ObraSchedule>`, com
    `ObraSchedule = { rows; weightsBy; curve: SCurveResult }`;
  - `obraPlanNumbers(org, obraId, closed): Promise<PlanNumbers | null>`.

- [ ] **Step 1: as leituras novas em `src/lib/queries/obra-activities.ts`**

Imports: acrescentar `paymentDay` ao de `@/lib/obras/dates` e:

```ts
import {
  buildSCurve,
  curveToday,
  planNumbers,
  withoutValues,
  type Payment,
  type PlanNumbers,
  type SCurveResult,
} from "@/lib/obras/scurve";
```

Antes de `listObraSchedule`:

```ts
/**
 * The obra's settled expenses on their payment day (spec §3, the paid line). Only for whoever has the finance screen
 * (the page decides). tenantDb filters the company. No `take`: a cut would give a wrong total in silence. A settled
 * entry without settledAt (old data only) counts on its due date, so the line still ends at the Geral's "Pago".
 */
async function readPayments(db: TenantDb, obraId: string): Promise<Payment[]> {
  const rows = await db.financeEntry.findMany({
    where: { obraId, type: "EXPENSE", status: "SETTLED" },
    select: { amount: true, settledAt: true, dueDate: true },
  });
  return rows.map((r) => ({ day: paymentDay(r.settledAt ?? r.dueDate), amount: Number(r.amount) }));
}

/** The day of the obra's last approved RDO (the end of a closed obra's curve, spec §3). */
async function lastApprovedDay(db: TenantDb, obraId: string): Promise<string | null> {
  const last = await db.rdo.findFirst({
    where: { obraId, status: "APPROVED" },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  return last ? dateToDay(last.date) : null;
}
```

- [ ] **Step 2: `listObraSchedule` com a curva, e `obraPlanNumbers`**

Trocar o `ObraSchedule` e o `listObraSchedule` inteiros por:

```ts
export type ObraSchedule = { rows: ScheduleRow[]; weightsBy: WeightBasis | null; curve: SCurveResult };

/**
 * The Planejamento tab (spec §1–§4): the tree with the official %, the lines waiting for approval, the situation and
 * the S curve. The weights and the financial curve use the values, so both are built with them; without `withBudget`
 * (OWNER/ADMIN or the finance screen, resolved by the page) every value, the group sums and the curve's amounts
 * included, is dropped right after, before anything reaches the client (spec §4). The expenses are only read with
 * `withPaid` (the finance screen).
 */
export async function listObraSchedule(
  organizationId: string,
  obraId: string,
  opts: { withBudget: boolean; withPaid: boolean; closed: boolean },
): Promise<ObraSchedule> {
  const db = tenantDb(organizationId);
  const [records, entries, payments, lastApproved] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    readProgressEntries(db, organizationId, obraId),
    opts.withPaid ? readPayments(db, obraId) : Promise.resolve(null),
    opts.closed ? lastApprovedDay(db, obraId) : Promise.resolve(null),
  ]);
  const today = brasiliaDay();
  const rows = buildSchedule(records, today, scheduleProgress(entries));
  const weights = activityWeights(rows);
  const curve = buildSCurve({ rows, entries, payments, asOf: curveToday(today, opts.closed, lastApproved, rows) });
  return {
    rows: opts.withBudget ? rows : rows.map((r) => ({ ...r, budget: null })),
    weightsBy: weights.weight.size > 0 ? weights.by : null,
    curve: opts.withBudget ? curve : withoutValues(curve),
  };
}

/** The Geral tab's schedule numbers (spec §3): null without a dated activity. Never a value. */
export async function obraPlanNumbers(
  organizationId: string,
  obraId: string,
  closed: boolean,
): Promise<PlanNumbers | null> {
  const db = tenantDb(organizationId);
  const [records, entries, lastApproved] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    readProgressEntries(db, organizationId, obraId),
    closed ? lastApprovedDay(db, obraId) : Promise.resolve(null),
  ]);
  if (records.length === 0) return null;
  const today = brasiliaDay();
  const rows = buildSchedule(records, today, scheduleProgress(entries));
  return planNumbers(rows, entries, curveToday(today, closed, lastApproved, rows), today);
}
```

- [ ] **Step 3: a ficha passa as permissões (dados só; a tela vem na T3)**

Em `src/app/[locale]/app/obras/[id]/page.tsx`:
- subir `const open = obra.status !== "DONE" && obra.status !== "ARCHIVED";` para logo depois do `showValue`;
- trocar a linha do `schedule` por:

```ts
  // Without showValue every amount is dropped by the query itself, before anything reaches the client (the weights
  // and the financial curve still use them, spec §3/§4); the expenses are read only with the finance screen.
  const schedule =
    tab === "planejamento"
      ? await listObraSchedule(ctx.organizationId, id, { withBudget: showValue, withPaid: canFinance, closed: !open })
      : null;
  const plan = tab === "geral" ? await obraPlanNumbers(ctx.organizationId, id, !open) : null;
```

- importar `obraPlanNumbers` junto do `listObraSchedule`;
- apagar a linha antiga do `open`, mais abaixo.

- [ ] **Step 4: o ponto 2 do auditor no `saveRdo`**

Em `src/app/actions/rdo.ts`, dentro da transação, trocar:

```ts
        const line = invalidProgressLine(rows, progress);
        if (line !== null) return { saved: false, line };
```

por:

```ts
        const line = invalidProgressLine(rows, progress);
        if (line !== null) {
          // An RDO that left DRAFT or changed version since the read above answers locked/conflict, as it would
          // without progress: a bad line there is not the person's to fix.
          const still = await tx.rdo.count({ where: { id, organizationId: org, status: "DRAFT", version } });
          return still === 0 ? { saved: false } : { saved: false, line };
        }
```

- [ ] **Step 5: as cinco checagens e o commit**

`npm run typecheck` passa mesmo sem a tela: a página ainda não lê `schedule.curve` nem `plan`. Se o lint reclamar de
`plan` sem uso, juntar esta task com a T3 num commit só.

```bash
bash <scratchpad>/cinco.sh
git add src/lib/queries/obra-activities.ts "src/app/[locale]/app/obras/[id]/page.tsx" src/app/actions/rdo.ts
git commit -m "[Obras] - Lê a curva S e o pago da obra conforme a permissão"
```

---

### Task 3: as telas (curvas, tabela, Geral) e o i18n

**Files:**
- Create: `src/components/obras/obra-curves.tsx`
- Create: `src/components/obras/obra-plan-summary.tsx`
- Modify: `src/app/[locale]/app/obras/[id]/page.tsx`
- Modify: `src/components/obras/rdo-editor.tsx:74` (ponto 1 do auditor)
- Modify: `src/messages/pt.json`, `src/messages/en.json`

**Interfaces:**
- Consumes: `SCurve`, `SCurvePoint`, `SCurveResult`, `PlanNumbers` (T1); `schedule.curve` e `plan` (T2).
- Produces: `<ObraCurves curve={SCurveResult} />` e `<ObraPlanSummary obraId plan />`.

- [ ] **Step 1: `src/components/obras/obra-curves.tsx`**

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { SCurve, SCurvePoint, SCurveResult } from "@/lib/obras/scurve";

/**
 * Series colours: the first three slots of the validated categorical palette, light and dark (dataviz validator against
 * #ffffff and #111113: every pair passes; orange and aqua sit below 3:1 on white, so the legend and the table carry
 * them). The colour follows the entity in both charts: planned blue, actual/measured orange, paid aqua.
 */
const TONES = {
  planned: {
    line: "stroke-[#257de0] dark:stroke-[#338ced]",
    dot: "fill-[#257de0] dark:fill-[#338ced]",
    key: "bg-[#257de0] dark:bg-[#338ced]",
  },
  actual: {
    line: "stroke-[#f47230] dark:stroke-[#e76624]",
    dot: "fill-[#f47230] dark:fill-[#e76624]",
    key: "bg-[#f47230] dark:bg-[#e76624]",
  },
  paid: {
    line: "stroke-[#00b894] dark:stroke-[#00a888]",
    dot: "fill-[#00b894] dark:fill-[#00a888]",
    key: "bg-[#00b894] dark:bg-[#00a888]",
  },
} as const;
type Tone = keyof typeof TONES;
type Line = { tone: Tone; label: string; values: (number | null)[] };

const H = 220;
const PAD = { left: 64, right: 12, top: 18, bottom: 24 };
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const brlCompact = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});

/** A clean top for a value axis: 1, 2, 2.5, 5 or 10 × 10^k, at least `v`. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v) ?? 10 * p;
}

function Legend({ lines }: { lines: Line[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {lines.map((l) => (
        <li key={l.tone} className="flex items-center gap-1.5">
          <span aria-hidden className={cn("h-0.5 w-4 rounded-full", TONES[l.tone].key)} />
          {l.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * One line chart in plain SVG, drawn at the box's real width (the text keeps 11px on a phone). One value axis, a
 * hairline at the curve's "today"; the crosshair snaps to the nearest point on hover and with the arrow keys, and one
 * tooltip lists every line there. Every value is also in "Ver em tabela".
 */
function LineChart({
  points,
  lines,
  max,
  format,
  asOf,
  step,
  label,
  periodLabel,
}: {
  points: SCurvePoint[];
  lines: Line[];
  max: number;
  format: (v: number) => string;
  asOf: string;
  step: SCurve["step"];
  label: string;
  periodLabel: (p: SCurvePoint) => string;
}) {
  const t = useTranslations("obras.curve");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const first = ms(points[0].day);
  const span = ms(points[points.length - 1].day) - first;
  const plotW = width - PAD.left - PAD.right;
  const x = (day: string) => PAD.left + (span > 0 ? Math.min(1, Math.max(0, (ms(day) - first) / span)) : 0.5) * plotW;
  const y = (v: number) => PAD.top + (1 - Math.min(1, v / max)) * (H - PAD.top - PAD.bottom);
  const xs = points.map((p) => x(p.day));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotW / 72))));
  const nearest = (px: number) => xs.reduce((best, v, i) => (Math.abs(v - px) < Math.abs(xs[best] - px) ? i : best), 0);
  const tick = (day: string) =>
    step === "week" ? `${day.slice(8, 10)}/${day.slice(5, 7)}` : `${day.slice(5, 7)}/${day.slice(2, 4)}`;

  return (
    <div ref={box} className="relative">
      <svg
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        role="img"
        aria-label={label}
        tabIndex={0}
        className="block touch-pan-y rounded-md focus-visible:outline-2 focus-visible:outline-brand"
        onPointerMove={(e) => setHover(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover(points.length - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? points.length) - 1));
          else if (e.key === "ArrowRight") setHover((h) => Math.min(points.length - 1, (h ?? -1) + 1));
          else return;
          e.preventDefault();
        }}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} strokeWidth={1} className="stroke-border" />
            <text x={PAD.left - 6} y={y(v)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
              {format(v)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % every === 0 || i === points.length - 1 ? (
            <text key={p.day} x={xs[i]} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[11px] tabular-nums">
              {tick(p.day)}
            </text>
          ) : null,
        )}
        <line x1={x(asOf)} x2={x(asOf)} y1={PAD.top} y2={H - PAD.bottom} strokeWidth={1} className="stroke-foreground/40" />
        <text x={x(asOf) + 4} y={PAD.top - 6} className="fill-muted-foreground text-[11px]">
          {t("today")}
        </text>
        {lines.map((l) => {
          const drawn = l.values.flatMap((v, i) => (v === null ? [] : [[xs[i], y(v)] as const]));
          if (drawn.length === 0) return null;
          const [ex, ey] = drawn[drawn.length - 1];
          return (
            <g key={l.tone}>
              <polyline
                points={drawn.map(([px, py]) => `${px},${py}`).join(" ")}
                fill="none"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                className={TONES[l.tone].line}
              />
              <circle cx={ex} cy={ey} r={4} strokeWidth={2} className={cn(TONES[l.tone].dot, "stroke-card")} />
            </g>
          );
        })}
        {hover !== null ? (
          <g>
            <line x1={xs[hover]} x2={xs[hover]} y1={PAD.top} y2={H - PAD.bottom} strokeWidth={1} className="stroke-muted-foreground" />
            {lines.map((l) => {
              const v = l.values[hover];
              return v === null ? null : (
                <circle key={l.tone} cx={xs[hover]} cy={y(v)} r={4} strokeWidth={2} className={cn(TONES[l.tone].dot, "stroke-card")} />
              );
            })}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-sm"
          style={xs[hover] > width / 2 ? { right: width - xs[hover] + 8 } : { left: xs[hover] + 8 }}
        >
          <p className="mb-1 text-muted-foreground">{periodLabel(points[hover])}</p>
          {lines.map((l) => {
            const v = l.values[hover];
            return (
              <p key={l.tone} className="flex items-center gap-2">
                <span aria-hidden className={cn("h-0.5 w-3 rounded-full", TONES[l.tone].key)} />
                <span className="font-semibold tabular-nums">{v === null ? "—" : format(v)}</span>
                <span className="text-muted-foreground">{l.label}</span>
              </p>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The S curves of the Planejamento tab (spec etapa 2 §3): physical (planned × actual, %) and, when some activity has a
 * value and the member may see values, financial (planned × measured, and paid with the finance screen, R$). Two
 * charts, never two axes on one. The amounts only arrive when allowed: the query drops them (spec §4).
 */
export function ObraCurves({ curve }: { curve: SCurveResult }) {
  const t = useTranslations("obras.curve");
  const format = useFormatter();
  if (curve === null) return null;
  if ("tooLong" in curve) {
    return <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{t("tooLong")}</p>;
  }
  const pct = (v: number) => `${format.number(v, { maximumFractionDigits: 1 })}%`;
  const money = (v: number | null) => (v === null ? "—" : formatBRL(v));
  const period = (p: SCurvePoint) =>
    curve.step === "week"
      ? t("period", { from: formatDay(p.from), to: formatDay(p.day) })
      : `${p.day.slice(5, 7)}/${p.day.slice(0, 4)}`;
  const range = { from: formatDay(curve.points[0].from), to: formatDay(curve.points[curve.points.length - 1].day) };

  const physical: Line[] = [
    { tone: "planned", label: t("planned"), values: curve.points.map((p) => p.planned) },
    { tone: "actual", label: t("actual"), values: curve.points.map((p) => p.actual) },
  ];
  const financial: Line[] = curve.financial
    ? [
        { tone: "planned", label: t("plannedValue"), values: curve.points.map((p) => p.plannedValue) },
        { tone: "actual", label: t("measured"), values: curve.points.map((p) => p.measuredValue) },
        ...(curve.paid ? [{ tone: "paid" as const, label: t("paid"), values: curve.points.map((p) => p.paidValue) }] : []),
      ]
    : [];
  const top = niceMax(Math.max(0, ...financial.flatMap((l) => l.values.filter((v): v is number => v !== null))));

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="curve-physical" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="curve-physical" className="text-sm font-semibold">
            {t("physicalTitle")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("now", curve.now)}</p>
        </div>
        <Legend lines={physical} />
        <LineChart
          points={curve.points}
          lines={physical}
          max={100}
          format={(v) => `${Math.round(v)}%`}
          asOf={curve.asOf}
          step={curve.step}
          label={t("chartLabel", { title: t("physicalTitle"), ...range })}
          periodLabel={period}
        />
      </section>
      {curve.financial ? (
        <section aria-labelledby="curve-financial" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
          <h2 id="curve-financial" className="text-sm font-semibold">
            {t("financialTitle")}
          </h2>
          {curve.withoutBudget > 0 ? (
            <p className="text-xs text-muted-foreground">{t("withoutBudget", { n: curve.withoutBudget })}</p>
          ) : null}
          <Legend lines={financial} />
          <LineChart
            points={curve.points}
            lines={financial}
            max={top}
            format={(v) => brlCompact.format(v)}
            asOf={curve.asOf}
            step={curve.step}
            label={t("chartLabel", { title: t("financialTitle"), ...range })}
            periodLabel={period}
          />
        </section>
      ) : null}
      <details className="rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium max-md:min-h-11">{t("table")}</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="py-1 pr-3 font-medium">
                  {t(curve.step)}
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  {t("planned")}
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  {t("actual")}
                </th>
                {curve.financial ? (
                  <>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("plannedValue")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("measured")}
                    </th>
                    {curve.paid ? (
                      <th scope="col" className="py-1 pr-3 text-right font-medium">
                        {t("paid")}
                      </th>
                    ) : null}
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {curve.points.map((p) => (
                <tr key={p.day} data-day={p.day} className="border-t border-border">
                  <th scope="row" className="py-1 pr-3 text-left font-normal">
                    {period(p)}
                  </th>
                  <td className="py-1 pr-3 text-right">{pct(p.planned)}</td>
                  <td className="py-1 pr-3 text-right">{p.actual === null ? "—" : pct(p.actual)}</td>
                  {curve.financial ? (
                    <>
                      <td className="py-1 pr-3 text-right">{money(p.plannedValue)}</td>
                      <td className="py-1 pr-3 text-right">{money(p.measuredValue)}</td>
                      {curve.paid ? <td className="py-1 pr-3 text-right">{money(p.paidValue)}</td> : null}
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
```

Conferir na execução:
- se `formatBRL` aceita `number` (o Geral já chama com número);
- se `useFormatter().number` existe nesta versão do next-intl. Se não existir, usar `toLocaleString` com o locale de
  `useLocale()`.

- [ ] **Step 2: `src/components/obras/obra-plan-summary.tsx`**

```tsx
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { cn } from "@/lib/utils";
import { SCHEDULE_SITUATION_STYLE } from "@/components/obras/status-style";
import type { PlanNumbers } from "@/lib/obras/scurve";

/** The schedule numbers of the Geral tab (spec etapa 2 §3): planned × actual today, late activities, this week's plan. */
export function ObraPlanSummary({ obraId, plan }: { obraId: string; plan: PlanNumbers }) {
  const t = useTranslations("obras");
  return (
    <section aria-labelledby="plan-title" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="plan-title" className="text-sm font-semibold">
          {t("general.planTitle")}
        </h2>
        <Link
          href={`/app/obras/${obraId}?tab=planejamento`}
          className="inline-flex items-center text-sm text-brand hover:underline max-md:min-h-11"
        >
          {t("general.openSchedule")}
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-xs text-muted-foreground">{t("general.planVsActual")}</p>
          <p className="text-xl font-semibold">{t("general.planVsActualValue", { planned: plan.planned, actual: plan.actual })}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t("general.lateActivities")}</p>
          <p className="text-xl font-semibold">{plan.late}</p>
        </div>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">
          {t("general.weekPlan", { from: formatDay(plan.week.monday), to: formatDay(plan.week.sunday) })}
        </p>
        {plan.week.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("general.weekEmpty")}</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {plan.week.items.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="tabular-nums text-muted-foreground">{a.code}</span>
                <span className="min-w-0 flex-1 break-words">{a.name}</span>
                <span className="tabular-nums">{t("schedule.percentLabel", { n: a.percent })}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", SCHEDULE_SITUATION_STYLE[a.situation])}>
                  {t(`schedule.situation.${a.situation}`)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {plan.week.more > 0 ? <p className="mt-1 text-xs text-muted-foreground">{t("general.weekMore", { n: plan.week.more })}</p> : null}
      </div>
    </section>
  );
}
```

- [ ] **Step 3: a ficha mostra os dois**

Em `page.tsx`:
- importar `ObraCurves` e `ObraPlanSummary`;
- no Geral, logo depois da primeira grade de cartões:

```tsx
          {plan ? <ObraPlanSummary obraId={obra.id} plan={plan} /> : null}
```

- na Planejamento, trocar a linha do `<ScheduleView …/>` por:

```tsx
        <div className="flex flex-col gap-4">
          {schedule ? <ObraCurves curve={schedule.curve} /> : null}
          <ScheduleView
            obraId={obra.id}
            rows={schedule?.rows ?? []}
            weightsBy={schedule?.weightsBy ?? null}
            canEdit={isAdmin && open}
            showBudget={showValue}
            closed={!open}
          />
        </div>
```

- [ ] **Step 4: o ponto 1 do auditor**

`src/components/obras/rdo-editor.tsx:74`: `const same =(a` → `const same = (a`.

- [ ] **Step 5: i18n (24 chaves; pt e en)**

Com `scratchpad/i18n-4c/{pt,en}.json` e o `add-i18n-obj.js` do 4b (CRLF preservado):

`obras.curve` (16):

| chave | pt | en |
|---|---|---|
| physicalTitle | Curva S física | Physical S curve |
| financialTitle | Curva S financeira | Financial S curve |
| now | Previsto hoje {planned}% · Realizado {actual}% | Planned today {planned}% · Actual {actual}% |
| today | Hoje | Today |
| planned | Previsto | Planned |
| actual | Realizado | Actual |
| plannedValue | Planejado | Planned |
| measured | Medido | Measured |
| paid | Pago | Paid |
| withoutBudget | {n, plural, one {# atividade sem valor orçado conta zero nesta curva.} other {# atividades sem valor orçado contam zero nesta curva.}} | {n, plural, one {# activity without a budget counts as zero in this curve.} other {# activities without a budget count as zero in this curve.}} |
| tooLong | O cronograma passa de 20 anos, e a curva não é desenhada. Confira as datas das atividades. | The schedule spans more than 20 years, so the curve is not drawn. Check the activity dates. |
| table | Ver em tabela | View as table |
| week | Semana | Week |
| month | Mês | Month |
| period | {from} a {to} | {from} to {to} |
| chartLabel | {title}, de {from} a {to}. Os valores de cada ponto estão em "Ver em tabela". | {title}, from {from} to {to}. Each point's values are under "View as table". |

`obras.general` (+8):

| chave | pt | en |
|---|---|---|
| planTitle | Cronograma | Schedule |
| openSchedule | Ver o cronograma | Open the schedule |
| planVsActual | Previsto hoje × realizado | Planned today × actual |
| planVsActualValue | {planned}% × {actual}% | {planned}% × {actual}% |
| lateActivities | Atividades atrasadas | Late activities |
| weekPlan | Programação da semana ({from} a {to}) | This week's plan ({from} to {to}) |
| weekEmpty | Nenhuma atividade nesta semana. | No activity this week. |
| weekMore | E mais {n} na aba Planejamento. | And {n} more in the Planning tab. |

Conferir a paridade (4137 + 24 = 4161 dos dois lados).

- [ ] **Step 6: olhar a tela (skill de visualização, passo 7)**

Com o servidor local e a obra de teste do ponta a ponta, abrir a Planejamento no Chrome de automação, se o Eduardo
autorizar, no claro e no escuro. Conferir:
- nenhum rótulo encavalado e nada vazando da caixa;
- a dica não cobre o cursor;
- a tabela abre.

Sem autorização, a conferência fica pelo HTML no ponta a ponta, e a tela fica para o Eduardo olhar depois do deploy.

- [ ] **Step 7: as cinco checagens e o commit**

```bash
bash <scratchpad>/cinco.sh
git add src/components/obras/obra-curves.tsx src/components/obras/obra-plan-summary.tsx "src/app/[locale]/app/obras/[id]/page.tsx" src/components/obras/rdo-editor.tsx src/messages/pt.json src/messages/en.json
git commit -m "[Obras] - Mostra a curva S e os números do cronograma no Geral"
```

---

### Task 4: ponta a ponta, mutações, documentação e PR

**Files:**
- Scratchpad: `obras-4c-e2e.ts` (cópia do `obras-4b-e2e.ts`, mesmas técnicas: actions pelo id do manifesto, cookies
  de sessão, Postgres local), `mut-4c.js`, `mut-4c.sh`
- Modify: `docs/guia/04-modulos-e-permissoes.md`, `docs/guia/06-antes-de-commitar.md`, `README.md` §7,
  `src/config/modules.ts`, `CLAUDE.md`

- [ ] **Step 1: o ponta a ponta (`criar` | `testar` | `limpar`)**

Dados, só no Postgres local, em empresas novas (`ob4c-e2e-a` e `ob4c-e2e-b`):
- **Pessoas:** donoA (OWNER, com Financeiro), membroA (só a tela `obras`) e donoB.
- **C1 (aberta):** X 02/11–08/11/2026 (R$ 700) e Y 09/11–15/11/2026 (R$ 300). RDO de 05/11 APPROVED com X=50; RDO de
  10/11 SUBMITTED com Y=100.
- **Despesas de C1:**
  - EXPENSE SETTLED R$ 50 com `settledAt` 2026-11-03T15:00Z;
  - EXPENSE SETTLED R$ 100 com `settledAt` 2026-11-09T00:00:00.000Z (o formulário numa segunda);
  - EXPENSE PENDING R$ 999;
  - INCOME SETTLED R$ 777;
  - na empresa B, EXPENSE SETTLED R$ 4.444 com o `obraId` de C1 (posto direto no banco).
- **A1 (aberta):** a árvore do 4b, para a programação da semana. Mais uma EXPENSE SETTLED de R$ 555 na A1.
- **C2 (`DONE`):** uma atividade de 06/01 a 12/01/2025 (R$ 100) e uma EXPENSE SETTLED de R$ 10 em 2026-11-20T12:00Z.
- **C3:** uma atividade de 01/01/2000 a 31/12/2026.

O teste lê a tabela pelo `data-day` de cada linha e o texto das células. O esperado é calculado com o `weekOf` do
dia em que roda.

Casos:
1. **Física de C1 (donoA):**
   - um ponto por semana, de 08/11 até o domingo da semana de hoje;
   - previsto 70% e depois 100%;
   - realizado 35% em todos os pontos (o enviado não conta).
2. **Aprovar o RDO de 10/11:** o realizado passa a 35% e depois 65%. Reaberto, volta a 35% na hora.
3. **R$ por permissão (C1):**
   - o donoA vê os cabeçalhos Planejado, Medido e Pago, com planejado R$ 700/R$ 1.000 e medido R$ 350;
   - o membroA vê a curva física e nenhum cabeçalho financeiro;
   - no payload cru do membroA, nenhum `plannedValue`, `measuredValue` ou `paidValue` seguido de número, e
     `"plannedValue":null` presente.
4. **Pago de C1 (donoA):** R$ 50 na semana de 08/11 e R$ 150 da semana de 15/11 em diante. Isso confere o pagamento
   da segunda-feira na semana certa, e que a pendente, a receita, a da A1 e a da empresa B ficam de fora.
5. **Obra encerrada (C2):** um ponto só (a semana de 06/01/2025), com pago R$ 10 (o pagamento posterior entra no
   último ponto). Sem o "hoje" da obra encerrada, seriam quase 100 pontos.
6. **20 anos (C3):** o aviso "O cronograma passa de 20 anos…", sem tabela e sem gráfico.
7. **Geral:**
   - com o RDO de 10/11 não aprovado (o caso 2 termina reabrindo), C1 mostra "100% × 35%", 2 atividades atrasadas
     (X a 50% e Y a 0%) e "Nenhuma atividade nesta semana";
   - A1 lista na programação as atividades cuja faixa cruza a semana de hoje, pela regra do `weekOf`, e nenhuma outra.
8. **Guarda:** quem não tem a tela `obras` é redirecionado na Planejamento e no Geral (como no 4b).

- [ ] **Step 2: mutações (uma de cada vez; `check:obras` + o ponta a ponta)**

| # | Quebra | Deve cair em |
|---|---|---|
| M1 | `plannedFraction` contando um dia a menos (`(scheduleDays(start, d) - 1) / …`) | check:obras |
| M2 | `approvedHistory` sem o `if (e.status !== "APPROVED") continue;` | check:obras e caso 1 |
| M3 | `approvedHistory` com `<` no lugar de `<=` | check:obras |
| M4 | `buildSCurve` sem o `real === null`: realizado desenhado depois de hoje | check:obras |
| M5 | `curveAxis` sem a troca para mês (sempre semanal) | check:obras |
| M6 | `curveToday` sem o `closed` (sempre `today`) | check:obras e caso 5 |
| M7 | `paymentDay` sempre `brasiliaDay(at)` | check:obras e caso 4 |
| M8 | `readPayments` sem `status: "SETTLED"` | caso 4 |
| M9 | `readPayments` sem `type: "EXPENSE"` | caso 4 |
| M10 | `listObraSchedule` devolvendo `curve` sem o `withoutValues` | caso 3 |
| M11 | `readPayments` pelo `prisma` cru, sem `organizationId` | caso 4 (a despesa da empresa B) |
| M12 | `planNumbers` com `a.start >= monday` no lugar de `a.end >= monday` | check:obras e caso 7 |
| M13 | o último ponto sem os pagamentos posteriores (sem `\|\| i === lastReal`) | check:obras e caso 5 |
| M14 | `measuredValue` pelo peso no lugar do valor | check:obras |
| M15 | a página com `withPaid: showValue` | **não cai**: com o Financeiro instalado, `showValue` e `canFinance` coincidem para todos. Relatar assim |
| M16 | o ponto 2 do auditor desfeito | **não cai**: a corrida não é determinística. Fica a revisão |

Depois das mutações: `git diff --stat -- src scripts` vazio.

- [ ] **Step 3: documentação**

- **Guia 04, parágrafo Cronograma:** acrescentar a curva S, nestes pontos:
  - a física para quem tem a tela `obras`;
  - a financeira com `showValue`, o pago só com `finance` e o R$ tirado pela consulta;
  - o eixo semanal/mensal, o teto de 20 anos e o "hoje" da obra encerrada;
  - o último ponto do pago somando tudo;
  - os três números do Geral.
- **Guia 04, parágrafo RDO:** a frase "o % anterior ao lado de cada linha é o do dia salvo do RDO; trocar a data
  num rascunho só o atualiza ao recarregar".
- **Guia 06, `check:obras`:** acrescentar o que ele cobre: a curva (fração, eixo, histórico do aprovado, pontos
  depois de hoje, financeira, pago e teto), o dia do pagamento e os números do Geral.
- **README §7:** um parágrafo **Curva S**.
- **`modules.ts`:** a desc do Cronograma ganha "…; o avanço de cada atividade vem dos RDOs aprovados, com a curva S
  física e financeira." O `overview` de Obras ganha "acompanhe a curva S" depois de "à mão ou por planilha".
- **`CLAUDE.md`:** 4137 → 4161.

Commit: `[Obras] - Documenta a curva S`.

- [ ] **Step 4: PR**

Push, e PR em rascunho `[Obras] - Curva S e números do cronograma no Geral (etapa 2, PR 4c)`, com:
- "Sem migration";
- os três pontos do auditor;
- o ponta a ponta e as mutações (M15 e M16 relatadas como não pegas, com o motivo);
- "Fora do plano".

Depois, mandar ao auditor `metodo-ai-new-1c`.
