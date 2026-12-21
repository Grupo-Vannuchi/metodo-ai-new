# Orçamentos 7c-3b-2: "Atualizar para outro mês" e o "não encontrado" — plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** trocar a tabela SINAPI de uma versão (outro mês, estado ou regime) só no rascunho — criando um a partir da
última aprovada quando não há —, com o nome, a unidade e o custo das linhas do mês novo, os ajustes de insumo mantidos
ou apagados, e o "não encontrado" marcado, visível e fora do total.

**Architecture:** uma função `changeTable` em `src/lib/budget/versions.ts`, numa transação sob a trava do orçamento
(`lockBudget`, do 3b-1), que reaproveita o `copyVersion` (sem rascunho), o `priceBookForCodes` e o `recompute`; o
nome, a unidade e o `notFound` gravados por um `UPDATE ... FROM unnest` novo (`writeNodeCatalog`). Regras puras em
`rules.ts`; a action em `budget-versions.ts`; a tela no `BudgetVersionActions` e na árvore.

**Tech Stack:** Next.js 16.4.6, Prisma 6.19.3 (`tenantDb`), decimal.js, next-intl; checks em `tsx`.

## Global Constraints

- Branch `feature/orcamentos-7c3b2`, a partir da main `a4d0ec2`. PR em rascunho. **Sem migration**: `notFound` e
  `budget_input_prices` existem desde o 7c-1.
- `tenantDb` em tudo; o SQL cru só nas exceções do guia 03, com o `organizationId` à mão; por id, `findFirst` +
  `updateMany`/`deleteMany`.
- i18n com as mesmas chaves em pt e en; o `CLAUDE.md` acompanha a contagem.
- O nome do ERP de referência não aparece em nada; dados de teste sintéticos; nenhum id, nome de pessoa ou de empresa
  no PR.
- Antes de cada commit: os cinco, `check:obras`, `check:page-guards`, `check:painel`, `check:orcamentos` e
  `check:orcamentos:db`, com o dev parado.

## Decisões (a prévia aprovada pelo auditor em 21/12, com os ajustes A1–A6; E1–E3 do Eduardo)

- **D1.** A troca vale só para o rascunho; a versão aprovada nunca muda. Sem rascunho, a mesma transação copia a
  última aprovada (`copyVersion`, número + 1) e troca na cópia.
- **D2.** `changeTable(org, userId, budgetId, tableId, expectedVersion | null)`: com rascunho, `expectedVersion` igual
  ao dele (senão `conflict`); `null` = "não há rascunho" (se houver, `has_draft`). Tudo sob o `lockBudget`.
  **Todas as recusas antes da cópia** (a tabela, a mesma tabela): uma recusa depois dela devolveria um valor e a
  transação gravaria a cópia.
- **D3.** A tabela nova: da empresa (pelo `tenantDb`), pronta (`ready`) e diferente da atual (`same_table`); senão
  `table_not_found`.
- **D4.** O dinheiro pelo `priceBookForCodes` com todos os códigos achados, contra a tabela nova e os ajustes
  mantidos, e o `recompute` de sempre (`writeNodeMoney`). O nome, a unidade e o `notFound` pelo `writeNodeCatalog`
  (T1: separado), com o filtro de empresa, de versão e de tipo, e a contagem conferida (A2).
- **D5.** A linha não encontrada: `unitCost` nulo, `noCost` falso, fora do total; mantém o nome e a unidade antigos
  (T2); o selo diz o mês. Pode ter a quantidade editada e ser apagada.
- **D6 (A6).** O `recompute`: `noCost = custo nulo && !notFound` para as linhas recalculadas. O `repriceLines` (ajuste
  de insumo) pula as linhas `notFound`. A lista de insumos pula as linhas `notFound`. A árvore conta o "não
  encontrado" à parte do "sem custo" (`notFoundBelow`, `summary.notFound`).
- **D7.** O aviso: a action devolve `{ mantidos, removidos, nãoEncontrados, os 5 primeiros códigos }` e a tela mostra um
  quadro. Não é gravado (E3). O quadro mora no `BudgetVersionActions`, que não tem `key` e não remonta com a troca de
  versão; sem `push` nem `refresh` no ok (o padrão do 760eb31) (A5).
- **D8.** A tela: um select com as tabelas prontas da empresa (menos a atual) e o botão "Atualizar para outro mês", com
  a rascunho em exibição ou na última aprovada sem rascunho; nunca no `?versao=N` antigo. A confirmação diz os 4
  pontos do A6. Quem tem a tela Orçamentos (E1).
- **D9 (A1).** O `tableHint` do #369 ("Não muda depois que o orçamento é criado") passa a apontar para "Atualizar para
  outro mês".
- **D10 (A4).** O `changeTable` usa o `NODE_TX` (`maxWait` 5 s, `timeout` 20 s, `nodes.ts:48`), a regra das gravações
  da montagem. A medida mostra a folga contra os 20 s.

## Mapa

| Arquivo | O quê |
|---|---|
| `src/lib/budget/rules.ts` | `catalogChanges`, `splitAdjustments`, `tableNotice` |
| `src/lib/budget/nodes.ts` | `writeNodeCatalog`; o `recompute` com o `notFound` |
| `src/lib/budget/versions.ts` | `changeTable` |
| `src/lib/budget/input-prices.ts` | o `repriceLines` pula o `notFound` |
| `src/lib/queries/budget-inputs.ts` | a lista pula o `notFound` |
| `src/lib/queries/budget-tree.ts` | `notFoundBelow`, `summary.notFound`; o `noCost` sem o `notFound` |
| `src/app/actions/budget-versions.ts` | `changeTableAction` |
| `src/components/orcamentos/budget-version-actions.tsx` | o select, o botão, a confirmação e o quadro |
| `src/components/orcamentos/budget-tree.tsx` | o selo e as notas do "não encontrado" |
| `src/app/[locale]/app/orcamentos/[id]/page.tsx` | as tabelas e o mês para a tela |
| `scripts/check-orcamentos.ts`, `scripts/check-orcamentos-db.ts`, `scripts/measure-budget.ts` | os casos e a medida |
| `src/messages/*.json`, `CLAUDE.md`, guias 03, 04 e 06 | textos e docs |

---

### Task 1: as regras puras

**Files:** `src/lib/budget/rules.ts`, `scripts/check-orcamentos.ts`, guia 06.

- [ ] **Step 1: os casos (que falham)** — em `scripts/check-orcamentos.ts`, um caso
  `"month change: the catalog changes, the adjustments split and the notice"`:
  - uma linha achada com outro nome e outra unidade → entra com os do mês novo e `notFound: false`;
  - uma achada igual → não entra (só o que muda é gravado);
  - uma ausente → `notFound: true`, com o nome e a unidade antigos;
  - uma que era `notFound` e volta a existir → `notFound: false` e o nome do mês;
  - os ajustes `["4103", "4104", "4101"]` contra `{"4101", "4103"}` → `kept ["4101", "4103"]`, `removed ["4104"]`;
  - o aviso com 7 linhas não encontradas de 6 códigos (um repetido) → `notFound 7`, `notFoundDistinct 6` e os 5
    primeiros códigos em ordem, sem repetição (B3: na tela, "e mais 1").
  `npm run check:orcamentos` → falha (as funções não existem).
- [ ] **Step 2: o código**, no fim de `rules.ts`:

  ```ts
  /** A SINAPI line and its code's entry in the new month's catalog (plan 7c-3b-2, D4 and D5). */
  export type CatalogLine = {
    id: string;
    kind: "COMPOSITION" | "INPUT";
    code: string;
    name: string;
    unit: string | null;
    notFound: boolean;
  };
  export type CatalogEntry = { description: string; unit: string };
  export type CatalogChange = { id: string; name: string; unit: string | null; notFound: boolean };

  /** The lines whose name, unit or "não encontrado" change with the new month (C4; D5): a code of the month takes its
   *  description and unit; a missing one is "não encontrado" and keeps the old name and unit. Only what changes. */
  export function catalogChanges(lines: readonly CatalogLine[], catalog: ReadonlyMap<string, CatalogEntry>): CatalogChange[] {
    const out: CatalogChange[] = [];
    for (const l of lines) {
      const item = catalog.get(`${l.kind}:${l.code}`);
      const next = item
        ? { name: item.description, unit: item.unit, notFound: false }
        : { name: l.name, unit: l.unit, notFound: true };
      if (next.name !== l.name || next.unit !== l.unit || next.notFound !== l.notFound) out.push({ id: l.id, ...next });
    }
    return out;
  }

  /** The version's adjusted inputs against the new month (C6): kept when the code is an input of its catalog, removed
   *  otherwise (the spec: going back to the old month does not bring them back). Sorted, for the notice. */
  export function splitAdjustments(codes: readonly string[], inputsInMonth: ReadonlySet<string>): { kept: string[]; removed: string[] } {
    const sorted = [...codes].sort();
    return { kept: sorted.filter((c) => inputsInMonth.has(c)), removed: sorted.filter((c) => !inputsInMonth.has(c)) };
  }

  /** How many codes of the "não encontrado" the notice names (D7). */
  export const NOTICE_CODES = 5;

  /** `notFound` counts lines; `notFoundDistinct` counts codes, so the screen's "e mais {m}" is m = distinct − the codes
   *  shown (the auditor's B3: a code may repeat in two lines). */
  export type TableNotice = { kept: string[]; removed: string[]; notFound: number; notFoundDistinct: number; notFoundCodes: string[] };

  /** The notice after a month change (D7; E3: only on screen). */
  export function tableNotice(kept: string[], removed: string[], notFoundCodes: readonly string[]): TableNotice {
    const codes = [...new Set(notFoundCodes)].sort();
    return {
      kept,
      removed,
      notFound: notFoundCodes.length,
      notFoundDistinct: codes.length,
      notFoundCodes: codes.slice(0, NOTICE_CODES),
    };
  }
  ```

- [ ] **Step 3:** `npm run check:orcamentos` → passa (35 → 36). Mutações (cada uma sozinha, desfeita depois): o
  `catalogChanges` sem o "só o que muda" (a linha igual entra); a ausente com o nome do mês (não há: lança); o
  `splitAdjustments` invertido; o `slice(0, NOTICE_CODES)` sem o corte; o `notFoundDistinct` pela contagem de linhas
  (B3). Cada uma derruba o caso.
- [ ] **Step 4:** guia 06 (o item do `check:orcamentos`: "e a troca de mês (o que muda no catálogo, os ajustes, o
  aviso)"). Validações; commit "[Orçamentos] - Adiciona as regras da troca de mês". O hash e as mutações ao auditor.

### Task 2: a troca (`changeTable`), o `writeNodeCatalog` e o `recompute`

**Files:** `src/lib/budget/nodes.ts`, `src/lib/budget/versions.ts`, `scripts/check-orcamentos-db.ts`,
`scripts/measure-budget.ts`, guias 03 e 06.

- [ ] **Step 1: a fixture** — em `scripts/check-orcamentos-db.ts`, um ajudante que cria uma tabela pronta crua na
  empresa A noutro mês (`JUL = 2026-07-01`), com import `READY`, e os ajudantes `itemIn(month, kind, code, description,
  unit)`, `priceIn(tableId, kind, code, value)` (os mesmos `prisma.*.create` do `catalogItem`/`priceInA`, com o mês e a
  tabela como parâmetro). Códigos só desta task: 31xx (composições) e 41xx (insumos).
  O caso-base, `monthPair()`: em junho (a tabela A) e em julho (a tabela J):
  - 3101: junho "SERVICO 3101 JUNHO" M3 a 10,00; julho "SERVICO 3101 JULHO" M2 a 20,00 (o nome, a unidade e o
    custo mudam);
  - 3102: só em junho, a 30,00 (fica "não encontrado");
  - 3104: junho a 0 ("sem custo"); julho a 40,00 (ganha preço) (A3 iv);
  - 3105: junho a 50,00; julho a 0 (vira "sem custo") (A3 iv);
  - 4101: insumo direto, junho 5,00, julho 7,00 (A3 iii);
  - 4103 em junho e julho; 4104 só em junho (os ajustes).
  Um rascunho em A com a etapa > subetapa > 3101 × 2, 3102 × 1, 3104 × 1, 3105 × 1, 4101 × 3 e um item livre
  (A3 ii); os ajustes 4103 a 9,00 e 4104 a 8,00.
- [ ] **Step 2: os casos (que falham)**, antes do `main`:
  1. `"month change in the draft: name, unit and cost from the new month; the missing line is 'não encontrado'; the adjustments kept and removed (C4, C6)"`:
     `changeTable(org, user, budgetId, J, version)` → `ok`, `created: false`, o aviso
     `{ kept: ["4103"], removed: ["4104"], notFound: 1, notFoundCodes: ["3102"] }`. Pelo banco: o 3101 com o nome e a
     unidade de julho e o custo 20,00; o 3102 `notFound`, `unitCost` nulo, `noCost` falso, com o nome de junho; o 3104
     a 40,00 e não "sem custo"; o 3105 "sem custo"; o 4101 a 7,00; o item livre igual (custo, nome e unidade) (A3 ii);
     o `sinapiTableId` da versão = J; a `version` + 1; o BDI e os impostos iguais (A3 vi); os totais da versão = a
     soma das linhas (pelo `rollUp` sobre as linhas gravadas) e o `summary` com os impostos (A3 v); o invariante da
     foto (o `assertPhoto`, generalizado para a tabela da versão) nas linhas achadas.
  2. `"without a draft: a new draft from the last approved, changed; the approved one is untouched (A3 i)"`: aprovar a
     v1; um retrato da v1 (todas as colunas de todas as linhas, os R$, a tabela e os ajustes, num JSON);
     `changeTable(..., J, null)` → `ok`, `created: true`, `number: 2`; a v2 em J; a v1 igual ao retrato.
  3. `"back to the old month: the lines come back, the removed adjustments do not"`: depois do 1, trocar de volta
     para A → o 3102 achado de novo (nome de junho, 30,00, sem `notFound`); o 3101 com o nome de junho; o 4104 não
     volta (o aviso `removed` vazio, porque ele já não existe).
  4. `"refusals: same_table, table_not_found (not ready, another company's), conflict, has_draft, no_draft, another company's budget; nothing written"`:
     cada recusa e, depois de cada uma, a versão, as linhas e os ajustes iguais (e nenhuma versão nova no caminho sem
     rascunho).
  5. `"writeNodeCatalog counts its rows: another version's or company's node is refused, rolled back (A2)"`: chamar
     o `writeNodeCatalog` dentro de uma transação com o id de uma linha de outra versão e de outra empresa →
     `BudgetWriteMismatch`, e as linhas iguais.
  6. `"the month change waits for the budget's lock (D2)"`: com o `holdingBudgetLock` do 3b-1, a troca fica pendente
     até a trava sair.
  `npm run check:orcamentos:db` → falha.
- [ ] **Step 3: o `writeNodeCatalog`**, em `nodes.ts`, depois do `writeNodeMoney`:

  ```ts
  /**
   * The name, unit and "não encontrado" of a month change in ONE statement (plan 7c-3b-2, D4; guia 03, the exceptions
   * list): the company, the version and the SINAPI kinds in the WHERE; the rows written must be the rows sent, else
   * BudgetWriteMismatch and the transaction rolls back.
   */
  export async function writeNodeCatalog(
    tx: NodeTx,
    organizationId: string,
    versionId: string,
    rows: readonly CatalogChange[],
  ): Promise<void> {
    if (rows.length === 0) return;
    const written = await tx.$executeRaw`
      UPDATE "budget_nodes" AS n
         SET "name" = u.name, "unit" = u.unit, "notFound" = u.not_found, "updatedAt" = now()
        FROM unnest(${rows.map((r) => r.id)}::text[], ${rows.map((r) => r.name)}::text[],
                    ${rows.map((r) => r.unit)}::text[], ${rows.map((r) => r.notFound)}::boolean[])
             AS u(id, name, unit, not_found)
       WHERE n."organizationId" = ${organizationId} AND n."versionId" = ${versionId} AND n."id" = u.id
         AND n."kind" IN ('COMPOSITION', 'INPUT')`;
    if (written !== rows.length) throw new BudgetWriteMismatch(rows.length, written);
  }
  ```

  E no `recompute` (D6): o `select` ganha `notFound: true`, e
  `const noCost = repriced?.has(n.id) ? unitCost === null && !n.notFound : n.noCost;`.
- [ ] **Step 4: o `changeTable`**, em `versions.ts` (imports: `catalogChanges`, `splitAdjustments`, `tableNotice`,
  `type TableNotice` de `rules`; `recompute`, `writeNodeCatalog`, `TooLarge`, `MAX_UNIT`, `fits` de `nodes`/`engine`
  como o `nodes.ts` já usa; `priceBookForCodes`; `compositionCost`, `inputCost`, `money`, `toD`, `type Dec`):

  ```ts
  export type ChangeTableResult =
    | { ok: true; versionId: string; number: number; created: boolean; notice: TableNotice }
    | { ok: false; error: "not_found" | "no_draft" | "has_draft" | "conflict" | "same_table" | "table_not_found" | "too_large" };

  /**
   * "Atualizar para outro mês" (plan 7c-3b-2; spec §3): the draft's table becomes `tableId` — or, without a draft, a
   * copy of the last approved version does (D1). Every refusal comes before the copy (D2). The lines take the new
   * month's name and unit, or are "não encontrado" (D5); the adjustments of inputs missing in the month go (C6); every
   * SINAPI line is repriced and the version recomputed (D4). Under the budget's lock, in NODE_TX (D10).
   */
  export async function changeTable(
    organizationId: string,
    userId: string,
    budgetId: string,
    tableId: string,
    expectedVersion: number | null,
  ): Promise<ChangeTableResult> {
    try {
      return await tenantDb(organizationId).$transaction(async (tx) => {
        if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
        const versions = await tx.budgetVersion.findMany({
          where: { budgetId },
          orderBy: { number: "desc" },
          select: {
            id: true, budgetId: true, number: true, status: true, version: true, sinapiTableId: true,
            bdi: true, tax: true, totalCost: true, totalPrice: true,
          },
        });
        const last = versions[0];
        if (!last) return { ok: false as const, error: "not_found" as const };
        const draft = versions.find((v) => v.status === "DRAFT") ?? null;
        if (expectedVersion === null && draft) return { ok: false as const, error: "has_draft" as const };
        if (expectedVersion !== null && !draft) return { ok: false as const, error: "no_draft" as const };
        if (draft && draft.version !== expectedVersion) return { ok: false as const, error: "conflict" as const };
        const source = draft ?? last;
        const table = await tx.sinapiTable.findFirst({ where: { id: tableId, ready: true }, select: { id: true, month: true } });
        if (!table) return { ok: false as const, error: "table_not_found" as const };
        if (table.id === source.sinapiTableId) return { ok: false as const, error: "same_table" as const };
        // The refusals are done: only now the copy (D2).
        const target = draft
          ? { id: draft.id, number: draft.number, version: draft.version }
          : { id: await copyVersion(tx, organizationId, userId, last, last.number + 1), number: last.number + 1, version: 0 };
        const moved = await tx.budgetVersion.updateMany({
          where: { id: target.id, status: "DRAFT", version: target.version },
          data: { sinapiTableId: table.id, version: { increment: 1 } },
        });
        if (moved.count !== 1) return { ok: false as const, error: "conflict" as const };

        const lines = await tx.budgetNode.findMany({
          where: { versionId: target.id, kind: { in: ["COMPOSITION", "INPUT"] } },
          select: { id: true, kind: true, code: true, name: true, unit: true, notFound: true },
        });
        const sinapi = lines.flatMap((l) =>
          l.code && (l.kind === "COMPOSITION" || l.kind === "INPUT") ? [{ ...l, kind: l.kind, code: l.code }] : [],
        );
        const adjusted = await tx.budgetInputPrice.findMany({ where: { versionId: target.id }, select: { code: true } });
        const items = await tx.sinapiItem.findMany({
          where: {
            month: table.month,
            OR: [
              { kind: "COMPOSITION", code: { in: sinapi.filter((l) => l.kind === "COMPOSITION").map((l) => l.code) } },
              { kind: "INPUT", code: { in: [...sinapi.filter((l) => l.kind === "INPUT").map((l) => l.code), ...adjusted.map((a) => a.code)] } },
            ],
          },
          select: { kind: true, code: true, description: true, unit: true },
        });
        const catalog = new Map(items.map((i) => [`${i.kind}:${i.code}`, { description: i.description, unit: i.unit }]));
        await writeNodeCatalog(tx, organizationId, target.id, catalogChanges(sinapi, catalog));
        const inputs = new Set(items.filter((i) => i.kind === "INPUT").map((i) => i.code));
        const { kept, removed } = splitAdjustments(adjusted.map((a) => a.code), inputs);
        if (removed.length > 0) await tx.budgetInputPrice.deleteMany({ where: { versionId: target.id, code: { in: removed } } });

        const found = sinapi.filter((l) => catalog.has(`${l.kind}:${l.code}`));
        const book = await priceBookForCodes(
          tx,
          { versionId: target.id, tableId: table.id, month: table.month },
          { compositions: found.filter((l) => l.kind === "COMPOSITION").map((l) => l.code), inputs: found.filter((l) => l.kind === "INPUT").map((l) => l.code) },
        );
        const repriced = new Map<string, Dec | null>();
        for (const l of sinapi) {
          if (!catalog.has(`${l.kind}:${l.code}`)) {
            repriced.set(l.id, null);
            continue;
          }
          const cost = l.kind === "INPUT" ? inputCost(book, l.code) : compositionCost(book, l.code);
          const unitCost = cost === null ? null : money(cost);
          if (unitCost !== null && !fits(unitCost, MAX_UNIT)) throw new TooLarge();
          repriced.set(l.id, unitCost);
        }
        await recompute(tx, organizationId, { id: target.id, bdi: toD(source.bdi), tax: toD(source.tax) }, repriced);
        const missing = sinapi.filter((l) => !catalog.has(`${l.kind}:${l.code}`)).map((l) => l.code);
        return { ok: true as const, versionId: target.id, number: target.number, created: !draft, notice: tableNotice(kept, removed, missing) };
      }, NODE_TX);
    } catch (e) {
      if (e instanceof TooLarge) return { ok: false, error: "too_large" };
      throw e;
    }
  }
  ```

  (O `recompute` espera o tipo `NodeTx`; o `tx` do `$transaction` do `tenantDb` cobre os dois. Se o `typecheck` pedir,
  o `VersionTx` ganha `sinapiTable`, `sinapiItem`, `sinapiRecipeLine` e `sinapiPrice`.)
- [ ] **Step 5:** `npm run check:orcamentos:db` → 57 → 63, todos passando.
- [ ] **Step 6: as mutações** (cada uma sozinha, desfeita; a tabela vai ao auditor com o caso que cai):

  | Mutação | Cai |
  |---|---|
  | o `writeNodeCatalog` sem o filtro de `organizationId` | 5 |
  | o `writeNodeCatalog` sem o filtro de `versionId` | 5 |
  | o `writeNodeCatalog` não chamado | 1 (o nome de julho) |
  | o ajuste removido não apagado | 1 (o aviso e o banco) |
  | o `catalogChanges` com o nome do mês na ausente | 1 (o nome de junho) |
  | o `recompute` sem o `&& !n.notFound` | 1 (o 3102 "sem custo") |
  | a linha não achada com o custo antigo (sem o `repriced.set(null)`) | 1 (o 3102 fora do total) |
  | o item livre no `repriced` | 1 (A3 ii) |
  | o insumo direto fora do `priceBookForCodes` | 1 (o 4101) (A3 iii) |
  | a cópia sem a troca (troca na aprovada) | 2 (a v1 intacta) |
  | a recusa da tabela depois da cópia | 4 (nenhuma versão nova) |
  | o `same_table` tirado | 4 |
  | o `conflict` tirado (sem a conferência da `version`) | 4 |
  | o `lockBudget` sem a trava | 6 |

- [ ] **Step 7: a medida** — em `scripts/measure-budget.ts`, depois das versões: uma segunda tabela em
  `MONTH2 = 2026-11-01`, com o catálogo gerado do mesmo jeito, os preços 10% maiores e uma composição em cada 100
  fora do mês (para ter "não encontrado"); 3 rodadas de `changeTable` no rascunho de 5.000 linhas, alternando
  outubro → novembro → outubro → novembro, cada uma com `keep("trocar a tabela (5.000 linhas, ~1% não
  encontrado)")`. Depois, o pior caso (B1): aprovar o D e 1 rodada de `changeTable(…, null)` — a cópia das 5.000
  linhas e a troca na mesma transação —, com `keep("trocar a tabela sem rascunho (a cópia + a troca)")`. Imprime
  também a folga: `20.000 ms − o maior tempo` (A4). Critério: < 3 s; passou, **parar** e ir ao auditor. A saída vai em
  `$S/7c3b2/medida-troca.txt`.
- [ ] **Step 8: guias.** Guia 03: na lista do SQL cru, "A troca de mês: o nome, a unidade e o 'não encontrado' num
  comando só" (`writeNodeCatalog`), com as garantias (a empresa, a versão, os tipos, a contagem) e o caso 5; a data
  da lista; no item "O orçamento", "a troca de mês usa a mesma trava". Guia 06: os casos novos do `:db`, a medida e
  "e do 7c-3b-2" nas tabelas de mutações. Validações; commit "[Orçamentos] - Adiciona a troca de mês da tabela da
  versão". O hash, as mutações e a medida ao auditor.

### Task 3: o "não encontrado" no resto do motor e na leitura (A6)

**Files:** `src/lib/budget/input-prices.ts`, `src/lib/queries/budget-inputs.ts`, `src/lib/queries/budget-tree.ts`,
`scripts/check-orcamentos-db.ts`.

- [ ] **Step 1: os casos (que falham)**, com o rascunho do caso 1 da Task 2 (o 3102 não encontrado):
  1. `"the tree counts 'não encontrado' apart: noCost without it, notFoundBelow and summary.notFound"`: o
     `getBudgetTree` → o 3102 com `noCost` falso e `notFound` verdadeiro; a subetapa e a etapa com `notFoundBelow 1`
     e o `noCostBelow` só com o 3105; o `summary` com `notFound 1` e `noCost 1`.
  2. `"the input list skips 'não encontrado' lines"`: um 3106 só em junho com receita (4105) → depois da troca, a
     lista sem o 4105 e o `unexploded` sem contar o 3106.
  3. `"an adjustment never touches a 'não encontrado' line"`: ajustar o 4103 → o 3102 igual (o `updatedAt` também).
- [ ] **Step 2: o código.**
  - `budget-tree.ts`: o `TreeNode` ganha `notFoundBelow: number`; o `noCost` da linha =
    `kind !== "GROUP" && unitCost === null && !notFound`; o `walk` soma o `notFound` à parte; o `summary` ganha
    `notFound`.
  - `budget-inputs.ts`: o `where` ganha `notFound: false`.
  - `input-prices.ts`, `repriceLines`: o `where` ganha `notFound: false`.
- [ ] **Step 3:** `:db` 63 → 66. Mutações: o `walk` sem a soma à parte (1); a lista sem o `notFound: false` (2); o
  `repriceLines` sem o `notFound: false` (3: o `updatedAt` muda). Guia 06; validações; commit "[Orçamentos] - Separa
  o não encontrado do sem custo na árvore, na lista e no ajuste". O hash ao auditor.

### Task 4: a tela, o i18n e o guia 04

**Files:** `budget-versions.ts` (action), `budget-version-actions.tsx`, `budget-tree.tsx`, `[id]/page.tsx`,
`src/messages/*.json`, `CLAUDE.md`, guia 04.

- [ ] **Step 1: a action.** `changeTableAction(budgetId, tableId, expectedVersion)` em `budget-versions.ts`: o `gate()`
  de sempre (a tela; E1), `isId` nos dois ids, `expectedVersion` número ≥ 0 ou `null` (senão `invalid`), o
  `changeTable` e o `revalidatePath` da lista e do orçamento. Devolve o resultado com o aviso.
- [ ] **Step 2: a página.** Com `canChangeTable = !oldView && (showingDraft || budget.draft === null)`: as tabelas
  prontas da empresa (`budgetFormOptions(org, false).tables`, menos a da versão em exibição), com o rótulo de
  `tableLabel`; e o mês da tabela em exibição para a árvore (`monthLabel = formatSinapiMonth(shown.table.month)`).
  Ao `BudgetVersionActions`: `tables`, `canChangeTable`, `draftVersion` (a `version` do rascunho em exibição ou
  `null`) e `nextNumber` (o número da última + 1).
- [ ] **Step 3: o componente.** No `BudgetVersionActions`: um `<select>` com as tabelas e o botão "Atualizar para
  outro mês"; a confirmação com os 4 pontos (A6), o texto do caminho sem rascunho dizendo que nasce a versão N+1 em
  rascunho e a aprovada não muda; no ok, o `notice` num `useState` deste componente (que não remonta; D7, A5), sem
  `push` e sem `refresh`; o quadro: "Tabela trocada para {tabela}." + "Ajustes mantidos: …" + "Ajustes apagados (não
  existem no mês novo): …" + "{n} linhas não encontradas: … (e mais {m})", com `m = notFoundDistinct −
  notFoundCodes.length` (B3). Os erros pelo `t(\`error.${...}\`)`, com o
  `refresh` no `conflict`, `has_draft` e `no_draft`.
- [ ] **Step 4: a árvore.** A prop `monthLabel`; na linha `notFound`, o selo "não encontrado em {month}" (o mesmo
  estilo do "sem custo"); no grupo, "{n, plural, …} não encontradas" com o `notFoundBelow`; no resumo, a nota com o
  `summary.notFound`.
- [ ] **Step 5: o i18n** (pt e en, pelo `add-i18n-obj.js` e troca exata para o A1): `orcamentos.versions.change`
  ("Atualizar para outro mês"), `changeTable` (o rótulo do select), `changeConfirm` (com rascunho), `changeConfirmNew`
  (sem rascunho, com `{number}`), `notice.title`, `notice.kept`, `notice.removed`, `notice.notFound`,
  `notice.more`, `error.same_table`, `error.table_not_found`, `error.too_large`; `orcamentos.build.notFound`
  ("não encontrado em {month}"), `build.notFoundBelow`; e o `form.tableHint` (A1): "A tabela da Caixa de onde vêm os
  preços: estado, mês e regime (com ou sem desoneração). Para trocar depois, use "Atualizar para outro mês" nas
  versões.", com as aspas escapadas no JSON (`\"…\"`, como no `confirmRemoveLine`), no pt e no en (B4). A paridade e o
  `CLAUDE.md`.
- [ ] **Step 6: o guia 04** (o parágrafo de Orçamentos): a troca de mês, só no rascunho (ou num novo a partir da
  aprovada), de quem tem a tela; o "não encontrado" bloqueia a aprovação.
- [ ] **Step 7:** as validações (o `typecheck` pega as props novas); commit "[Orçamentos] - Mostra a troca de mês e o
  não encontrado na tela". O hash, a tabela das chaves e o diff do guia 04 ao auditor.

### Task 5: a prova local e o PR em rascunho

- [ ] **Step 1: a semente** `$S/7c3b2/seed-7c3b2.ts` (fora do repositório; cópia da do 3b-1, tag `TESTE-7C3B2`):
  as duas tabelas (outubro e novembro, com o catálogo do 7c-3a e, em novembro, os preços 10% maiores, o 3002 fora e o
  1004 fora do mês); A "Troca": rascunho com 3005 × 10, 3002 × 2, o 1003 direto e os ajustes 1004 e 1001; B "Aprovado":
  v1 aprovada pelo `approveVersion`; D "5.000 linhas" (rascunho); o MEMBER e o JWT de 2 h.
- [ ] **Step 2: o roteiro** `$S/7c3b2/7c3b2_tela.py` (com o `wait` que remarca, do 3b-1), uma fase por comando:
  | Fase | O que confere |
  |---|---|
  | troca no rascunho | A: o select, a confirmação com os 4 pontos, o quadro (mantidos 1001; apagados 1004; 1 não encontrado, 3002); o selo "não encontrado em 11/2026"; o resumo; "Aprovar" desligado pelo bloqueio; os R$ pelo banco |
  | volta | A: de volta a outubro; o 3002 achado; o 1004 não volta |
  | sem rascunho | B: a confirmação com a v2; o quadro depois da troca (o A5: no caminho em que a árvore remonta); a v1 intacta (`?versao=1`), e no `?versao=1` nem o select nem o "Atualizar para outro mês" (B2); o select nunca lista a tabela da versão em exibição (B2) |
  | en | a confirmação, o quadro e o selo em inglês |
  | membro | o membro troca o mês (E1) |
  | conflito | duas abas; a troca na aba velha → o aviso de conflito |
  | 5000 | D: a troca até a tela pronta ≤ 3 s; a medida do servidor pelo `dev.log` |
  | chamadas | o POST da `changeTableAction` sem sessão → `unauthorized` |
  A caixa: um item por clique que grava, com o aviso ao auditor antes.
- [ ] **Step 3:** o down, o info com tudo 0, o dev parado; o corpo do PR ao auditor; a caixa do push e do PR em
  rascunho. Sem migration: sem label.

## Depois do merge: a prova em produção

Na Empresa Teste, com a caixa (E2): importar o SP 10/2026 DESONERADO (o mesmo arquivo da Caixa); no 0002/26 (só a
v1 aprovada), "Atualizar para outro mês" para o Desonerado → nasce a v2 em rascunho, com o quadro; a v1 intacta; os
custos da v2 do desonerado; apagar a v2 (o rascunho). O roteiro passa pelo auditor antes.

## Fora deste PR

O ajuste por linha (o ajuste continua por insumo); o histórico dos avisos; atualizar o previsto de uma obra já
iniciada (spec §9); a proposta (7d); a ajuda nas outras telas de Obras.

## Autorrevisão

- A prévia: os itens 1–7 → as Tasks 2 (1–5, 7 no `recompute`), 3 (7 no resto) e 4 (6, a tela); o "D7" do C1 está
  coberto pelos 1–7 (o auditor, T3).
- Os ajustes: A1 → Task 4 Step 5; A2 → Task 2 Steps 3 e 6 (caso 5); A3 → Task 2, casos 1 e 2; A4 → D10 e o Step 7;
  A5 → D7 e a fase "sem rascunho"; A6 → Task 4 Step 3.
- Os nomes: `catalogChanges`, `splitAdjustments`, `tableNotice`, `TableNotice`, `CatalogChange` (Task 1) são os que as
  Tasks 2 e 4 usam; `changeTable`, `ChangeTableResult` (Task 2) os da action (Task 4).
- As contagens: `check:orcamentos` 35 → 36; `:db` 57 → 63 → 66.
