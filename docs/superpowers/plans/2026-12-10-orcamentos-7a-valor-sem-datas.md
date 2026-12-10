# Orçamentos 7a: valor previsto em item sem datas no cronograma — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** um item do cronograma sem datas passa a poder ter valor previsto. Ele soma no grupo e no previsto da aba
Custos, mas fica fora do %, dos pesos e da curva S, que avisa quanto ficou de fora.

**Architecture:**
- A regra mora nas funções puras de [src/lib/obras/](../../../src/lib/obras/), e o `check:obras` cobre cada uma:
  - `buildSchedule` leva o valor do item sem datas;
  - `activityFields` (o `datesOf` de hoje, que sai da action) guarda o valor com ou sem datas;
  - `clearsAsParent` diz quando virar grupo apaga algo: a atividade perde datas e valor; o item sem datas com valor
    perde o valor;
  - a importação aceita a folha sem as duas datas;
  - a curva ganha o `undatedValue`.
- A action, o formulário, a lista e a curva usam essas funções. Não há regra nova escrita na tela.

**Tech Stack:** Next.js 16 (server actions), zod, Prisma (sem migration: `ObraActivity.budget` já é `Decimal?` e não
depende das datas no banco), next-intl.

## Global Constraints

- Spec: [2026-12-08-orcamentos-design.md](../specs/2026-12-08-orcamentos-design.md), §5.1 e §8 ("7a — valor sem datas
  no cronograma: só Obras, sem migration. Pode ir ao ar antes, porque é útil sozinho").
- Decisão 12 do Eduardo (08/12): "Permitir valor sem datas".
- A spec §5.1, sem mudança:
  - "A curva S continua só com as atividades datadas, e ganha o aviso 'R$ X ainda sem datas, fora da curva'";
  - "O `activityWeights` não muda";
  - "folha com uma só das datas continua sendo erro";
  - "Virar grupo (`CLEARED`) continua limpando as datas e o valor";
  - "Compra e lançamento continuam ligados só a atividade com datas (o 6a não muda)".
- Sem migration, sem rota nova, sem dependência nova. O nome do ERP de referência não aparece em lugar nenhum.
- i18n: 3 chaves novas por idioma e 1 texto revisto, de 4394 para 4397 chaves, com o `CLAUDE.md` atualizado em cada
  commit:
  - Task 1: `obras.scheduleImport.issue.undatedLeaf` (4395);
  - Task 2: `obras.schedule.confirmConvertValue` e `obras.curve.undatedValue` (4397), e o texto revisto de
    `obras.schedule.undatedHint`.
- Guia 04: os parágrafos "Cronograma" e "Curva S" no mesmo commit da regra (CLAUDE.md: "Mexeu numa fonte de verdade,
  atualize o guia no mesmo commit").
- Antes de cada commit: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel`
  (com `</dev/null`).
- A tela (Task 3) e o push esperam o OK do Eduardo pela caixa. Dados sintéticos "TESTE-7A", só no Postgres local.

## O que muda (e o que não muda)

| Lugar | Hoje | Depois |
|---|---|---|
| `buildSchedule` | item sem datas: `budget: null`, e não soma no grupo | leva o `r.budget`, e o grupo soma |
| `datesOf` (action) | zera o valor sem datas | vira `activityFields` em `schedule.ts` e guarda o valor |
| zod (`activitySchema`) | recusa valor sem data de início | aceita; as duas datas ou nenhuma, como hoje |
| importação | folha sem as duas datas = `dateMissing` | sem data: item sem datas, com aviso; com uma: `dateMissing` |
| "Nova atividade" | exige as duas datas | as duas datas ou nenhuma (sem datas, nasce item sem datas) |
| virar grupo | só a atividade pede confirmação | também o item sem datas com valor (`clearsAsParent`) |
| aba Custos (`obraCost`) | já lê o valor de toda linha que não é grupo | nada muda no código: o valor passa a chegar |
| pesos, %, curva | só atividades datadas | igual; a curva ganha `undatedValue` e o aviso |
| compra, lançamento, RDO | só atividade com datas (`progress.ts:79`) | igual |

Quem lê o valor do item sem datas (spec §5.1, conferido um a um):
- `schedule.ts`: o `buildSchedule` e a soma do grupo → Task 1;
- `cost.ts`: o `own` já inclui o `undated` (linha 73) → sem mudança, com caso novo no check;
- `scurve.ts`: só `datedActivities` → o `undatedValue` novo; o `withoutBudget` continua contando só as datadas;
- `schedule-view.tsx`: hoje mostra o valor só na linha com datas → Task 2 mostra também sem datas;
- `schedule-item-form.tsx`: hoje só lê e manda valor com datas → Task 2;
- `actions/obra-activities.ts`: o `datesOf` e o `createActivity` → Task 2;
- `schedule-import.ts` → Task 1;
- `queries/obra-activities.ts`: o `withBudget: false` já tira o valor de toda linha (o item sem datas inclusive) →
  sem mudança.

---

### Task 1: a regra pura e o `check:obras`

**Files:**
- Modify: `src/lib/obras/schedule.ts` (o cabeçalho, o `buildSchedule` na folha sem datas, o `moveTargets`, e as
  funções novas `clearsAsParent` e `activityFields`)
- Modify: `src/lib/validations/obra-activity.ts` (sai o 3º `refine`)
- Modify: `src/lib/obras/schedule-import.ts` (a folha sem nenhuma data)
- Modify: `src/lib/obras/scurve.ts` (o `undatedValue` no `SCurve`, no `buildSCurve` e no `withoutValues`)
- Modify: `scripts/check-obras.ts` (2 casos ajustados e 7 novos)

**Interfaces:**
- Produces:
  - `clearsAsParent(row: Pick<ScheduleRow, "kind" | "budget">): boolean`;
  - `activityFields(v: { startDate?: string; endDate?: string; budget?: number | null })`, que devolve
    `{ startDate: Date | null; endDate: Date | null; budget: number | null }`;
  - `SCurve.undatedValue: number` (em reais, arredondado ao centavo pelo `cents`, como os outros valores da curva;
    0 sem permissão).

- [ ] **Step 1: os casos do `check:obras` primeiro** (eles falham antes do Step 2)

Ajustados:
- "schedule: an activity is late only after its end day; an undated item stays out of the group values" vira
  "...; an undated item adds its value to the group, never its dates nor its %":
  - o `u` ganha `budget: 30` e devolve `["undated", "noDates", 30]`;
  - o grupo `g` fica com `["2026-12-01", "2026-12-03", 80, "onTime"]`;
  - um segundo item sem datas e sem valor continua `null`.
- "schedule item: ... value only with dates ..." vira "... a value with or without dates ...":
  `valid({ name: "A", budget: 10 })` passa a ser verdadeiro. A data só de um lado continua recusada.

Novos:
1. `activityFields`: o valor fica sem datas (`{ budget: 12.345 }` → `12.35`, datas `null`); 0 e negativo viram
   `null`; com as duas datas, as duas viram `Date`; com uma só, as duas ficam `null` (o zod já recusou antes).
2. `clearsAsParent`: atividade → true; sem datas com valor → true; sem datas sem valor → false; grupo → false.
3. `moveTargets`: mover para dentro de um item sem datas com valor marca `converts` (o `*` do caso de hoje); sem valor,
   não marca.
4. `obraCost` com um item sem datas de R$ 30,00 sob um grupo com uma atividade de R$ 50,00:
   - a linha dele tem `planned` 3000;
   - o grupo tem 8000;
   - o total tem 8000.
5. Pesos e curva, com duas atividades datadas com valor e um item sem datas de R$ 1.000,00:
   - o `activityWeights` continua `"budget"` e não tem o id do item sem datas;
   - o `buildSCurve` tem `undatedValue` 1000;
   - o `plannedValue` do último ponto é só a soma das datadas;
   - o `withoutValues` zera o `undatedValue`.
6. Curva sem valor nas datadas e com valor só no item sem datas: `financial` false e `undatedValue` maior que 0 (a tela
   mostra o aviso fora da seção financeira, Task 2).
7. Importação:
   - a folha "Sem datas" com valor "1.000,00" e sem datas vira item com `start`/`end` `null` e `budget` 1000, sem erro,
     e com o aviso `undatedLeaf` na linha dela (pedido do auditor: numa planilha grande, a folha que esqueceu as datas
     não pode entrar calada);
   - o grupo não ganha o aviso (ele já tem o `groupFieldsIgnored` quando a linha traz datas);
   - "Sem fim" (só o início) continua `dateMissing`;
   - a lista de erros do caso de hoje não muda.

Run: `npm run check:obras`. Esperado: FAIL nos 2 ajustados e nos novos (as funções novas ainda não existem: o
`typecheck` do script acusa antes).

- [ ] **Step 2: o código**

`schedule.ts`, no cabeçalho: "an "undated" item (a group still empty, or one that lost its last child)" passa a dizer
também que ele pode ter valor previsto (Orçamentos §5.1), que soma no grupo e fica fora do %, dos pesos e da curva.

```ts
import { dateToDay, dayToDate, isDay } from "@/lib/obras/dates";
```

```ts
/**
 * Whether turning this item into a group clears something (spec etapa 2 §1; Orçamentos §5.1): an activity loses its
 * dates and value, an undated item its value. A sub-item or a move into it then asks first (needs_confirm).
 */
export function clearsAsParent(row: Pick<ScheduleRow, "kind" | "budget">): boolean {
  return row.kind === "activity" || (row.kind === "undated" && row.budget !== null);
}

/** Dates and value as stored: both dates or none; the value with or without dates (Orçamentos §5.1); 0 = none. */
export function activityFields(v: { startDate?: string; endDate?: string; budget?: number | null }) {
  const dated = Boolean(v.startDate && v.endDate);
  return {
    startDate: dated ? dayToDate(v.startDate!) : null,
    endDate: dated ? dayToDate(v.endDate!) : null,
    budget: v.budget != null && v.budget > 0 ? Math.round(v.budget * 100) / 100 : null,
  };
}
```

No `buildSchedule`, a folha sem datas:

```ts
    if (children.length === 0) {
      if (!r.startDate || !r.endDate) {
        // Orçamentos §5.1: an undated item may have a planned value. It adds to its group and to the Custos tab, never
        // to the weights, the % nor the S curve (they read dated activities only).
        out[index] = { ...out[index], budget: r.budget };
        return { start: null, end: null, budget: r.budget, height: 1 };
      }
```

No `moveTargets`: `targets.push({ parentId: r.id, converts: clearsAsParent(r) });`, e o comentário troca "the new
parent is an activity" por "the new parent loses something (clearsAsParent)".

`obra-activity.ts`: sai `.refine((v) => v.budget == null || Boolean(v.startDate), { path: ["budget"] })`, e o
comentário troca "the value only with dates" por "the value with or without dates (Orçamentos §5.1)".

`schedule-import.ts`, no lugar da linha 249:

```ts
    // Orçamentos §5.1: a leaf with neither date is an undated item (it may have a value); with only one, an error.
    const someDate = Boolean(it.raw.start || it.raw.end);
    if (!someDate) warnings.push({ line: it.line, code: "undatedLeaf" });
    else if (!it.raw.start || !it.raw.end) errors.push({ line: it.line, code: "dateMissing" });
    else {
      // (the same block of today: parseImportDay, dateInvalid, dateRange, endBeforeStart, it.start/it.end)
    }
```

e `export type ImportWarningCode = "groupFieldsIgnored" | "renumbered" | "undatedLeaf";`. A chave nova:
- `obras.scheduleImport.issue.undatedLeaf`:
  - pt: "sem datas: o item fica fora do avanço e da curva S até receber início e fim (o valor entra no previsto)"
  - en: "no dates: the item stays out of the progress and the S curve until it gets a start and an end (its amount
    counts in the planned value)"
- `CLAUDE.md`: "(4394 hoje)" → "(4395 hoje)", conferido no Node antes.

`scurve.ts`:

```ts
  /** Orçamentos §5.1: the planned value of undated items, out of this curve until they get dates (0 without values). */
  undatedValue: number;
```

```ts
    undatedValue: cents(
      input.rows.reduce((s, r) => s + (r.kind === "undated" && r.budget !== null ? r.budget : 0), 0),
    ),
```

e, no `withoutValues`, `undatedValue: 0`. O comentário do `buildSCurve` ganha uma frase com a regra.

Run: `npm run check:obras`. Esperado: PASS.

- [ ] **Step 3: validações e commit** — `[Obras] - Deixa o item sem datas ter valor previsto (regra pura)`

Os arquivos da Task 1 ganham `src/messages/pt.json`, `src/messages/en.json` e `CLAUDE.md` (a chave do aviso).

### Task 2: a action, a tela, o i18n e o guia 04

**Files:**
- Modify: `src/app/actions/obra-activities.ts` (sai o `datesOf`; o `createActivity` usa o `clearsAsParent`)
- Modify: `src/components/obras/schedule-item-form.tsx`
- Modify: `src/components/obras/schedule-view.tsx`
- Modify: `src/components/obras/obra-curves.tsx`
- Modify: `src/messages/pt.json` e `src/messages/en.json`
- Modify: `CLAUDE.md` (4395 → 4397)
- Modify: `docs/guia/04-modulos-e-permissoes.md` (os parágrafos "Cronograma" e "Curva S")

**Interfaces:**
- Consumes: `clearsAsParent`, `activityFields` e `SCurve.undatedValue` da Task 1.

- [ ] **Step 1: a action**

- O import passa a trazer `activityFields` e `clearsAsParent` de `@/lib/obras/schedule`. O `datesOf` sai, e as duas
  chamadas (`createActivity` e `updateActivity`) usam `activityFields`.
- No `createActivity`, `if (parent?.kind === "activity")` vira `if (parent && clearsAsParent(parent))`. As três
  checagens (`has_progress`, `has_requests`, `has_costs`) continuam antes do `needs_confirm`: num item sem datas elas
  dão 0, porque RDO, compra e lançamento só apontam para atividade com datas. Ficam como defesa.
- O comentário do `createActivity` diz que o item sem datas com valor também pede confirmação e perde o valor.
- O `updateActivity` não muda:
  - o grupo continua recusando data e valor;
  - a atividade continua exigindo as datas;
  - o item sem datas aceita as duas datas ou nenhuma, agora com valor.
- O `moveActivity` não muda: ele já segue o `target.converts` do `moveTargets`.

- [ ] **Step 2: o formulário**

```tsx
  const [budget, setBudget] = useState(editing && editing.kind !== "group" ? (editing.budget ?? 0) : 0);
```

```tsx
      budget: withDates && budget > 0 ? budget : null,
```

```tsx
    if (mode.kind === "new" && mode.parent && clearsAsParent(mode.parent)) {
      convert = await confirm({
        description: t(mode.parent.kind === "activity" ? "confirmConvert" : "confirmConvertValue", {
          code: mode.parent.code,
        }),
```

O comentário do topo troca "A sub-item of an activity asks first" por "A sub-item of an activity, or of an undated
item with a value, asks first (clearsAsParent)".

A1 do auditor: hoje a "Nova atividade" e o "Adicionar subitem" exigem as duas datas pelo `required` do HTML
(`datesRequired = editing ? editing.kind === "activity" : !group`), e o "Novo grupo" esconde o campo de valor. Sem
a troca abaixo, não haveria como criar um item novo sem datas com valor (Task 3, Step 3.2).

```tsx
  // A new item that is not a group takes both dates or none (none = an undated item, which may have a value).
  const datesRequired = editing ? editing.kind === "activity" : false;
```

O `required={datesRequired || end !== ""}` de cada data continua cuidando do "só uma". O `undatedHint` aparece
também no item novo sem as duas datas:

```tsx
      {editing?.kind === "undated" || (mode.kind === "new" && !group && !start && !end) ? (
        <p className="text-xs text-muted-foreground">{t("undatedHint")}</p>
      ) : null}
```

- [ ] **Step 3: a lista e a curva**

`schedule-view.tsx`:
- No `move`, o texto da confirmação segue o mesmo critério do formulário: `confirmConvertValue` quando o novo pai não
  é atividade.
- Na linha, o valor aparece também sem datas:

```tsx
                    {row.start && row.end ? (
                      /* the line of today, unchanged */
                    ) : showBudget && row.budget != null ? (
                      <p className="text-xs tabular-nums text-muted-foreground">{formatBRL(row.budget)}</p>
                    ) : null}
```

Isso vale para o item sem datas e para o grupo cujos filhos são todos sem datas.

`obra-curves.tsx`:
- O aviso entra na seção financeira, depois do `withoutBudget`.
- Quando não há seção financeira (nenhuma atividade datada com valor), ele entra na seção física, embaixo do "Previsto
  hoje":

```tsx
{curve.undatedValue > 0 ? (
  <p className="text-xs text-muted-foreground">{t("undatedValue", { value: formatBRL(curve.undatedValue) })}</p>
) : null}
```

- O `formatBRL` vem de `@/lib/money`.
- Sem nenhuma atividade datada, o `buildSCurve` devolve `null` e a curva não aparece, como hoje. O valor aparece na
  lista e na aba Custos.

- [ ] **Step 4: o i18n, o `CLAUDE.md` e o guia 04**

- `obras.schedule.confirmConvertValue` (nova):
  - pt: "{code} vai virar grupo: o valor dele será apagado. Continuar?"
  - en: "{code} will become a group: its amount will be cleared. Continue?"
- `obras.curve.undatedValue` (nova):
  - pt: "{value} em itens sem datas, ainda fora desta curva."
  - en: "{value} in items without dates, still out of this curve."
- `obras.schedule.undatedHint` (revisto):
  - pt: "Sem datas, o item fica fora do avanço e da curva S até receber início e fim. O valor orçado já entra no
    previsto da aba Custos."
  - en: "Without dates, the item stays out of the progress and the S curve until it gets a start and an end. Its
    budgeted amount already counts in the Costs tab's planned value."

- `CLAUDE.md`: "(4395 hoje)" → "(4397 hoje)". Antes de trocar, a contagem é conferida no Node (4397 e 4397).
- Guia 04, "Cronograma": depois de "...faz a atividade virar grupo e perder datas e valor", entra "(num item sem datas
  com valor, ele perde o valor, com a mesma confirmação: `clearsAsParent`)". E entra uma frase nova: "Item sem datas
  pode ter valor orçado (Orçamentos §5.1): soma no grupo e no previsto da aba Custos, e fica fora do %, dos pesos e da
  curva S. A "Nova atividade" sem datas nasce como item sem datas e pode ter valor. Na planilha, a folha sem as
  duas datas vira item sem datas, com o aviso `undatedLeaf`; com uma só, é erro. Compra, lançamento e RDO continuam
  só em atividade com datas."
- Guia 04, "Curva S": "...e só aparece quando alguma atividade tem valor" ganha "O valor dos itens sem datas fica fora
  dela, com o aviso 'R$ X em itens sem datas' (`undatedValue`, zerado pelo `withoutValues`)."

- [ ] **Step 5: validações e commit** — `[Obras] - Mostra e grava o valor previsto do item sem datas`

### Task 3: a prova na tela (com o OK do Eduardo pela caixa, avisando o auditor antes), as mutações e o PR

- [ ] **Step 1: a semente `$S/fix/seed-7a.js`** (`info`/`up`/`down`, recusa banco que não seja localhost:5433)

- O `up` usa a mesma regra da `seed-kpi2.js`:
  - instala `obras` e `finance` se faltarem, e guarda quais instalou;
  - cria a obra "TESTE-7A Obra" (código "9998/26");
  - cria, direto no banco, dois itens na raiz:
    - "TESTE-7A datada", com datas e R$ 500,00;
    - "TESTE-7A sem datas", com R$ 1.000,00.
- O `info` mostra, sem gravar, a contagem e o `budget` guardado de cada item TESTE-7A. A Step 3 usa isso.
- O `down` apaga os itens e a obra pela marca e tira só os módulos que instalou. Termina com contagem 0.

- [ ] **Step 2: só leitura, na branch** (`npm run dev` e o Chrome de automação)

- Planejamento: "TESTE-7A sem datas" mostra "R$ 1.000,00".
- Custos: a linha dele tem previsto R$ 1.000,00, e o total previsto é R$ 1.500,00.
- Geral, a curva:
  - a financeira só com os R$ 500,00;
  - o aviso "R$ 1.000,00 em itens sem datas, ainda fora desta curva.";
  - o mesmo em en.
- O "antes" na `main`, com a mesma semente: o item não mostra valor, o total previsto é R$ 500,00 e não há aviso.
  Isso prova que o banco já guardava o valor e que a leitura é o que muda.

- [ ] **Step 3: os cliques que gravam** (só no banco local, cada um com o OK da caixa)

1. Editar "TESTE-7A sem datas" para R$ 2.000,00, sem datas → o `info` mostra 2000, e a lista também.
2. "Novo item" sem datas, com R$ 300,00 → gravado com 300.
3. Subitem dentro de "TESTE-7A sem datas":
   - aparece a confirmação com o texto novo;
   - "Cancelar" não grava nada (o `info` não muda);
   - "Confirmar" vira grupo, e o `info` mostra o `budget` do pai em `null` (o `CLEARED`).
4. O mesmo subitem num item sem datas e sem valor não pede confirmação (como hoje).

- [ ] **Step 4: as mutações** (cada uma desfeita depois; todas precisam cair no caso certo)

| # | Mutação | Quem acusa |
|---|---|---|
| M1 | `buildSchedule` volta a `budget: null` no item sem datas | check:obras (o grupo com 80; o `obraCost`) |
| M2 | `activityFields` volta a exigir datas para o valor | check:obras (caso 1) |
| M3 | o `refine` do zod volta | check:obras (o caso do zod) |
| M4 | a importação volta a pedir as duas datas na folha | check:obras (caso 7) |
| M5 | `clearsAsParent` só para atividade | check:obras (casos 2 e 3) |
| M6 | `withoutValues` sem zerar o `undatedValue` | check:obras (caso 5) |
| M7 | `undatedValue` somando também as datadas | check:obras (caso 5) |
| M8 | `createActivity` volta a `parent?.kind === "activity"` | Step 3.3: o `info` mostra o valor do pai guardado |
| M9 | a importação sem o aviso `undatedLeaf` | check:obras (caso 7) |
| M10 | o `datesRequired` do item novo volta a `!group` | Step 3.2: o navegador não deixa salvar sem as datas |

- [ ] **Step 5:** o `down` (contagem 0), o servidor parado (`taskkill` depois de conferir a linha de comando) e a
  pasta de volta à `main`.

- [ ] **Step 6:** push e PR em RASCUNHO (o OK do push vem da mesma caixa), com:
  - a tabela "o que muda";
  - as provas e as mutações;
  - "Sem migration";
  - a linha de que a semente APAGA a linha do módulo que ela mesma criou, em vez de deixar DORMANT: é banco local e
    volta ao estado anterior; a regra do DORMANT é para dado real.
  O `gh pr ready` só com o APROVADO do auditor e o validate verde.

## Self-review

- Spec §5.1, item por item:
  - o `buildSchedule` leva o valor e o grupo soma: Task 1;
  - a aba Custos conta desde o primeiro dia: o `obraCost` já lê; caso 4 e Step 2;
  - a curva só com as datadas, com o aviso: caso 5, Task 2 e Step 2;
  - o `activityWeights` não muda: caso 5;
  - sai o `refine` e o `datesOf` deixa de zerar: Task 1 (zod e `activityFields`) e Task 2;
  - o formulário aceita valor sem datas: Task 2 e Step 3.1;
  - a importação: caso 7;
  - virar grupo limpa datas e valor: `clearsAsParent`, Step 3.3 e M8;
  - compra e lançamento só com datas: sem mudança (tabela);
  - os 7 leitores da lista da spec: conferidos na seção "O que muda".
- Uma decisão minha, para o auditor: o item sem datas COM valor pede confirmação antes de virar grupo, porque perde
  o valor. Sem isso, o `CLEARED` não rodaria (hoje ele só roda para atividade), e o valor ficaria guardado e invisível
  no grupo, e voltaria se o grupo perdesse os filhos.
- Sem mudança de visual nas telas que não têm item sem datas com valor: o `undatedValue` é 0 e o aviso não aparece.
