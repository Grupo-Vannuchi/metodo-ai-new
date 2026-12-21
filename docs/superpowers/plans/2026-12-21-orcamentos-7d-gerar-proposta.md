# Orçamentos 7d: gerar a Proposta a partir da versão aprovada — plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** na versão APROVADA de um orçamento, "Gerar proposta" por etapas, subetapas ou serviços: a Proposta do CRM
nasce em rascunho, numerada, ligada ao CRM do orçamento, com o preço de venda (nunca o custo), fechando ao centavo
com o total da versão, e travada no servidor (itens, desconto e total vêm do orçamento).

**Architecture:** duas funções puras em `src/lib/budget/` (a numeração `outline` e as linhas `proposalLines`), uma
escrita `generateProposal` (uma transação: `takeProposalNumber` + a proposta + os itens em lotes de 1.000), a trava
num `saveProposal` extraído do `updateProposal`, e as leituras novas em `src/lib/queries/budget-proposal.ts`. A
migration acrescenta `proposals.budgetVersionId` (FK NO ACTION, índice único), `proposal_items.unit` e alarga
`proposal_items.quantity` para DECIMAL(15,3). O CRM mostra a proposta gerada (o formulário travado, a coluna "Un.",
as 3 casas, a seção "Orçamento"); a tela do orçamento ganha o botão e a numeração.

**Tech Stack:** Next.js 16.4.6, Prisma 6.19.3 (`tenantDb`), decimal.js (`D` do `engine.ts`), next-intl, zod 4;
checks em `tsx`.

## Global Constraints

- Branch `feature/orcamentos-7d`, a partir da main `51ebe8a`. Um PR, em rascunho. **Com migration** (CRM), aplicada
  pelo responsável no SQL Editor **antes do merge**, pelos arquivos `.sql` de fora do repositório (`$S/7d/producao/`),
  com o passo 0; nunca `migrate deploy`.
- `tenantDb` em tudo; por id, `findFirst` + `updateMany`/`deleteMany`; o Prisma cru só onde o código de hoje já usa,
  com o `organizationId` explícito.
- **Nenhum custo sai da tela `orcamentos`** (P6): nem na linha da proposta, nem no detalhe, nem no documento (HTML,
  PDF e .doc), nem na IA. O BDI e os impostos também não.
- i18n com as mesmas chaves em pt e en (pelo `$S/add-i18n-obj.js`); o `CLAUDE.md` acompanha a contagem.
- O nome do ERP de referência não aparece em nada; dados de teste sintéticos; nenhum id, nome de pessoa ou de empresa
  cliente no PR.
- Antes de cada commit, com o dev parado e `</dev/null`: os cinco, `check:obras`, `check:page-guards`,
  `check:painel`, `check:orcamentos` e `check:orcamentos:db`.

## Decisões (a prévia aprovada pelo auditor em 21/12, com os ajustes P1–P6; E1–E4 da caixa de 21/12)

- **D1. A numeração** (1, 1.2, 1.2.3) sai da ordem da árvore em profundidade: o lugar de cada nó entre os irmãos, na
  ordem em que vêm. Calculada na hora (`outline`), nunca gravada. A mesma função numera a proposta e a tela do
  orçamento (E4).
- **D2. Dois cliques:** índice ÚNICO em `proposals.budgetVersionId` (NULL não colide). O segundo recebe P2002, relê e
  devolve a proposta do primeiro (`created: false`), sem erro.
- **D3. Uma transação** (`NODE_TX`: `maxWait` 5 s, `timeout` 20 s): `takeProposalNumber` + a proposta + os itens por
  `createMany` em lotes de 1.000. As linhas são calculadas **antes** da transação: uma recusa (`too_large`) não toma
  número nem grava nada.
- **D4.** A seção "Orçamento" do detalhe avisa quando o mesmo orçamento tem versão aprovada mais nova ("Este orçamento
  já tem a versão 2 aprovada").
- **D5. A trava:** o `updateProposal` passa a chamar o `saveProposal` (`src/lib/proposals/save.ts`), que, com o
  `budgetVersionId` preenchido, grava só os campos de texto, cliente, validade e status: ignora `items` e `discount`
  e não toca nos itens nem nos totais (sem `deleteMany`, sem `createMany`). O formulário da gerada manda `items: []`
  e `discount: 0` (o zod de hoje limita a 100 itens: a gerada de 5.000 seria `invalid`), e o Copiloto
  (`FormBridge`) não oferece o campo "items" nela.
- **D6.** No formulário da gerada, no lugar do editor de itens: "Gerada pelo orçamento 0002/26, versão 1", a
  contagem, o total e "Ver os itens" (o detalhe mostra até 200; o documento, todos: a prova da Task 5, com 4.890
  itens, levou o HTML do detalhe a 20,8 s no dev). Desvio aceito da letra da spec ("itens só para
  leitura"), registrado nela neste commit (P5).
- **D7. A IA** da gerada recebe só as etapas (profundidade 1), até 50, lidas no servidor (`proposalAiStages`), sem
  preço; o `scopeSchema` ganha `more` (inteiro ≥ 0, padrão 0) e o prompt escreve "e mais N itens". O formulário à mão
  também passa a mandar só os 50 primeiros itens com o `more` (hoje a IA recusa, `invalid`, a proposta à mão de 51 a
  100 itens).
- **D8.** Depois de gerar, a tela vai ao detalhe da proposta. O nível vem marcado em "Serviços".
- **D9.** `proposal_items.quantity` de DECIMAL(14,2) para **DECIMAL(15,3)**: alarga sem estreitar a parte inteira
  (12 dígitos nos dois). O zod da proposta à mão segue com 2 casas e no máximo 1.000.000.
- **D10.** A quantidade com até 3 casas no detalhe (pelo idioma da tela) e no documento; "Un." só quando algum item
  tem unidade. As propostas à mão só mudam no detalhe ("12.5" vira "12,5").
- **E1.** Sem o código SINAPI na linha. **E2.** "vb" na linha de etapa e de subetapa (qtd 1). **E3.** Embaixo de cada
  linha abaixo da etapa, o caminho dos pais ("1 Fundação › 1.2 Estrutura", na `description`). **E4.** A numeração
  também na tela do orçamento.
- **P1. A FK com `ON DELETE NO ACTION`** (`onDelete: NoAction`), não RESTRICT nem SetNull: SetNull destravaria a
  proposta em silêncio; NO ACTION confere no fim do comando. **Neste repositório nem `proposals` nem `budgets` têm FK
  para `organizations`** (apagar a empresa não cascateia neles): quem limpa uma empresa apaga as propostas **antes**
  dos orçamentos. A limpeza do `check:orcamentos:db` vira a função `wipe(orgs)`, nessa ordem, e um caso apaga inteira
  uma terceira empresa com proposta gerada.
- **P2. `too_large`:** um PU, um total de linha ou o total da proposta acima de 999.999.999.999,99 (o Decimal(14,2) da
  proposta; a versão vai até (16,2)) recusa sem gravar nada.
- **P3. A janela da migration** (aplicada antes do merge, com o código velho no ar): as duas colunas novas são nulas e
  o Prisma velho não as conhece (não lê, grava NULL); o Prisma velho lê o (15,3) como Decimal; o zod velho grava 2
  casas, que cabem. O `ALTER COLUMN ... TYPE` reescreve `proposal_items` e trava a tabela durante a reescrita: o passo
  0 conta as linhas (acima de 100.000, parar e avisar). O índice único e a FK, sobre colunas todas NULL, são
  instantâneos. Ao contrário (o código novo sem a migration), a app quebra ao ler a proposta: por isso, antes do
  merge.
- **P4.** O detalhe formata a quantidade e o cabeçalho "Un." pelo idioma da tela (`Intl.NumberFormat(locale)` e
  i18n). **O documento (`document.ts`) é todo em pt-BR fixo** (rótulos, datas, moeda: é o que vai ao cliente), e ali a
  quantidade segue pt-BR.
- **P5.** A spec (§4, §6) atualizada neste commit: NO ACTION, o formulário sem o editor (D6) e o (15,3) (D9).
- **P6.** "Nenhum custo sem a tela" vale para o detalhe (a seção só lê o dinheiro com a tela `orcamentos`), a rota do
  documento (HTML e .doc) e a IA. Casos e mutações abaixo.

## Mapa

| Arquivo | O quê | Task |
|---|---|---|
| `prisma/schema.prisma`, `prisma/migrations/*_orcamentos_proposta_gerada/` | as colunas, o índice e a FK | 1 |
| `src/lib/budget/outline.ts` (novo) | `outline`: a numeração (pura, sem imports; a tela usa) | 1 |
| `src/lib/budget/proposal-lines.ts` (novo) | `proposalLines`, `aiStageItems`, `PROPOSAL_LEVELS` (puras) | 1 |
| `scripts/check-orcamentos.ts` | 4 casos (36 → 40) | 1 |
| `$S/7d/producao/0-passo0.sql`, `1-migration.sql`, `2-conferencia.sql` (fora do repositório) | a migration de produção | 1 |
| `README.md` | §8 (o bloco "Antes do merge"); §7 na Task 4 | 1, 4 |
| `src/lib/budget/proposal.ts` (novo) | `generateProposal` | 2 |
| `src/lib/queries/budget-proposal.ts` (novo) | `proposalAiStages`; `proposalBudgetInfo` e `proposalsOfVersions` | 2, 3, 4 |
| `src/lib/proposals/save.ts` (novo) | `saveProposal` (a trava) e os auxiliares que saem de `actions/proposals.ts` | 2 |
| `src/app/actions/proposals.ts` | o `updateProposal` chama o `saveProposal` | 2 |
| `scripts/check-orcamentos-db.ts` | `proposalBudget`, `wipe`; 9 casos (66 → 75) e 3 (→ 78) | 2, 3 |
| `scripts/measure-budget.ts` | gerar 4.997 linhas; detalhe, documento e edição | 2 |
| `src/lib/queries/proposals.ts` | `unit` nos itens | 3 |
| `src/lib/proposals/document.ts` | "Un." condicional; 3 casas | 3 |
| `src/app/[locale]/app/proposals/[id]/page.tsx` | a quantidade pelo idioma, "Un.", a seção "Orçamento" | 3 |
| `src/app/[locale]/app/proposals/[id]/edit/page.tsx`, `src/components/proposals/proposal-form.tsx` | o formulário travado, o `aiItems` | 3 |
| `src/app/actions/proposal-ai.ts`, `src/lib/proposals/ai-scope.ts`, `src/components/proposals/proposal-scope-ai.tsx` | o `more` | 3 |
| `src/lib/queries/dashboard-extra.ts` | o "mais orçados" sem as geradas | 3 |
| `src/app/actions/budget-proposal.ts` (novo) | `generateProposalAction` | 4 |
| `src/components/orcamentos/budget-proposal-button.tsx` (novo) | o botão, o nível, a confirmação, o aviso do órfão | 4 |
| `src/app/[locale]/app/orcamentos/[id]/page.tsx`, `src/components/orcamentos/budget-tree.tsx` | o botão por versão aprovada; a numeração | 4 |
| `src/messages/*.json`, `CLAUDE.md`, guias 03, 04 e 06 | textos e docs | 2, 3, 4 |
| `docs/superpowers/specs/2026-12-08-orcamentos-design.md` | P5 | 0 |

---

### Task 0: este plano e a spec (P5)

- [ ] **Step 1:** a spec, §4: "FK com `onDelete: Restrict`" vira `onDelete: NoAction` (P1), com o porquê; "O formulário
  mostra os itens só para leitura" vira o aviso, a contagem, o total e o link para o detalhe (D6); "DECIMAL(14,3), uma
  mudança que alarga" vira DECIMAL(15,3) (D9); "Com `Restrict`, uma versão ... só pode ser apagada depois" vira NO
  ACTION. §6: o esboço (`Proposal.budgetVersionId String? @unique (NoAction)`; `ProposalItem.quantity →
  Decimal(15,3)`) e "As duas FKs entre módulos" (a da proposta NO ACTION, a da obra Restrict).
- [ ] **Step 2:** as validações (nada de código: tudo verde, `check:orcamentos` 36, `:db` 66); commit
  "[Orçamentos] - Planeja o 7d (gerar a proposta) e ajusta a spec"; o md5 do plano e o hash ao auditor. **Código só
  depois do APROVADO.**

### Task 1: a migration e as regras puras

**Files:** `prisma/schema.prisma`, a migration, `src/lib/budget/outline.ts`, `src/lib/budget/proposal-lines.ts`,
`scripts/check-orcamentos.ts`, os `.sql` de produção, `README.md` §8, guia 06.

**Interfaces (produz):** `outline(nodes) → Map<id, string>`; `PROPOSAL_LEVELS`, `ProposalLevel`, `LineNode`,
`ProposalLine`, `ProposalMismatch`, `proposalLines(nodes, level, expectedTotal) → { items, total }` (lança `TooLarge`);
`AI_STAGES_MAX`, `aiStageItems(first, count) → { items, more }`.

- [ ] **Step 1: os casos (que falham)**, em `scripts/check-orcamentos.ts`, com os imports de
  `../src/lib/budget/outline` e `../src/lib/budget/proposal-lines` e o `TooLarge` do engine:

  ```ts
  // Plan 7d: a tree in depth-first order (getBudgetTree's), with money as text.
  const LINES_TREE: LineNode[] = [
    { id: "f", parentId: null, depth: 1, kind: "GROUP", name: "Fundação", unit: null, quantity: null, unitPrice: null, totalPrice: "1300.00" },
    { id: "e", parentId: "f", depth: 2, kind: "GROUP", name: "Estrutura", unit: null, quantity: null, unitPrice: null, totalPrice: "1000.00" },
    { id: "c", parentId: "e", depth: 3, kind: "COMPOSITION", name: "CONCRETO", unit: "M3", quantity: "1.500", unitPrice: "400.00", totalPrice: "600.00" },
    { id: "p", parentId: "e", depth: 3, kind: "FREE", name: "Projeto", unit: "un", quantity: "1.000", unitPrice: "400.00", totalPrice: "400.00" },
    { id: "m", parentId: "f", depth: 2, kind: "FREE", name: "Mobilização", unit: "un", quantity: "3.000", unitPrice: "100.00", totalPrice: "300.00" },
    { id: "a", parentId: null, depth: 1, kind: "GROUP", name: "Acabamento", unit: null, quantity: null, unitPrice: null, totalPrice: "152.34" },
    { id: "t", parentId: "a", depth: 2, kind: "FREE", name: "Pintura", unit: "m2", quantity: "12.345", unitPrice: "12.34", totalPrice: "152.34" },
  ];
  ```

  1. `"budget outline: 1, 1.1, 1.1.1 by the place among siblings, counted per parent (plan 7d, D1)"`:
     `outline(LINES_TREE)` → `f 1, e 1.1, c 1.1.1, p 1.1.2, m 1.2, a 2, t 2.1` (o `t` pega a contagem por pai: por
     profundidade daria 2.3).
  2. `"proposal lines: the three levels, 'vb' on groups, the path, the shallower service as it is, at the cent
     (plan 7d, D1, E2, E3)"`, com `deepEqual` exato:
     - `STAGE` → `[{ name: "1 Fundação", description: null, unit: "vb", quantity: "1", unitPrice: "1300.00", total:
       "1300.00" }, { name: "2 Acabamento", description: null, unit: "vb", quantity: "1", unitPrice: "152.34", total:
       "152.34" }]`, `total "1452.34"`;
     - `SUBSTAGE` → `1.1 Estrutura` (`description "1 Fundação"`, `vb`, `"1"`, `1000.00`), `1.2 Mobilização`
       (`"1 Fundação"`, `un`, `"3.000"`, `100.00`, `300.00`: o serviço mais raso entra como está), `2.1 Pintura`
       (`"2 Acabamento"`, `m2`, `"12.345"`, `12.34`, `152.34`); `total "1452.34"`;
     - `SERVICE` → `1.1.1 CONCRETO` e `1.1.2 Projeto` (`description "1 Fundação › 1.1 Estrutura"`), `1.2 Mobilização`,
       `2.1 Pintura`; `total "1452.34"`;
     - nenhuma linha tem chave de custo (`Object.keys` de cada uma é exatamente `name, description, unit, quantity,
       unitPrice, total`).
  3. `"proposal lines: too_large past Decimal(14,2) and a sum that does not close throws (plan 7d, P2)"`:
     - uma etapa de `1000000000000.00` com dois serviços de `500000000000.00`: `STAGE` lança `TooLarge` (o PU da
       linha); `SERVICE` lança `TooLarge` (o total, com as linhas cabendo);
     - um serviço de qtd `"2.000"` × `600000000000.00` = `1200000000000.00`: `SERVICE` lança `TooLarge` (o total da
       linha);
     - `LINES_TREE` com `expectedTotal "1452.35"` lança `ProposalMismatch`.
  4. `"proposal AI stages: names and a quantity only, at most 50, and how many more (plan 7d, D7, P6)"`:
     `aiStageItems([{ name: "Fundação" }, { name: "Acabamento" }], 2)` → `{ items: [{ name: "1 Fundação",
     description: "", quantity: 1 }, { name: "2 Acabamento", description: "", quantity: 1 }], more: 0 }`; com 60
     nomes e `count 60` → 50 itens, o 50º `"50 Etapa 50"`, `more 10`.

  Run: `npm run check:orcamentos` → falha (os módulos não existem).

- [ ] **Step 2: `src/lib/budget/outline.ts`**

  ```ts
  /**
   * The outline numbers of a budget tree ("1", "1.2", "1.2.3"; plan 7d, D1): each node's place among its siblings, in
   * the order they come. The nodes in depth-first order, a parent before its children (getBudgetTree's order). Pure
   * and with no imports: the budget screen (a client component) numbers its rows with it too (E4).
   */
  export function outline(nodes: readonly { id: string; parentId: string | null }[]): Map<string, string> {
    const out = new Map<string, string>();
    const seen = new Map<string | null, number>();
    for (const n of nodes) {
      const place = (seen.get(n.parentId) ?? 0) + 1;
      seen.set(n.parentId, place);
      const parent = n.parentId === null ? undefined : out.get(n.parentId);
      out.set(n.id, parent === undefined ? String(place) : `${parent}.${place}`);
    }
    return out;
  }
  ```

- [ ] **Step 3: `src/lib/budget/proposal-lines.ts`**

  ```ts
  import { D, MAX_UNIT, TooLarge, fits, toD, type Dec } from "@/lib/budget/engine";
  import { outline } from "@/lib/budget/outline";

  /** The levels of a generated proposal (spec §4): each node at the level becomes a line; a shallower service goes as
   *  it is. A stage is depth 1, a sub-stage depth 2. */
  export const PROPOSAL_LEVELS = ["STAGE", "SUBSTAGE", "SERVICE"] as const;
  export type ProposalLevel = (typeof PROPOSAL_LEVELS)[number];
  const LEVEL_DEPTH: Record<ProposalLevel, number> = { STAGE: 1, SUBSTAGE: 2, SERVICE: Number.POSITIVE_INFINITY };

  /** What the lines read of the tree (getBudgetTree's TreeNode fits), depth first, money as text. No cost (P6). */
  export type LineNode = {
    id: string;
    parentId: string | null;
    depth: number;
    kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
    name: string;
    unit: string | null;
    quantity: string | null;
    unitPrice: string | null;
    totalPrice: string;
  };

  /** A proposal line, as proposal_items takes it: the sale price only. */
  export type ProposalLine = {
    name: string;
    description: string | null;
    unit: string | null;
    quantity: string;
    unitPrice: string;
    total: string;
  };

  /** The lines do not add up to the version's total: a bug, never the person's input (an approved version is frozen). */
  export class ProposalMismatch extends Error {
    constructor(sum: string, expected: string) {
      super(`proposal lines add up to ${sum}, the version to ${expected}`);
      this.name = "ProposalMismatch";
    }
  }

  /** Between the parents in a line's description (E3). */
  const PATH_SEP = " › ";

  /**
   * The lines of the proposal of an approved version (spec §4; plan 7d, D1, E1–E3): a group at the level is one line,
   * "vb", quantity 1, its total as the PU; a service at or above the level is its quantity, unit and sale PU. The name
   * carries the outline number; the description, the path of the parents ("1 Fundação › 1.2 Estrutura"); no SINAPI
   * code (E1). The sum must be the version's total to the cent; a PU, a line total or the total past the proposal's
   * Decimal(14,2) throws TooLarge (P2).
   */
  export function proposalLines(
    nodes: readonly LineNode[],
    level: ProposalLevel,
    expectedTotal: string,
  ): { items: ProposalLine[]; total: string } {
    const numbers = outline(nodes);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const label = (n: LineNode) => `${numbers.get(n.id)} ${n.name}`;
    const path = (n: LineNode): string | null => {
      const parts: string[] = [];
      let p = n.parentId === null ? undefined : byId.get(n.parentId);
      while (p) {
        parts.unshift(label(p));
        p = p.parentId === null ? undefined : byId.get(p.parentId);
      }
      return parts.length > 0 ? parts.join(PATH_SEP) : null;
    };
    const max = LEVEL_DEPTH[level];
    const items: ProposalLine[] = [];
    let sum: Dec = new D(0);
    const push = (line: ProposalLine) => {
      if (!fits(toD(line.unitPrice), MAX_UNIT) || !fits(toD(line.total), MAX_UNIT)) throw new TooLarge();
      sum = sum.plus(toD(line.total));
      items.push(line);
    };
    for (const n of nodes) {
      // Under a line already made: its ancestor at the level is a group (a service has no children).
      if (n.depth > max) continue;
      if (n.kind === "GROUP") {
        // A group above the level: its children make the lines.
        if (n.depth < max) continue;
        push({ name: label(n), description: path(n), unit: "vb", quantity: "1", unitPrice: n.totalPrice, total: n.totalPrice });
        continue;
      }
      if (n.quantity === null || n.unitPrice === null) throw new Error(`service ${n.id} without quantity or price`);
      push({ name: label(n), description: path(n), unit: n.unit, quantity: n.quantity, unitPrice: n.unitPrice, total: n.totalPrice });
    }
    const expected = toD(expectedTotal);
    if (!sum.eq(expected)) throw new ProposalMismatch(sum.toFixed(2), expected.toFixed(2));
    if (!fits(sum, MAX_UNIT)) throw new TooLarge();
    return { items, total: sum.toFixed(2) };
  }

  /** The most stages the AI reads of a generated proposal (spec §4; plan 7d, D7). */
  export const AI_STAGES_MAX = 50;

  /** The AI's items for a generated proposal (D7): its first stages, numbered, with a name and quantity 1 only (no price,
   *  no cost: P6), and how many stages more. `first` in position order; `count` all the stages. */
  export function aiStageItems(
    first: readonly { name: string }[],
    count: number,
  ): { items: { name: string; description: string; quantity: number }[]; more: number } {
    const items = first.slice(0, AI_STAGES_MAX).map((s, i) => ({ name: `${i + 1} ${s.name}`, description: "", quantity: 1 }));
    return { items, more: Math.max(0, count - items.length) };
  }
  ```

  Run: `npm run check:orcamentos` → 40 passando.

- [ ] **Step 4: o schema e a migration local.** Em `prisma/schema.prisma`:
  - `model Proposal`, depois de `contactId String?`:

    ```prisma
      /// The approved budget version this proposal was generated from (Orçamentos 7d): the proposal is locked (its
      /// items, discount and totals are the budget's; src/lib/proposals/save.ts). Unique: one proposal per version, and
      /// the second of two clicks at once gets the first's (plan 7d, D2). NO ACTION (P1): a version with a proposal is
      /// never deleted before it.
      budgetVersionId String?        @unique
      budgetVersion   BudgetVersion? @relation(fields: [budgetVersionId], references: [id], onDelete: NoAction)
    ```
  - `model ProposalItem`: depois de `description`, `/// The unit ("m2", "vb"): only generated proposals have it
    (plan 7d). The document shows the column only when some item has one.` + `unit String?`; e a quantidade:
    `/// Three places for a budget's quantity (plan 7d, D9: (15,3) keeps the 12 integer digits of (14,2)).` +
    `quantity Decimal @default(1) @db.Decimal(15, 3)`.
  - `model BudgetVersion`, depois de `inputPrices`: `proposals Proposal[]`.

  Run: `npm run db:migrate -- --name orcamentos_proposta_gerada` (se acusar drift e pedir reset: **parar** e avisar;
  nunca resetar). Conferir `cat prisma/migrations/*_orcamentos_proposta_gerada/migration.sql`. Esperado, além dos
  comentários do Prisma (a ordem pode variar), exatamente:

  ```sql
  ALTER TABLE "proposal_items" ADD COLUMN     "unit" TEXT,
  ALTER COLUMN "quantity" SET DATA TYPE DECIMAL(15,3);
  ALTER TABLE "proposals" ADD COLUMN     "budgetVersionId" TEXT;
  CREATE UNIQUE INDEX "proposals_budgetVersionId_key" ON "proposals"("budgetVersionId");
  ALTER TABLE "proposals" ADD CONSTRAINT "proposals_budgetVersionId_fkey" FOREIGN KEY ("budgetVersionId") REFERENCES "budget_versions"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
  ```

  Qualquer outra instrução: **parar** e avisar.

- [ ] **Step 5: os arquivos de produção (fora do repositório)**

  `$S/7d/producao/0-passo0.sql`:

  ```sql
  -- Orçamentos 7d, passo 0. Num editor VAZIO do SQL Editor. Só lê.
  -- Resultado esperado, numa linha: 1 | 1 | 0 | 0 | 14 | 2 | <número de itens>
  -- itens: anote o número. Acima de 100000, PARAR e avisar (a troca do tipo reescreve a tabela).
  -- Qualquer outro resultado: PARAR e avisar.
  SELECT
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proposals') AS propostas,
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'budget_versions') AS versoes,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'proposals'
      AND column_name = 'budgetVersionId') AS coluna_versao,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'proposal_items'
      AND column_name = 'unit') AS coluna_unidade,
    (SELECT numeric_precision FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'proposal_items' AND column_name = 'quantity') AS qtd_precisao,
    (SELECT numeric_scale FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'proposal_items' AND column_name = 'quantity') AS qtd_casas,
    (SELECT count(*) FROM proposal_items) AS itens;
  ```

  `$S/7d/producao/1-migration.sql`: `BEGIN;`, o `migration.sql` do Step 4 sem mudança e `COMMIT;`:

  ```bash
  P="$S/7d/producao"; mkdir -p "$P"
  M=$(ls -d prisma/migrations/*_orcamentos_proposta_gerada)/migration.sql
  { echo "-- Orçamentos 7d. Num editor VAZIO, o arquivo inteiro. Acrescenta 2 colunas (nulas), um índice único e uma FK,"
    echo "-- e alarga a quantidade dos itens da proposta para 3 casas. Não apaga nem muda dado nenhum."
    echo "BEGIN;"; cat "$M"; echo; echo "COMMIT;"; } > "$P/1-migration.sql"
  diff <(sed '1,3d;$d' "$P/1-migration.sql" | sed '$d') "$M" && echo "igual ao do repositório"
  ```

  `$S/7d/producao/2-conferencia.sql`: as colunas do passo 0, mais a regra da FK e o índice; esperado
  `1 | 1 | 1 | 1 | 15 | 3 | <o mesmo número> | a | 1`:

  ```sql
  -- Orçamentos 7d, conferência. Só lê. Esperado: 1 | 1 | 1 | 1 | 15 | 3 | <o número do passo 0> | a | 1
  SELECT
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proposals') AS propostas,
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'budget_versions') AS versoes,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'proposals'
      AND column_name = 'budgetVersionId') AS coluna_versao,
    (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'proposal_items'
      AND column_name = 'unit') AS coluna_unidade,
    (SELECT numeric_precision FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'proposal_items' AND column_name = 'quantity') AS qtd_precisao,
    (SELECT numeric_scale FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'proposal_items' AND column_name = 'quantity') AS qtd_casas,
    (SELECT count(*) FROM proposal_items) AS itens,
    (SELECT confdeltype FROM pg_constraint WHERE conname = 'proposals_budgetVersionId_fkey') AS fk_ao_apagar,
    (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'proposals'
      AND indexname = 'proposals_budgetVersionId_key') AS indice;
  ```

  (`a` é NO ACTION no `pg_constraint`.) O `diff` tem de imprimir "igual ao do repositório". Na hora do merge, os três
  vão ao responsável pelo caminho completo (nunca colados no chat).

- [ ] **Step 6: README §8**, um bloco novo depois do bloco do 7c-3b-1 (antes de "### E-mail: caixa de entrada por
  IMAP"), com o carimbo real:

  ```markdown
  **Antes do merge da branch `feature/orcamentos-7d` (módulo Orçamentos, PR 7d: gerar a proposta):**
  - Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 1 | 0 | 0 | 14 | 2 | <itens>`;
    anote os itens (acima de 100.000, parar: a troca do tipo reescreve `proposal_items` e trava a tabela enquanto
    isso). Outra coisa: parar.
  - O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
    `prisma/migrations/<carimbo>_orcamentos_proposta_gerada/migration.sql` inteiro e `COMMIT;`. Acrescenta
    `proposals.budgetVersionId` (nula, índice único, FK NO ACTION para `budget_versions`) e `proposal_items.unit`
    (nula), e alarga `proposal_items.quantity` para DECIMAL(15,3). Não apaga nem muda dado.
  - Conferir com o `2-conferencia.sql`: `1 | 1 | 1 | 1 | 15 | 3 | <os mesmos itens> | a | 1`. Depois, o label
    `migration-aplicada` no PR.
  - **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
  - **Antes do merge, sem falta:** o código novo lê as colunas novas; sem elas, a lista e o detalhe das propostas
    quebram. O código de hoje convive com a migration (as colunas são nulas; o tipo novo lê e grava como antes).
  ```

- [ ] **Step 7:** guia 06: no parágrafo do `check:orcamentos`, "a numeração e as linhas da proposta gerada (os três
  níveis, o "vb", o caminho, o centavo, o `too_large` e as etapas da IA, 7d)". Validações (o `typecheck` com o client
  novo); commit "[Orçamentos] - Cria as colunas da proposta gerada e as linhas por nível". O hash, a saída da migration
  e o `diff` ao auditor.

### Task 2: gerar a proposta e a trava no servidor

**Files:** `src/lib/budget/proposal.ts`, `src/lib/queries/budget-proposal.ts`, `src/lib/proposals/save.ts`,
`src/app/actions/proposals.ts`, `scripts/check-orcamentos-db.ts`, `scripts/measure-budget.ts`, guias 03 e 06.

**Interfaces:** consome `proposalLines`, `aiStageItems`, `AI_STAGES_MAX`, `ProposalLevel` (Task 1), `getBudgetTree`,
`takeProposalNumber`, `NODE_TX`. Produz `generateProposal(org, userId, versionId, level) → GenerateProposalResult`,
`CrmLinkKind`, `proposalAiStages(org, versionId)`, `saveProposal(org, id, data) → boolean`.

- [ ] **Step 1: os auxiliares do `:db`** (no topo dos casos de `check-orcamentos-db.ts`):
  - `ctx` ganha `orgC: ""`.
  - `wipe(orgs)`: o corpo de hoje do `finally`, com `await prisma.proposal.deleteMany({ where })` **antes** do
    `budget.deleteMany` (os itens vão em cascata), e o comentário: "Everything of these companies, in the order the
    foreign keys ask (none of these tables cascades from organizations): the proposals before the budgets
    (proposals.budgetVersionId is NO ACTION, plan 7d, P1), the budgets before the SINAPI tables (RESTRICT)". O
    `finally` vira `await wipe([ctx.orgA, ctx.orgB, ctx.orgC].filter(Boolean))` + os arquivos. O comentário do topo
    ganha "(their proposals first, then budgets, ...)" e a empresa `sinapi-db-c-`.
  - `proposalBudget`:

    ```ts
    /** An approved budget for the proposal (plan 7d): "Fundação" (the sub-stage "Estrutura" with, on table A, the 2001
     *  composition × 1,5 and "Projeto estrutural" 1.234,56 × 1; "Mobilização" 333,33 × 3 right in the stage) and
     *  "Acabamento" ("Pintura" 12,34 × 12,345). With `crm`, a new opportunity, company and contact of `org`. */
    async function proposalBudget(org = ctx.orgA, tableId = tables.a, crm = true) {
      const links = crm ? await crmOf(org) : null;
      const made = await createBudget(
        org,
        OWNER,
        newBudget(tableId, links ? { opportunityId: links.opportunity, companyId: links.company, contactId: links.contact } : { clientName: "Cliente digitado" }),
        AUG,
      );
      assert.ok(made.ok, JSON.stringify(made));
      const versionId = (await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId: made.id, organizationId: org }, select: { id: true } })).id;
      let v = 0;
      const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
        assert.ok(r.ok, JSON.stringify(r));
        v = r.version;
      };
      const id = async (name: string) => (await nodesOf(versionId, org)).get(name)!.id;
      ok(await addGroup(org, versionId, v, g(null, "Fundação")));
      ok(await addGroup(org, versionId, v, g(await id("Fundação"), "Estrutura")));
      if (tableId === tables.a) ok(await addService(org, versionId, v, svc(await id("Estrutura"), "COMPOSITION", "2001", 1.5)));
      ok(await addFreeItem(org, versionId, v, free(await id("Estrutura"), "Projeto estrutural", 1234.56, 1)));
      ok(await addFreeItem(org, versionId, v, free(await id("Fundação"), "Mobilização", 333.33, 3)));
      ok(await addGroup(org, versionId, v, g(null, "Acabamento")));
      ok(await addFreeItem(org, versionId, v, free(await id("Acabamento"), "Pintura", 12.34, 12.345)));
      assert.deepEqual(await approveVersion(org, OWNER.userId, made.id, versionId, v), { ok: true });
      return { budgetId: made.id, versionId, links };
    }
    ```

- [ ] **Step 2: os casos (que falham)**, todos com `MOVER` como quem gera:
  1. `"proposal: generated from an approved version, in draft, numbered, with the links, the client and the lines at
     the cent in the three levels (plan 7d, D1–D3)"`: o `proposalBudget()`; para `SERVICE`, `SUBSTAGE` e `STAGE`
     (apagando a proposta entre eles): `ok`, `created`, `dropped []`; a proposta com `code` `/^PROP-\d{4}\/\d{2}$/`,
     `DRAFT`, o `budgetVersionId`, o título do orçamento, desconto `0.00`, os três elos e `clientCompany`/`clientName`
     do `crmOf`; os nomes dos itens em ordem (`SERVICE`: `1.1.1 <o nome do 2001>`, `1.1.2 Projeto estrutural`,
     `1.2 Mobilização`, `2.1 Pintura`; `SUBSTAGE`: `1.1 Estrutura`, `1.2 Mobilização`, `2.1 Pintura`; `STAGE`:
     `1 Fundação`, `2 Acabamento`), o `order` 0, 1, 2...; no `SERVICE`, a Pintura com `unit "un"`, `quantity`
     `12.345` (`toFixed(3)`) e `description "2 Acabamento"`, o Projeto com `"1 Fundação › 1.1 Estrutura"`; no
     `SUBSTAGE`, a Estrutura com `vb`, `1.000` e o PU = o `totalPrice` do nó; em cada nível, Σ total = `subtotal` =
     `total` = o `totalPrice` da versão, e cada item com `money(qtd × PU) = total`. E o
     `proposalAiStages(orgA, versão)` → `{ items: [{ name: "1 Fundação", description: "", quantity: 1 }, { name:
     "2 Acabamento", description: "", quantity: 1 }], more: 0 }`.
  2. `"proposal: two clicks at once make one; the second and any later one get the first's (plan 7d, D2)"`:
     `Promise.all` de dois `generateProposal` (`SERVICE` e `STAGE`) → os dois `ok`, o mesmo `proposalId`, `created`
     `[false, true]` em alguma ordem; 1 proposta com o `budgetVersionId`; um terceiro → `created false`, o mesmo id.
  3. `"proposal: a draft is not_approved, nothing written (plan 7d)"`: o `approvableDraft()` sem aprovar →
     `{ ok: false, error: "not_approved" }`; o número de propostas da empresa igual.
  4. `"proposal: a removed CRM link goes out with the notice, never an error; without links, the typed client (spec
     §3)"`: o `proposalBudget()`, a empresa apagada (cru) → `dropped ["company"]`, `companyId` e `clientCompany`
     nulos, a oportunidade e o contato mantidos; o `proposalBudget(orgA, tables.a, false)` → os três elos nulos,
     `clientName "Cliente digitado"`, `dropped []`.
  5. `"proposal: too_large past the proposal's Decimal(14,2), at any level, and nothing written (plan 7d, P2)"`: um
     `draftOn(tables.a)` com a etapa "Grande" e o item livre "Item caro" 999.999.999,99 × 2.000 (o preço, com BDI 25 e
     impostos 8,65, passa de R$ 2,7 trilhões: cabe no (16,2) da versão, não no (14,2) da proposta), aprovado; os três
     níveis → `too_large`; o número de propostas da empresa igual.
  6. `"proposal: saving a generated proposal keeps its items, discount and totals; a proposal by hand still replaces
     them (plan 7d, D5)"`: gerar (`SERVICE`); os ids, nomes e totais dos itens, o `subtotal` e o `total`; o
     `saveProposal(orgA, id, updateProposalSchema.parse({ title: "Outro título", status: "SENT", discount: 500,
     opportunityId, companyId, contactId, items: [{ name: "Intruso", quantity: 1, unitPrice: 1 }] }))` → `true`; os
     itens iguais (os mesmos ids), desconto `0.00`, os totais iguais, o título e o status novos e o `sentAt`
     preenchido. Uma proposta à mão (cria crua, com o item "Velho" 1 × 10): salvar com o item "Novo" 2 × 5 → os itens
     só "Novo" e o total `10.00`. E `saveProposal(orgB, id, ...)` → `false`.
  7. `"proposal: a version or a budget with a proposal is never deleted before it (the NO ACTION FK, plan 7d, P1)"`:
     gerar; `assert.rejects` no `budgetVersion.deleteMany` da versão e no `budget.deleteMany` do orçamento (cru, com o
     `organizationId`); os dois ainda lá; apagar a proposta; o orçamento sai (`count 1`).
  8. `"a company with a generated proposal is wiped whole, without an error (plan 7d, P1)"`: a empresa
     `SINAPI-DB-C-<stamp>` (no `ctx.orgC`), o `rawTable(OCT, true, orgC)`, o `proposalBudget(orgC, tabela, false)`,
     gerar; `wipe([orgC])` sem erro; zero propostas, itens, orçamentos, versões e linhas dela, e a empresa fora;
     `ctx.orgC = ""`.
  9. `"isolation: another company never generates from, reads or lists A's generated proposal (plan 7d)"`: gerar em
     A; `generateProposal(orgB, ..., a versão de A)` → `not_found`; `getProposal(orgB, a proposta de A)` → `null`;
     `proposalAiStages(orgB, a versão de A)` → `{ items: [], more: 0 }`; zero propostas em B.

  Run: `npm run check:orcamentos:db` → os novos falham (as funções não existem).

- [ ] **Step 3: `src/lib/queries/budget-proposal.ts`**

  ```ts
  import "server-only";
  import { tenantDb } from "@/lib/tenant-db";
  import { AI_STAGES_MAX, aiStageItems } from "@/lib/budget/proposal-lines";

  /** The AI's items for a proposal generated from a version (plan 7d, D7): its stages, read here and never sent by the
   *  client, with no price. Another company's version reads as no stage. */
  export async function proposalAiStages(organizationId: string, versionId: string) {
    const db = tenantDb(organizationId);
    const where = { versionId, depth: 1 };
    const [first, count] = await Promise.all([
      db.budgetNode.findMany({ where, orderBy: { position: "asc" }, select: { name: true }, take: AI_STAGES_MAX }),
      db.budgetNode.count({ where }),
    ]);
    return aiStageItems(first, count);
  }
  ```

- [ ] **Step 4: `src/lib/budget/proposal.ts`**

  ```ts
  import "server-only";
  import { Prisma } from "@prisma/client";
  import { tenantDb } from "@/lib/tenant-db";
  import { takeProposalNumber } from "@/lib/crm/proposal-code";
  import { getBudgetTree } from "@/lib/queries/budget-tree";
  import { TooLarge } from "@/lib/budget/engine";
  import { NODE_TX } from "@/lib/budget/nodes";
  import { proposalLines, type ProposalLevel } from "@/lib/budget/proposal-lines";

  export type CrmLinkKind = "opportunity" | "company" | "contact";

  export type GenerateProposalResult =
    | { ok: true; proposalId: string; code: string | null; budgetId: string; created: boolean; dropped: CrmLinkKind[] }
    | { ok: false; error: "not_found" | "not_approved" | "too_large" };

  /** The items go in batches (plan 7d, D3): one createMany of 5,000 rows would be one statement of ~45 thousand
   *  parameters. */
  const ITEM_BATCH = 1_000;

  type BudgetLinks = { opportunityId: string | null; companyId: string | null; contactId: string | null; clientName: string | null };

  /** The budget's CRM links that still exist (spec §3: a removed one goes out with the notice, never an error) and the
   *  client as the "Nova proposta" from an opportunity fills it: without a company or a contact on the budget, the
   *  opportunity's; without any link, the typed name. */
  async function crmClient(organizationId: string, b: BudgetLinks) {
    const db = tenantDb(organizationId);
    const party = { select: { id: true, name: true, email: true, phone: true } } as const;
    const [opp, company, contact] = await Promise.all([
      b.opportunityId
        ? db.opportunity.findFirst({ where: { id: b.opportunityId }, select: { id: true, company: party, contact: party } })
        : null,
      b.companyId ? db.company.findFirst({ where: { id: b.companyId }, ...party }) : null,
      b.contactId ? db.contact.findFirst({ where: { id: b.contactId }, ...party }) : null,
    ]);
    const dropped: CrmLinkKind[] = [];
    if (b.opportunityId && !opp) dropped.push("opportunity");
    if (b.companyId && !company) dropped.push("company");
    if (b.contactId && !contact) dropped.push("contact");
    const c = company ?? opp?.company ?? null;
    const p = contact ?? opp?.contact ?? null;
    return {
      dropped,
      client: {
        opportunityId: opp?.id ?? null,
        companyId: c?.id ?? null,
        contactId: p?.id ?? null,
        clientCompany: c?.name ?? null,
        clientName: p?.name ?? b.clientName ?? null,
        clientEmail: p?.email ?? c?.email ?? null,
        clientPhone: p?.phone ?? c?.phone ?? null,
      },
    };
  }

  /**
   * "Gerar proposta" (spec §4; plan 7d): the CRM proposal of an APPROVED version, in draft, at the chosen level, with
   * the sale price only (P6). The lines are made before the transaction (a refusal takes no number); one transaction
   * takes the number (takeProposalNumber, the same lock as "Nova proposta") and writes the proposal and its items. One
   * proposal per version: the existing one is returned (`created: false`), also to the second of two clicks at once
   * (the unique index, D2).
   */
  export async function generateProposal(
    organizationId: string,
    userId: string,
    versionId: string,
    level: ProposalLevel,
  ): Promise<GenerateProposalResult> {
    const db = tenantDb(organizationId);
    const version = await db.budgetVersion.findFirst({
      where: { id: versionId },
      select: {
        status: true,
        totalPrice: true,
        budget: { select: { id: true, title: true, opportunityId: true, companyId: true, contactId: true, clientName: true } },
      },
    });
    if (!version) return { ok: false, error: "not_found" };
    if (version.status !== "APPROVED") return { ok: false, error: "not_approved" };
    const budgetId = version.budget.id;
    const existing = () => db.proposal.findFirst({ where: { budgetVersionId: versionId }, select: { id: true, code: true } });
    const found = await existing();
    if (found) return { ok: true, proposalId: found.id, code: found.code, budgetId, created: false, dropped: [] };
    const tree = await getBudgetTree(organizationId, versionId);
    if (!tree) return { ok: false, error: "not_found" };
    let lines: ReturnType<typeof proposalLines>;
    try {
      lines = proposalLines(tree.nodes, level, version.totalPrice.toFixed(2));
    } catch (e) {
      if (e instanceof TooLarge) return { ok: false, error: "too_large" };
      throw e;
    }
    const { client, dropped } = await crmClient(organizationId, version.budget);
    try {
      const made = await db.$transaction(async (tx) => {
        const { seqYear, seqNumber, code } = await takeProposalNumber(tx, organizationId);
        const proposal = await tx.proposal.create({
          data: {
            organizationId,
            code,
            seqYear,
            seqNumber,
            title: version.budget.title,
            budgetVersionId: versionId,
            ...client,
            discount: 0,
            subtotal: lines.total,
            total: lines.total,
            ownerId: userId,
            createdById: userId,
          },
          select: { id: true, code: true },
        });
        for (let i = 0; i < lines.items.length; i += ITEM_BATCH) {
          await tx.proposalItem.createMany({
            data: lines.items.slice(i, i + ITEM_BATCH).map((it, j) => ({ organizationId, proposalId: proposal.id, ...it, order: i + j })),
          });
        }
        return proposal;
      }, NODE_TX);
      return { ok: true, proposalId: made.id, code: made.code, budgetId, created: true, dropped };
    } catch (e) {
      // Two clicks at once (D2): the unique index stops the second, which answers with the first's.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const first = await existing();
        if (first) return { ok: true, proposalId: first.id, code: first.code, budgetId, created: false, dropped: [] };
      }
      throw e;
    }
  }
  ```

  (Se o `typecheck` recusar o `tx` do `tenantDb` no `takeProposalNumber`, usar o `prisma.$transaction` cru, como o
  `createProposal`, com o `organizationId` à mão em todo `create`/`createMany`; dizer ao auditor.)

- [ ] **Step 5: `src/lib/proposals/save.ts` (a trava).** Os auxiliares que o `updateProposal` usa saem de
  `src/app/actions/proposals.ts` **sem mudança de código** e passam a ser exportados daqui: `money`, `existsInOrg`,
  `dateOrNull`, `ComputedItem`, `computeTotals` e `statusTimestamps` (o `actions/proposals.ts` importa de lá os que o
  `createProposal`, o `createProposalFromTemplate` e o `setProposalStatus` usam). E:

  ```ts
  /**
   * The write of "Salvar" on a proposal (src/app/actions/proposals.ts checks the screen and the input). A proposal
   * generated by a budget (`budgetVersionId`, plan 7d, D5) is locked: only its text, client, validity and status are
   * written; the input's items and discount are ignored and the stored items and totals stay (no deleteMany, no
   * createMany). false when the proposal is not this company's.
   */
  export async function saveProposal(organizationId: string, id: string, data: UpdateProposalInput): Promise<boolean> {
    const db = tenantDb(organizationId);
    const current = await db.proposal.findFirst({
      where: { id },
      select: { id: true, sentAt: true, decidedAt: true, budgetVersionId: true },
    });
    if (!current) return false;
    const [companyId, contactId, opportunityId] = await Promise.all([
      existsInOrg(organizationId, "company", data.companyId),
      existsInOrg(organizationId, "contact", data.contactId),
      existsInOrg(organizationId, "opportunity", data.opportunityId),
    ]);
    const ts = statusTimestamps(data.status, current);
    const fields = {
      title: data.title,
      status: data.status,
      opportunityId,
      companyId,
      contactId,
      clientCompany: data.clientCompany || null,
      clientName: data.clientName || null,
      clientEmail: data.clientEmail || null,
      clientPhone: data.clientPhone || null,
      clientAddress: data.clientAddress || null,
      intro: data.intro || null,
      notes: data.notes || null,
      validUntil: dateOrNull(data.validUntil),
      sentAt: ts.sentAt,
      decidedAt: ts.decidedAt,
    };
    if (current.budgetVersionId !== null) {
      await prisma.proposal.updateMany({ where: { id, organizationId }, data: fields });
      return true;
    }
    const { computed, subtotal, discount, total } = computeTotals(data.items, data.discount);
    await prisma.$transaction([
      prisma.proposal.updateMany({ where: { id, organizationId }, data: { ...fields, discount, subtotal, total } }),
      prisma.proposalItem.deleteMany({ where: { proposalId: id, organizationId } }),
      prisma.proposalItem.createMany({ data: computed.map((it) => ({ ...it, organizationId, proposalId: id })) }),
    ]);
    return true;
  }
  ```

  O `updateProposal` fica: o portão e o zod de hoje, `const saved = await saveProposal(ctx.organizationId, id,
  parsed.data); if (!saved) return { ok: false, error: "unknown" };` (como hoje, quando não acha), os dois
  `revalidatePath` e o `try/catch` de hoje. O caminho à mão grava os mesmos campos de antes: conferir com o `git
  diff` que só o lugar mudou.

  Run: `npm run check:orcamentos:db` → 75, todos passando.

- [ ] **Step 6: as mutações** (cada uma sozinha, desfeita; a tabela vai ao auditor com o caso que cai):

  | Mutação | Cai |
  |---|---|
  | `outline` contando por profundidade, não por pai | puro 1 |
  | o grupo com `unit: null` no lugar de `"vb"` | puro 2 |
  | sem o caminho (`description: null`) | puro 2; `:db` 1 |
  | o serviço mais raso pulado (`continue` no serviço com `depth < max`) | puro 2 (o centavo); `:db` 1 |
  | o PU do serviço pelo `unitCost` (o `LineNode` com o `unitCost`) | puro 2; `:db` 1 e 10 (Task 3) |
  | sem o `fits` (P2) | puro 3; `:db` 5 (o 22003 do Postgres) |
  | o `aiStageItems` com o `unitPrice` | puro 4 |
  | sem a conferência do `APPROVED` | `:db` 3 |
  | sem o `catch` do P2002 | `:db` 2 |
  | o `crmClient` sem conferir se o elo existe (o id removido gravado) | `:db` 4 |
  | o `saveProposal` sem a trava | `:db` 6 |
  | o `wipe` com o `budget` antes da `proposal` | `:db` 8 (e o `finally`) |
  | o `proposalAiStages` com o `prisma` cru (sem o `tenantDb`) | `:db` 9 |

- [ ] **Step 7: a medida.** Em `scripts/measure-budget.ts`, depois do bloco do 7c-3b-2: na v1 aprovada de
  `extras[1]` (4.997 linhas, sem rascunho), 3 rodadas de `generateProposal(..., "SERVICE")` (o pior caso: uma linha por
  serviço), apagando a proposta entre elas, com `keep("gerar a proposta (4.997 serviços, uma linha cada)")`; depois,
  3 vezes: `getProposal` (`keep("abrir o detalhe da proposta gerada")`), o `renderProposalDocument` dela (o tempo e o
  tamanho do HTML, impressos à parte) e `Promise.all([getProposal, proposalAiStages])` (`keep("abrir a edição da
  proposta gerada")`). O `cleanup` ganha `await prisma.proposal.deleteMany({ where })` antes do `budget`; o comentário
  do topo, "; and the proposal of 4,997 lines: generate, detail, document and edit (plan 7d)". Critério: < 3 s por
  operação; passou, **parar** e ir ao auditor com a saída (`$S/7d/medida.txt`).
- [ ] **Step 8: guias.** Guia 03: um item depois de "**O orçamento (Orçamentos 7c):**": "**A proposta gerada
  (Orçamentos 7d):** `proposals.budgetVersionId` é FK para `budget_versions`, `ON DELETE NO ACTION`, com índice único:
  a exceção à convenção sem FK entre módulos, porque sustenta a trava (o `saveProposal` não regrava itens, desconto e
  totais da gerada) e o segundo clique (o único devolve a primeira). SetNull destravaria a proposta em silêncio. Nem
  `proposals` nem `budgets` têm FK para `organizations`: quem limpa uma empresa apaga as propostas antes dos
  orçamentos (o `wipe` do `check:orcamentos:db`, a medida)." Guia 06: os 9 casos novos do `:db`, a medida da proposta
  e "e do 7d" nas tabelas de mutações. Validações; commit "[Orçamentos] - Gera a proposta da versão aprovada e trava a
  gerada". O hash, as mutações e a medida ao auditor.

### Task 3: o que o CRM mostra da proposta gerada

**Files:** `src/lib/queries/proposals.ts`, `src/lib/proposals/document.ts`, `src/lib/queries/budget-proposal.ts`,
`src/app/[locale]/app/proposals/[id]/page.tsx`, `.../[id]/edit/page.tsx`, `proposal-form.tsx`,
`proposal-scope-ai.tsx`, `proposal-ai.ts`, `ai-scope.ts`, `dashboard-extra.ts`, `scripts/check-orcamentos-db.ts`,
`src/messages/*.json`, `CLAUDE.md`, guia 04.

**Interfaces:** produz `ProposalBudgetInfo` e `proposalBudgetInfo(org, versionId, withMoney)`.

- [ ] **Step 1: os casos (que falham)**:
  10. `"proposal document: the sale price only, 'Un.' and 3 places; a proposal by hand without 'Un.' (plan 7d, D10,
      P6)"`: gerar (`SERVICE`); `renderProposalDocument(await getProposal(...), { orgName: "Empresa" })` tem
      `<th>Un.</th>`, `12,345` e cada PU e total em BRL; **não** tem nenhum `unitCost` nem `totalCost` das linhas, nem
      o `totalCost` da versão, formatados em BRL (`Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })`).
      O mesmo documento com um item sem unidade (2,5 × 10) não tem "Un." e tem `2,5`.
  11. `"proposal budget info: the version, its status and a newer approved one for everyone; the money only with the
      screen (plan 7d, D4, P6)"`: `proposalBudgetInfo(orgA, versão, false)` → `deepEqual` com `{ budgetId, code,
      number: 1, status: "APPROVED", newerApproved: null, money: null }`; com `true`, o `money` = `{ cost, price,
      bdiPct: "25.00", taxPct: "8.65", bdi, taxes }` do `summary` da versão; depois de `newVersion` + `approveVersion`
      da v2, `newerApproved: 2`; `proposalBudgetInfo(orgB, ...)` → `null`.
  12. `"the most quoted leaves the generated proposals out (plan 7d, spec §4)"`: gerar (`SERVICE`) e uma proposta à mão
      crua com o item "Produto à mão"; `getTopProducts(orgA, {}, null, 50)` tem "Produto à mão" e nenhum nome dos
      itens gerados.

  Run → falham.

- [ ] **Step 2: a leitura e o documento.**
  - `getProposal`: cada item ganha `unit: it.unit`.
  - `document.ts`: o `DocItem` ganha `unit: string | null`; `const QTY = new Intl.NumberFormat("pt-BR", {
    maximumFractionDigits: 3 });` (o documento é pt-BR fixo: P4) no lugar do `toLocaleString` de 2 casas; `const
    withUnit = p.items.some((it) => it.unit);` — com ele, `<th>Un.</th>` depois de `<th>Item</th>`, a célula
    `<td>${esc(it.unit ?? "")}</td>` e o `colspan` do "Sem itens." 5; sem ele, tudo como hoje.
  - `budget-proposal.ts`:

    ```ts
    export type ProposalBudgetInfo = {
      budgetId: string;
      code: string;
      number: number;
      status: BudgetVersionStatus;
      /** The newest approved version of the same budget above this one (plan 7d, D4). */
      newerApproved: number | null;
      /** Only for whoever has the `orcamentos` screen: never read for the others (P6). */
      money: { cost: string; price: string; bdiPct: string; taxPct: string; bdi: string; taxes: string } | null;
    };

    /** The "Orçamento" section of a generated proposal (spec §4). null when the version is not this company's. */
    export async function proposalBudgetInfo(organizationId: string, versionId: string, withMoney: boolean): Promise<ProposalBudgetInfo | null> {
      const db = tenantDb(organizationId);
      const v = await db.budgetVersion.findFirst({
        where: { id: versionId },
        select: { number: true, status: true, budgetId: true, budget: { select: { code: true } } },
      });
      if (!v) return null;
      const newer = await db.budgetVersion.findFirst({
        where: { budgetId: v.budgetId, status: "APPROVED", number: { gt: v.number } },
        orderBy: { number: "desc" },
        select: { number: true },
      });
      let money: ProposalBudgetInfo["money"] = null;
      if (withMoney) {
        const m = await db.budgetVersion.findFirst({ where: { id: versionId }, select: { bdi: true, tax: true, totalCost: true, totalPrice: true } });
        if (m) {
          const s = summary(toD(m.totalCost), toD(m.totalPrice), toD(m.tax));
          money = { cost: s.cost.toFixed(2), price: s.price.toFixed(2), bdiPct: m.bdi.toFixed(2), taxPct: m.tax.toFixed(2), bdi: s.bdi.toFixed(2), taxes: s.taxes.toFixed(2) };
        }
      }
      return { budgetId: v.budgetId, code: v.budget.code, number: v.number, status: v.status, newerApproved: newer?.number ?? null, money };
    }
    ```

  - `getTopProducts`: o `proposal` sempre com `budgetVersionId: null` (comentário: "The budget's proposals (plan 7d)
    never count: thousands of lines would take the ranking and the reading window"), e o `where: { proposal }`.

  Run: `:db` → 78, todos passando. Mutações: o "Un." sempre (10: a à mão com "Un."); as 2 casas no documento (10:
  `12,345`); o `money` sempre lido (11); o `getTopProducts` sem o filtro (12).

- [ ] **Step 3: o detalhe** (`proposals/[id]/page.tsx`): `const qty = new Intl.NumberFormat(locale, {
  maximumFractionDigits: 3 });` na quantidade (P4); `const withUnit = proposal.items.some((it) => it.unit);` — com ele,
  a coluna `t("form.unit")` e a célula `it.unit ?? ""` (e o `colSpan` 5). A seção "Orçamento", depois da tabela, só
  quando `proposal.budgetVersionId`: `const info = await proposalBudgetInfo(ctx.organizationId,
  proposal.budgetVersionId, canUseScreen(ctx, "orcamentos"))`; mostra `t("budget.from", { code, number, status })`
  (o status pelo `getTranslations("orcamentos")`, `status.APPROVED`); com `newerApproved`,
  `t("budget.newer", { number })` em âmbar; com `money`, um `dl` com custo, BDI (`bdiPct`% e o R$), impostos
  (`taxPct`% e o R$) e o preço, e o link `t("budget.open", { code, number })` para
  `/app/orcamentos/${info.budgetId}?versao=${info.number}`. Sem `money`, nada disso é lido nem vai ao HTML.
- [ ] **Step 4: a edição.** No `edit/page.tsx`: `const generated = proposal.budgetVersionId;` Com ela:
  `defaults.items = []`, `defaults.discount = 0`, `locked = { code: info.code, number: info.number, count:
  proposal.items.length, total: proposal.total }` (o `info` pelo `proposalBudgetInfo(..., false)`) e, com a IA ligada,
  `aiItems = await proposalAiStages(ctx.organizationId, generated)`. No `ProposalForm`, as props
  `locked?: { code: string; number: number; count: number; total: number } | null` e
  `aiItems?: { items: { name: string; description: string; quantity: number }[]; more: number } | null`:
  - o `fieldset` dos itens vira, com `locked`, o aviso `t("form.locked.title", { code, number })`,
    `t("form.locked.hint")`, `t("form.locked.summary", { count, total: formatBRL(total) })` e o link
    `t("form.locked.view")` para `/app/proposals/${id}`;
  - o `onSubmit` manda `items: []` e `discount: 0` com `locked`;
  - o `bridge` sem o campo "items" com `locked` (e o `apply` ignora "items"); `locked` entra nas dependências do
    `useMemo`;
  - o `collect` da IA: com `aiItems`, `items: aiItems.items, more: aiItems.more`; sem ele, os itens com nome, os 50
    primeiros e `more` = o resto (D7).
- [ ] **Step 5: a IA.** `scopeSchema` ganha `more: z.number().int().min(0).max(100_000).default(0)`;
  `ScopeFormSnapshot` ganha `more?: number`; `ScopeInput` ganha `more: number`; no `userMessage`, depois da lista dos
  itens, `if (input.more > 0) lines.push(\`- e mais ${input.more} itens\`)`.
- [ ] **Step 6: o i18n** (pt e en, pelo `add-i18n-obj.js`): `proposals.form.unit` ("Un." / "Unit"),
  `proposals.form.locked.title` ("Gerada pelo orçamento {code}, versão {number}"), `.hint` ("Os itens, o desconto e o
  total vêm do orçamento e não se editam aqui. Para mudar, apague a proposta e gere de novo pelo orçamento."),
  `.summary` ("{count, plural, one {# item} other {# itens}} · total {total}"), `.view` ("Ver os itens");
  `proposals.budget.title` ("Orçamento"), `.from` ("Gerada pelo orçamento {code}, versão {number} ({status})."),
  `.newer` ("Este orçamento já tem a versão {number} aprovada."), `.cost` ("Custo"), `.price` ("Preço de venda"),
  `.bdi` ("BDI ({pct}%)"), `.taxes` ("Impostos ({pct}%)"), `.open` ("Abrir orçamento {code} v{number}") — 13 chaves.
  A paridade e o `CLAUDE.md` (4667 → 4680).
- [ ] **Step 7: o guia 04** (o parágrafo de Orçamentos): a proposta gerada fica travada (itens, desconto e total do
  orçamento; o `saveProposal`), a seção "Orçamento" do detalhe com o dinheiro só para quem tem a tela `orcamentos`
  (resolvido no servidor), e o "mais orçados" sem as geradas. Validações; commit "[Orçamentos] - Mostra a proposta
  gerada no CRM: travada, com a unidade e a seção do orçamento". O hash, a tabela das chaves e o diff do guia ao
  auditor.

### Task 4: a tela do orçamento

**Files:** `src/app/actions/budget-proposal.ts`, `src/components/orcamentos/budget-proposal-button.tsx`,
`src/lib/queries/budget-proposal.ts`, `src/app/[locale]/app/orcamentos/[id]/page.tsx`,
`src/components/orcamentos/budget-tree.tsx`, `src/messages/*.json`, `CLAUDE.md`, `README.md` §7, guia 04.

- [ ] **Step 1: a action** `src/app/actions/budget-proposal.ts`:

  ```ts
  "use server";

  import { revalidatePath } from "next/cache";
  import { getOrgContext } from "@/lib/tenant";
  import { canUseScreen } from "@/lib/access";
  import { generateProposal, type GenerateProposalResult } from "@/lib/budget/proposal";
  import { PROPOSAL_LEVELS, type ProposalLevel } from "@/lib/budget/proposal-lines";

  export type GenerateProposalActionResult =
    | GenerateProposalResult
    | { ok: false; error: "unauthorized" | "invalid" | "unknown" };

  const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
  const isLevel = (v: unknown): v is ProposalLevel => typeof v === "string" && (PROPOSAL_LEVELS as readonly string[]).includes(v);

  /** "Gerar proposta" (spec §4): the budget's screen and the CRM's proposals, each with its module (guide 04: an action
   *  is callable by its id without loading the page). */
  export async function generateProposalAction(versionId: unknown, level: unknown): Promise<GenerateProposalActionResult> {
    const ctx = await getOrgContext();
    if (!ctx || !canUseScreen(ctx, "orcamentos") || !canUseScreen(ctx, "proposals")) return { ok: false, error: "unauthorized" };
    if (!isId(versionId)) return { ok: false, error: "not_found" };
    if (!isLevel(level)) return { ok: false, error: "invalid" };
    try {
      const r = await generateProposal(ctx.organizationId, ctx.userId, versionId, level);
      if (r.ok) {
        revalidatePath(`/app/orcamentos/${r.budgetId}`);
        revalidatePath("/app/proposals");
      }
      return r;
    } catch (error) {
      console.error("[orcamentos] generate proposal failed", versionId, error);
      return { ok: false, error: "unknown" };
    }
  }
  ```

- [ ] **Step 2: a leitura da página.** Em `budget-proposal.ts`:

  ```ts
  /** The proposals of these versions, by version (the budget page's "Abrir proposta"). */
  export async function proposalsOfVersions(organizationId: string, versionIds: string[]) {
    if (versionIds.length === 0) return new Map<string, { id: string; code: string | null }>();
    const rows = await tenantDb(organizationId).proposal.findMany({
      where: { budgetVersionId: { in: versionIds } },
      select: { id: true, code: true, budgetVersionId: true },
    });
    return new Map(rows.map((p) => [p.budgetVersionId!, { id: p.id, code: p.code }]));
  }
  ```

  Na página do orçamento: `const canProposals = canUseScreen(ctx, "proposals");` e, só com ela,
  `proposalsOfVersions(ctx.organizationId, as aprovadas)`. Em cada cartão de versão `APPROVED`, com `canProposals`:
  `<BudgetProposalButton versionId={v.id} number={v.number} proposal={proposals.get(v.id) ?? null} />`.
- [ ] **Step 3: o componente** `budget-proposal-button.tsx` (cliente): com `proposal`, o link
  `t("open", { code })` para `/app/proposals/${proposal.id}`; sem, um `<select>` com os três níveis
  (`t(\`levels.${l}\`)`, "Serviços" marcado: D8) e o botão `t("generate")`; a confirmação (`useConfirm`, como no
  `BudgetVersionActions`) com `t("confirm", { number, level })`; no ok: com `dropped`, o aviso
  `t("dropped", { code, links })` (`links` = os `t(\`droppedLink.${k}\`)` unidos por ", ") e o link
  `t("goTo")` (sem `push`: o `revalidatePath` já troca o botão pelo "Abrir proposta"; o aviso fica num `useState`
  fora do ramo do `proposal`, para não sumir com a troca); sem `dropped`, `router.push(\`/app/proposals/${id}\`)`
  (D8). O erro por `t(\`error.${r.error}\`)`; o botão desligado com `pending`.
- [ ] **Step 4: a numeração na árvore (E4).** Em `budget-tree.tsx`: `const numbers = useMemo(() =>
  outline(tree.nodes), [tree.nodes]);` e, antes do nome (no grupo e no serviço),
  `<span className="tabular-nums text-muted-foreground">{numbers.get(n.id)} </span>`. O `title` do serviço segue com
  o código.
- [ ] **Step 5: o i18n** (pt e en): `orcamentos.proposal.generate` ("Gerar proposta"), `.level` ("Nível da
  proposta"), `.levels.STAGE` ("Etapas"), `.levels.SUBSTAGE` ("Subetapas"), `.levels.SERVICE` ("Serviços"),
  `.confirm` ("Gerar a proposta da versão {number} por {level}? Ela nasce em rascunho no CRM, só com o preço de venda
  (o custo, o BDI e os impostos não vão), e os itens não se editam: para mudar, apague a proposta e gere de novo."),
  `.open` ("Abrir proposta {code}"), `.dropped` ("A proposta {code} foi gerada sem o vínculo com {links}: o registro
  foi excluído do CRM."), `.droppedLink.opportunity` ("a oportunidade"), `.droppedLink.company` ("a empresa"),
  `.droppedLink.contact` ("o contato"), `.goTo` ("Abrir a proposta"), `.error.unauthorized`, `.error.invalid`,
  `.error.not_found`, `.error.not_approved` ("Só uma versão aprovada gera proposta."), `.error.too_large` ("Um valor
  passa do limite da proposta (R$ 999.999.999.999,99). Nada foi gerado."), `.error.unknown` — 18 chaves. A paridade e
  o `CLAUDE.md` (4680 → 4698).
- [ ] **Step 6: README §7** (o item "Orçamentos (em prévia)"): "No 7d, gerar a proposta da versão aprovada (por
  etapa, subetapa ou serviço), travada, com `proposals.budgetVersionId` (FK NO ACTION, guia 03), a unidade e a
  quantidade com 3 casas nos itens." Guia 04: "Gerar proposta: na versão aprovada, para quem tem as telas
  `orcamentos` e `proposals` (o CRM instalado); a action confere as duas."
- [ ] **Step 7:** validações; commit "[Orçamentos] - Adiciona o Gerar proposta e a numeração na tela do orçamento". O
  hash e a tabela das chaves ao auditor.

### Task 5: a prova local e o PR em rascunho

- [ ] **Step 1: a semente** `$S/7d/seed-7d.ts` (fora do repositório; cópia da do 7c-3b-2, tag `TESTE-7D`): A
  "Proposta" (a árvore do `proposalBudget`, com uma oportunidade, uma empresa e um contato sintéticos, aprovada); B
  "5.000 linhas" aprovada; C "Órfão" aprovado, com a empresa do CRM apagada depois; o MEMBER com a tela `proposals` e
  sem a `orcamentos`; o JWT de 2 h (só contra o localhost:5433; apagado no down; nunca impresso).
- [ ] **Step 2: o roteiro** `$S/7d/7d_tela.py`, uma fase por comando:

  | Fase | O que confere |
  |---|---|
  | numeração | A: 1, 1.1, 1.1.1, 1.1.2, 1.2, 2, 2.1 na árvore; o botão só na versão aprovada |
  | gerar | A: "Serviços" marcado; a confirmação; o detalhe da proposta: 4 itens com os números, o caminho embaixo, "Un.", `12,345`, o total igual ao do orçamento; a seção "Orçamento" com o custo e o link |
  | abrir | A: de volta, "Abrir proposta PROP-…" no lugar do botão |
  | travada | a edição: o aviso, a contagem e o total, sem o editor de itens; salvar com outro título → os itens e o total iguais (pelo banco) |
  | níveis | apagar a proposta; gerar por "Etapas" → 2 linhas "vb"; apagar; "Subetapas" → 3 linhas |
  | órfão | C: o aviso "sem o vínculo com a empresa" e o link |
  | 5000 | B: do clique ao detalhe pronto ≤ 3 s; o detalhe com 200 linhas, o aviso e o link; o documento com todas, a edição (HTML + RSC) e o PDF com o tempo |
  | membro | MEMBER: o HTML do detalhe, do documento (`?format=pdf`) e do `.doc` sem nenhum custo e sem "Abrir orçamento"; a página do orçamento barrada pela guarda |
  | en | o detalhe em inglês: "Unit", `12.345`, a seção |
  | chamadas | o POST da `generateProposalAction` sem sessão e com o MEMBER → `unauthorized` |

  A caixa: um item por clique que grava, com o aviso ao auditor antes. A IA de escopo (chama a API de verdade) só
  com o OK pela caixa.
- [ ] **Step 3:** o down, o info com tudo 0, o dev parado; o corpo do PR ao auditor (**Migration em produção: SIM**,
  o bloco do README §8); a caixa do push e do PR em rascunho; o label `migration-aplicada` só depois da conferência em
  produção.

## Depois do merge: a prova em produção

Na Empresa Teste do módulo Orçamentos, com a caixa: no 0002/26 (v1 aprovada), "Gerar proposta" por "Serviços" →
a proposta em rascunho, os itens com os números, o total igual ao do orçamento; a seção "Orçamento"; o PDF; apagar a
proposta. O roteiro passa pelo auditor antes.

## Fora deste PR

Mexer no valor da oportunidade; a linha de título (agrupador) na proposta; o desconto da gerada; o modelo de layout
(o modelo rico não imprime itens: a gerada usa a folha padrão); regerar quando o orçamento muda (apaga e gera de novo,
ou gera pela versão nova); mudar o status da proposta antiga; o previsto da obra (7e).

## Autorrevisão

- A prévia: (a) 1 → Tasks 2 e 4; 2 → Task 1; 3 → Task 2 (`crmClient`, `takeProposalNumber`); 4 → Tasks 1 e 2
  (o centavo); 5 → Task 2 (`saveProposal`) e Task 3 (o formulário); 6 → Tasks 1 e 3; 7 → Task 3; 8 → Task 3; 9 →
  Tasks 1 e 3; 10 → as Tasks 2–4.
- Os ajustes: P1 → D, Task 1 Step 4, Task 2 Steps 1 e 2 (casos 7 e 8) e o guia 03; P2 → Task 1 (caso 3) e Task 2
  (caso 5); P3 → D e os `.sql`; P4 → Task 3 Steps 2 e 3; P5 → Task 0; P6 → Task 1 (casos 2 e 4), Task 3 (casos 10 e
  11) e a fase "membro".
- Os nomes: `outline`, `proposalLines`, `aiStageItems`, `AI_STAGES_MAX`, `PROPOSAL_LEVELS`, `ProposalLevel`,
  `LineNode`, `ProposalLine`, `ProposalMismatch` (Task 1) são os das Tasks 2–4; `generateProposal`,
  `GenerateProposalResult`, `CrmLinkKind`, `proposalAiStages`, `saveProposal` (Task 2) os das Tasks 3 e 4;
  `proposalBudgetInfo`, `ProposalBudgetInfo` (Task 3) e `proposalsOfVersions` (Task 4).
- As contagens: `check:orcamentos` 36 → 40; `:db` 66 → 75 → 78; i18n 4667 → 4680 → 4698 → 4700 (o corte do
  detalhe, na Task 5).
