# Orçamentos 7e: virar o previsto da obra — plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** na versão APROVADA de um orçamento, "Virar previsto da obra": numa obra aberta (as da mesma oportunidade
primeiro) ou numa obra nova, pelo formulário da obra já preenchido, a estrutura do orçamento vira o cronograma sem
datas, com o previsto de cada folha = o custo da linha (sem BDI e sem impostos), cortado num nível quando passa de 500
itens, e a obra guarda o elo informativo com a versão.

**Architecture:** uma função pura em `src/lib/budget/obra-schedule.ts` (os níveis, o nome, os itens e a conferência ao
centavo), as escritas em `src/lib/budget/obra.ts` (a fonte, a obra existente e a obra nova), a transação do
`importSchedule` extraída sem mudança para `src/lib/obras/schedule-replace.ts` (a mesma trava e as mesmas recusas para
a planilha e para o orçamento), as leituras novas em `src/lib/queries/budget-obra.ts`, o botão na tela do orçamento e o
`?orcamento=` na página da obra nova. A migration acrescenta `obras.budgetVersionId` (FK RESTRICT, índice não único).

**Tech Stack:** Next.js 16.4.6, Prisma 6.19.3 (`tenantDb`), decimal.js (`D` do `engine.ts`), next-intl, zod 4;
checks em `tsx`.

## Global Constraints

- Branch `feature/orcamentos-7e`, a partir da main `8631aa8`. Um PR, em rascunho. **Com migration** (Obras), aplicada
  pelo responsável no SQL Editor **antes do merge**, pelos arquivos `.sql` de fora do repositório (`$S/7e/producao/`),
  com o passo 0; nunca `migrate deploy`.
- `tenantDb` em tudo; por id, `findFirst` + `updateMany`/`deleteMany`; o Prisma cru só nos scripts, com o
  `organizationId` explícito.
- As constantes do cronograma vêm de `src/lib/obras/schedule.ts` (`SCHEDULE_MAX_ITEMS` 500, `SCHEDULE_MAX_DEPTH` 4,
  `ACTIVITY_NAME_MAX` 160, `ACTIVITY_BUDGET_MAX` 999.999.999.999,99): nenhum número copiado (A2).
- i18n com as mesmas chaves em pt e en (pelo `$S/add-i18n-obj.js`); o `CLAUDE.md` acompanha a contagem (4700 hoje).
- O nome do ERP de referência não aparece em nada; dados de teste sintéticos; nenhum id, nome de pessoa ou de empresa
  cliente no PR.
- Antes de cada commit, com o dev parado e `</dev/null`: `bash $S/cinco.sh && npm run check:obras && npm run
  check:page-guards && npm run check:painel && npm run check:orcamentos && npm run check:orcamentos:db`.

## Decisões (a prévia aprovada pelo auditor em 21/12, com os ajustes A1–A10; E1 e E2 da caixa de 21/12)

- **D1. A função pura** (`obra-schedule.ts`):
  - `scheduleLevels(counts)`: os itens de cada nível de corte (1 até o menor entre 4 e a profundidade mais funda) =
    os nós com profundidade ≤ L; `cuts` quando há nó mais fundo que L; o padrão é o nível mais fundo com ≤ 500; nenhum
    cabe → `defaultLevel null`; `whole` quando o padrão não corta (vira 1:1).
  - `budgetSchedule(nodes, level, expectedCost)`: só os nós com profundidade ≤ L (A2), na ordem do orçamento (posição
    entre irmãos). Folha = serviço, ou grupo no nível L (o `totalCost` guardado do grupo já é a Σ do custo abaixo,
    §10.4), ou grupo sem filhos. O previsto da folha é o `totalCost` dela; o grupo acima do corte grava `null` (o valor
    vem dos filhos, como na planilha, `schedule-import.ts:244-247`); a folha com custo 0 grava `null` (a regra do
    `activityFields`: 0 = sem valor).
  - A Σ das folhas tem de ser o `totalCost` da versão ao centavo; senão lança `ScheduleMismatch` (bug, nunca entrada
    da pessoa). A folha acima de `ACTIVITY_BUDGET_MAX` lança `TooLarge`.
- **D2.** O nível é um inteiro de 1 a `SCHEDULE_MAX_DEPTH` (`isScheduleLevel`), conferido e recontado no servidor
  (≤ 500) a cada escrita, nunca confiado na URL nem no cliente (A6).
- **D3. O nome:** grupo e item livre levam o nome; composição e insumo, "código nome" ("100564 CONSTRUÇÃO DE BASE…").
  Sem a numeração 1.2.3: o cronograma calcula a dele pela ordem, e ela é a mesma do orçamento. Acima de 160 pela
  medida do zod (`.length`): os primeiros 159 + "…", sem partir par substituto (se o 159º for a metade alta de um par,
  ela sai também) (A3).
- **D4. A extração** (A4): o corpo da transação do `importSchedule` (a trava da obra → `has_progress` → `has_requests`
  → `has_costs` → `needs_confirm` → soltar o pai → `deleteMany` → `createMany` por nível) vai, sem mudança, para
  `replaceObraSchedule` em `src/lib/obras/schedule-replace.ts`. A única linha diferente é o `return` do fim (`{ ok:
  true }`; a contagem fica com quem chama). O `adminContext`, o parse e o `openObra` continuam no `importSchedule`.
- **D5. A planilha solta o elo** (A5): o `importSchedule` passa a chamar o `importScheduleLevels`, que roda o
  `replaceObraSchedule` e, **só no sucesso e na mesma transação**, grava `budgetVersionId = null` na obra. Criar,
  editar, mover e apagar atividade à mão não tocam na obra e mantêm o elo.
- **D6. A obra existente** (`budgetToObra`): a fonte (D1, D2) antes; a obra desta empresa (`not_found`), aberta
  (`closed`, pelo `isObraClosed` comum ao `openObra` do cronograma, B5); numa transação, o `replaceObraSchedule` e, no sucesso, o `budgetVersionId` e, **só se a pessoa marcou**,
  o `contractValue` = o `totalPrice` da versão. O preço acima de `CONTRACT_VALUE_MAX` (999.999.999.999, o teto do zod
  da obra, agora exportado de `validations/obra.ts`) com a troca marcada → `too_large`. A caixa vem desmarcada.
- **D7. A obra nova** (E1): a página `/app/obras/new?orcamento=<versão>&nivel=<L>` abre o formulário preenchido (o
  nome = o título do orçamento, até 160; os elos do CRM que ainda existem; o valor do contrato = o preço de venda) e
  o aviso "O previsto vem do orçamento X vN: N itens sem datas". Ao salvar, o `createObra(input, { versionId, level })`
  monta a fonte **antes** de tomar o código (uma recusa não cria obra nem gasta código) e grava, numa transação por
  tentativa (`insertObraWithSchedule`), a obra com o `budgetVersionId` e o cronograma. O P2002 do código tenta de novo
  (até 3, como hoje). O `geocodeLater` continua depois da transação. Depois, a aba Planejamento da obra.
- **D8.** Os elos da obra nova saem do `crmClient` do 7d, movido sem mudança para `src/lib/budget/crm-links.ts` (A8):
  os do orçamento que ainda existem; sem empresa ou contato no orçamento, os da oportunidade. O nome do cliente
  digitado não tem campo na obra.
- **D9. A tela do orçamento:** para OWNER/ADMIN com a tela `obras` (a página já exige `orcamentos`), em cada versão
  aprovada, o botão "Virar previsto da obra" abre um painel na própria versão (não é gaveta): o destino (as obras
  ACTIVE e PAUSED, as da oportunidade do orçamento primeiro, e "Criar obra a partir do orçamento"), o nível (só quando
  não é 1:1), a diferença de valor e a caixa "Trocar o valor do contrato" (obra existente), e "Substituir" quando a
  ação devolve `needs_confirm`. Os níveis vêm de um `groupBy` por versão e profundidade (uma leitura para todas as
  versões aprovadas); as obras do destino, de duas leituras (as da oportunidade e as demais, até 300).
- **D10. O rótulo na obra:** "Previsto do orçamento 0001/26 v2" no topo da aba Planejamento; o link para o orçamento só
  com a tela `orcamentos` (A9). A versão é lida por `tenantDb(org).budgetVersion.findFirst` (nunca pela relação
  `obra.budgetVersion`); o código do orçamento vem pela relação da versão, como no `generateProposal` do 7d.
- **D11. A FK** (A1): `obras.budgetVersionId` → `budget_versions(id)` ON DELETE **RESTRICT**, índice **não único** só
  em `"budgetVersionId"` (a checagem da FK ao apagar uma versão procura por ele). Nem `obras` nem `budgets` têm FK para
  `organizations`: quem limpa uma empresa apaga (ou solta) as obras antes dos orçamentos.
- **D12. Dois cliques:** na obra existente, a trava da obra serializa, e o segundo recebe `needs_confirm`. Na obra nova,
  o botão do formulário fica desligado enquanto salva, como hoje.
- **E1.** A obra nova pelo formulário preenchido. **E2.** "Previsto em <obra>" na versão aprovada, para quem tem a tela
  `obras` (todas as obras ligadas, arquivadas também).
- **A7, a escolha:** `?orcamento=` sem a tela `orcamentos`, de outra empresa, em rascunho, inexistente ou longo demais
  é **ignorado**: o formulário abre vazio, sem mensagem e sem preço nem custo. A versão aprovada que não cabe nem nas
  etapas abre o formulário vazio com o aviso "não cabe" (sem dinheiro). O preço acima de `CONTRACT_VALUE_MAX` deixa o
  valor do contrato vazio, com o aviso antes do formulário.
- **Os erros** da ação e do `createObra` com a versão: `not_found`, `not_approved`, `invalid` (o nível), `limit`,
  `too_large`, `mismatch` (a Σ não fechou: `console.error("[orcamentos] budget schedule mismatch", versão,
  mensagem)`), `closed`, `has_progress`, `has_requests`, `has_costs`, `needs_confirm`; na ação, também
  `unauthorized`, `forbidden` e `unknown`.

## Mapa

| Arquivo | O quê | Task |
|---|---|---|
| `docs/superpowers/specs/2026-12-08-orcamentos-design.md` | §5.2: E1, E2, o índice não único e a planilha que solta o elo | 0 |
| `prisma/schema.prisma`, `prisma/migrations/*_orcamentos_previsto_obra/` | a coluna, o índice e a FK | 1 |
| `src/lib/budget/obra-schedule.ts` (novo) | `scheduleLevels`, `isScheduleLevel`, `scheduleName`, `budgetSchedule`, `ScheduleMismatch` (puros) | 1 |
| `scripts/check-orcamentos.ts` | 5 casos (40 → 45) | 1 |
| `$S/7e/producao/0-passo0.sql`, `1-migration.sql`, `2-conferencia.sql` (fora do repositório) | a migration de produção | 1 |
| `README.md` | §8 (o bloco "Antes do merge"); §7 na Task 3 | 1, 3 |
| `src/lib/obras/schedule-replace.ts` (novo) | `replaceObraSchedule` (o bloco movido), `importScheduleLevels` | 2 |
| `src/app/actions/obra-activities.ts` | o `importSchedule` chama o `importScheduleLevels` | 2 |
| `src/lib/budget/crm-links.ts` (novo), `src/lib/budget/proposal.ts` | o `crmClient` movido | 2 |
| `src/lib/validations/obra.ts` | `CONTRACT_VALUE_MAX` | 2 |
| `src/lib/budget/obra.ts` (novo) | `versionDepthCounts`, `budgetScheduleSource`, `scheduleRows`, `budgetToObra`, `insertObraWithSchedule` | 2 |
| `scripts/check-orcamentos-db.ts` | o `wipe` com as obras; 7 casos (78 → 85), 2 na Task 3 (→ 87), 1 na Task 4 (→ 88) | 2, 3, 4 |
| `scripts/check-isolation.ts`, `scripts/measure-budget.ts` | soltar o elo antes dos orçamentos; a medida | 2 |
| `src/lib/queries/budget-obra.ts` (novo) | `versionLevelPlans`, `obraTargets`, `obrasOfVersions`, `obraBudgetSource`, `budgetObraPrefill` | 3, 4 |
| `src/app/actions/budget-obra.ts` (novo) | `budgetToObraAction` | 3 |
| `src/components/orcamentos/budget-obra-button.tsx` (novo) | o painel da versão | 3 |
| `src/app/[locale]/app/orcamentos/[id]/page.tsx` | o botão e o "Previsto em" | 3 |
| `src/app/actions/obras.ts`, `src/components/obras/obra-form.tsx`, `src/app/[locale]/app/obras/new/page.tsx` | a obra nova pelo orçamento | 4 |
| `src/app/[locale]/app/obras/[id]/page.tsx` | o rótulo na aba Planejamento | 4 |
| `src/messages/*.json`, `CLAUDE.md`, guias 03, 04 e 06 | textos e docs | 1–4 |

---

### Task 0: este plano e a spec

- [ ] **Step 1:** a spec, §5.2 ("O destino" e "O elo"): a obra nova pelo formulário preenchido (E1), o "Previsto em"
  (E2), o índice não único e a planilha que solta o elo (D5). Feito junto com este plano.
- [ ] **Step 2:** as validações (nada de código: tudo verde, `check:orcamentos` 40, `:db` 78); commit
  "[Orçamentos] - Planeja o 7e (previsto da obra) e ajusta a spec"; o md5 do plano e o hash ao auditor. **Código só
  depois do APROVADO.**

### Task 1: a migration e as regras puras

**Files:** `prisma/schema.prisma`, a migration, `src/lib/budget/obra-schedule.ts`, `scripts/check-orcamentos.ts`, os
`.sql` de produção, `README.md` §8, guia 06.

**Interfaces (produz):** `ScheduleSourceNode`, `BudgetScheduleItem`, `ScheduleLevelOption`, `ScheduleLevelPlan`,
`ScheduleMismatch`; `isScheduleLevel(x: unknown): x is number`; `scheduleLevels(counts: readonly { depth: number;
count: number }[]) → ScheduleLevelPlan`; `cutName(text: string, max: number) → string`; `scheduleName(n:
Pick<ScheduleSourceNode, "kind" | "code" | "name">) → string`; `budgetSchedule(nodes: readonly ScheduleSourceNode[], level: number, expectedCost: string) →
BudgetScheduleItem[]` (lança `TooLarge`, `ScheduleMismatch` e, com nível inválido, `RangeError`).

- [ ] **Step 1: os casos (que falham)**, em `scripts/check-orcamentos.ts`, com o import de
  `../src/lib/budget/obra-schedule` (`budgetSchedule`, `isScheduleLevel`, `scheduleLevels`, `scheduleName`,
  `ScheduleMismatch`, `type ScheduleSourceNode`) e das constantes de `../src/lib/obras/schedule`
  (`ACTIVITY_NAME_MAX`, `SCHEDULE_MAX_ITEMS`); o `TooLarge` já vem do engine. O cabeçalho do arquivo ganha "and the
  schedule an approved version makes for an obra (src/lib/budget/obra-schedule.ts; plan 7e)".

  ```ts
  // Plan 7e: an approved version's nodes, OUT of order on purpose (the function orders by depth-first and position),
  // money as text. Costs: CONCRETO 600.00 + Projeto 400.00 = Estrutura 1000.00; + Mobilização 300.00 = Fundação
  // 1300.00; Pintura 0.00 (rounded) = Acabamento 0.00; the version 1300.00.
  const OBRA_TREE: ScheduleSourceNode[] = [
    { id: "t", parentId: "a", position: 1, depth: 2, kind: "INPUT", code: "88316", name: "SERVENTE", totalCost: "0.00" },
    { id: "p", parentId: "e", position: 2, depth: 3, kind: "FREE", code: null, name: "Projeto", totalCost: "400.00" },
    { id: "a", parentId: null, position: 2, depth: 1, kind: "GROUP", code: null, name: "Acabamento", totalCost: "0.00" },
    { id: "c", parentId: "e", position: 1, depth: 3, kind: "COMPOSITION", code: "100564", name: "CONCRETO", totalCost: "600.00" },
    { id: "m", parentId: "f", position: 2, depth: 2, kind: "FREE", code: null, name: "Mobilização", totalCost: "300.00" },
    { id: "e", parentId: "f", position: 1, depth: 2, kind: "GROUP", code: null, name: "Estrutura", totalCost: "1000.00" },
    { id: "f", parentId: null, position: 1, depth: 1, kind: "GROUP", code: null, name: "Fundação", totalCost: "1300.00" },
  ];
  const item = (key: string, parentKey: string | null, depth: number, position: number, name: string, budget: string | null) =>
    ({ key, parentKey, depth, position, name, budget });
  ```

  1. `"obra schedule levels: items per level, the deepest that fits by default, 1:1 when nothing is cut, none past
     500 (plan 7e, D1)"`:
     - `scheduleLevels([{ depth: 1, count: 10 }, { depth: 2, count: 100 }, { depth: 3, count: 4887 }])` →
       `{ options: [{ level: 1, items: 10, cuts: true, fits: true }, { level: 2, items: 110, cuts: true, fits: true },
       { level: 3, items: 4997, cuts: false, fits: false }], defaultLevel: 2, whole: false }`;
     - `[{ depth: 1, count: 2 }, { depth: 2, count: 3 }, { depth: 3, count: 2 }]` (o `OBRA_TREE`) → os níveis 1, 2 e
       3 com 2, 5 e 7 itens, o 3 sem corte, `defaultLevel 3`, `whole true`;
     - cinco níveis, um nó em cada → as opções 1 a 4 (o 4 com `cuts: true`), `defaultLevel 4`, `whole false` (o
       nível 5 sempre cortado no 4);
     - `[{ depth: 1, count: SCHEDULE_MAX_ITEMS }]` → `defaultLevel 1`, `whole true`;
       `[{ depth: 1, count: SCHEDULE_MAX_ITEMS + 1 }]` → `defaultLevel null`, `whole false`; `[]` → `{ options: [],
       defaultLevel: null, whole: false }`;
     - `isScheduleLevel`: `1` e `4` verdadeiros; `0`, `5`, `2.5`, `"2"`, `NaN` e `null` falsos.
  2. `"obra schedule: 1:1 in the budget's order, the cost on the leaves, null on groups and at 0, the code before a
     SINAPI name (plan 7e, D1, D3, A2)"`: `budgetSchedule(OBRA_TREE, 3, "1300.00")` deepEqual
     `[item("f", null, 1, 1, "Fundação", null), item("e", "f", 2, 1, "Estrutura", null), item("c", "e", 3, 1,
     "100564 CONCRETO", "600.00"), item("p", "e", 3, 2, "Projeto", "400.00"), item("m", "f", 2, 2, "Mobilização",
     "300.00"), item("a", null, 1, 2, "Acabamento", null), item("t", "a", 2, 1, "88316 SERVENTE", null)]`.
  3. `"obra schedule: the cut makes the node at the level a leaf with its stored Σ; nodes deeper than the level are
     never used (plan 7e, D1, A2)"`:
     - nível 2 → deepEqual `[item("f", null, 1, 1, "Fundação", null), item("e", "f", 2, 1, "Estrutura", "1000.00"),
       item("m", "f", 2, 2, "Mobilização", "300.00"), item("a", null, 1, 2, "Acabamento", null), item("t", "a", 2, 1,
       "88316 SERVENTE", null)]` (nenhum `c` nem `p`);
     - nível 1 → `[item("f", null, 1, 1, "Fundação", "1300.00"), item("a", null, 1, 2, "Acabamento", null)]`.
  4. `"obra schedule: the name cut at 160 by .length, '…' inside, a surrogate pair never split (plan 7e, A3)"`:
     - `scheduleName({ kind: "FREE", code: null, name: "a".repeat(ACTIVITY_NAME_MAX) })` → o mesmo texto (160);
     - `"a".repeat(ACTIVITY_NAME_MAX + 1)` → `"a".repeat(ACTIVITY_NAME_MAX - 1) + "…"`, `length` 160;
     - `"a".repeat(ACTIVITY_NAME_MAX - 2) + "😀" + "b"` (161 de `.length`; o 159º é a metade alta do par) →
       `"a".repeat(ACTIVITY_NAME_MAX - 2) + "…"` (159), e nenhum código entre `0xD800` e `0xDFFF` sem par;
     - `{ kind: "COMPOSITION", code: "100564", name: "B".repeat(ACTIVITY_NAME_MAX) }` → começa com `"100564 B"`,
       termina em `"…"`, `length` 160; `{ kind: "GROUP", code: "9", name: "Etapa" }` → `"Etapa"` (grupo sem código);
     - `cutName` com outro teto (B6, o nome da obra nova): `cutName("abcd", 4)` → `"abcd"`; `cutName("abcde", 4)` →
       `"abc…"`; `cutName("ab😀c", 4)` → `"ab…"` (o 3º é a metade alta do par).
  5. `"obra schedule: too_large past the activity's Decimal(14,2), a sum that does not close, a bad level (plan 7e,
     D1, D2, A2)"`:
     - `[{ id: "g", parentId: null, position: 1, depth: 1, kind: "FREE", code: null, name: "Caro", totalCost:
       "1000000000000.00" }]` com `"1000000000000.00"` → lança `TooLarge`; com `"999999999999.99"` no nó e na versão
       → um item com `"999999999999.99"`;
     - `OBRA_TREE`, nível 3, `"1300.01"` → lança `ScheduleMismatch`; nível 1, `"1299.99"` → lança `ScheduleMismatch`;
     - nível `0` e `5` → lança `RangeError`.

  Run: `npm run check:orcamentos` → falha (o módulo não existe).

- [ ] **Step 2: `src/lib/budget/obra-schedule.ts`**

  ```ts
  import { D, TooLarge, fits, toD, type Dec } from "@/lib/budget/engine";
  import { ACTIVITY_BUDGET_MAX, ACTIVITY_NAME_MAX, SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS } from "@/lib/obras/schedule";

  /** What the schedule reads of a budget node (spec §5.2; plan 7e): money as text. */
  export type ScheduleSourceNode = {
    id: string;
    parentId: string | null;
    /** The order among siblings, from 1. */
    position: number;
    depth: number;
    kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
    code: string | null;
    name: string;
    totalCost: string;
  };

  /** An activity to write: undated; `budget` the leaf's cost as text, null on a group and at 0 (activityFields). */
  export type BudgetScheduleItem = {
    key: string;
    parentKey: string | null;
    depth: number;
    position: number;
    name: string;
    budget: string | null;
  };

  export type ScheduleLevelOption = { level: number; items: number; cuts: boolean; fits: boolean };
  export type ScheduleLevelPlan = { options: ScheduleLevelOption[]; defaultLevel: number | null; whole: boolean };

  /** The leaves do not add up to the version's cost: a bug, never the person's input (an approved version is frozen). */
  export class ScheduleMismatch extends Error {
    constructor(sum: string, expected: string) {
      super(`schedule leaves add up to ${sum}, the version's cost to ${expected}`);
      this.name = "ScheduleMismatch";
    }
  }

  /** A cut level: an integer from 1 to the schedule's depth (plan 7e, D2). Never trusted from the client. */
  export function isScheduleLevel(x: unknown): x is number {
    return typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= SCHEDULE_MAX_DEPTH;
  }

  /**
   * The cut levels of a version (spec §5.2; plan 7e, D1) from how many nodes it has at each depth: at level L the
   * schedule has every node down to L; it `cuts` when a node is deeper (a node at L then stands for what is below it).
   * The default is the deepest level within SCHEDULE_MAX_ITEMS; `whole` when that level cuts nothing (1:1). A node at
   * depth 5 (a service under a level-4 group) is always cut at 4.
   */
  export function scheduleLevels(counts: readonly { depth: number; count: number }[]): ScheduleLevelPlan {
    const deepest = Math.max(0, ...counts.filter((c) => c.count > 0).map((c) => c.depth));
    const options: ScheduleLevelOption[] = [];
    for (let level = 1; level <= Math.min(SCHEDULE_MAX_DEPTH, deepest); level++) {
      const items = counts.reduce((s, c) => (c.depth <= level ? s + c.count : s), 0);
      options.push({ level, items, cuts: deepest > level, fits: items <= SCHEDULE_MAX_ITEMS });
    }
    const best = options.filter((o) => o.fits).at(-1) ?? null;
    return { options, defaultLevel: best?.level ?? null, whole: best !== null && !best.cuts };
  }

  /**
   * An activity's name (spec §5.2; plan 7e, D3, A3): a SINAPI line's code before its name; a group's and a free item's
   * name as it is; cut at ACTIVITY_NAME_MAX.
   */
  export function scheduleName(n: Pick<ScheduleSourceNode, "kind" | "code" | "name">): string {
    const full = (n.kind === "COMPOSITION" || n.kind === "INPUT") && n.code ? `${n.code} ${n.name}` : n.name;
    return cutName(full, ACTIVITY_NAME_MAX);
  }

  /**
   * A text within `max` by the zod's `.length` (plan 7e, A3, B6): the first max − 1 and "…", without splitting a
   * surrogate pair. The activity's name and the new obra's name (OBRA_NAME_MAX) share it.
   */
  export function cutName(text: string, max: number): string {
    if (text.length <= max) return text;
    let cut = text.slice(0, max - 1);
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
    return `${cut}…`;
  }

  /**
   * The undated schedule of an approved version cut at `level` (spec §5.2; plan 7e, D1, A2): the nodes down to the
   * level in the budget's order. A leaf is a service, a group at the level (its stored totalCost is the Σ below it) or
   * a group without children: its planned value is its cost (null at 0); a group above the cut gets null (its value
   * comes from its children, as in the spreadsheet). The leaves must add up to the version's cost to the cent
   * (ScheduleMismatch); a leaf past the activity's Decimal(14,2) throws TooLarge.
   */
  export function budgetSchedule(
    nodes: readonly ScheduleSourceNode[],
    level: number,
    expectedCost: string,
  ): BudgetScheduleItem[] {
    if (!isScheduleLevel(level)) throw new RangeError(`schedule level ${level}`);
    const children = new Map<string | null, ScheduleSourceNode[]>();
    for (const n of nodes) {
      if (n.depth > level) continue;
      const list = children.get(n.parentId);
      if (list) list.push(n);
      else children.set(n.parentId, [n]);
    }
    for (const list of children.values()) list.sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const max = toD(ACTIVITY_BUDGET_MAX);
    const items: BudgetScheduleItem[] = [];
    let sum: Dec = new D(0);
    const walk = (parentId: string | null) => {
      for (const [i, n] of (children.get(parentId) ?? []).entries()) {
        // A group at the level has no children in the map (they were filtered out above), so it is a leaf here.
        const leaf = n.kind !== "GROUP" || !children.has(n.id);
        let budget: string | null = null;
        if (leaf) {
          const cost = toD(n.totalCost);
          if (!fits(cost, max)) throw new TooLarge();
          sum = sum.plus(cost);
          budget = cost.gt(0) ? cost.toFixed(2) : null;
        }
        items.push({ key: n.id, parentKey: n.parentId, depth: n.depth, position: i + 1, name: scheduleName(n), budget });
        if (!leaf) walk(n.id);
      }
    };
    walk(null);
    const expected = toD(expectedCost);
    if (!sum.eq(expected)) throw new ScheduleMismatch(sum.toFixed(2), expected.toFixed(2));
    return items;
  }
  ```

  (`SCHEDULE_MAX_ITEMS` entra só no `scheduleLevels`; quem escreve confere a contagem antes, D2.)

  Run: `npm run check:orcamentos` → 45 passam.

- [ ] **Step 3: o schema e a migration local.** Em `prisma/schema.prisma`:
  - `model Obra`, depois de `opportunityId String?`:

    ```prisma
      /// The approved budget version this obra's schedule came from (Orçamentos 7e): informative ("Previsto do
      /// orçamento X vN"); a spreadsheet import clears it (src/lib/obras/schedule-replace.ts). RESTRICT (plan 7e, A1): a
      /// version that is an obra's planned value is never deleted before it. Not unique: one version may plan more than
      /// one obra.
      budgetVersionId String?
      budgetVersion   BudgetVersion? @relation(fields: [budgetVersionId], references: [id], onDelete: Restrict)
    ```
    e, depois de `@@index([organizationId, status])`: `@@index([budgetVersionId])`.
  - `model BudgetVersion`, depois de `proposals Proposal[]`: `obras Obra[]`.

  Run: `npm run db:migrate -- --name orcamentos_previsto_obra` (se acusar drift e pedir reset: **parar** e avisar;
  nunca resetar). Conferir `cat prisma/migrations/*_orcamentos_previsto_obra/migration.sql`. Esperado, além dos
  comentários do Prisma, exatamente:

  ```sql
  ALTER TABLE "obras" ADD COLUMN     "budgetVersionId" TEXT;
  CREATE INDEX "obras_budgetVersionId_idx" ON "obras"("budgetVersionId");
  ALTER TABLE "obras" ADD CONSTRAINT "obras_budgetVersionId_fkey" FOREIGN KEY ("budgetVersionId") REFERENCES "budget_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  ```

  Qualquer outra instrução: **parar** e avisar.

- [ ] **Step 4: os arquivos de produção (fora do repositório)**

  `$S/7e/producao/0-passo0.sql`:

  ```sql
  -- Orçamentos 7e, passo 0. Num editor VAZIO do SQL Editor. Só lê.
  -- Resultado esperado, numa linha: 1 | 1 | 0 | <número de obras>
  -- obras: anote o número. Qualquer outro resultado: PARAR e avisar.
  SELECT
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'obras') AS obras_tabela,
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'budget_versions') AS versoes,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'obras'
      AND column_name = 'budgetVersionId') AS coluna_versao,
    (SELECT count(*) FROM obras) AS obras;
  ```

  `$S/7e/producao/1-migration.sql`: `BEGIN;`, o `migration.sql` do Step 3 sem mudança e `COMMIT;`:

  ```bash
  P="$S/7e/producao"; mkdir -p "$P"
  M=$(ls -d prisma/migrations/*_orcamentos_previsto_obra)/migration.sql
  { echo "-- Orçamentos 7e. Num editor VAZIO, o arquivo inteiro. Acrescenta 1 coluna (nula) nas obras, um índice e uma"
    echo "-- FK para as versões do orçamento. Não apaga nem muda dado nenhum."
    echo "BEGIN;"; cat "$M"; echo; echo "COMMIT;"; } > "$P/1-migration.sql"
  diff <(sed '1,3d;$d' "$P/1-migration.sql" | sed '$d') "$M" && echo "igual ao do repositório"
  ```

  `$S/7e/producao/2-conferencia.sql` (esperado `1 | 1 | 1 | <o mesmo número> | r | 1 | 0`; `r` é RESTRICT no
  `pg_constraint`):

  ```sql
  -- Orçamentos 7e, conferência. Só lê. Esperado: 1 | 1 | 1 | <o número do passo 0> | r | 1 | 0
  SELECT
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'obras') AS obras_tabela,
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'budget_versions') AS versoes,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'obras'
      AND column_name = 'budgetVersionId') AS coluna_versao,
    (SELECT count(*) FROM obras) AS obras,
    (SELECT confdeltype FROM pg_constraint WHERE conname = 'obras_budgetVersionId_fkey') AS fk_ao_apagar,
    (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'obras'
      AND indexname = 'obras_budgetVersionId_idx') AS indice,
    (SELECT count(*) FROM obras WHERE "budgetVersionId" IS NOT NULL) AS ligadas;
  ```

  O `diff` tem de imprimir "igual ao do repositório". Na hora do merge, os três vão ao responsável pelo caminho completo
  (nunca colados no chat). **A janela** (a migration antes do merge, o código velho no ar): ele não conhece a coluna,
  não a lê nem grava nela; a obra criada nessa janela nasce com NULL. O índice e a FK, sobre uma coluna toda NULL, são
  instantâneos. Ao contrário (o código novo sem a migration), a página da obra quebra ao ler a coluna: por isso, antes
  do merge.

- [ ] **Step 5: README §8**, um bloco novo depois do bloco do 7d (antes de "### E-mail: caixa de entrada por IMAP"),
  com o carimbo real:

  ```markdown
  **Antes do merge da branch `feature/orcamentos-7e` (módulo Orçamentos, PR 7e: virar o previsto da obra):**
  - Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 1 | 0 | <obras>`; anote as
    obras. Outra coisa: parar.
  - O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
    `prisma/migrations/<carimbo>_orcamentos_previsto_obra/migration.sql` inteiro e `COMMIT;`. Acrescenta
    `obras.budgetVersionId` (nula, índice não único, FK RESTRICT para `budget_versions`). Não apaga nem muda dado.
  - Conferir com o `2-conferencia.sql`: `1 | 1 | 1 | <as mesmas obras> | r | 1 | 0`. Depois, o label
    `migration-aplicada` no PR.
  - **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
  - **Antes do merge, sem falta:** o código novo lê a coluna nova; sem ela, a página da obra quebra. O código de hoje
    convive com a migration (a coluna é nula e ele não a conhece).
  ```

- [ ] **Step 6:** guia 06, no parágrafo do `check:orcamentos`: "o cronograma que a versão aprovada vira (os níveis, o
  corte, o nome em 160, o centavo e o `too_large`, 7e)". Validações; commit "[Orçamentos] - Cria o elo da obra com a
  versão e o cronograma por nível de corte". O hash, a saída da migration e o `diff` ao auditor.

- [ ] **Mutações da Task 1** (cada uma sozinha, desfeita; a tabela vai ao auditor com o caso que cai):

  | # | Mutação | Cai |
  |---|---|---|
  | M1 | tirar a conferência da Σ (`if (!sum.eq(...))`) | caso 5 |
  | M2 | `leaf = n.kind !== "GROUP"` (o grupo do corte não vira folha) | caso 3 (a Σ não fecha no nível 2) |
  | M3 | tirar o `if (n.depth > level) continue` | caso 3 (no nível 2, `c` e `p` aparecem) |
  | M4 | `ACTIVITY_NAME_MAX - 1` → `ACTIVITY_NAME_MAX` no corte | caso 4 |
  | M5 | tirar a retirada da metade alta do par | caso 4 |
  | M6 | `cost.gt(0) ? cost.toFixed(2) : null` → `cost.toFixed(2)` | caso 2 |
  | M7 | o padrão = o primeiro nível que cabe (`.at(0)`) | caso 1 |
  | M8 | tirar o código antes do nome | caso 2 |

### Task 2: as escritas no servidor

**Files:** `src/lib/obras/schedule-replace.ts`, `src/app/actions/obra-activities.ts`, `src/lib/budget/crm-links.ts`,
`src/lib/budget/proposal.ts`, `src/lib/validations/obra.ts`, `src/lib/budget/obra.ts`, `scripts/check-orcamentos-db.ts`,
`scripts/check-isolation.ts`, `scripts/measure-budget.ts`, guias 03 e 06.

**Interfaces:** consome `budgetSchedule`, `isScheduleLevel`, `ScheduleMismatch`, `BudgetScheduleItem` (Task 1),
`lockObraSchedule`, `TooLarge`, `fits`, `toD`. Produz:
- `isObraClosed(status: ObraStatus) → boolean` (B5);
- `ScheduleTx`, `ReplaceScheduleError = "has_progress" | "has_requests" | "has_costs" | "needs_confirm"`,
  `replaceObraSchedule(tx, org, obraId, levels, replacing) → { ok: true } | { ok: false; error: ReplaceScheduleError }`,
  `importScheduleLevels(org, obraId, levels, replacing)` (o mesmo retorno);
- `crmClient(org, links)`, `CrmLinkKind`, `BudgetLinks` (em `crm-links.ts`);
- `CONTRACT_VALUE_MAX = 999_999_999_999`, `OBRA_NAME_MAX = 160` (B6);
- `BudgetObraError`, `BudgetScheduleSource = { versionId; budgetId; level; items: BudgetScheduleItem[]; totalPrice:
  string }`, `versionDepthCounts(org, versionIds) → Map<string, { depth; count }[]>`, `budgetScheduleSource(org,
  versionId, level: unknown)`, `scheduleRows(items, org, obraId) → Prisma.ObraActivityCreateManyInput[][]`,
  `BudgetToObraResult`, `budgetToObra(org, versionId, obraId, level: unknown, { replace, setContract })`,
  `insertObraWithSchedule(org, data, source) → { id }`.

- [ ] **Step 1: os auxiliares do `:db`** (no topo dos casos de `check-orcamentos-db.ts`; o cabeçalho ganha "and the
  obra's planned value from an approved version (Orçamentos 7e): src/lib/budget/obra.ts, the shared schedule write
  (src/lib/obras/schedule-replace.ts) and the reads of src/lib/queries/budget-obra.ts"; a limpeza manual cita as obras
  antes dos orçamentos):
  - o `wipe(orgs)` ganha, **antes** de `proposal.deleteMany`, na ordem das FKs, e o comentário "The obras first (plan
    7e, A1: obras.budgetVersionId is RESTRICT): what points at an obra or an activity, then the schedule, then the
    obra":

    ```ts
    await prisma.purchaseOrder.deleteMany({ where });
    await prisma.financeEntry.deleteMany({ where });
    await prisma.purchaseRequest.deleteMany({ where });
    await prisma.rdo.deleteMany({ where });
    await prisma.obraActivity.updateMany({ where, data: { parentId: null } });
    await prisma.obraActivity.deleteMany({ where });
    await prisma.obra.deleteMany({ where });
    ```
  - os auxiliares:

    ```ts
    /** A raw obra of `org` (plan 7e): ACTIVE, with a contract value; `code` unique in the company. */
    async function rawObra(code: string, org = ctx.orgA, v: Partial<Prisma.ObraUncheckedCreateInput> = {}) {
      return prisma.obra.create({
        data: { organizationId: org, code, name: `Obra ${code}`, status: "ACTIVE", contractValue: "100.00", ...v },
      });
    }
    /** An obra's schedule as the screen builds it (rows in display order). */
    async function scheduleOf(obraId: string, org = ctx.orgA) {
      return buildSchedule(await readActivityRecords(prisma, org, obraId), "2026-12-21");
    }
    const obraRow = (id: string, org = ctx.orgA) => prisma.obra.findFirstOrThrow({ where: { id, organizationId: org } });
    const activityIds = async (obraId: string, org = ctx.orgA) =>
      (await prisma.obraActivity.findMany({ where: { obraId, organizationId: org }, select: { id: true }, orderBy: { id: "asc" } })).map((a) => a.id);
    /** A raw approved version of `org` on `tableId` (plan 7e): `nodes` as given (depth, parent, cost), its totalCost
     *  `cost` (the Σ of the leaves, or not, on purpose) and totalPrice `price`. For the cases the screen cannot make
     *  (more than 500 stages, a sum that does not close). */
    async function rawApproved(
      nodes: { key: string; parent: string | null; depth: number; kind: "GROUP" | "FREE"; cost: string }[],
      cost: string,
      price: string,
      org = ctx.orgA,
      tableId = tables.a,
    ) {
      const d = await draftOn(tableId, org);
      const ids = new Map(nodes.map((n) => [n.key, randomUUID()]));
      const place = new Map<string | null, number>();
      await prisma.budgetNode.createMany({
        data: nodes.map((n) => {
          const position = (place.get(n.parent) ?? 0) + 1;
          place.set(n.parent, position);
          return {
            id: ids.get(n.key)!, organizationId: org, versionId: d.versionId, parentId: n.parent === null ? null : ids.get(n.parent)!,
            position, depth: n.depth, kind: n.kind, name: n.key, totalCost: n.cost,
            ...(n.kind === "FREE" ? { unit: "un", quantity: "1.000", unitCost: n.cost } : {}),
          };
        }),
      });
      await prisma.budgetVersion.updateMany({
        where: { id: d.versionId, organizationId: org },
        data: { status: "APPROVED", totalCost: cost, totalPrice: price },
      });
      return { ...d, ids };
    }
    ```
    (os imports novos: `buildSchedule` de `@/lib/obras/schedule`, `readActivityRecords` de
    `@/lib/queries/obra-activities`, `importScheduleLevels` e `replaceObraSchedule` de `@/lib/obras/schedule-replace`,
    `budgetScheduleSource`, `budgetToObra`, `insertObraWithSchedule`, `scheduleRows` de `@/lib/budget/obra`.)

- [ ] **Step 2: os casos (que falham)**, depois dos do 7d, todos com `MOVER` onde há usuário:
  1. `"obra schedule: an existing obra gets the version 1:1, undated, the cost on the leaves, the link; the contract
     only when asked (plan 7e, D1, D3, D6)"`: o `proposalBudget()` do 7d (3 níveis, 7 nós); `rawObra("9001/26")`;
     `budgetToObra(orgA, versão, obra, 3, { replace: false, setContract: false })` → `{ ok: true, obraId, budgetId,
     count: 7 }`. O `scheduleOf`: os códigos `1, 1.1, 1.1.1, 1.1.2, 1.2, 2, 2.1`, os nomes na ordem (`1.1.1` = `"2001 " +
     <o nome do nó 2001>`, cortado pelo `scheduleName`), tudo `noDates` e sem datas; cada folha com o `budget` =
     `Number(<o totalCost do nó>)`; a raiz `1` = o `totalCost` do Fundação; a Σ das raízes = o `totalCost` da versão. A
     obra com `budgetVersionId` = a versão e `contractValue` `100.00`. De novo com `{ replace: false }` →
     `needs_confirm`, os ids das atividades iguais; com `{ replace: true, setContract: true }` → `ok`, ids **novos**, o
     `contractValue` = o `totalPrice` da versão.
  2. `"obra schedule: the cut at a level writes the node as a leaf with its stored Σ (plan 7e, D1, A2)"`: o
     `proposalBudget()`; `budgetToObra(..., 1, ...)` numa obra nova → `count 2`; `Fundação` com o `budget` = o
     `totalCost` do Fundação, `Acabamento` com o do Acabamento; nenhuma atividade de profundidade 2.
  3. `"obra schedule: the three locks and needs_confirm through the shared function; nothing written on a refusal
     (plan 7e, A4)"`: uma obra com o cronograma do orçamento (`budgetToObra`, nível 3); a folha `f` = a primeira
     atividade sem filhos. Para cada trava, os ids das atividades e o `budgetVersionId` iguais depois:
     - `replace: false` → `needs_confirm`;
     - um `rdo` cru (`obraId`, `number 1`, `date` 2026-12-21) e um `rdoProgress` (`rdoId`, `activityId: f`, `percent
       10`) → `replace: true` dá `has_progress`; apagar o RDO;
     - um `purchaseRequest` cru (`obraId`, `code "SC-7E"`, `title "Pedido"`, `activityId: f`) → `has_requests`;
       apagar;
     - um `purchaseOrder` cru (`activityId: f`) → `has_costs`; apagar; um `financeEntry` cru (`type: "EXPENSE"`,
       `description "Despesa"`, `amount "1.00"`, `dueDate`, `activityId: f`) → `has_costs`; apagar;
     - a obra com `status "DONE"` → `closed`.
  4. `"the spreadsheet after the budget clears the link; a refused spreadsheet keeps it (plan 7e, D5, A5)"`: uma obra
     ligada (`budgetToObra`); os níveis de uma planilha de um item (`[[{ id: randomUUID(), organizationId: orgA,
     obraId, parentId: null, position: 1, name: "Planilha", startDate: null, endDate: null, budget: null }], [], [], []]`):
     `importScheduleLevels(orgA, obra, níveis, false)` → `needs_confirm`, o elo mantido; com um `purchaseOrder` na
     folha, `replacing true` → `has_costs`, o elo mantido; sem ele, `true` → `{ ok: true }`, o elo `null` e o
     cronograma = só "Planilha".
  5. `"a new obra from the budget: obra, link and schedule in one transaction; a refusal makes no obra (plan 7e, D7,
     A6, A7)"`: o `proposalBudget()`; `budgetScheduleSource(orgA, versão, 3)` → `ok`; `insertObraWithSchedule(orgA, {
     organizationId: orgA, code: "9101/26", name: "Nova", status: "ACTIVE", createdById: MOVER }, fonte)` → a obra
     com o elo e 7 atividades iguais às do caso 1 (nomes e `budget`). As recusas da fonte, cada uma com o número de
     obras da empresa igual: nível `5`, `0`, `"2"` → `invalid`; o `approvableDraft()` (rascunho) → `not_approved`; a
     versão de B → `not_found`; o `rawApproved` de 501 itens livres de profundidade 1 (`cost "1.00"` cada, versão
     `"501.00"`) no nível 1 → `limit`; o `rawApproved` de um item `"1000000000000.00"` → `too_large`; o `rawApproved`
     de dois itens `"1.00"` com a versão `"3.00"` → `mismatch`. E dois `insertObraWithSchedule` com o mesmo código →
     o segundo lança P2002 e não deixa atividade nem obra a mais; e um `insertObraWithSchedule` com a fonte boa mas
     um item trocado à mão para `budget: "10000000000000.00"` (estoura o `Decimal(14,2)` do banco) → lança, e o número
     de obras e de atividades da empresa fica igual (a transação inteira volta: a obra não fica sem o cronograma).
  6. `"a version that is an obra's planned value is never deleted before it (RESTRICT); a company with a linked obra
     is wiped whole in order (plan 7e, A1)"`: obra ligada; `assert.rejects` no `budgetVersion.deleteMany` e no
     `budget.deleteMany` (cru, com o `organizationId`); a terceira empresa `SINAPI-DB-C-<stamp>` (no `ctx.orgC`, como
     no 7d) com `rawTable`, `proposalBudget(orgC, tabela, false)`, uma obra ligada, um RDO com progresso e um pedido
     na folha; `wipe([orgC])` sem erro; zero obras, atividades, RDOs, pedidos, orçamentos e versões dela, e a empresa
     fora; `ctx.orgC = ""`.
  7. `"isolation: another company never turns A's version into its obra nor B's version into A's obra (plan 7e,
     A9)"`: `budgetToObra(orgB, a versão de A, uma obra de B, 3, ...)` → `not_found`; `budgetToObra(orgA, a versão de
     A, a obra de B, 3, ...)` → `not_found`; `budgetScheduleSource(orgB, a versão de A, 3)` → `not_found`; nenhuma
     atividade na obra de B e nenhuma obra de A ligada a ela.

  Run: `npm run check:orcamentos:db` → os novos falham (as funções não existem).

- [ ] **Step 3: `src/lib/obras/schedule-replace.ts`** (o bloco movido, A4). O corpo do `replaceObraSchedule` é o da
  transação de hoje do `importSchedule` (`actions/obra-activities.ts:346-373`), com a mesma indentação relativa; o
  `const obra = { id: obraId };` do topo deixa as linhas do bloco iguais:

  ```ts
  import "server-only";
  import type { ObraStatus, Prisma } from "@prisma/client";
  import { tenantDb, type TenantDb } from "@/lib/tenant-db";
  import { lockObraSchedule } from "@/lib/queries/obra-activities";

  /** DONE or ARCHIVED: the schedule is read only (spec etapa 2 §1). One rule for the spreadsheet, the edits by hand
   *  (openObra) and the budget (budgetToObra) (plan 7e, B5). */
  export function isObraClosed(status: ObraStatus): boolean {
    return status === "DONE" || status === "ARCHIVED";
  }

  /** What the schedule write uses of a tenantDb transaction. */
  export type ScheduleTx = Pick<TenantDb, "obraActivity" | "rdoProgress" | "purchaseRequest" | "purchaseOrder" | "financeEntry"> &
    Pick<Prisma.TransactionClient, "$queryRaw">;
  export type ReplaceScheduleError = "has_progress" | "has_requests" | "has_costs" | "needs_confirm";
  export type ReplaceScheduleResult = { ok: true } | { ok: false; error: ReplaceScheduleError };

  const fail = (error: ReplaceScheduleError) => ({ ok: false as const, error });

  /**
   * Replaces an obra's whole schedule with `levels` (spec etapa 2 §1; moved from importSchedule without a change, plan
   * 7e, D4): under the obra's lock, refused with has_progress once any RDO pointed progress at the schedule, with
   * has_requests once a purchase request points at an activity of it, with has_costs once a purchase or a finance
   * entry does; an obra that already has a schedule needs `replacing` (needs_confirm otherwise). The old tree goes whole
   * in one deleteMany, which Postgres accepts even with the RESTRICT parent link; the link is cut first anyway, as
   * defense. Each level goes in one createMany (at most 4 statements). `obraId` is the one read from the database.
   * Call it inside a transaction of tenantDb(org): the spreadsheet (importScheduleLevels) and the budget
   * (src/lib/budget/obra.ts) share it.
   */
  export async function replaceObraSchedule(
    tx: ScheduleTx,
    org: string,
    obraId: string,
    levels: Prisma.ObraActivityCreateManyInput[][],
    replacing: boolean,
  ): Promise<ReplaceScheduleResult> {
    const obra = { id: obraId };
    await lockObraSchedule(tx, org, obra.id);
    // Spec §1: only while no RDO pointed progress at this obra's schedule (a draft's line counts too).
    const reported = await tx.rdoProgress.count({
      where: { organizationId: org, activity: { organizationId: org, obraId: obra.id } },
    });
    if (reported > 0) return fail("has_progress");
    // Etapa 3 §5: nor while a purchase request of this obra points at an activity (any status).
    const requested = await tx.purchaseRequest.count({
      where: { organizationId: org, obraId: obra.id, activityId: { not: null } },
    });
    if (requested > 0) return fail("has_requests");
    // Etapa 4 §1: nor while a purchase or a finance entry points at one of its activities. By `activityId in` (the
    // ids the import deletes), never by the obraId of the purchase or the entry: one whose obra changed would escape.
    const activityIds = (
      await tx.obraActivity.findMany({ where: { organizationId: org, obraId: obra.id }, select: { id: true } })
    ).map((a) => a.id);
    if (activityIds.length > 0) {
      const linked =
        (await tx.purchaseOrder.count({ where: { organizationId: org, activityId: { in: activityIds } } })) +
        (await tx.financeEntry.count({ where: { organizationId: org, activityId: { in: activityIds } } }));
      if (linked > 0) return fail("has_costs");
    }
    const existing = await tx.obraActivity.count({ where: { organizationId: org, obraId: obra.id } });
    if (existing > 0 && !replacing) return fail("needs_confirm");
    await tx.obraActivity.updateMany({ where: { organizationId: org, obraId: obra.id }, data: { parentId: null } });
    await tx.obraActivity.deleteMany({ where: { organizationId: org, obraId: obra.id } });
    for (const level of levels) if (level.length > 0) await tx.obraActivity.createMany({ data: level });
    return { ok: true };
  }

  /**
   * importSchedule's transaction (plan 7e, D5, A5): the schedule replaced and, only on success, the obra's link to a
   * budget version cleared (the schedule no longer comes from it), both or neither.
   */
  export async function importScheduleLevels(
    org: string,
    obraId: string,
    levels: Prisma.ObraActivityCreateManyInput[][],
    replacing: boolean,
  ): Promise<ReplaceScheduleResult> {
    return tenantDb(org).$transaction(async (tx) => {
      const out = await replaceObraSchedule(tx, org, obraId, levels, replacing);
      if (!out.ok) return out;
      await tx.obra.updateMany({ where: { id: obraId, organizationId: org }, data: { budgetVersionId: null } });
      return out;
    });
  }
  ```

  No `importSchedule`, a transação inteira (`const out = await tenantDb(org).$transaction(...)`, linhas 345-374) vira:

  ```ts
      const out = await importScheduleLevels(org, obra.id, levels, replacing);
      if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
      return out.ok ? { ok: true, count: parsed.items.length } : out;
  ```
  (e as duas linhas seguintes de hoje, `if (out.ok) revalidatePath(...)` e `return out;`, saem). O comentário do
  `importSchedule` ganha, no fim: "The transaction is src/lib/obras/schedule-replace.ts (plan 7e), which also clears
  the obra's link to a budget version on success." O import de `lockObraSchedule` continua (o `underLock` usa).
  **B5, a única mudança fora do bloco movido e da chamada:** no `openObra`, a linha `if (obra.status === "DONE" ||
  obra.status === "ARCHIVED") return { error: "closed" };` vira `if (isObraClosed(obra.status)) return { error:
  "closed" };`, com o `isObraClosed` no mesmo import do `importScheduleLevels`. Vai declarada no relatório.

  **A prova de que só o lugar mudou** (vai ao auditor):

  ```bash
  git show HEAD:src/app/actions/obra-activities.ts | sed -n '346,373p' > "$S/7e/bloco-antes.txt"
  awk '/^  const obra = \{ id: obraId \};$/{f=1;next} f&&/^  return \{ ok: true \};$/{print;exit} f' src/lib/obras/schedule-replace.ts > "$S/7e/bloco-depois.txt"
  diff -w "$S/7e/bloco-antes.txt" "$S/7e/bloco-depois.txt"
  ```
  Esperado: só a última linha (`return { ok: true, count: parsed.items.length };` → `return { ok: true };`) e a
  primeira (`await lockObraSchedule(tx, org, obra.id);` igual: não aparece). E `npm run check:obras` passa sem mudar
  uma linha do `scripts/check-obras.ts`.

- [ ] **Step 4: `src/lib/budget/crm-links.ts`** (A8): `CrmLinkKind`, `BudgetLinks` e `crmClient` saem de
  `src/lib/budget/proposal.ts` **sem mudar uma linha** (com o comentário deles), num arquivo com `import "server-only";`
  e `import { tenantDb } from "@/lib/tenant-db";`. A única diferença é o `export ` na frente de `type BudgetLinks` e de
  `async function crmClient` (o `CrmLinkKind` já é exportado). O `proposal.ts` passa a `import { crmClient, type
  CrmLinkKind } from "@/lib/budget/crm-links";` e `export type { CrmLinkKind };` (o `budget-proposal-button.tsx`
  continua importando dali). A prova, ao auditor: o trecho antes (`git show HEAD:src/lib/budget/proposal.ts`) e o
  arquivo novo, com o `diff` depois de tirar o `export ` do começo das linhas, só com as duas linhas de import a mais.
  O `check:orcamentos` e o `:db` do 7d passam sem mudar uma linha deles.

- [ ] **Step 5: `src/lib/validations/obra.ts`:** `/** The contract value's ceiling (the form's zod; Orçamentos 7e
  compares the budget's price with it). */ export const CONTRACT_VALUE_MAX = 999_999_999_999;` e o zod usa
  `z.number().min(0).max(CONTRACT_VALUE_MAX)`. E (B6; o teto do zod do nome da obra é 160, conferido)
  `/** The obra name's ceiling (the form's zod; the new obra from a budget cuts its title to it). */ export const
  OBRA_NAME_MAX = 160;`, com o zod do nome em `z.string().trim().min(1).max(OBRA_NAME_MAX)`.

- [ ] **Step 6: `src/lib/budget/obra.ts`**

  ```ts
  import "server-only";
  import type { Prisma } from "@prisma/client";
  import { tenantDb } from "@/lib/tenant-db";
  import { TooLarge, fits, toD } from "@/lib/budget/engine";
  import { SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS } from "@/lib/obras/schedule";
  import { budgetSchedule, isScheduleLevel, ScheduleMismatch, type BudgetScheduleItem } from "@/lib/budget/obra-schedule";
  import { isObraClosed, replaceObraSchedule, type ReplaceScheduleError } from "@/lib/obras/schedule-replace";
  import { CONTRACT_VALUE_MAX } from "@/lib/validations/obra";

  export type BudgetObraError = "not_found" | "not_approved" | "invalid" | "limit" | "too_large" | "mismatch";

  /** An approved version's schedule, ready to write (spec §5.2; plan 7e). */
  export type BudgetScheduleSource = {
    versionId: string;
    budgetId: string;
    level: number;
    items: BudgetScheduleItem[];
    /** The sale price: the new obra's contract value (decision 12). */
    totalPrice: string;
    /** How many nodes were read (only down to the level, A2): the measure prints it (plan 7e, B3). */
    read: number;
  };

  /** How many nodes each version has at each depth: one groupBy for all the versions asked (plan 7e, D9). */
  export async function versionDepthCounts(
    organizationId: string,
    versionIds: readonly string[],
  ): Promise<Map<string, { depth: number; count: number }[]>> {
    const out = new Map<string, { depth: number; count: number }[]>();
    if (versionIds.length === 0) return out;
    const rows = await tenantDb(organizationId).budgetNode.groupBy({
      by: ["versionId", "depth"],
      where: { versionId: { in: [...versionIds] } },
      _count: { _all: true },
    });
    for (const r of rows) {
      const list = out.get(r.versionId) ?? [];
      list.push({ depth: r.depth, count: r._count._all });
      out.set(r.versionId, list);
    }
    return out;
  }

  /**
   * The schedule of an APPROVED version of this company at `level` (spec §5.2; plan 7e, D1, D2, A2, A6): the level
   * checked and the items recounted here (never the client's), then only the nodes down to the level are read (a group
   * at the level brings its stored Σ: never the 5,000 lines). A sum that does not close is a bug: logged, "mismatch".
   */
  export async function budgetScheduleSource(
    organizationId: string,
    versionId: string,
    level: unknown,
  ): Promise<{ ok: true; source: BudgetScheduleSource } | { ok: false; error: BudgetObraError }> {
    if (!isScheduleLevel(level)) return { ok: false, error: "invalid" };
    const db = tenantDb(organizationId);
    const version = await db.budgetVersion.findFirst({
      where: { id: versionId },
      select: { id: true, budgetId: true, status: true, totalCost: true, totalPrice: true },
    });
    if (!version) return { ok: false, error: "not_found" };
    if (version.status !== "APPROVED") return { ok: false, error: "not_approved" };
    const counts = (await versionDepthCounts(organizationId, [version.id])).get(version.id) ?? [];
    if (counts.reduce((s, c) => (c.depth <= level ? s + c.count : s), 0) > SCHEDULE_MAX_ITEMS) {
      return { ok: false, error: "limit" };
    }
    const nodes = await db.budgetNode.findMany({
      where: { versionId: version.id, depth: { lte: level } },
      select: { id: true, parentId: true, position: true, depth: true, kind: true, code: true, name: true, totalCost: true },
    });
    try {
      const items = budgetSchedule(
        nodes.map((n) => ({ ...n, totalCost: n.totalCost.toFixed(2) })),
        level,
        version.totalCost.toFixed(2),
      );
      return {
        ok: true,
        source: {
          versionId: version.id,
          budgetId: version.budgetId,
          level,
          items,
          totalPrice: version.totalPrice.toFixed(2),
          read: nodes.length,
        },
      };
    } catch (e) {
      if (e instanceof TooLarge) return { ok: false, error: "too_large" };
      if (e instanceof ScheduleMismatch) {
        console.error("[orcamentos] budget schedule mismatch", version.id, e.message);
        return { ok: false, error: "mismatch" };
      }
      throw e;
    }
  }

  /** The activities by level, as importSchedule writes them: ids made here, undated, the planned value as text. */
  export function scheduleRows(
    items: readonly BudgetScheduleItem[],
    organizationId: string,
    obraId: string,
  ): Prisma.ObraActivityCreateManyInput[][] {
    const ids = new Map(items.map((it) => [it.key, crypto.randomUUID()]));
    const levels: Prisma.ObraActivityCreateManyInput[][] = Array.from({ length: SCHEDULE_MAX_DEPTH }, () => []);
    for (const it of items) {
      levels[it.depth - 1].push({
        id: ids.get(it.key)!,
        organizationId,
        obraId,
        parentId: it.parentKey === null ? null : ids.get(it.parentKey)!,
        position: it.position,
        name: it.name,
        startDate: null,
        endDate: null,
        budget: it.budget,
      });
    }
    return levels;
  }

  export type BudgetToObraResult =
    | { ok: true; obraId: string; budgetId: string; count: number }
    | { ok: false; error: BudgetObraError | ReplaceScheduleError | "closed" };

  /**
   * "Virar previsto" into an existing obra (spec §5.2; plan 7e, D6): the source first, then the obra (this company's,
   * not DONE nor ARCHIVED); in one transaction the shared schedule write (the obra's lock and its refusals) and, on
   * success, the link and, only when asked, the contract value = the version's sale price.
   */
  export async function budgetToObra(
    organizationId: string,
    versionId: string,
    obraId: string,
    level: unknown,
    opts: { replace: boolean; setContract: boolean },
  ): Promise<BudgetToObraResult> {
    const src = await budgetScheduleSource(organizationId, versionId, level);
    if (!src.ok) return src;
    const db = tenantDb(organizationId);
    const obra = await db.obra.findFirst({ where: { id: obraId }, select: { id: true, status: true } });
    if (!obra) return { ok: false, error: "not_found" };
    if (isObraClosed(obra.status)) return { ok: false, error: "closed" };
    const price = toD(src.source.totalPrice);
    if (opts.setContract && !fits(price, toD(CONTRACT_VALUE_MAX))) return { ok: false, error: "too_large" };
    const levels = scheduleRows(src.source.items, organizationId, obra.id);
    return db.$transaction(async (tx): Promise<BudgetToObraResult> => {
      const out = await replaceObraSchedule(tx, organizationId, obra.id, levels, opts.replace);
      if (!out.ok) return out;
      await tx.obra.updateMany({
        where: { id: obra.id, organizationId },
        data: { budgetVersionId: src.source.versionId, ...(opts.setContract ? { contractValue: price.toFixed(2) } : {}) },
      });
      return { ok: true, obraId: obra.id, budgetId: src.source.budgetId, count: src.source.items.length };
    });
  }

  /**
   * A new obra with its schedule from the budget (plan 7e, D7): one transaction, so a failure leaves neither. `data` is
   * what createObra writes today, its code included (createObra retries a P2002 on it).
   */
  export async function insertObraWithSchedule(
    organizationId: string,
    data: Omit<Prisma.ObraUncheckedCreateInput, "budgetVersionId">,
    source: BudgetScheduleSource,
  ): Promise<{ id: string }> {
    return tenantDb(organizationId).$transaction(async (tx) => {
      const obra = await tx.obra.create({ data: { ...data, budgetVersionId: source.versionId }, select: { id: true } });
      for (const level of scheduleRows(source.items, organizationId, obra.id)) {
        if (level.length > 0) await tx.obraActivity.createMany({ data: level });
      }
      return obra;
    });
  }
  ```

  Run: `npm run check:orcamentos:db` → 85 passam.

- [ ] **Step 7: as outras limpezas** (A1). `scripts/check-isolation.ts`, no `finally`, antes de
  `prisma.budget.deleteMany`: `// The obras keep their place below; their link to a budget version (plan 7e, RESTRICT)
  is released first.` + `await prisma.obra.updateMany({ where: { organizationId: { in: created.orgs } }, data: {
  budgetVersionId: null } });`. `scripts/measure-budget.ts`, no `cleanup()`, antes das propostas: as atividades
  (`updateMany` do `parentId` + `deleteMany`) e as obras da empresa da medida.

- [ ] **Step 8: a medida** (A10). Em `scripts/measure-budget.ts`, depois do bloco do 7d, com o `measured` e o `keep`:
  - **o pior caso real:** a v1 aprovada do `extras[1]` (10 etapas, 100 subetapas, 4.887 serviços na profundidade 3,
    já com o dinheiro pelo bloco do 7d): `versionDepthCounts` e `scheduleLevels` (padrão 2, 110 itens); uma obra crua
    (`MEDIR-1/26`); 3 × `budgetToObra(org, versão, obra, 2, { replace: true, setContract: false })` (a 1ª sem
    cronograma): `keep("virar o previsto (5.000 linhas, corte no nível 2: 110 itens)")`; e imprime o `read` de um
    `budgetScheduleSource(org, versão, 2)` (esperado 110: só as etapas e as subetapas). **B3:** depois, uma vez, com
    o `depth: { lte: level }` tirado da leitura (mutação temporária), o mesmo `read` mostra perto de 4.997 e os itens
    continuam 110 (a função pura filtra de novo); desfazer e conferir o `git diff` limpo do `obra.ts`;
  - **o teto:** um orçamento novo com 10 etapas × 49 itens livres na profundidade 2 (500 nós, custos inteiros), o
    dinheiro pelo `recompute` e a versão aprovada crua: 3 × `budgetToObra` (nível 2, 500 itens) numa obra crua
    (`MEDIR-2/26`) e 3 × `insertObraWithSchedule` (códigos `MEDIR-3..5/26`):
    `keep("virar o previsto: 500 itens (o teto), obra existente")` e `keep("obra nova com 500 itens")`;
  - **a tela:** `versionDepthCounts` das 10 versões do orçamento medido de uma vez:
    `keep("níveis de todas as versões (groupBy)")`.
  - Regra dos 3 s: acima disso, PARAR e mandar ao auditor.

- [ ] **Step 9: as mutações** (cada uma sozinha, desfeita):

  | # | Mutação | Cai |
  |---|---|---|
  | M9 | tirar o `updateMany` do `budgetVersionId: null` do `importScheduleLevels` | caso 4 |
  | M10 | tirar o `has_progress` do `replaceObraSchedule` | caso 3 |
  | M11 | tirar o `has_requests` | caso 3 |
  | M12 | tirar o `has_costs` | casos 3 e 4 |
  | M13 | tirar o `needs_confirm` | casos 1 e 3 |
  | M14 | no `wipe`, as obras depois de `budget.deleteMany` | caso 6 |
  | M15 | o `contractValue` sempre gravado (sem o `opts.setContract`) | caso 1 |
  | M16 | tirar o `status !== "APPROVED"` da fonte | caso 5 |
  | M17 | a obra lida pelo `prisma` cru sem o `organizationId` | caso 7 |
  | M18 | tirar o `isScheduleLevel` da fonte | caso 5 |
  | M19 | tirar a conta do `limit` da fonte | caso 5 |
  | M20 | no `insertObraWithSchedule`, a obra criada fora da transação (`tenantDb(org).obra.create`) | caso 5 (o item que estoura o banco: a obra fica) |

  O filtro `depth: { lte: level }` da leitura dos nós (A2) não tem mutação que derrube um caso: a função pura filtra de
  novo (defesa em profundidade), e o resultado é o mesmo. Ele é de desempenho: a prova é o `read` da medida, com e
  sem o filtro (Step 8, B3).

- [ ] **Step 10: guias e o relatório.** No relatório ao auditor (B4), a saída de `grep -rn "budgetVersionId" src/`:
  só o `importScheduleLevels` (null), o `budgetToObra` e o `insertObraWithSchedule` escrevem no elo da obra; o resto
  só lê. Guia 03, um item depois de "**A proposta gerada (Orçamentos 7d):**": "**O previsto da obra
  (Orçamentos 7e):** `obras.budgetVersionId` é FK para `budget_versions`, `ON DELETE RESTRICT`, com índice não único:
  a outra exceção à convenção sem FK entre módulos, porque guarda o elo informativo, que não pode ficar órfão. Nem
  `obras` nem `budgets` têm FK para `organizations`: quem limpa uma empresa apaga (ou solta) as obras antes dos
  orçamentos (o `wipe` do `check:orcamentos:db`, o `check:isolation`, a medida). O cronograma que vem do orçamento e o
  da planilha passam pela mesma `replaceObraSchedule` (`src/lib/obras/schedule-replace.ts`), sob a trava da obra; a
  planilha solta o elo na mesma transação. A versão é lida pelo `tenantDb` antes; a obra também." Guia 06: no
  parágrafo do `check:orcamentos:db`, "o previsto da obra: a obra existente, o corte, as travas pela função comum, a
  planilha que solta o elo, a obra nova, o RESTRICT e o isolamento (7e)", e o número de casos. Validações; commit
  "[Orçamentos] - Vira o previsto da obra no servidor e extrai a escrita do cronograma". O hash, o `diff` do bloco, a
  medida e a tabela de mutações ao auditor.

### Task 3: a tela do orçamento

**Files:** `src/lib/queries/budget-obra.ts`, `src/app/actions/budget-obra.ts`,
`src/components/orcamentos/budget-obra-button.tsx`, `src/app/[locale]/app/orcamentos/[id]/page.tsx`,
`scripts/check-orcamentos-db.ts`, `src/messages/*.json`, `CLAUDE.md`, guia 04, `README.md` §7.

**Interfaces:** consome `versionDepthCounts`, `budgetToObra`, `BudgetToObraResult` (Task 2), `scheduleLevels`,
`ScheduleLevelPlan` (Task 1). Produz `versionLevelPlans(org, versionIds) → Map<string, ScheduleLevelPlan>`,
`ObraTarget`, `obraTargets(org, budgetId) → ObraTarget[]`, `LinkedObra`, `obrasOfVersions(org, versionIds) →
Map<string, LinkedObra[]>`, `obraBudgetSource(org, versionId) → { budgetId; code; number } | null`,
`budgetToObraAction(versionId, obraId, level, replace, setContract)`.

- [ ] **Step 1: os casos (que falham)** no `:db`, com os imports de `@/lib/queries/budget-obra`:
  1. `"the destination list: open obras only, the budget's opportunity's first; 'Previsto em' by version (plan 7e,
     D9, E2)"`: o `proposalBudget()` (com a oportunidade); obras cruas: `9201/26` ACTIVE sem oportunidade, `9202/26`
     PAUSED com a oportunidade do orçamento, `9203/26` DONE e `9204/26` ARCHIVED com ela. `obraTargets(orgA,
     orçamento)` → `9202/26` primeiro, com `sameOpportunity true`; `9201/26` depois, `false`; nem `9203/26` nem
     `9204/26`; o `contractValue` como texto (`"100.00"`). Ligar a versão a `9201/26` e (cru) a `9204/26`:
     `obrasOfVersions(orgA, [versão])` → as duas, por código (a arquivada também); `versionLevelPlans(orgA, [versão])`
     → o plano do caso 1 da Task 1 (`defaultLevel 3`, `whole true`).
  2. `"isolation: another company never reads A's levels, destinations, 'Previsto em' nor the obra's budget (plan 7e,
     A9)"`: com uma obra de A ligada: `versionLevelPlans(orgB, [a versão de A])` → o plano vazio; `obraTargets(orgB,
     o orçamento de A)` → `[]`; `obrasOfVersions(orgB, [a versão de A])` → mapa vazio; `obraBudgetSource(orgB, a versão
     de A)` → `null`; e `obraBudgetSource(orgA, a versão)` → `{ budgetId, code, number: 1 }`.

  Run: `npm run check:orcamentos:db` → os dois falham.

- [ ] **Step 2: `src/lib/queries/budget-obra.ts`**

  ```ts
  import "server-only";
  import { tenantDb } from "@/lib/tenant-db";
  import { versionDepthCounts } from "@/lib/budget/obra";
  import { scheduleLevels, type ScheduleLevelPlan } from "@/lib/budget/obra-schedule";

  /** The most obras the destination list shows besides the opportunity's (plan 7e, D9). */
  export const OBRA_TARGETS_MAX = 300;

  /** The cut levels of each version (plan 7e, D9): one groupBy for all of them. */
  export async function versionLevelPlans(
    organizationId: string,
    versionIds: readonly string[],
  ): Promise<Map<string, ScheduleLevelPlan>> {
    const counts = await versionDepthCounts(organizationId, versionIds);
    return new Map(versionIds.map((id) => [id, scheduleLevels(counts.get(id) ?? [])]));
  }

  export type ObraTarget = { id: string; code: string; name: string; sameOpportunity: boolean; contractValue: string | null };

  /**
   * The obras a version may become the planned value of (spec §5.2; plan 7e, D9): ACTIVE or PAUSED, the budget's
   * opportunity's first, then the newest (up to OBRA_TARGETS_MAX). At most three reads.
   */
  export async function obraTargets(organizationId: string, budgetId: string): Promise<ObraTarget[]> {
    const db = tenantDb(organizationId);
    const budget = await db.budget.findFirst({ where: { id: budgetId }, select: { opportunityId: true } });
    if (!budget) return [];
    const select = { id: true, code: true, name: true, contractValue: true } as const;
    const open = { status: { in: ["ACTIVE", "PAUSED"] as ("ACTIVE" | "PAUSED")[] } };
    const opp = budget.opportunityId;
    const same = opp
      ? await db.obra.findMany({ where: { ...open, opportunityId: opp }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select })
      : [];
    // A bare NOT leaves out the obras without an opportunity (SQL NULL): they are "the others" too.
    const others = await db.obra.findMany({
      where: { ...open, ...(opp ? { OR: [{ opportunityId: null }, { NOT: { opportunityId: opp } }] } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: OBRA_TARGETS_MAX,
      select,
    });
    const row = (r: (typeof others)[number], sameOpportunity: boolean): ObraTarget => ({
      id: r.id,
      code: r.code,
      name: r.name,
      sameOpportunity,
      contractValue: r.contractValue?.toFixed(2) ?? null,
    });
    return [...same.map((r) => row(r, true)), ...others.map((r) => row(r, false))];
  }
  ```
  (O caso 1 tem a obra sem oportunidade de propósito, para o `OR` do `null`.)

  ```ts
  export type LinkedObra = { id: string; code: string; name: string };

  /** "Previsto em" (plan 7e, E2): the obras each version is the planned value of, archived too. One read. */
  export async function obrasOfVersions(
    organizationId: string,
    versionIds: readonly string[],
  ): Promise<Map<string, LinkedObra[]>> {
    const out = new Map<string, LinkedObra[]>();
    if (versionIds.length === 0) return out;
    const rows = await tenantDb(organizationId).obra.findMany({
      where: { budgetVersionId: { in: [...versionIds] } },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, budgetVersionId: true },
    });
    for (const r of rows) {
      const list = out.get(r.budgetVersionId!) ?? [];
      list.push({ id: r.id, code: r.code, name: r.name });
      out.set(r.budgetVersionId!, list);
    }
    return out;
  }

  /** "Previsto do orçamento X vN" on the obra (plan 7e, D10): the version by tenantDb; its budget's code through it. */
  export async function obraBudgetSource(
    organizationId: string,
    versionId: string,
  ): Promise<{ budgetId: string; code: string; number: number } | null> {
    const v = await tenantDb(organizationId).budgetVersion.findFirst({
      where: { id: versionId },
      select: { number: true, budget: { select: { id: true, code: true } } },
    });
    return v ? { budgetId: v.budget.id, code: v.budget.code, number: v.number } : null;
  }
  ```

- [ ] **Step 3: a action** `src/app/actions/budget-obra.ts`:

  ```ts
  "use server";

  import { revalidatePath } from "next/cache";
  import { getOrgContext, hasRole } from "@/lib/tenant";
  import { canUseScreen } from "@/lib/access";
  import { budgetToObra, type BudgetToObraResult } from "@/lib/budget/obra";

  export type BudgetToObraActionResult =
    | BudgetToObraResult
    | { ok: false; error: "unauthorized" | "forbidden" | "unknown" };

  const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

  /**
   * "Virar previsto da obra" into an existing obra (spec §5.2; plan 7e, A6): the screens obras AND orcamentos, each
   * with its module (guide 04: an action is callable by its id), then OWNER/ADMIN, as createObra and importSchedule.
   * The level is checked and recounted by budgetToObra.
   */
  export async function budgetToObraAction(
    versionId: unknown,
    obraId: unknown,
    level: unknown,
    replace: unknown,
    setContract: unknown,
  ): Promise<BudgetToObraActionResult> {
    const ctx = await getOrgContext();
    if (!ctx || !canUseScreen(ctx, "obras") || !canUseScreen(ctx, "orcamentos")) return { ok: false, error: "unauthorized" };
    if (!hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };
    if (!isId(versionId) || !isId(obraId)) return { ok: false, error: "not_found" };
    try {
      const r = await budgetToObra(ctx.organizationId, versionId, obraId, level, {
        replace: replace === true,
        setContract: setContract === true,
      });
      if (r.ok) {
        revalidatePath(`/app/obras/${r.obraId}`);
        revalidatePath(`/app/orcamentos/${r.budgetId}`);
      }
      return r;
    } catch (error) {
      console.error("[orcamentos] budget to obra failed", versionId, error);
      return { ok: false, error: "unknown" };
    }
  }
  ```

- [ ] **Step 4: o componente** `src/components/orcamentos/budget-obra-button.tsx` (cliente). Os tipos por `import
  type` (o `obra-schedule.ts` traz o engine e o `@prisma/client`; o tipo some no pacote):

  ```tsx
  "use client";

  import { useState } from "react";
  import { useLocale, useTranslations } from "next-intl";
  import { Button } from "@/components/ui/button";
  import { Label } from "@/components/ui/field";
  import { useConfirm } from "@/components/ui/confirm";
  import { useRouter } from "@/i18n/navigation";
  import { budgetToObraAction } from "@/app/actions/budget-obra";
  import type { ScheduleLevelPlan } from "@/lib/budget/obra-schedule";
  import type { ObraTarget } from "@/lib/queries/budget-obra";

  const NEW = "new";
  const selectClass =
    "h-9 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

  /**
   * "Virar previsto da obra" on an approved version (spec §5.2; plan 7e, D9): a panel in the version (never a drawer)
   * with the destination (the open obras, the budget's opportunity's first, or a new obra through the obra form, E1),
   * the level when the version does not fit 1:1, the contract value against the price for an existing obra, and
   * "Substituir" when the obra already has a schedule. Shown only to whoever may do it (the action checks again).
   */
  export function BudgetObraButton({
    versionId,
    number,
    plan,
    price,
    obras,
  }: {
    versionId: string;
    number: number;
    plan: ScheduleLevelPlan;
    /** The version's sale price, as text. */
    price: string;
    obras: ObraTarget[];
  }) {
    const t = useTranslations("orcamentos.toObra");
    const locale = useLocale();
    const router = useRouter();
    const confirm = useConfirm();
    const [open, setOpen] = useState(false);
    const [target, setTarget] = useState("");
    const [level, setLevel] = useState<number | null>(plan.defaultLevel);
    const [setContract, setSetContract] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const brl = (n: number) => n.toLocaleString(locale, { style: "currency", currency: "BRL" });
    const option = plan.options.find((o) => o.level === level) ?? null;
    const obra = obras.find((o) => o.id === target) ?? null;

    if (plan.defaultLevel === null) return <p className="text-sm text-muted-foreground">{t("noFit")}</p>;
    if (!open) {
      return (
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
          {t("button")}
        </Button>
      );
    }

    async function submit(replace: boolean) {
      if (!obra || level === null) return;
      setError(null);
      setBusy(true);
      const r = await budgetToObraAction(versionId, obra.id, level, replace, setContract);
      setBusy(false);
      if (r.ok) {
        router.push(`/app/obras/${r.obraId}?tab=planejamento`);
        return;
      }
      if (r.error === "needs_confirm" && !replace) {
        const ok = await confirm({ description: t("confirmReplace", { code: obra.code }), confirmLabel: t("replace") });
        if (ok) await submit(true);
        return;
      }
      setError(t(`error.${r.error}`));
    }

    const contract = obra?.contractValue == null ? null : Number(obra.contractValue);
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
        <p className="font-medium">{t("title", { number })}</p>
        <div>
          <Label htmlFor={`obra-target-${versionId}`}>{t("destination")}</Label>
          <select
            id={`obra-target-${versionId}`}
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setSetContract(false);
              setError(null);
            }}
            className={selectClass}
          >
            <option value="">{t("choose")}</option>
            {obras.some((o) => o.sameOpportunity) ? (
              <optgroup label={t("sameOpportunity")}>
                {obras.filter((o) => o.sameOpportunity).map((o) => (
                  <option key={o.id} value={o.id}>{`${o.code} · ${o.name}`}</option>
                ))}
              </optgroup>
            ) : null}
            {obras.some((o) => !o.sameOpportunity) ? (
              <optgroup label={t("otherObras")}>
                {obras.filter((o) => !o.sameOpportunity).map((o) => (
                  <option key={o.id} value={o.id}>{`${o.code} · ${o.name}`}</option>
                ))}
              </optgroup>
            ) : null}
            <option value={NEW}>{t("newObra")}</option>
          </select>
        </div>
        {plan.whole ? (
          <p className="text-sm text-muted-foreground">{t("whole", { items: option?.items ?? 0 })}</p>
        ) : (
          <div>
            <Label htmlFor={`obra-level-${versionId}`}>{t("level")}</Label>
            <select
              id={`obra-level-${versionId}`}
              value={level ?? ""}
              onChange={(e) => setLevel(Number(e.target.value))}
              className={selectClass}
            >
              {plan.options.filter((o) => o.fits).map((o) => (
                <option key={o.level} value={o.level}>
                  {t("levelOption", { level: t(`levels.${o.level}`), items: o.items })}
                </option>
              ))}
            </select>
            {option?.cuts ? <p className="mt-1 text-xs text-muted-foreground">{t("cut")}</p> : null}
          </div>
        )}
        {obra ? (
          <div className="text-sm">
            <p>
              {contract === null
                ? t("contractNone", { price: brl(Number(price)) })
                : t("contractDiff", {
                    contract: brl(contract),
                    price: brl(Number(price)),
                    diff: brl(Math.round((Number(price) - contract) * 100) / 100),
                  })}
            </p>
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={setContract} onChange={(e) => setSetContract(e.target.checked)} />
              {t("setContract", { price: brl(Number(price)) })}
            </label>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("costNote")}</p>
        <div className="flex flex-wrap gap-2">
          {target === NEW ? (
            <Button type="button" size="sm" onClick={() => router.push(`/app/obras/new?orcamento=${versionId}&nivel=${level}`)}>
              {t("continue")}
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={!obra || busy} onClick={() => void submit(false)}>
              {t("submit")}
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
            {t("cancel")}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }
  ```
  (Se o `react-hooks/rules-of-hooks` reclamar da função depois dos `return` antecipados, os dois `return` vão para
  depois da declaração do `submit`; nenhum hook fica depois deles.)

- [ ] **Step 5: a página do orçamento.** Em `orcamentos/[id]/page.tsx`, depois do bloco das propostas:

  ```ts
  // "Virar previsto da obra" (plan 7e, D9): OWNER/ADMIN with the obras screen (this page already needs orcamentos; the
  // action checks both again). "Previsto em" (E2) for whoever has the obras screen.
  const canObras = canUseScreen(ctx, "obras");
  const canToObra = canObras && hasRole(ctx.role, "ADMIN");
  const approvedIds = budget.versions.filter((v) => v.status === "APPROVED").map((v) => v.id);
  const [linkedObras, levelPlans, targets] = await Promise.all([
    canObras ? obrasOfVersions(ctx.organizationId, approvedIds) : null,
    canToObra && approvedIds.length > 0 ? versionLevelPlans(ctx.organizationId, approvedIds) : null,
    canToObra && approvedIds.length > 0 ? obraTargets(ctx.organizationId, budget.id) : null,
  ]);
  ```
  e, no cartão da versão, depois do botão da proposta:

  ```tsx
  {v.status === "APPROVED" && linkedObras?.get(v.id)?.length ? (
    <p className="mt-2 text-muted-foreground">
      {t("toObra.linkedIn")}{" "}
      {linkedObras.get(v.id)!.map((o, i) => (
        <span key={o.id}>
          {i > 0 ? ", " : null}
          <Link href={`/app/obras/${o.id}?tab=planejamento`} className="underline">{`${o.code} · ${o.name}`}</Link>
        </span>
      ))}
    </p>
  ) : null}
  {v.status === "APPROVED" && levelPlans?.get(v.id) && targets ? (
    <div className="mt-2">
      <BudgetObraButton versionId={v.id} number={v.number} plan={levelPlans.get(v.id)!} price={v.totalPrice} obras={targets} />
    </div>
  ) : null}
  ```
  (O `v.totalPrice` já vem como texto do `getBudget`; conferir e, se vier Decimal, `.toFixed(2)`.)

- [ ] **Step 6: o i18n** (pt e en, pelo `add-i18n-obj.js`), `orcamentos.toObra` (26 textos + 14 erros = 40):
  - `button` "Virar previsto da obra" / "Make it the site's plan"; `title` "Previsto da obra pela versão {number}" /
    "Site plan from version {number}"; `destination` "Obra" / "Site"; `choose` "Escolha a obra" / "Choose the site";
    `sameOpportunity` "Da mesma oportunidade" / "Same opportunity"; `otherObras` "Outras obras" / "Other sites";
    `newObra` "Criar obra a partir do orçamento" / "New site from this budget"; `level` "Até que nível" / "Down to
    level"; `levels` `{ "1": "Etapas", "2": "Subetapas", "3": "3º nível", "4": "4º nível" }` / `{ "1": "Stages", "2":
    "Sub-stages", "3": "Level 3", "4": "Level 4" }`; `levelOption` "{level} · {items, plural, one {# item} other {#
    itens}}" / "{level} · {items, plural, one {# item} other {# items}}"; `whole` "Vira {items, plural, one {# item}
    other {# itens}} sem datas, como no orçamento." / "Becomes {items, plural, one {# undated item} other {# undated
    items}}, as in the budget."; `cut` "Abaixo deste nível, as linhas viram um item só, com o custo somado (o
    cronograma aceita até 500 itens e 4 níveis)." / "Below this level, the lines become one item with their summed cost
    (the schedule takes up to 500 items and 4 levels)."; `noFit` "Este orçamento não cabe no cronograma da obra: passa
    de 500 itens já nas etapas." / "This budget does not fit a site's schedule: over 500 items in the stages alone.";
    `contractNone` "A obra não tem valor do contrato. Preço do orçamento: {price}." / "The site has no contract value.
    Budget price: {price}."; `contractDiff` "Valor do contrato: {contract} · Preço do orçamento: {price} · Diferença:
    {diff}" / "Contract value: {contract} · Budget price: {price} · Difference: {diff}"; `setContract` "Trocar o valor
    do contrato por {price}" / "Change the contract value to {price}"; `costNote` "O previsto de cada item é o custo do
    orçamento, sem BDI e sem impostos. As datas vêm depois, no Planejamento da obra." / "Each item's planned value is
    the budget's cost, without BDI or taxes. Dates come later, in the site's Planning."; `submit` "Virar previsto" /
    "Make it the plan"; `continue` "Continuar no formulário da obra" / "Continue to the site form"; `cancel`
    "Cancelar" / "Cancel"; `confirmReplace` "A obra {code} já tem cronograma. Substituir pelo do orçamento? O
    cronograma de hoje será apagado." / "Site {code} already has a schedule. Replace it with the budget's? Today's
    schedule will be deleted."; `replace` "Substituir" / "Replace"; `linkedIn` "Previsto em:" / "Plan of:".
  - `error`: `unauthorized` "Você não tem acesso a Obras e Orçamentos." / "You have no access to construction sites and Budgets.";
    `forbidden` "Só administradores viram o previsto da obra." / "Only administrators make a site's plan."; `not_found`
    "Obra ou versão não encontrada." / "Site or version not found."; `not_approved` "Só uma versão aprovada vira o
    previsto." / "Only an approved version becomes the plan."; `invalid` "Escolha um nível válido." / "Choose a valid
    level."; `limit` "Neste nível o cronograma passa de 500 itens: escolha um nível acima." / "At this level the
    schedule passes 500 items: choose a higher level."; `too_large` "Um valor passa do limite do cronograma ou do
    contrato." / "A value passes the schedule's or the contract's limit."; `mismatch` "Os valores do orçamento não
    fecharam; nada foi gravado. Avise o suporte." / "The budget's values did not add up; nothing was saved. Tell
    support."; `closed` "A obra está concluída ou arquivada." / "The site is finished or archived."; `has_progress` "A obra
    já tem avanço lançado em RDO: o cronograma não é substituído." / "The site already has daily report progress: the schedule is
    not replaced."; `has_requests` "Há pedido de compra ligado ao cronograma: ele não é substituído." / "A purchase
    request points at the schedule: it is not replaced."; `has_costs` "Há compra ou despesa ligada ao cronograma: ele
    não é substituído." / "A purchase or expense points at the schedule: it is not replaced."; `needs_confirm` "A obra
    já tem cronograma." / "The site already has a schedule."; `unknown` "Não foi possível agora. Tente de novo." /
    "Could not do it now. Try again.".
  - `CLAUDE.md`: 4700 → 4740.

- [ ] **Step 7:** guia 04 (o parágrafo de Orçamentos): "Virar previsto da obra (7e): OWNER/ADMIN com as telas `obras`
  e `orcamentos`; o "Previsto em" na versão, com a tela `obras`; na obra, o rótulo "Previsto do orçamento X vN", com o
  link só com `orcamentos`; a planilha solta o elo." README §7 (o item "Orçamentos (em prévia)"): "No 7e, a versão
  aprovada vira o previsto da obra (o custo por item, sem datas, numa obra aberta ou nova)." Validações; commit
  "[Orçamentos] - Adiciona o Virar previsto da obra na tela do orçamento". O hash ao auditor.

- [ ] **Mutações da Task 3:**

  | # | Mutação | Cai |
  |---|---|---|
  | M21 | `obraTargets` sem o filtro de status | caso 1 (`9203/26` e `9204/26` aparecem) |
  | M22 | `obraTargets` com o `NOT` sem o `OR` do `null` | caso 1 (`9201/26` some) |
  | M23 | `obrasOfVersions` pelo `prisma` cru, sem o `organizationId` | caso 2 |
  | M24 | `obraBudgetSource` pelo `prisma` cru, sem o `organizationId` | caso 2 |

### Task 4: o lado da obra (a obra nova e o rótulo)

**Files:** `src/lib/queries/budget-obra.ts` (`budgetObraPrefill`), `src/app/actions/obras.ts`,
`src/components/obras/obra-form.tsx`, `src/app/[locale]/app/obras/new/page.tsx`,
`src/app/[locale]/app/obras/[id]/page.tsx`, `scripts/check-orcamentos-db.ts`, `src/messages/*.json`, `CLAUDE.md`.

**Interfaces:** consome `budgetScheduleSource`, `insertObraWithSchedule`, `BudgetScheduleSource`, `versionDepthCounts`
(Task 2), `scheduleLevels` (Task 1), `crmClient` (Task 2), `obraBudgetSource` (Task 3), `CONTRACT_VALUE_MAX`. Produz
`BudgetObraPrefill`, `budgetObraPrefill(org, versionId, nivel)`, `createObra(input, fromBudget?)`.

- [ ] **Step 1: o caso (que falha)** no `:db`: `"the new obra form from a budget: only an approved version of the
  company; the level asked when it fits, else the default; the links that still exist; the price over the contract's
  ceiling left out (plan 7e, D7, A7)"`:
  - o `proposalBudget()` (com o CRM): `budgetObraPrefill(orgA, versão, "2")` → `ok`, `level 2`, `items 5`, `cuts
    true`, o código e o número, o `name` = o título, os três elos, `price` = o `totalPrice`, `priceFits true`;
  - o título trocado (cru) por `"a".repeat(OBRA_NAME_MAX - 2) + "😀" + "b"` → `name` =
    `"a".repeat(OBRA_NAME_MAX - 2) + "…"` (B6: cortado como o nome da atividade, sem partir o par);
  - `nivel` `"9"`, `"x"`, `undefined` → `level 3` (o padrão), `cuts false`;
  - a empresa do orçamento apagada (cru) → `links.companyId` = a da oportunidade (o `crmClient`);
  - `null` para: o `approvableDraft()` (rascunho), a versão de B, um id inexistente, um id de 65 caracteres;
  - o `rawApproved` de 501 etapas → `{ ok: false, code, number }` (sem dinheiro);
  - o `rawApproved` de um item `"999999999999.99"` com o preço `"1000000000000.00"` → `priceFits false`.

  Run: `npm run check:orcamentos:db` → falha.

- [ ] **Step 2: `budgetObraPrefill`**, em `src/lib/queries/budget-obra.ts` (com os imports de `crmClient`,
  `cutName`, `OBRA_NAME_MAX`, `CONTRACT_VALUE_MAX`, `fits` e `toD`):

  ```ts
  export type BudgetObraPrefill =
    | {
        ok: true;
        versionId: string;
        level: number;
        items: number;
        cuts: boolean;
        code: string;
        number: number;
        /** The budget's title cut to OBRA_NAME_MAX (cutName, B6): the new obra's name. */
        name: string;
        links: { opportunityId: string | null; companyId: string | null; contactId: string | null };
        price: string;
        /** Within the obra form's contract ceiling: otherwise the field opens empty, with a notice. */
        priceFits: boolean;
      }
    | { ok: false; code: string; number: number };

  /**
   * `?orcamento=&nivel=` of the new obra page (spec §5.2; plan 7e, D7, A7): null for anything that is not an approved
   * version of this company (the page ignores the parameter). The level asked when it fits, else the default; nothing
   * fits → `ok: false` (no money). The links that still exist (crmClient, as the generated proposal).
   */
  export async function budgetObraPrefill(
    organizationId: string,
    versionId: string,
    nivel: string | undefined,
  ): Promise<BudgetObraPrefill | null> {
    if (versionId.length === 0 || versionId.length > 64) return null;
    const v = await tenantDb(organizationId).budgetVersion.findFirst({
      where: { id: versionId },
      select: {
        id: true,
        status: true,
        number: true,
        totalPrice: true,
        budget: { select: { code: true, title: true, opportunityId: true, companyId: true, contactId: true, clientName: true } },
      },
    });
    if (!v || v.status !== "APPROVED") return null;
    const plan = scheduleLevels((await versionDepthCounts(organizationId, [v.id])).get(v.id) ?? []);
    const asked = nivel !== undefined && /^[0-9]$/.test(nivel) ? Number(nivel) : null;
    const option =
      plan.options.find((o) => o.level === asked && o.fits) ?? plan.options.find((o) => o.level === plan.defaultLevel);
    if (!option) return { ok: false, code: v.budget.code, number: v.number };
    const { client } = await crmClient(organizationId, v.budget);
    return {
      ok: true,
      versionId: v.id,
      level: option.level,
      items: option.items,
      cuts: option.cuts,
      code: v.budget.code,
      number: v.number,
      name: cutName(v.budget.title, OBRA_NAME_MAX),
      links: { opportunityId: client.opportunityId, companyId: client.companyId, contactId: client.contactId },
      price: v.totalPrice.toFixed(2),
      priceFits: fits(toD(v.totalPrice), toD(CONTRACT_VALUE_MAX)),
    };
  }
  ```

- [ ] **Step 3: o `createObra`** (`actions/obras.ts`; A6: sem a versão, igual a hoje). Assinatura `createObra(input:
  ObraInput, fromBudget?: { versionId: string; level: number })`; o `ObraActionResult` ganha os erros `not_approved |
  limit | too_large | mismatch` (o `not_found` e o `invalid` já existem). Depois do `parsed`:

  ```ts
  // Plan 7e (D7, A6): from an approved budget version, the obra and its schedule in one transaction. The budget's
  // screen too; the version, the level and the items are read and checked here, before a code is taken (a refusal
  // makes no obra). Without it, nothing below changes.
  let schedule: BudgetScheduleSource | null = null;
  if (fromBudget !== undefined) {
    if (!canUseScreen(ctx, "orcamentos")) return { ok: false, error: "unauthorized" };
    const versionId = (fromBudget as { versionId?: unknown } | null)?.versionId;
    if (typeof versionId !== "string" || versionId.length === 0 || versionId.length > 64) return { ok: false, error: "invalid" };
    try {
      const src = await budgetScheduleSource(ctx.organizationId, versionId, (fromBudget as { level?: unknown }).level);
      if (!src.ok) return { ok: false, error: src.error };
      schedule = src.source;
    } catch (error) {
      console.error("[obras] create from budget failed", error);
      return { ok: false, error: "unknown" };
    }
  }
  ```
  e, no laço, o `db.obra.create(...)` vira:

  ```ts
        const row = {
          organizationId: org,
          code: nextObraCode(
            codes.map((c) => c.code),
            yy,
          ),
          status: "ACTIVE" as const,
          createdById: ctx.userId,
          ...refs,
          ...data,
        };
        const obra = schedule
          ? await insertObraWithSchedule(org, row, schedule)
          : await db.obra.create({ data: row, select: { id: true } });
  ```
  e, depois do `revalidatePath("/app/obras")`: `if (schedule) revalidatePath(\`/app/orcamentos/${schedule.budgetId}\`);`.
  O `geocodeLater` continua onde está (depois da transação).

- [ ] **Step 4: o formulário** (`obra-form.tsx`): a prop `fromBudget?: { versionId: string; level: number }`; no
  `onSubmit`, `const result = isEdit ? await updateObra(id!, payload) : fromBudget ? await createObra(payload,
  fromBudget) : await createObra(payload);` e, no sucesso, `router.push(fromBudget ? \`/app/obras/${result.id}?tab=planejamento\`
  : \`/app/obras/${result.id}\`)`.

- [ ] **Step 5: a página da obra nova** (`obras/new/page.tsx`): o `searchParams` ganha `orcamento?: string; nivel?:
  string`; o comentário do topo, o caminho do orçamento (A7: ignorado quando não é uma versão aprovada desta empresa
  ou sem a tela `orcamentos`). `?orcamento=` vence `?opp=`:

  ```ts
  const sp = await searchParams;
  const prefill =
    sp.orcamento && canUseScreen(ctx, "orcamentos") ? await budgetObraPrefill(ctx.organizationId, sp.orcamento, sp.nivel) : null;
  const fromBudget = prefill?.ok ? prefill : null;
  const [options, opp] = await Promise.all([
    obraFormOptions(ctx.organizationId),
    !sp.orcamento && sp.opp && canUseScreen(ctx, "crm") ? getOpportunity(ctx.organizationId, sp.opp) : Promise.resolve(null),
  ]);
  const defaults = fromBudget
    ? {
        ...EMPTY_OBRA_FORM,
        name: fromBudget.name,
        companyId: fromBudget.links.companyId ?? "",
        contactId: fromBudget.links.contactId ?? "",
        contractValue: fromBudget.priceFits ? Number(fromBudget.price) : null,
        opportunityId: fromBudget.links.opportunityId ?? "",
      }
    : opp
      ? { /* o bloco do ?opp= de hoje, sem mudança */ }
      : EMPTY_OBRA_FORM;
  ```
  e, antes do `<ObraForm>` (que ganha `fromBudget={fromBudget ? { versionId: fromBudget.versionId, level:
  fromBudget.level } : undefined}`):

  ```tsx
  {fromBudget ? (
    <div role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <p>{tb("banner", { code: fromBudget.code, number: fromBudget.number, items: fromBudget.items })}</p>
      {fromBudget.cuts ? <p>{tb("cut")}</p> : null}
      {!fromBudget.priceFits ? <p>{tb("priceTooLarge")}</p> : null}
    </div>
  ) : prefill && !prefill.ok ? (
    <p role="alert" className="text-sm text-destructive">
      {tb("limit", { code: prefill.code, number: prefill.number })}
    </p>
  ) : null}
  ```
  (`const tb = await getTranslations("obras.fromBudget");`.)

- [ ] **Step 6: o rótulo na obra** (`obras/[id]/page.tsx`, D10):

  ```ts
  // Plan 7e (D10): where the schedule's planned values came from; the link only with the budget's screen.
  const budgetSource =
    tab === "planejamento" && obra.budgetVersionId ? await obraBudgetSource(ctx.organizationId, obra.budgetVersionId) : null;
  const canBudgets = canUseScreen(ctx, "orcamentos");
  ```
  e, na aba Planejamento, antes do `ObraCurves`:

  ```tsx
  {budgetSource ? (
    <p className="text-sm text-muted-foreground">
      {canBudgets ? (
        <Link href={`/app/orcamentos/${budgetSource.budgetId}?versao=${budgetSource.number}`} className="underline">
          {t("schedule.fromBudget", { code: budgetSource.code, number: budgetSource.number })}
        </Link>
      ) : (
        t("schedule.fromBudget", { code: budgetSource.code, number: budgetSource.number })
      )}
    </p>
  ) : null}
  ```

- [ ] **Step 7: o i18n** (pt e en; 9 textos): `obras.schedule.fromBudget` "Previsto do orçamento {code} v{number}" /
  "Plan from budget {code} v{number}"; `obras.error.not_approved` "Só uma versão aprovada do orçamento vira o
  previsto." / "Only an approved budget version becomes the plan."; `obras.error.limit` "Neste nível o cronograma passa
  de 500 itens: volte ao orçamento e escolha um nível acima." / "At this level the schedule passes 500 items: go back to
  the budget and choose a higher level."; `obras.error.too_large` "Um valor do orçamento passa do limite do
  cronograma." / "A budget value passes the schedule's limit."; `obras.error.mismatch` "Os valores do orçamento não
  fecharam; nada foi gravado. Avise o suporte." / "The budget's values did not add up; nothing was saved. Tell
  support."; `obras.fromBudget.banner` "O previsto vem do orçamento {code} v{number}: {items, plural, one {# item}
  other {# itens}} sem datas, com o custo de cada linha (sem BDI e sem impostos). As datas vêm depois, no
  Planejamento." / "The plan comes from budget {code} v{number}: {items, plural, one {# undated item} other {# undated
  items}}, each with its line's cost (without BDI or taxes). Dates come later, in Planning."; `.cut` "Abaixo do nível
  escolhido, as linhas viram um item só, com o custo somado." / "Below the chosen level, the lines become one item with
  their summed cost."; `.priceTooLarge` "O preço do orçamento passa do limite do valor do contrato: preencha o valor à
  mão." / "The budget price passes the contract value's limit: fill it in by hand."; `.limit` "O orçamento {code}
  v{number} não cabe no cronograma (mais de 500 itens já nas etapas): a obra abre sem o previsto." / "Budget {code}
  v{number} does not fit the schedule (over 500 items in the stages alone): the site opens without the plan.".
  `CLAUDE.md`: 4740 → 4749.

- [ ] **Step 8:** validações; commit "[Orçamentos] - Cria a obra pelo orçamento e mostra o previsto de origem na obra".
  O hash ao auditor.

- [ ] **Mutações da Task 4:**

  | # | Mutação | Cai |
  |---|---|---|
  | M25 | `budgetObraPrefill` sem o `status !== "APPROVED"` | o caso da Task 4 (o rascunho) |
  | M26 | o nível pedido aceito sem o `o.fits` | o caso da Task 4 (com uma versão em que o nível pedido não cabe: o `rawApproved` de 501 itens na profundidade 2 sob uma etapa, `nivel "2"` → o padrão 1) |
  | M27 | `priceFits` sempre verdadeiro | o caso da Task 4 |
  | M28 | `name: v.budget.title` (sem o `cutName`) | o caso da Task 4 (o título de 161) |

  (O caso da Task 4 ganha, para a M26, a versão de 1 etapa + 501 itens na profundidade 2: `nivel "2"` → `level 1`.)

### Task 5: a prova local e o PR em rascunho

- [ ] **Step 1: a semente** `$S/7e/seed-7e.ts` (fora do repositório; cópia da do 7d, tag `TESTE-7E`), na Empresa Teste
  local: o orçamento A aprovado de 3 níveis que cabe 1:1 (como o do 7d), o orçamento B aprovado com 3 etapas × 10
  subetapas × 20 serviços (633 nós: padrão nível 2, 33 itens), a obra "Obra 7E vazia" (ACTIVE, valor do contrato), a
  obra "Obra 7E com RDO" (cronograma + progresso), "Obra 7E com pedido" e "Obra 7E com compra" (as três travas), a
  obra "Obra 7E concluída" (DONE: fora da lista), e os três membros de teste, todos MEMBER (OWNER e ADMIN veem todas
  as telas, `resolveAllowedScreens`): sem `orcamentos`; sem `obras`; com as duas telas. E, para o portão novo do
  `createObra` e da página da obra nova (que só um ADMIN alcança), uma segunda empresa local de teste (tag `TESTE-7E`)
  com Obras e o Orçamentos DORMANT (o único jeito de um ADMIN ficar sem a tela `orcamentos`), um ADMIN de teste e uma
  versão aprovada crua (como se viesse de antes de o módulo dormir). Os JWT só contra o banco local, com validade de
  até 2 h, apagados no down e nunca impressos. O `down` apaga tudo na ordem do `wipe` (obras antes dos orçamentos) e o `info` conta 0.
- [ ] **Step 2: o roteiro** `$S/7e/7e_tela.py`, uma fase por comando (fase False ou medida acima de 3 s: PARAR e
  mandar ao auditor; nunca repetir uma fase que parou no meio):
  - **tela:** o cartão da versão aprovada de A com "Virar previsto da obra" e "Vira 7 itens sem datas"; o de B com o
    nível ("Subetapas · 33 itens" marcado) e o aviso do corte; a lista sem a concluída, as da oportunidade primeiro;
  - **existente** (clique que grava 1): A → "Obra 7E vazia" → a aba Planejamento com 7 itens sem datas, o rótulo, os
    valores = os custos; o "Previsto em" no orçamento;
  - **substituir, com a escolha do nível** (clique 2): B na mesma obra, com o nível trocado para "Etapas · 3 itens" e
    "Trocar o valor do contrato" marcado → a confirmação → "Substituir" → a obra com 3 itens (os custos das etapas), o
    rótulo de B e o valor do contrato = o preço de B;
  - **travas** (cliques 3–5, que não gravam): as três obras → as três mensagens, nada muda;
  - **nova** (clique 6): B → "Criar obra a partir do orçamento" → o formulário preenchido (nome, cliente, valor), o
    aviso com 33 itens e o corte → salvar → a obra com 33 itens, o rótulo e o "Previsto em";
  - **à mão** (cliques 7–10, A5): criar, editar, mover e apagar uma atividade na obra nova → o rótulo continua;
  - **obra normal** (clique 11, A6): uma obra pelo "Nova obra" de sempre → sem rótulo, sem atividades;
  - **membro sem `orcamentos`:** a obra mostra o rótulo sem link;
  - **membro sem `obras`** (com `orcamentos`): no orçamento, nem o botão nem o "Previsto em";
  - **membro com as duas telas** (não ADMIN): o "Previsto em" aparece, o botão não;
  - **admin sem o módulo** (a segunda empresa): `/app/obras/new?orcamento=<a versão dela>` abre o formulário vazio,
    sem o aviso, sem preço nem custo;
  - **chamadas** (B1; o caminho da fase do 7d: POST com o header `Next-Action`, o id do manifesto, o cookie do arquivo
    direto para o curl por `-H @arquivo`, nunca impresso). Antes e depois, pelo banco: as obras, as atividades e as
    obras com elo das duas empresas, iguais.
    - `budgetToObraAction(<a versão de A>, "Obra 7E vazia", 3, false, false)`: sem sessão, com o membro sem
      `orcamentos` e com o membro sem `obras` → `unauthorized`; com o membro com as duas telas → `forbidden`. A obra
      já tem cronograma e o `replace` vai `false`: sem o portão, a resposta seria `needs_confirm`, nunca uma escrita;
    - `createObra(<um formulário mínimo válido>, { versionId: <a versão da segunda empresa>, level: 1 })`: com o
      admin sem o módulo → `unauthorized`; com o membro sem `orcamentos` → `forbidden` (o portão de hoje, o
      `adminContext`, para o MEMBER antes da conferência nova).
  - **Mutações das fases** (cada uma sozinha, desfeita, com o dev reiniciado se o Turbopack não pegar; a fase
    rodada de novo e caindo; depois, desfeita, ela de novo verde):

    | # | Mutação | Cai |
    |---|---|---|
    | M29 | tirar o `canUseScreen(ctx, "orcamentos")` do `createObra` (B1) | chamadas (a obra nasce na segunda empresa) |
    | M30 | tirar o `hasRole` da `budgetToObraAction` (B1) | chamadas (`needs_confirm` no lugar do `forbidden`) |
    | M31 | o `canToObra` sem o `hasRole` (B2) | membro com as duas telas (o botão aparece) |
    | M32 | o "Previsto em" sem o `canObras` (B2) | membro sem `obras` |
    | M33 | o link do rótulo sem o `canBudgets` (B2) | membro sem `orcamentos` |
    | M34 | o prefill da obra nova sem o `canUseScreen(ctx, "orcamentos")` (B2) | admin sem o módulo (o aviso aparece) |

  - **en:** o cartão, o painel e o aviso do formulário em inglês.
  - Os cliques que gravam vão à caixa do responsável (um item por clique), com o aviso ao auditor antes.
- [ ] **Step 3:** o down, o info com tudo 0, o dev parado; o corpo do PR ao auditor (**Migration em produção: SIM**,
  com os três arquivos, o passo 0 e a conferência), sem o caminho do scratchpad; o push e o PR em rascunho pela caixa.

## Depois do merge: a prova em produção

Só o caminho da obra existente (A10): numa obra de teste da Empresa Teste do responsável, sem RDO, pedido nem custo,
com o 0002/26 (3 itens). Antes, conferir só lendo que a empresa tem Obras e uma obra assim; senão, avisar o auditor e o
responsável. A caixa diz que essa obra fica ligada à versão para sempre (RESTRICT; a versão aprovada já não se apaga).
A obra nova fica só na prova local.

## Fora deste PR

- Atualizar o previsto de uma obra que já começou (aditivo, §9); a atividade apontar para a linha do orçamento; levar
  unidade e quantidade para a atividade; datas automáticas; mexer no valor da oportunidade; importar o orçamento pela
  tela da obra.

## Autorrevisão

- **A spec:** §5.2 — quando aparece (Task 3, D9; a ação, A6), o destino e a obra nova (Tasks 3 e 4, E1), a diferença
  de valor (Task 3), o que vira atividade e o nome (Task 1), o previsto = custo (Task 1), as travas sem cópia (Task 2,
  D4), o limite e o corte (Task 1), o elo (Tasks 1 e 4), o "Previsto em" (E2, Task 3). §6: a FK e a exceção no guia 03
  (Task 2). §7 "previsto": as quatro travas (Task 2, caso 3), o corte com aviso (Tasks 1 e 3), a obra nova com o valor
  do contrato (Task 4), o previsto na aba Custos sem datas (o 7a; a prova local abre a aba Custos da obra nova).
  §8: README §7/§8, guias 03, 04 e 06, o `CLAUDE.md`.
- **Os ajustes do auditor:** A1 (D11, Task 2 casos 6, M14, Step 7), A2 (D1, Task 1 casos 2, 3 e 5, M1–M3, a fonte lê
  só ≤ L), A3 (D3, Task 1 caso 4, M4–M5), A4 (D4, Task 2 Step 3, o `diff`, caso 3, M10–M13), A5 (D5, caso 4, M9; a
  edição à mão na prova local, porque as ações à mão exigem sessão e não rodam no `:db`), A6 (D2, D7, a action, o
  `createObra`), A7 (a escolha acima; o caso da Task 4), A8 (Task 2 Step 4), A9 (Task 3 casos, M23–M24, a prova
  local), A10 (a medida e a prova).
- **Os nomes:** `budgetScheduleSource`, `BudgetScheduleSource`, `budgetToObra`, `insertObraWithSchedule`,
  `scheduleRows`, `versionDepthCounts`, `replaceObraSchedule`, `importScheduleLevels`, `obraTargets`,
  `obrasOfVersions`, `obraBudgetSource`, `versionLevelPlans`, `budgetObraPrefill`, `isObraClosed`, `cutName`,
  `OBRA_NAME_MAX` iguais em todas as tasks.
- **O parecer do plano (B1–B6):** B1 e B2 na Task 5 (a fase chamadas, as fases de membro e do admin sem o módulo,
  M29–M34); B3 no Step 8 da Task 2 (o `read`); B4 no Step 10 da Task 2 (o `grep`); B5 no `isObraClosed`
  (Task 2, Steps 3 e 6); B6 no `cutName` e no `OBRA_NAME_MAX` (Tasks 1, 2 e 4, M28).
