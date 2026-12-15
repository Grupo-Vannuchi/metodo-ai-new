# Orçamentos 7c-3b-1: versões, aprovar e apagar — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o orçamento passa a ter versões de verdade. Quem tem a tela Orçamentos cria uma nova versão (a cópia da
última, com as linhas e os ajustes de insumo), apaga o rascunho e apaga o orçamento que nunca teve versão aprovada,
sempre com confirmação. OWNER/ADMIN aprova o rascunho, que fica imutável, e a aprovação é bloqueada enquanto houver
linha sem custo, linha não encontrada, item livre de custo zero, nenhum serviço ou etapa vazia. `?versao=N` mostra uma
versão antiga só para leitura. Junto: a quantidade da lista de insumos deixa de mostrar "0" nos equipamentos, e a busca
ordena os códigos como números. Com migration: só o índice de `budget_nodes.parentId`.

**Architecture:**
- **Regras puras** (`src/lib/budget/rules.ts`): os bloqueios da aprovação (`approvalBlockers`, `isBlocked`), o
  parâmetro `?versao=N` (`versionParam`) e a quantidade na tela (`formatInputQuantity`). Testadas sem banco no
  `check:orcamentos`.
- **Escrita** (`src/lib/budget/versions.ts`, novo): nova versão, aprovar, apagar o rascunho e apagar o orçamento, cada
  uma numa transação do `tenantDb`, sob a trava do orçamento (`budget_draft:<budgetId>`). A cópia das linhas é **um**
  `INSERT ... SELECT` com o mapa de ids (`unnest`), na lista de exceções de SQL cru do guia 03.
- **Banco:** o índice `budget_nodes(parentId)`, para a exclusão em cascata das linhas não varrer a tabela a cada linha.
- **Tela:** a lista de versões com "Ver", os botões das versões com as confirmações e os bloqueios, e a versão antiga
  só de leitura.

**Tech Stack:** Next.js 16 (server actions), Prisma 6.19 (`engineType = "client"`, `PrismaPg`, `Prisma.Decimal` =
decimal.js), zod 4, next-intl. Sem dependência nova.

## Global Constraints

- Spec: [2026-12-08-orcamentos-design.md](../specs/2026-12-08-orcamentos-design.md) §1 ("Quem faz o quê") e §3
  ("Versões"), atualizada no commit deste plano. Planos anteriores: [7c-1](2026-12-14-orcamentos-7c1-orcamento-existe.md)
  (D2: um rascunho por orçamento pela trava, sem índice parcial), [7c-2](2026-12-14-orcamentos-7c2-montar-calcular.md)
  (D1 a foto, D4 o `inDraft`) e [7c-3a](2026-12-15-orcamentos-7c3a-ajustar-insumo.md) (D3 o invariante; "Decidido para
  o 7c-3b").
- Da spec, literal (§3, "Versões", depois deste commit):
  - "O fluxo: Rascunho → Aprovar (OWNER/ADMIN). A versão aprovada é imutável."
  - "Aprovar exige: nenhuma linha 'sem custo'; nenhuma linha 'não encontrado'; o item livre com custo maior que zero;
    ao menos um serviço; nenhuma etapa ou subetapa sem serviço abaixo dela [...], com a mensagem 'A etapa X está vazia:
    preencha ou apague'."
  - "A nova versão é uma cópia da última versão, em rascunho, com os ajustes de insumo dela. Cada orçamento tem no
    máximo um rascunho aberto. O rascunho pode ser apagado; a versão aprovada, não."
  - "Apagar o orçamento [...]: só o que nunca teve versão aprovada, com confirmação. Ele some da lista; se era o último
    número do ano, o próximo reaproveita o número. Com uma versão aprovada, o que se apaga é o rascunho."
  - §1: "apagar o rascunho e apagar o orçamento que nunca teve versão aprovada: quem tem a tela `orcamentos`, com
    confirmação".
- A divisão e as decisões do auditor sobre a prévia (15/12), em resumo fiel:
  - **C1.** Dois PRs. O 3b-1 (este): a migration do índice, nova versão e cópia, aprovar, apagar o rascunho, apagar o
    orçamento, `?versao=N`, D9 e D10. O 3b-2: a troca de mês, o D7 e o "não encontrado" visível (árvore, resumo e
    motor). O `approvalBlockers` já entra aqui com o "não encontrado", inerte até o 3b-2.
  - **C2.** O índice entra sem esperar a medida: `CREATE INDEX "budget_nodes_parentId_idx" ON
    "budget_nodes"("parentId")` (`@@index([parentId])`), por arquivo `.sql` com o passo 0 e a conferência, pelo SQL
    Editor, antes do merge. A Task 0 mede antes e depois, só para documentar.
  - **C3.** Apagar o orçamento nunca aprovado: quem tem a tela, com confirmação.
  - **C4** e **C6** são do 3b-2 (o nome e a unidade do mês novo; o ajuste de código ausente apagado e avisado) e já
    estão na spec. **C5:** a prova em produção usa um orçamento novo só para aprovar (fica na empresa de teste).
  - **C7.** A busca por (`kind`, tamanho do código, código): sim.
- Os ajustes do auditor para este plano (15/12), em resumo fiel:
  - **A1.** A cópia leva `sinapiTableId`, `bdi`, `tax`, `totalCost` e `totalPrice`; `status` DRAFT, `approvedById` e
    `approvedAt` nulos, `createdById` de quem criou, `version` 0. Um caso no `:db` compara **todas** as colunas de cada
    nó, menos `id`, `versionId`, `parentId` (comparado pelo mapa) e os carimbos, com a lista de colunas lida do
    `information_schema`. A árvore tem 3 níveis (etapa > subetapa > serviço), provando que o `INSERT` único com o
    `parentId` remapeado passa pela FK. O `organizationId` vai explícito no `INSERT` e no `WHERE`, e a cópia entra na
    lista de exceções do guia 03.
  - **A2.** O `findFirst` do orçamento pelo `tenantDb` antes do `pg_advisory_xact_lock`. A chave é
    `'budget_draft:' + budgetId`.
  - **A3.** Serviço = linha COMPOSITION, INPUT ou FREE (nunca GROUP); etapa vazia = GROUP sem nenhum descendente que não
    seja GROUP. Casos: a subetapa vazia dentro de uma etapa com serviço bloqueia; a etapa só com subetapas vazias
    bloqueia; a mensagem traz a primeira pela ordem da árvore e o total; a mutação de cada regra cai.
  - **A4.** `?versao=N` com número inexistente ou de outro orçamento: `notFound()`, nunca o padrão em silêncio. A
    consulta é por orçamento e número, pelo `tenantDb`. Na versão só de leitura, nenhum botão de gravação; a ação já
    recusa com `no_draft`, e o caso fica no `:db`.
  - **A5.** D9: um caso para o 0 exato ("0"), um para 0,0000050067 e um para 2,063 e 0,105 (iguais a hoje). A ordem
    da lista continua pelo valor.
  - **A7.** O membro: sem o botão Aprovar e com a ação dando `forbidden`; **com** "Apagar orçamento" e "Apagar
    rascunho"; o mesmo JWT local de sempre.
  - **A8.** Medidas com 5.000 linhas, tempo e idas ao banco: a cópia, aprovar e apagar (antes e depois do índice). O
    critério continua < 3 s.
  - (A6 é do 3b-2.)
- Regras do repositório: `tenantDb` em tudo (o SQL cru só nas exceções do guia 03, com o `organizationId` à mão); por
  id, `findFirst` + `updateMany`/`deleteMany`, nunca `findUnique`/`update`/`delete`/`upsert`; i18n com as mesmas chaves
  nos dois idiomas; o guia de cada fonte mexida no mesmo commit; o nome do ERP de referência não aparece em nada; o que
  apontar para `budget_versions` no futuro (a proposta do 7d, a obra do 7e) é `Restrict` ou `SetNull`, nunca `Cascade`.
- Migration: aplicada no LOCAL pelo `npm run db:migrate`; em produção, pelo responsável no SQL Editor, com os arquivos
  `.sql` da Task 0, ANTES do merge; nunca `migrate dev/deploy/reset` contra produção. Se o `migrate dev` acusar drift e
  pedir reset: **parar** e avisar; nunca resetar o banco local.
- Fluxo: cada task termina num commit local e vai ao auditor com o hash; a próxima só começa com o APROVADO. O PR nasce
  em rascunho; `gh pr ready` só com o APROVADO, o `validate` verde e o label `migration-aplicada`. Push, PR, navegador,
  dados de teste e cliques que gravam: com o OK do responsável pela caixa, avisando o auditor antes. Merge: do
  responsável. Fase que dá `False` na prova: parar e mandar a saída ao auditor.
- As validações completas, **com o servidor dev parado** (o `build` e o dev escrevem no `.next`):

  ```bash
  npm run typecheck && npm run lint && npm run build && npm run check:isolation && npm run check:node && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:orcamentos && npm run check:orcamentos:db
  ```

- A contagem das chaves (imprime: no pt, no en, só no pt, só no en; hoje `4606 4606 0 0`):

  ```bash
  node -e "const f=o=>Object.entries(o).flatMap(([k,v])=>v&&typeof v==='object'?f(v).map(x=>k+'.'+x):[k]);const p=new Set(f(require('./src/messages/pt.json'))),e=new Set(f(require('./src/messages/en.json')));console.log(p.size,e.size,[...p].filter(k=>!e.has(k)).length,[...e].filter(k=>!p.has(k)).length)"
  ```

- `pt.json` e `en.json` têm 3 `\r` soltos: editar só pelo `add-i18n-obj.js` do scratchpad (divide em `\n`, não
  reformata) ou em binário; nunca `JSON.stringify` no arquivo todo.

## Decisões deste plano

- **D1. Um rascunho por orçamento: a trava.** Toda escrita de versões (nova versão, aprovar, apagar o rascunho, apagar
  o orçamento) abre a transação com `lockBudget(tx, budgetId)`: primeiro o `findFirst` do orçamento pelo `tenantDb`
  (outra empresa, ou orçamento sumido: `not_found`, sem travar nada; A2), depois
  `pg_advisory_xact_lock(hashtext('budget_draft:' + budgetId))`. Dentro da trava, a nova versão confere que não há
  DRAFT (`has_draft`). A aprovação e a exclusão do orçamento também tomam a trava: sem ela, uma aprovação que ainda não
  terminou deixaria a exclusão ver só o rascunho e apagar, em cascata, a versão que acabou de ser aprovada. As gravações
  das linhas continuam no `inDraft` do 7c-2, sem a trava: o `version` da versão já as separa da aprovação (uma gravação
  depois da aprovação recebe `no_draft`; uma aprovação depois de uma gravação recebe `conflict`).
- **D2. A nova versão.** Só sem rascunho aberto; então a última versão é sempre uma aprovada. O número é o maior + 1:
  um rascunho apagado que era o maior libera o número dele (nunca foi aprovado, e nada aponta para ele). A cópia
  (`copyVersion`, exportada para a troca de mês do 3b-2), numa transação:
  - a versão nova com `sinapiTableId`, `bdi`, `tax`, `totalCost` e `totalPrice` da origem; `status` DRAFT, `version` 0,
    `approvedById` e `approvedAt` nulos, `createdById` de quem pediu (A1);
  - as linhas num `INSERT ... SELECT` só: os ids novos são gerados no JS (`randomUUID`, como os da importação do
    SINAPI) e entram com os antigos por `unnest(antigos, novos)`, duas vezes, uma para o id e outra para o `parentId`
    (o pai é uma linha da mesma versão). O `organizationId` vai à mão no `INSERT` e no `WHERE`, com a versão de origem.
    O número de linhas gravadas tem de ser o lido (senão, `BudgetWriteMismatch` e rollback). A FK do `parentId` é
    conferida no fim do comando, então a ordem das linhas no `SELECT` não importa;
  - os ajustes (`budget_input_prices`) por `createMany` do `tenantDb` (são poucos). Eles vão junto: o custo guardado de
    cada linha já conta com eles, e o invariante do D3 do 7c-3a (o custo guardado é o que adicionar a linha agora daria)
    só continua valendo com eles;
  - o dinheiro é copiado como está, sem recálculo: a mesma tabela e os mesmos ajustes dão os mesmos números.
- **D3. Aprovar.** OWNER/ADMIN (`hasRole(role, "ADMIN")` na action; `forbidden` para o membro), com confirmação. Na
  transação: a trava (D1); a versão do orçamento (`not_found`), em rascunho (`no_draft`) e no `version` que a tela leu
  (`conflict`); as linhas, pelos bloqueios (D4); e o `updateMany` em (id, orçamento, DRAFT, `version`), que grava
  APPROVED, `approvedById`, `approvedAt` e `version + 1` (`conflict` se não pegar a linha). Com bloqueio, a resposta é
  `{ ok: false, error: "blocked", blockers }`, e nada muda.
- **D4. Os bloqueios (`approvalBlockers`, puro; A3).** Sobre as linhas da versão, com o pai e a posição:
  - serviço = linha COMPOSITION, INPUT ou FREE; nenhum na versão: `noService`;
  - linha SINAPI (COMPOSITION ou INPUT) com `notFound`: conta em `notFound` (marcada pela troca de mês do 3b-2);
  - linha SINAPI sem `notFound`, com `noCost` ou sem custo unitário: conta em `noCost`;
  - item livre sem custo ou com custo ≤ 0: conta em `freeZero`;
  - etapa vazia = GROUP sem nenhum serviço em toda a subárvore (só grupos abaixo dele, ou nada). `empty` traz o total e
    o nome da primeira pela ordem da árvore (profundidade primeiro, pela posição, como a tela mostra); a mensagem é
    "A etapa \"X\" está vazia: preencha ou apague." Uma etapa só com subetapas vazias conta ela e as subetapas: a
    primeira é a etapa;
  - `isBlocked`: qualquer um dos cinco.

  A tela usa a mesma função sobre a árvore que já carrega, para mostrar os bloqueios antes do clique e desligar o
  botão; a action confere de novo na transação.
- **D5. Apagar o rascunho.** Quem tem a tela, com confirmação. Só existe quando o orçamento já tem uma versão aprovada
  (sem ela, a resposta é `only_version`, e a tela oferece "Apagar o orçamento"). Na transação: a trava, a versão do
  orçamento (`not_found`), em rascunho (`no_draft`), e o `deleteMany` em (id, orçamento, DRAFT, `version`)
  (`conflict` se não apagar). As linhas e os ajustes vão em cascata.
- **D6. Apagar o orçamento.** Quem tem a tela, com confirmação (C3). Na transação: a trava; nenhuma versão APPROVED
  (`approved`, e nada muda); o `deleteMany` do orçamento pelo id, com versões, linhas e ajustes em cascata. Some da
  lista. O número volta sozinho se era o maior do ano: a numeração é o maior + 1 (`takeYearlyNumber`), nunca uma
  contagem; um número do meio fica vago.
- **D7. O índice (C2).** `budget_nodes_parentId_fkey` é `ON DELETE CASCADE`, e nenhum índice começa por `parentId`.
  Cada linha apagada (de um rascunho, de um orçamento, de uma etapa) dispara a busca das filhas por `parentId`, uma
  varredura da tabela inteira. Apagar 5.000 linhas vira 5.000 varreduras, e o custo cresce com a tabela de todas as
  empresas. O índice `@@index([parentId])` resolve. A migration é só o `CREATE INDEX`; em produção, a tabela é
  pequena, e o `CREATE INDEX` comum (dentro do `BEGIN`/`COMMIT`) segura as escritas nela por um instante.
- **D8. Ver uma versão antiga.** `?versao=N` (`versionParam`: ausente é a versão de sempre; um inteiro de 1 a 9999 é
  aquela versão; qualquer outra coisa é inválida). A página procura N nas versões do orçamento, que já vêm pelo
  `tenantDb` com o orçamento da empresa; número inválido ou que não existe nele: `notFound()` (A4). A versão escolhida
  aparece só para leitura (sem os botões da montagem), com a lista de insumos (`?versao=N&insumos=1`) e o aviso "Você
  está vendo a versão N, só para leitura", com o link "Voltar à versão atual". Se N é o rascunho, é a montagem de
  sempre. A lista de versões ganha "Ver" em cada uma e, na aprovada, "Aprovada em <data> por <nome>" (o nome pelos
  membros da empresa, `memberNames`; a data no fuso de Brasília).
- **D9. A quantidade na lista de insumos (N3).** O `inputList` deixa de cortar em 4 casas: manda a quantidade com até
  12 algarismos significativos (`toSignificantDigits(12).toFixed()`, sem zeros à direita). A tela formata com
  `formatInputQuantity`: de 1 para cima (e o 0), até 4 casas, como hoje; abaixo de 1, 4 algarismos significativos.
  0,0000050067 vira "0,000005007", 2,063 e 0,105 ficam iguais, e 0 é "0". A ordem da lista continua pelo valor. Nota
  ao auditor: o A5 escreveu "0,000005" para 0,0000050067; com 4 algarismos significativos, o resultado é
  "0,000005007". O plano segue os 4 significativos da prévia aprovada; se o auditor quiser menos, o número muda no
  `formatInputQuantity` e no caso.
- **D10. A busca pelo código em ordem numérica (C7).** Nas duas `ORDER BY` do `searchSinapi` (a de dentro, que escolhe
  as 30, e a de fora), `i."kind", i."code"` vira `i."kind", length(i."code"), i."code"`. Os códigos do SINAPI são só
  dígitos: o tamanho e depois o texto dão a ordem numérica, e a ordem continua total. Sem índice novo: o `ORDER BY`
  ordena só os itens que casam, antes do `LIMIT 30`.

## Fora deste PR (vai no 3b-2)

"Atualizar para outro mês" (com e sem rascunho), a regra do ajuste de código ausente (C6), o nome e a unidade do mês
novo (C4), o "não encontrado" visível na árvore e no resumo, o `noCost = custo nulo && !notFound` no `recompute` e o
`repriceLines` pulando o `notFound` (A6). O `copyVersion` deste PR já é exportado para ele.

## Mapa dos arquivos

| Arquivo | Task | O quê |
|---|---|---|
| `scripts/measure-budget.ts` | 0, 2 | 9 orçamentos a mais (~50 mil linhas na tabela); apagar antes e depois do índice; aprovar, a cópia, apagar o rascunho e o orçamento |
| `prisma/schema.prisma` | 0 | `@@index([parentId])` no `BudgetNode` |
| `prisma/migrations/<carimbo>_orcamentos_node_parent_index/migration.sql` (novo) | 0 | o `CREATE INDEX` |
| `$S/7c3b1/producao/0-passo0.sql`, `1-migration.sql`, `2-conferencia.sql` (fora do repositório) | 0 | a migration de produção |
| `README.md` | 0 | §7 (o 3b-1, 10 PRs) e §8 (o bloco "Antes do merge") |
| `docs/guia/03-multi-tenancy.md` | 0, 2, 3 | o índice; a trava e a cópia; a ordem da busca |
| `src/lib/budget/rules.ts` | 1 | `approvalBlockers`, `isBlocked`, `versionParam`, `formatInputQuantity` |
| `src/lib/budget/inputs.ts` | 1 | a quantidade com 12 algarismos significativos |
| `scripts/check-orcamentos.ts` | 1 | os casos puros |
| `scripts/check-orcamentos-db.ts` | 1, 2, 3 | os casos de banco |
| `src/lib/budget/versions.ts` (novo) | 2 | `lockBudget`, `copyVersion`, `newVersion`, `approveVersion`, `deleteDraft`, `deleteBudget` |
| `src/app/actions/budget-versions.ts` (novo) | 2 | as quatro actions, com os papéis |
| `src/lib/queries/budget-tree.ts` | 2 | `position` e `notFound` no `TreeNode` |
| `src/lib/queries/budget-search.ts` | 3 | a ordem numérica do código |
| `src/lib/queries/budgets.ts` | 4 | `approvedAt` e `approvedById` no `BudgetVersionView` |
| `src/app/[locale]/app/orcamentos/[id]/page.tsx` | 4 | `?versao=N`, a lista de versões, os bloqueios |
| `src/components/orcamentos/budget-version-actions.tsx` (novo) | 4 | os botões das versões |
| `src/components/orcamentos/budget-tree.tsx` | 4 | os links com `?versao=N` |
| `src/components/orcamentos/budget-inputs-panel.tsx` | 4 | `formatInputQuantity` |
| `src/messages/pt.json`, `en.json`, `CLAUDE.md` | 4 | as chaves e a contagem |
| `docs/guia/04-modulos-e-permissoes.md` | 4 | quem aprova e quem apaga |
| `docs/guia/06-antes-de-commitar.md` | 0, 1, 2, 3 | as listas dos checks e a medida |
| `$S/7c3b1/seed-7c3b1.ts`, `$S/7c3b1/7c3b1_tela.py` (fora do repositório) | 5 | a semente e a prova na tela |

`$S` é a pasta de rascunho da sessão de execução, fora do repositório (a mesma dos planos anteriores).

---

### Antes das tasks: a branch e o commit do plano

A branch `feature/orcamentos-7c3b1` já existe, criada da `main` em `941f579` (o merge do #367). O plano e a spec
atualizada (§1, §3 "Versões" e §8; C3 e C6) entram num commit local só de docs ("[Orçamentos] - Adiciona o plano do
7c-3b-1 (versões, aprovar e apagar)"), com as validações completas antes, e vão ao auditor com o hash; os ajustes que
ele pedir entram em commits seguintes, e a Task 0 só começa com o APROVADO.

### Task 0: a medida de apagar e o índice de `parentId`

**Files:**
- Modify: `scripts/measure-budget.ts`
- Modify: `prisma/schema.prisma` (o modelo `BudgetNode`)
- Create: `prisma/migrations/<carimbo>_orcamentos_node_parent_index/migration.sql` (pelo `migrate dev`)
- Create (fora do repositório): `$S/7c3b1/producao/0-passo0.sql`, `1-migration.sql`, `2-conferencia.sql`
- Modify: `README.md` (§7 e §8), `docs/guia/03-multi-tenancy.md`, `docs/guia/06-antes-de-commitar.md`

**Interfaces:**
- Produces: `nodesFor(organizationId, versionId, tag = "", approvable = false)` e `EXTRA` no `measure-budget.ts`, que a
  Task 2 usa; o índice `budget_nodes_parentId_idx`.

- [ ] **Step 1: a medida de apagar com ~50 mil linhas na tabela**

  Em `scripts/measure-budget.ts`:

  O `nodeId` ganha uma marca, para os orçamentos a mais não repetirem ids:

  ```ts
  const nodeId = (s: string, tag = "") => `med-${stamp}-${tag}${s}`;
  ```

  O `nodesFor` ganha `tag` e `approvable` (sem as linhas "sem custo", para a Task 2 poder aprovar):

  ```ts
  /** 10 stages × 10 sub-stages and the services round-robin under the 100 sub-stages, BUDGET_MAX_NODES − ADDS nodes in
   *  all (the measured additions end at the cap). A mix like a real budget: compositions, inputs, free items and some
   *  lines "sem custo" (none when `approvable`: plan 7c-3b-1 approves them). Only the costs: the warm-up's recompute
   *  fills the money. `tag` keeps the ids of the other budgets apart. */
  function nodesFor(organizationId: string, versionId: string, tag = "", approvable = false): Prisma.BudgetNodeCreateManyInput[] {
  ```

  e, no corpo, cada `nodeId(x)` vira `nodeId(x, tag)`, e a linha do `noCost` vira:

  ```ts
      const noCost = !approvable && kind === "COMPOSITION" && i % 33 === 0;
  ```

  Perto do `ADDS`:

  ```ts
  /** The other budgets of 5,000 lines each (plan 7c-3b-1, Task 0): budget_nodes at ~50 thousand lines, so deleting
   *  one shows what the cascade on parentId costs as the table grows. */
  const EXTRA = 9;
  ```

  No `main`, o `const n = ...` sobe para antes do laço de 3 rodadas, e depois do laço (antes dos `console.log`):

  ```ts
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
  ```

  Import: `import { tenantDb } from "@/lib/tenant-db";` (o cliente da app, que o contador vê). O comentário do topo
  ganha, depois de "(plan 7c-3a)": "; and deleting a budget of 5,000 lines with budget_nodes at ~50 thousand (plan
  7c-3b-1)".

- [ ] **Step 2: rodar ANTES do índice**

  Run: `npm run measure:budget`
  Expected: as linhas de sempre, a contagem de `budget_nodes` e a linha nova "apagar um orçamento de 4.997 linhas (a
  cascata)" com 3 números; `sobra: 0 empresa(s) orc-medir-`. A limpeza do fim também apaga ~40 mil linhas sem o índice
  e pode levar alguns minutos: o tempo total da corrida vai junto. Guardar a saída em `$S/7c3b1/medida-antes.txt`. Os
  números vão ao auditor com o commit; eles **não** param a task (C2: o índice entra de qualquer jeito).

- [ ] **Step 3: o índice no schema e a migration local**

  Em `prisma/schema.prisma`, no `model BudgetNode`, depois de `@@index([versionId, kind, code])`:

  ```prisma
    /// The cascade of parentId looks up the children of every deleted line: without this, a full scan of the table for
    /// each line (plan 7c-3b-1, D7).
    @@index([parentId])
  ```

  Run: `npm run db:migrate -- --name orcamentos_node_parent_index`
  Expected: a migration nova aplicada no Postgres local e o client gerado. Se acusar drift e pedir reset: **parar** e
  avisar; nunca resetar.

  Conferir o arquivo gerado:

  ```bash
  M=$(ls -d prisma/migrations/*_orcamentos_node_parent_index)/migration.sql; cat "$M"
  ```

  Expected, exatamente (além das linhas de comentário que o Prisma escreve):

  ```sql
  -- CreateIndex
  CREATE INDEX "budget_nodes_parentId_idx" ON "budget_nodes"("parentId");
  ```

  Qualquer outra instrução: **parar** e avisar.

- [ ] **Step 4: rodar DEPOIS do índice**

  Run: `npm run measure:budget`
  Expected: a mesma saída, com "apagar um orçamento" bem mais rápido. Guardar em `$S/7c3b1/medida-depois.txt`. Se
  ainda passar de 3 s: **parar** e avisar o auditor.

- [ ] **Step 5: os arquivos de produção (fora do repositório)**

  `$S/7c3b1/producao/0-passo0.sql`:

  ```sql
  -- Orçamentos 7c-3b-1, passo 0. Num editor VAZIO do SQL Editor. Só lê.
  -- Resultado esperado, numa linha: 1 | 0
  -- Qualquer outro resultado: PARAR e avisar.
  SELECT
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'budget_nodes')
      AS tabela,
    (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'budget_nodes'
      AND indexname = 'budget_nodes_parentId_idx') AS indice;
  ```

  `$S/7c3b1/producao/1-migration.sql` é `BEGIN;`, o `migration.sql` do Step 3 sem mudança nenhuma, e `COMMIT;`:

  ```bash
  P="$S/7c3b1/producao"; mkdir -p "$P"
  M=$(ls -d prisma/migrations/*_orcamentos_node_parent_index)/migration.sql
  { echo "-- Orçamentos 7c-3b-1. Num editor VAZIO, o arquivo inteiro. Só CRIA um índice em budget_nodes(parentId)."
    echo "-- Não apaga nem muda dado nenhum."
    echo "BEGIN;"; cat "$M"; echo; echo "COMMIT;"; } > "$P/1-migration.sql"
  diff <(sed '1,3d;$d' "$P/1-migration.sql" | sed '$d') "$M" && echo "igual ao do repositório"
  ```

  `$S/7c3b1/producao/2-conferencia.sql`: a mesma consulta do passo 0, com o resultado esperado `1 | 1`.

  O `diff` tem de imprimir "igual ao do repositório". Na hora do merge, os três arquivos vão ao responsável pelo caminho
  completo do scratchpad (nunca colados no chat).

- [ ] **Step 6: README, guia 03 e guia 06**

  `README.md`, §7, no item "**Orçamentos (em prévia):**": "(entrega em 8 PRs, §8)" vira "(entrega em 10 PRs, §8)"; e,
  depois da frase do 7c-1 ("... a tabela SINAPI usada por um orçamento não se apaga."), a frase "No 7c-3b-1, as versões:
  a nova versão (cópia da última, com os ajustes), aprovar (OWNER/ADMIN, com os bloqueios), apagar o rascunho e o
  orçamento nunca aprovado, e o índice de `budget_nodes.parentId` para a exclusão em cascata."

  `README.md`, §8, um bloco novo logo depois do bloco do 7c-1 (antes de "### E-mail: caixa de entrada por IMAP"), com o
  carimbo real no lugar de `<carimbo>`:

  ```markdown
  **Antes do merge da branch `feature/orcamentos-7c3b1` (módulo Orçamentos, PR 7c-3b-1: versões, aprovar e apagar):**
  - Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 0` (a tabela `budget_nodes`
    existe e o índice ainda não). Outra coisa: parar.
  - O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
    `prisma/migrations/<carimbo>_orcamentos_node_parent_index/migration.sql` inteiro e `COMMIT;`. Ela só **cria** o
    índice `budget_nodes_parentId_idx`. Não mexe em dado.
  - Conferir com o `2-conferencia.sql`: `1 | 1`. Depois, o label `migration-aplicada` no PR.
  - **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
  - **Sem ela, não quebra, mas fica lento:** apagar um rascunho, um orçamento ou uma etapa grande varre a tabela
    `budget_nodes` inteira a cada linha apagada.
  ```

  `docs/guia/03-multi-tenancy.md`, no item "**O orçamento (Orçamentos 7c):**", depois de "... é `RESTRICT`: é ela que
  impede apagar a tabela em uso.", a frase: "A FK da linha para a linha mãe é `Cascade` e tem o índice
  `budget_nodes(parentId)` (7c-3b-1): sem ele, cada linha apagada varria a tabela inteira atrás das filhas."

  `docs/guia/06-antes-de-commitar.md`, no parágrafo do `measure:budget`, depois de "ajustar o preço do insumo que toda
  receita tem (...)", acrescentar: "e apagar um orçamento de 5.000 linhas com a tabela `budget_nodes` a ~50 mil linhas
  (9 orçamentos a mais, a cascata do `parentId`)".

- [ ] **Step 7: validar e commitar**

  Run (com `</dev/null` e o dev parado): as validações completas.
  Expected: tudo verde, com `check:orcamentos` 32 e `check:orcamentos:db` 47 (nada novo ainda).

  ```bash
  git add scripts/measure-budget.ts prisma/schema.prisma prisma/migrations/*_orcamentos_node_parent_index \
    README.md docs/guia/03-multi-tenancy.md docs/guia/06-antes-de-commitar.md
  git commit -F - <<'EOF'
  [Orçamentos] - Cria o índice de budget_nodes.parentId e mede apagar 5.000 linhas

  O que muda:
  - Migration: o índice budget_nodes(parentId). A FK da linha mãe é CASCADE, e sem
    índice cada linha apagada varria a tabela inteira atrás das filhas.
  - measure:budget: 9 orçamentos a mais (~50 mil linhas na tabela) e o tempo de
    apagar um orçamento de 5.000 linhas.
  - README §7 e §8 (o passo 0 e os arquivos .sql de produção), guias 03 e 06.

  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  EOF
  ```

  O hash, as duas medidas (antes e depois) e o `diff` dos arquivos de produção vão ao auditor.

### Task 1: as regras puras (bloqueios, `?versao=N` e a quantidade)

**Files:**
- Modify: `src/lib/budget/rules.ts`
- Modify: `src/lib/budget/inputs.ts`
- Modify: `scripts/check-orcamentos.ts`
- Modify: `scripts/check-orcamentos-db.ts` (as quantidades esperadas do caso "inputs: the list sums ...")
- Modify: `docs/guia/06-antes-de-commitar.md`

**Interfaces:**
- Produces (em `src/lib/budget/rules.ts`):
  - `type BlockerNode = { id: string; parentId: string | null; position: number; kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE"; name: string; unitCost: string | null; noCost: boolean; notFound: boolean }`
  - `type ApprovalBlockers = { noService: boolean; noCost: number; notFound: number; freeZero: number; empty: { count: number; first: string } | null }`
  - `approvalBlockers(nodes: readonly BlockerNode[]): ApprovalBlockers`
  - `isBlocked(b: ApprovalBlockers): boolean`
  - `versionParam(raw: string | string[] | undefined): number | null | "invalid"`
  - `formatInputQuantity(quantity: string, locale: string): string`

- [ ] **Step 1: os casos puros, que falham**

  Em `scripts/check-orcamentos.ts`, no import de `../src/lib/budget/rules`: `approvalBlockers`, `formatInputQuantity`,
  `isBlocked`, `versionParam` e o tipo `BlockerNode`. Três casos novos no fim da lista `cases`:

  ```ts
  {
    name: "budget approval: the blockers (no service, 'sem custo', 'não encontrado', free item at 0, the empty stage)",
    fn: () => {
      let id = 0;
      const node = (parentId: string | null, position: number, kind: BlockerNode["kind"], name: string, v: Partial<BlockerNode> = {}): BlockerNode => ({
        id: `n${++id}`,
        parentId,
        position,
        kind,
        name,
        unitCost: kind === "GROUP" ? null : "10.00",
        noCost: false,
        notFound: false,
        ...v,
      });
      const none = { noService: false, noCost: 0, notFound: 0, freeZero: 0, empty: null };
      // A stage > sub-stage > service: nothing blocks (the service three levels down counts for both groups).
      const e1 = node(null, 1, "GROUP", "Etapa 1");
      const s1 = node(e1.id, 1, "GROUP", "Subetapa 1.1");
      const ok = [e1, s1, node(s1.id, 1, "COMPOSITION", "Serviço")];
      assert.deepEqual(approvalBlockers(ok), none);
      assert.equal(isBlocked(approvalBlockers(ok)), false);
      // An empty sub-stage inside a stage that has a service blocks.
      const emptySub = node(e1.id, 2, "GROUP", "Subetapa vazia");
      assert.deepEqual(approvalBlockers([...ok, emptySub]), { ...none, empty: { count: 1, first: "Subetapa vazia" } });
      // A stage with only empty sub-stages: it and its sub-stages, the stage first (the tree's order).
      const e2 = node(null, 2, "GROUP", "Etapa 2");
      const subs = [node(e2.id, 1, "GROUP", "Sub 2.1"), node(e2.id, 2, "GROUP", "Sub 2.2")];
      assert.deepEqual(approvalBlockers([...ok, e2, ...subs]), { ...none, empty: { count: 3, first: "Etapa 2" } });
      // The first by the tree's order, never by the array's: given in reverse, position 1 still comes first.
      const late = node(null, 4, "GROUP", "Etapa 4");
      const early = node(null, 3, "GROUP", "Etapa 3");
      assert.deepEqual(approvalBlockers([...ok, late, early]).empty, { count: 2, first: "Etapa 3" });
      // No service at all: nothing, or only groups.
      assert.deepEqual(approvalBlockers([]), { ...none, noService: true });
      assert.deepEqual(approvalBlockers([node(null, 1, "GROUP", "Só etapa")]), {
        ...none,
        noService: true,
        empty: { count: 1, first: "Só etapa" },
      });
      // "Sem custo": the flag, or a SINAPI line without a unit cost.
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "COMPOSITION", "C", { noCost: true, unitCost: null })]).noCost, 1);
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "INPUT", "I", { unitCost: null })]).noCost, 1);
      // "Não encontrado" (7c-3b-2): its own count, never "sem custo" too.
      const lost = approvalBlockers([...ok, node(s1.id, 2, "COMPOSITION", "N", { notFound: true, unitCost: null })]);
      assert.deepEqual([lost.notFound, lost.noCost], [1, 0]);
      // The free item: at 0 it blocks; at 0,01 it does not.
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "FREE", "Taxa", { unitCost: "0.00" })]).freeZero, 1);
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "FREE", "Taxa", { unitCost: "0.01" })]).freeZero, 0);
      // Each blocker alone blocks.
      for (const b of [
        { ...none, noService: true },
        { ...none, noCost: 1 },
        { ...none, notFound: 1 },
        { ...none, freeZero: 1 },
        { ...none, empty: { count: 1, first: "X" } },
      ]) {
        assert.equal(isBlocked(b), true, JSON.stringify(b));
      }
    },
  },
  {
    name: "budget page: ?versao=N (absent, 1 to 9999, anything else invalid)",
    fn: () => {
      assert.equal(versionParam(undefined), null);
      assert.equal(versionParam("1"), 1);
      assert.equal(versionParam("12"), 12);
      assert.equal(versionParam("9999"), 9999);
      assert.equal(versionParam(["3", "4"]), 3);
      for (const bad of ["", "0", "01", "10000", "-1", "1.5", "1e2", " 2", "abc"]) assert.equal(versionParam(bad), "invalid", bad);
      assert.equal(versionParam([]), "invalid");
    },
  },
  {
    name: "budget input quantity on screen: 4 places from 1 up and 0; 4 significant digits under 1 (N3)",
    fn: () => {
      assert.equal(formatInputQuantity("0", "pt-BR"), "0");
      assert.equal(formatInputQuantity("0.0000050067", "pt-BR"), "0,000005007");
      assert.equal(formatInputQuantity("0.0000050067", "en"), "0.000005007");
      assert.equal(formatInputQuantity("2.063", "pt-BR"), "2,063");
      assert.equal(formatInputQuantity("0.105", "pt-BR"), "0,105");
      assert.equal(formatInputQuantity("8.74691355", "pt-BR"), "8,7469");
      assert.equal(formatInputQuantity("1922", "pt-BR"), "1.922");
    },
  },
  ```

  E o caso existente "budget input list: the exploded recipes ..." passa a esperar as quantidades sem o corte (D9):

  ```ts
          ["w", "2", null, null, false, null],
          ["y", "6", "20.00", "20.00", false, "120.00"],
          ["x", "8.74691355", "10.00", "12.00", true, "104.96"], // 8,74691355 × 12 = 104,9629626
          ["t", "2", "10.00", "10.00", false, "20.00"], // ties with u: by code
          ["u", "4", "5.00", "5.00", false, "20.00"],
          ["v", "0", "1.00", "2.00", true, "0.00"], // adjusted, no line uses it: shown
  ```

- [ ] **Step 2: rodar e ver falhar**

  Run: `npm run check:orcamentos`
  Expected: FAIL na compilação (os quatro nomes ainda não existem em `rules.ts`).

- [ ] **Step 3: as regras em `src/lib/budget/rules.ts`**

  No fim do arquivo:

  ```ts
  /** A node as the approval reads it (plan 7c-3b-1, D4): its place in the tree and what blocks. Money as text. */
  export type BlockerNode = {
    id: string;
    parentId: string | null;
    position: number;
    kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
    name: string;
    unitCost: string | null;
    noCost: boolean;
    notFound: boolean;
  };

  /** What stops a draft from being approved (spec §3, "Versões"). */
  export type ApprovalBlockers = {
    /** No service (a composition, an input or a free item) in the whole version. */
    noService: boolean;
    /** SINAPI lines without a unit cost ("sem custo"). */
    noCost: number;
    /** SINAPI lines not found in the version's table (marked by the month change, 7c-3b-2). */
    notFound: number;
    /** Free items whose cost is not above 0. */
    freeZero: number;
    /** Groups with no service anywhere below them; the first in the tree's order (depth first, by position). */
    empty: { count: number; first: string } | null;
  };

  /**
   * The approval's blockers (plan 7c-3b-1, D4; the auditor's A3): a service is a COMPOSITION, INPUT or FREE line, never a
   * GROUP; an empty stage is a GROUP without any service in its whole subtree. Pure: the page runs it over the tree it
   * already loads, and approveVersion runs it again inside the transaction.
   */
  export function approvalBlockers(nodes: readonly BlockerNode[]): ApprovalBlockers {
    const children = new Map<string | null, BlockerNode[]>();
    for (const n of nodes) {
      const list = children.get(n.parentId);
      if (list) list.push(n);
      else children.set(n.parentId, [n]);
    }
    for (const list of children.values()) list.sort((a, b) => a.position - b.position);
    let services = 0;
    let noCost = 0;
    let notFound = 0;
    let freeZero = 0;
    const below = new Map<string, number>();
    const count = (parentId: string | null): number => {
      let total = 0;
      for (const n of children.get(parentId) ?? []) {
        if (n.kind === "GROUP") {
          const inside = count(n.id);
          below.set(n.id, inside);
          total += inside;
          continue;
        }
        total += 1;
        services += 1;
        if (n.kind === "FREE") {
          if (n.unitCost === null || Number(n.unitCost) <= 0) freeZero += 1;
        } else if (n.notFound) notFound += 1;
        else if (n.noCost || n.unitCost === null) noCost += 1;
      }
      return total;
    };
    count(null);
    let emptyCount = 0;
    let first: string | null = null;
    const walk = (parentId: string | null) => {
      for (const n of children.get(parentId) ?? []) {
        if (n.kind !== "GROUP") continue;
        if (below.get(n.id) === 0) {
          emptyCount += 1;
          first ??= n.name;
        }
        walk(n.id);
      }
    };
    walk(null);
    return {
      noService: services === 0,
      noCost,
      notFound,
      freeZero,
      empty: first === null ? null : { count: emptyCount, first },
    };
  }

  /** Any blocker stops the approval. */
  export function isBlocked(b: ApprovalBlockers): boolean {
    return b.noService || b.noCost > 0 || b.notFound > 0 || b.freeZero > 0 || b.empty !== null;
  }

  /** ?versao=N on the budget page (plan 7c-3b-1, D8): absent is null (the usual version); a whole number from 1 to 9999
   *  is that version; anything else is "invalid", and the page answers notFound, never the usual version in silence
   *  (the auditor's A4). */
  export function versionParam(raw: string | string[] | undefined): number | null | "invalid" {
    if (raw === undefined) return null;
    const s = Array.isArray(raw) ? raw[0] : raw;
    if (s === undefined || !/^[1-9]\d{0,3}$/.test(s)) return "invalid";
    return Number(s);
  }

  /** An input's total quantity on screen (plan 7c-3b-1, D9; the auditor's N3): up to 4 places from 1 up (and 0), 4
   *  significant digits under 1, so the tiny quantity of an equipment (a coefficient of 0,000005) never shows "0". */
  export function formatInputQuantity(quantity: string, locale: string): string {
    const n = Number(quantity);
    const small = n !== 0 && Math.abs(n) < 1;
    return n.toLocaleString(locale, small ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 4 });
  }
  ```

- [ ] **Step 4: a quantidade sem corte em `src/lib/budget/inputs.ts`**

  No tipo `InputRow`, o comentário da `quantity` vira:

  ```ts
    /** Σ line quantity × exploded quantity, plus the input lines; up to 12 significant digits, without trailing zeros
     *  (the screen rounds it: formatInputQuantity, plan 7c-3b-1, D9). */
    quantity: string;
  ```

  E no `return` do `inputList`:

  ```ts
        quantity: r.qty.toSignificantDigits(12).toFixed(),
  ```

- [ ] **Step 5: as quantidades esperadas no `:db`**

  Em `scripts/check-orcamentos-db.ts`, no caso "inputs: the list sums the exploded recipes and the direct inputs; ...":
  - `["2.0000", null, null, "INSUMO SO DA RECEITA 1999", "M"]` vira `["2", null, null, "INSUMO SO DA RECEITA 1999", "M"]`;
  - `["5.2000", SP("1005")!.toFixed(2), false]` vira `["5.2", SP("1005")!.toFixed(2), false]`;
  - `assert.equal(row("1001").quantity, "0.1091", ...)` vira `assert.equal(row("1001").quantity, "0.10912345", ...)`;
  - `["3.0000", SP("1003")!.toFixed(2), SP("1003")!.toFixed(2)]` vira `["3", SP("1003")!.toFixed(2), SP("1003")!.toFixed(2)]`;
  - `["0.0000", SP("1006")!.toFixed(2), "9.00", true, "0.00"]` vira `["0", SP("1006")!.toFixed(2), "9.00", true, "0.00"]`.

- [ ] **Step 6: rodar e ver passar**

  Run: `npm run check:orcamentos && npm run check:orcamentos:db`
  Expected: `35 checks passed` e `47 checks passed`.

- [ ] **Step 7: as mutações (cada uma derruba o caso dela; desfazer depois de cada)**

  | Mutação em `rules.ts` | Caso que cai |
  |---|---|
  | no `count`, um GROUP soma 1 (`total += 1` também para o grupo) | a subetapa vazia (não acha vazia) |
  | a etapa vazia pelos filhos diretos (`below.set(n.id, (children.get(n.id) ?? []).filter((c) => c.kind !== "GROUP").length)`) | o primeiro (a etapa com só subetapa tem serviço abaixo) |
  | sem o `sort` por posição | a primeira pela ordem da árvore ("Etapa 3") |
  | `Number(n.unitCost) < 0` no lugar de `<= 0` | o item livre a 0 |
  | o `notFound` testado depois do `noCost` (o `else if` invertido) | o "não encontrado" (vira "sem custo" também) |
  | `isBlocked` sem o `b.notFound > 0` | cada bloqueio sozinho |
  | `versionParam` com `/^\d{1,4}$/` | o `?versao` ("0" e "01" passam) |
  | `formatInputQuantity` sempre com `maximumFractionDigits: 4` | a quantidade ("0,000005007" vira "0") |
  | `inputs.ts` com `toFixed(4)` | a lista (pura e `:db`) |

- [ ] **Step 8: guia 06 e commit**

  Guia 06, na lista do `check:orcamentos`, no item "o orçamento: ...", depois de "a lista de insumos na tela (as 200
  primeiras e todo ajustado, ou todas a pedido)": ", a quantidade da lista na tela (até 4 casas, ou 4 algarismos
  significativos abaixo de 1), os bloqueios da aprovação (nenhum serviço, sem custo, não encontrado, item livre a 0 e a
  etapa vazia, com a primeira pela ordem da árvore) e o `?versao=N`". E "as do orçamento estão nos planos do 7c-1, do
  7c-2 e do 7c-3a" vira "... do 7c-2, do 7c-3a e do 7c-3b-1".

  Validações completas; commit "[Orçamentos] - Adiciona as regras da aprovação, do ?versao e da quantidade da lista",
  com o corpo no formato do repositório e a linha de co-autoria. O hash e a tabela das mutações vão ao auditor.

### Task 2: as versões — nova, aprovar, apagar o rascunho e o orçamento

**Files:**
- Create: `src/lib/budget/versions.ts`
- Create: `src/app/actions/budget-versions.ts`
- Modify: `src/lib/queries/budget-tree.ts`
- Modify: `scripts/check-orcamentos-db.ts`
- Modify: `scripts/measure-budget.ts`
- Modify: `docs/guia/03-multi-tenancy.md`, `docs/guia/06-antes-de-commitar.md`

**Interfaces:**
- Consumes: `approvalBlockers`, `isBlocked`, `ApprovalBlockers`, `BlockerNode` (Task 1); `NODE_TX`,
  `BudgetWriteMismatch` (`src/lib/budget/nodes.ts`, 7c-2); `nodesFor`, `EXTRA` (Task 0).
- Produces (em `src/lib/budget/versions.ts`):
  - `copyVersion(tx: VersionTx, organizationId: string, userId: string, from: SourceVersion, number: number): Promise<string>`
  - `newVersion(organizationId: string, userId: string, budgetId: string): Promise<{ ok: true; versionId: string; number: number } | { ok: false; error: "not_found" | "has_draft" }>`
  - `approveVersion(organizationId: string, userId: string, budgetId: string, versionId: string, expectedVersion: number): Promise<ApproveResult>`
  - `deleteDraft(organizationId: string, budgetId: string, versionId: string, expectedVersion: number): Promise<{ ok: true } | { ok: false; error: "not_found" | "no_draft" | "conflict" | "only_version" }>`
  - `deleteBudget(organizationId: string, budgetId: string): Promise<{ ok: true } | { ok: false; error: "not_found" | "approved" }>`
- Produces (em `src/app/actions/budget-versions.ts`): `newVersionAction(budgetId)`, `approveVersionAction(budgetId,
  versionId, expectedVersion)`, `deleteDraftAction(budgetId, versionId, expectedVersion)`, `deleteBudgetAction(budgetId)`,
  todas `Promise<VersionActionResult>`.
- Produces (em `src/lib/queries/budget-tree.ts`): `TreeNode` com `position: number` e `notFound: boolean`.

- [ ] **Step 1: os casos de banco, que falham**

  Em `scripts/check-orcamentos-db.ts`:
  - o import do Prisma vira `import { PrismaClient, type Prisma } from "@prisma/client";`;
  - import: `import { approveVersion, deleteBudget, deleteDraft, newVersion } from "@/lib/budget/versions";`;
  - dois ajudantes, depois do `assertPhoto`:

  ```ts
  /** Holds the budget's lock (plan 7c-3b-1, D1) in a transaction of this script's own client: runs `inside` under it
   *  and commits only on `release()`. The code under test must wait for it. */
  async function holdingBudgetLock(budgetId: string, inside: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    const taken = deferred();
    const release = deferred();
    const done = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`budget_draft:${budgetId}`}))`;
        await inside(tx);
        taken.resolve();
        await release.promise;
      },
      { timeout: 20_000 },
    );
    await taken.promise;
    return { release: release.resolve, done };
  }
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
  /** A draft on table A with a stage, a sub-stage and one priced composition (2001): nothing blocks its approval. */
  async function approvableDraft(org = ctx.orgA) {
    const d = await draftOn(tables.a, org);
    let v = 0;
    const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
      assert.ok(r.ok, JSON.stringify(r));
      v = r.version;
    };
    ok(await addGroup(org, d.versionId, v, g(null, "Etapa")));
    const e = (await nodesOf(d.versionId, org)).get("Etapa")!.id;
    ok(await addGroup(org, d.versionId, v, g(e, "Subetapa")));
    const s = (await nodesOf(d.versionId, org)).get("Subetapa")!.id;
    ok(await addService(org, d.versionId, v, svc(s, "COMPOSITION", "2001", 1)));
    return { ...d, version: v, stage: e, sub: s };
  }
  ```

  e nove casos no fim da lista, antes do `main`:

  ```ts
  check("versions: a new version copies the version's fields, every column of every node (the parent by the map) and the adjusted prices (A1)", async () => {
    const { budgetId, versionId, version, sub } = await approvableDraft();
    let v = version;
    const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
      assert.ok(r.ok, JSON.stringify(r));
      v = r.version;
    };
    ok(await addService(ctx.orgA, versionId, v, svc(sub, "COMPOSITION", "2003", 2)));
    ok(await addService(ctx.orgA, versionId, v, svc(sub, "INPUT", "1003", 3)));
    ok(await addFreeItem(ctx.orgA, versionId, v, free(sub, "Projeto", 100, 1)));
    ok(await setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1001", 7.5)));
    // A true in each flag, so a column the copy forgets (and leaves at its default) shows: marked by hand, because the
    // copy reads what is stored, never the table.
    await prisma.budgetNode.updateMany({ where: { versionId, organizationId: ctx.orgA, code: "1003" }, data: { notFound: true } });
    await prisma.budgetNode.updateMany({ where: { versionId, organizationId: ctx.orgA, code: "2003" }, data: { noCost: true } });
    await prisma.budgetVersion.updateMany({
      where: { id: versionId, organizationId: ctx.orgA },
      data: { status: "APPROVED", approvedById: "check-owner", approvedAt: new Date() },
    });
    const made = await newVersion(ctx.orgA, "check-other", budgetId);
    assert.ok(made.ok, JSON.stringify(made));
    assert.equal(made.number, 2);
    const one = (id: string) => prisma.budgetVersion.findFirstOrThrow({ where: { id, organizationId: ctx.orgA } });
    const [src, dst] = [await one(versionId), await one(made.versionId)];
    for (const f of ["sinapiTableId", "bdi", "tax", "totalCost", "totalPrice", "budgetId", "organizationId"] as const) {
      assert.equal(String(dst[f]), String(src[f]), `version.${f}`);
    }
    assert.deepEqual([dst.status, dst.version, dst.approvedById, dst.approvedAt, dst.createdById], ["DRAFT", 0, null, null, "check-other"]);
    const columns = (
      await prisma.$queryRaw<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'budget_nodes'`
    ).map((c) => c.column_name);
    const compared = columns.filter((c) => !["id", "versionId", "parentId", "createdAt", "updatedAt"].includes(c));
    assert.ok(compared.includes("notFound") && compared.includes("unitPrice") && compared.includes("organizationId"), "read from the database");
    type Row = Record<string, unknown> & { id: string; parentId: string | null; position: number };
    const rows = async (id: string) =>
      (await prisma.budgetNode.findMany({ where: { versionId: id, organizationId: ctx.orgA } })) as unknown as Row[];
    // The same tree: a node's key is its parent's key and its position.
    const keyed = (list: Row[]) => {
      const byId = new Map(list.map((r) => [r.id, r]));
      const key = (r: Row): string => (r.parentId ? `${key(byId.get(r.parentId)!)}/` : "") + r.position;
      return new Map(list.map((r) => [key(r), r]));
    };
    const [a, b] = [keyed(await rows(versionId)), keyed(await rows(made.versionId))];
    assert.equal(b.size, a.size);
    assert.equal(a.size, 6, "3 levels: the stage, the sub-stage and four lines");
    const shown = (x: unknown) => (x === null || typeof x !== "object" ? x : String(x));
    for (const [k, r] of a) {
      const c = b.get(k);
      assert.ok(c, `node ${k} copied`);
      for (const col of compared) assert.equal(shown(c[col]), shown(r[col]), `${k}.${col}`);
      assert.notEqual(c.id, r.id, `${k}: a new id`);
      if (r.parentId === null) assert.equal(c.parentId, null, `${k}: a root stays a root`);
      else assert.equal(c.parentId, b.get(k.slice(0, k.lastIndexOf("/")))!.id, `${k}: the parent remapped`);
    }
    const prices = async (id: string) =>
      (await prisma.budgetInputPrice.findMany({ where: { versionId: id, organizationId: ctx.orgA }, orderBy: { code: "asc" } })).map(
        (p) => [p.code, p.price.toFixed(2)],
      );
    assert.deepEqual(await prices(made.versionId), [["1001", "7.50"]], "the adjustment goes along (the 7c-3a's N1)");
    assert.deepEqual(await prices(versionId), [["1001", "7.50"]], "and stays in the source");
    assert.equal((await rows(versionId)).length, 6, "the source is untouched");
  });

  check("versions: a new version only without a draft (has_draft); another company's budget is not_found", async () => {
    const { budgetId } = await draftOn(tables.a);
    assert.deepEqual(await newVersion(ctx.orgA, "check-owner", budgetId), { ok: false, error: "has_draft" });
    assert.deepEqual(await newVersion(ctx.orgB, "check-owner", budgetId), { ok: false, error: "not_found" });
    assert.equal(await prisma.budgetVersion.count({ where: { budgetId, organizationId: ctx.orgA } }), 1);
  });

  check("versions: a new version waits for the budget's lock and then sees the other draft: never two drafts (D1)", async () => {
    const { budgetId, versionId } = await draftOn(tables.a);
    await prisma.budgetVersion.updateMany({ where: { id: versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
    // Number 9, not 2: without the lock, the new version must not block on the (budgetId, number) index either.
    const held = await holdingBudgetLock(budgetId, (tx) =>
      tx.budgetVersion.create({
        data: { organizationId: ctx.orgA, budgetId, number: 9, sinapiTableId: tables.a, bdi: "25", tax: "8.65" },
      }),
    );
    const second = newVersion(ctx.orgA, "check-owner", budgetId);
    assert.equal(await stillPending(second), true, "the new version waits for the lock");
    held.release();
    await held.done;
    assert.deepEqual(await second, { ok: false, error: "has_draft" });
    assert.equal(await prisma.budgetVersion.count({ where: { budgetId, organizationId: ctx.orgA, status: "DRAFT" } }), 1);
  });

  check("approve: each blocker alone refuses and changes nothing; conflict; then APPROVED with who and when, and no write after (no_draft)", async () => {
    const d = await approvableDraft();
    let v = d.version;
    const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
      assert.ok(r.ok, JSON.stringify(r));
      v = r.version;
    };
    const none = { noService: false, noCost: 0, notFound: 0, freeZero: 0, empty: null };
    const refused = async (blockers: object) => {
      assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v), { ok: false, error: "blocked", blockers });
      const row = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
      assert.deepEqual([row.status, row.version, row.approvedAt], ["DRAFT", v, null], "nothing changed");
    };
    const idOf = async (name: string) => (await nodesOf(d.versionId)).get(name)!.id;
    // The empty stage.
    ok(await addGroup(ctx.orgA, d.versionId, v, g(null, "Vazia")));
    await refused({ ...none, empty: { count: 1, first: "Vazia" } });
    ok(await deleteNode(ctx.orgA, d.versionId, v, await idOf("Vazia")));
    // "Sem custo": 2004 is published at 0 in the fixture.
    ok(await addService(ctx.orgA, d.versionId, v, svc(d.sub, "COMPOSITION", "2004", 1)));
    await refused({ ...none, noCost: 1 });
    ok(await deleteNode(ctx.orgA, d.versionId, v, (await prisma.budgetNode.findFirstOrThrow({ where: { versionId: d.versionId, organizationId: ctx.orgA, code: "2004" } })).id));
    // The free item at 0.
    ok(await addFreeItem(ctx.orgA, d.versionId, v, free(d.sub, "Taxa", 0, 1)));
    await refused({ ...none, freeZero: 1 });
    ok(await deleteNode(ctx.orgA, d.versionId, v, await idOf("Taxa")));
    // "Não encontrado" (the 3b-2 marks it; here by hand, and back).
    const line = { versionId: d.versionId, organizationId: ctx.orgA, code: "2001" };
    const before = await prisma.budgetNode.findFirstOrThrow({ where: line });
    await prisma.budgetNode.updateMany({ where: line, data: { notFound: true, unitCost: null } });
    await refused({ ...none, notFound: 1 });
    await prisma.budgetNode.updateMany({ where: line, data: { notFound: false, unitCost: before.unitCost } });
    // A stale version, and another company.
    assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v - 1), { ok: false, error: "conflict" });
    assert.deepEqual(await approveVersion(ctx.orgB, "check-owner", d.budgetId, d.versionId, v), { ok: false, error: "not_found" });
    // Approved: who, when, version + 1.
    assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v), { ok: true });
    const row = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
    assert.deepEqual([row.status, row.version, row.approvedById], ["APPROVED", v + 1, "check-owner"]);
    assert.ok(row.approvedAt);
    // Immutable.
    assert.deepEqual(await addGroup(ctx.orgA, d.versionId, v + 1, g(null, "Depois")), { ok: false, error: "no_draft" });
    assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v + 1), { ok: false, error: "no_draft" });
    // No service at all: only a stage.
    const e = await draftOn(tables.a);
    assert.ok((await addGroup(ctx.orgA, e.versionId, 0, g(null, "Só etapa"))).ok);
    assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", e.budgetId, e.versionId, 1), {
      ok: false,
      error: "blocked",
      blockers: { ...none, noService: true, empty: { count: 1, first: "Só etapa" } },
    });
  });

  check("approve and delete never cross (D1): each waits for the other's lock; the approved budget always stays", async () => {
    // A deletion holds the lock: the approval waits, then finds nothing.
    const a = await approvableDraft();
    const held = await holdingBudgetLock(a.budgetId, (tx) => tx.budget.deleteMany({ where: { id: a.budgetId, organizationId: ctx.orgA } }));
    const approving = approveVersion(ctx.orgA, "check-owner", a.budgetId, a.versionId, a.version);
    assert.equal(await stillPending(approving), true, "the approval waits for the lock");
    held.release();
    await held.done;
    assert.deepEqual(await approving, { ok: false, error: "not_found" });
    // An approval holds the lock: the deletion waits, then sees it approved and deletes nothing.
    const b = await approvableDraft();
    const held2 = await holdingBudgetLock(b.budgetId, (tx) =>
      tx.budgetVersion.updateMany({ where: { id: b.versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } }),
    );
    const deleting = deleteBudget(ctx.orgA, b.budgetId);
    assert.equal(await stillPending(deleting), true, "the deletion waits for the lock");
    held2.release();
    await held2.done;
    assert.deepEqual(await deleting, { ok: false, error: "approved" });
    assert.ok(await prisma.budget.findFirst({ where: { id: b.budgetId, organizationId: ctx.orgA } }), "the approved budget stays");
    assert.equal(await prisma.budgetNode.count({ where: { versionId: b.versionId, organizationId: ctx.orgA } }), 3);
  });

  check("versions: another company never waits for (nor holds) this budget's lock: each write answers not_found at once (A2)", async () => {
    // The auditor's ajuste 1: with the budget's lock held, the four writes from company B with A's budgetId answer
    // not_found without waiting. Without the findFirst before the lock, they would wait for A's lock (and, with it free,
    // hold it), and this case falls.
    const d = await approvableDraft();
    const held = await holdingBudgetLock(d.budgetId, async () => undefined);
    try {
      const calls = [
        newVersion(ctx.orgB, "check-owner", d.budgetId),
        approveVersion(ctx.orgB, "check-owner", d.budgetId, d.versionId, d.version),
        deleteDraft(ctx.orgB, d.budgetId, d.versionId, d.version),
        deleteBudget(ctx.orgB, d.budgetId),
      ];
      for (const [i, call] of calls.entries()) assert.equal(await stillPending(call), false, `write ${i} did not wait`);
      for (const call of calls) assert.deepEqual(await call, { ok: false, error: "not_found" });
    } finally {
      held.release();
      await held.done;
    }
    const row = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
    assert.deepEqual([row.status, row.version], ["DRAFT", d.version], "company A's draft untouched");
  });

  check("delete the draft: only with an approved version (only_version), on its version (conflict), never the approved one (no_draft)", async () => {
    const d = await approvableDraft();
    assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, d.versionId, d.version), { ok: false, error: "only_version" });
    assert.ok((await setInputPrice(ctx.orgA, "check-owner", d.versionId, d.version, adj("1001", 5))).ok);
    assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, d.version + 1), { ok: true });
    const made = await newVersion(ctx.orgA, "check-owner", d.budgetId);
    assert.ok(made.ok);
    assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, d.versionId, d.version + 2), { ok: false, error: "no_draft" });
    assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, made.versionId, 1), { ok: false, error: "conflict" });
    assert.deepEqual(await deleteDraft(ctx.orgB, d.budgetId, made.versionId, 0), { ok: false, error: "not_found" });
    assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, made.versionId, 0), { ok: true });
    const where = (versionId: string) => ({ versionId, organizationId: ctx.orgA });
    assert.equal(await prisma.budgetVersion.count({ where: { id: made.versionId, organizationId: ctx.orgA } }), 0);
    assert.equal(await prisma.budgetNode.count({ where: where(made.versionId) }), 0, "its lines go");
    assert.equal(await prisma.budgetInputPrice.count({ where: where(made.versionId) }), 0, "and its adjustments");
    assert.equal(await prisma.budgetNode.count({ where: where(d.versionId) }), 3, "the approved version stays whole");
    assert.equal(await prisma.budgetInputPrice.count({ where: where(d.versionId) }), 1);
    const again = await newVersion(ctx.orgA, "check-owner", d.budgetId);
    assert.ok(again.ok);
    assert.equal(again.number, 2, "the deleted draft's number comes back");
  });

  check("delete a budget never approved: it leaves with its versions, lines and adjustments; approved is refused; the last number comes back, a middle one does not", async () => {
    const Y = new Date("2031-03-10T15:00:00Z");
    const make = async () => {
      const r = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), Y);
      assert.ok(r.ok);
      return r;
    };
    const [first, middle, last] = [await make(), await make(), await make()];
    assert.deepEqual([first.code, middle.code, last.code], ["0001/31", "0002/31", "0003/31"]);
    const lastVersion = (await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId: last.id, organizationId: ctx.orgA } })).id;
    assert.ok((await addGroup(ctx.orgA, lastVersion, 0, g(null, "Etapa"))).ok);
    assert.ok((await setInputPrice(ctx.orgA, "check-owner", lastVersion, 1, adj("1001", 5))).ok);
    assert.deepEqual(await deleteBudget(ctx.orgB, last.id), { ok: false, error: "not_found" });
    assert.deepEqual(await deleteBudget(ctx.orgA, last.id), { ok: true });
    assert.equal(await prisma.budget.count({ where: { id: last.id, organizationId: ctx.orgA } }), 0);
    assert.equal(await prisma.budgetVersion.count({ where: { id: lastVersion, organizationId: ctx.orgA } }), 0);
    assert.equal(await prisma.budgetNode.count({ where: { versionId: lastVersion, organizationId: ctx.orgA } }), 0);
    assert.equal(await prisma.budgetInputPrice.count({ where: { versionId: lastVersion, organizationId: ctx.orgA } }), 0);
    assert.ok(!(await listBudgets(ctx.orgA, false)).some((b) => b.id === last.id), "out of the list");
    assert.equal((await make()).code, "0003/31", "the last number of the year comes back");
    assert.deepEqual(await deleteBudget(ctx.orgA, middle.id), { ok: true });
    assert.equal((await make()).code, "0004/31", "a middle one stays vacant");
    const firstVersion = (await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId: first.id, organizationId: ctx.orgA } })).id;
    await prisma.budgetVersion.updateMany({ where: { id: firstVersion, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
    assert.deepEqual(await deleteBudget(ctx.orgA, first.id), { ok: false, error: "approved" });
    assert.equal(await prisma.budget.count({ where: { id: first.id, organizationId: ctx.orgA } }), 1);
  });

  check("an approved version reads as a tree (with position and notFound) and refuses every write (no_draft, A4)", async () => {
    const d = await approvableDraft();
    assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, d.version), { ok: true });
    const tree = await getBudgetTree(ctx.orgA, d.versionId);
    assert.equal(tree?.status, "APPROVED");
    assert.deepEqual(
      tree?.nodes.map((n) => [n.name, n.position, n.notFound]),
      [
        ["Etapa", 1, false],
        ["Subetapa", 1, false],
        ["COMPOSICAO SINTETICA 2001", 1, false],
      ],
    );
    const v = d.version + 1;
    const line = tree!.nodes[2].id;
    assert.deepEqual(await addService(ctx.orgA, d.versionId, v, svc(d.sub, "COMPOSITION", "2002", 1)), { ok: false, error: "no_draft" });
    assert.deepEqual(await updateNode(ctx.orgA, d.versionId, v, line, nodeEditSchema.parse({ quantity: 2 })), { ok: false, error: "no_draft" });
    assert.deepEqual(await deleteNode(ctx.orgA, d.versionId, v, line), { ok: false, error: "no_draft" });
    assert.deepEqual(await setInputPrice(ctx.orgA, "check-owner", d.versionId, v, adj("1001", 5)), { ok: false, error: "no_draft" });
  });
  ```

  Os nomes das linhas SINAPI do sintético ("COMPOSICAO SINTETICA 2001") são os do caso "nodes: the photo" que já
  existe; se o sintético escrever outro, o caso usa o que o `nodesOf` devolve para o código 2001.

- [ ] **Step 2: rodar e ver falhar**

  Run: `npm run check:orcamentos:db`
  Expected: FAIL na compilação (`@/lib/budget/versions` não existe).

- [ ] **Step 3: `position` e `notFound` na árvore**

  Em `src/lib/queries/budget-tree.ts`, no tipo `TreeNode`, depois de `parentId`:

  ```ts
    /** The order among siblings, from 1 (the approval's blockers read the tree's order: plan 7c-3b-1, D4). */
    position: number;
  ```

  e depois de `noCost`:

  ```ts
    /** Not in the version's table (the month change, 7c-3b-2): blocks the approval. */
    notFound: boolean;
  ```

  No `select` do `findMany`: `position: true,` e `notFound: true,`. No objeto `node`: `position: r.position,` e
  `notFound: r.notFound,`.

- [ ] **Step 4: `src/lib/budget/versions.ts`**

  ```ts
  import "server-only";
  import { randomUUID } from "node:crypto";
  import type { Prisma } from "@prisma/client";
  import { tenantDb, type TenantDb } from "@/lib/tenant-db";
  import { approvalBlockers, isBlocked, type ApprovalBlockers } from "@/lib/budget/rules";
  import { BudgetWriteMismatch, NODE_TX } from "@/lib/budget/nodes";

  /**
   * A budget's versions (Orçamentos 7c-3b-1; spec §3, "Versões"): a new version copied from the last one, the approval,
   * deleting the draft and deleting a budget never approved. Each one is one transaction through the company's tenantDb
   * that first takes the budget's lock (plan D1): at most one draft per budget, and an approval and a deletion never
   * cross.
   */

  export type VersionTx = Pick<Prisma.TransactionClient, "$executeRaw" | "$queryRaw"> &
    Pick<TenantDb, "budget" | "budgetVersion" | "budgetNode" | "budgetInputPrice">;

  /** The budget's lock (plan D1; the 7c-1's B3): the budget is read through the company first, so the lock is never
   *  taken for another company's id (the auditor's A2). false when the budget is not this company's. */
  async function lockBudget(tx: VersionTx, budgetId: string): Promise<boolean> {
    const budget = await tx.budget.findFirst({ where: { id: budgetId }, select: { id: true } });
    if (!budget) return false;
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`budget_draft:${budgetId}`}))`;
    return true;
  }

  /** What a copy takes from its source version (the auditor's A1). */
  export type SourceVersion = {
    id: string;
    budgetId: string;
    sinapiTableId: string;
    bdi: Prisma.Decimal;
    tax: Prisma.Decimal;
    totalCost: Prisma.Decimal;
    totalPrice: Prisma.Decimal;
  };

  /**
   * A new draft copied from `from` (plan D2): the version's table, BDI, taxes and totals in a DRAFT with version 0,
   * every line with a new id and its parent remapped, and the adjusted prices. The money is copied as it is: the same
   * table and the same adjustments give the same numbers (the 7c-3a's invariant). Runs in the caller's transaction,
   * under the budget's lock; exported for the month change (7c-3b-2).
   */
  export async function copyVersion(
    tx: VersionTx,
    organizationId: string,
    userId: string,
    from: SourceVersion,
    number: number,
  ): Promise<string> {
    const created = await tx.budgetVersion.create({
      data: {
        organizationId,
        budgetId: from.budgetId,
        number,
        status: "DRAFT",
        version: 0,
        sinapiTableId: from.sinapiTableId,
        bdi: from.bdi,
        tax: from.tax,
        totalCost: from.totalCost,
        totalPrice: from.totalPrice,
        approvedById: null,
        approvedAt: null,
        createdById: userId,
      },
      select: { id: true },
    });
    await copyNodes(tx, organizationId, from.id, created.id);
    const prices = await tx.budgetInputPrice.findMany({
      where: { versionId: from.id },
      select: { code: true, price: true, updatedById: true },
    });
    if (prices.length > 0) {
      await tx.budgetInputPrice.createMany({
        data: prices.map((p) => ({ organizationId, versionId: created.id, code: p.code, price: p.price, updatedById: p.updatedById })),
      });
    }
    return created.id;
  }

  /**
   * Every line of a version into another, in ONE statement (plan D2; guia 03, the exceptions list): 5,000 creates would
   * be 5,000 round trips. The new ids are made here (randomUUID, like the SINAPI import's) and go with the old ones by
   * unnest, once for the id and once for the parent (a line's parent is a line of the same version). The company is in
   * the INSERT and in the WHERE, with the source version. The parent's foreign key is checked at the end of the
   * statement, so the order of the rows does not matter. The rows written must be the rows read, else
   * BudgetWriteMismatch and the transaction rolls back.
   */
  async function copyNodes(tx: VersionTx, organizationId: string, fromId: string, toId: string): Promise<void> {
    const old = await tx.budgetNode.findMany({ where: { versionId: fromId }, select: { id: true } });
    if (old.length === 0) return;
    const oldIds = old.map((n) => n.id);
    const newIds = oldIds.map(() => randomUUID());
    const written = await tx.$executeRaw`
      INSERT INTO "budget_nodes" ("id", "organizationId", "versionId", "parentId", "position", "depth", "kind", "code",
                                  "name", "unit", "quantity", "unitCost", "noCost", "notFound", "unitPrice",
                                  "totalCost", "totalPrice", "createdAt", "updatedAt")
      SELECT m.new_id, ${organizationId}, ${toId}, p.new_id, n."position", n."depth", n."kind", n."code",
             n."name", n."unit", n."quantity", n."unitCost", n."noCost", n."notFound", n."unitPrice",
             n."totalCost", n."totalPrice", now(), now()
        FROM "budget_nodes" AS n
        JOIN unnest(${oldIds}::text[], ${newIds}::text[]) AS m(old_id, new_id) ON m.old_id = n."id"
        LEFT JOIN unnest(${oldIds}::text[], ${newIds}::text[]) AS p(old_id, new_id) ON p.old_id = n."parentId"
       WHERE n."organizationId" = ${organizationId} AND n."versionId" = ${fromId}`;
    if (written !== old.length) throw new BudgetWriteMismatch(old.length, written);
  }

  export type NewVersionResult = { ok: true; versionId: string; number: number } | { ok: false; error: "not_found" | "has_draft" };

  /** A new version (plan D2): only without an open draft; the copy of the last version, numbered after it. */
  export async function newVersion(organizationId: string, userId: string, budgetId: string): Promise<NewVersionResult> {
    return tenantDb(organizationId).$transaction(async (tx) => {
      if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
      const versions = await tx.budgetVersion.findMany({
        where: { budgetId },
        orderBy: { number: "desc" },
        select: { id: true, budgetId: true, number: true, status: true, sinapiTableId: true, bdi: true, tax: true, totalCost: true, totalPrice: true },
      });
      const last = versions[0];
      if (!last) return { ok: false as const, error: "not_found" as const };
      if (versions.some((v) => v.status === "DRAFT")) return { ok: false as const, error: "has_draft" as const };
      const number = last.number + 1;
      const versionId = await copyVersion(tx, organizationId, userId, last, number);
      return { ok: true as const, versionId, number };
    }, NODE_TX);
  }

  export type ApproveResult =
    | { ok: true }
    | { ok: false; error: "not_found" | "no_draft" | "conflict" }
    | { ok: false; error: "blocked"; blockers: ApprovalBlockers };

  /**
   * Approves the draft (plan D3): under the lock, the version of this budget in draft and on the version the screen
   * loaded, no blocker (D4), then APPROVED with who and when. The role (OWNER/ADMIN) is the action's.
   */
  export async function approveVersion(
    organizationId: string,
    userId: string,
    budgetId: string,
    versionId: string,
    expectedVersion: number,
  ): Promise<ApproveResult> {
    return tenantDb(organizationId).$transaction(async (tx) => {
      if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
      const v = await tx.budgetVersion.findFirst({ where: { id: versionId, budgetId }, select: { status: true, version: true } });
      if (!v) return { ok: false as const, error: "not_found" as const };
      if (v.status !== "DRAFT") return { ok: false as const, error: "no_draft" as const };
      if (v.version !== expectedVersion) return { ok: false as const, error: "conflict" as const };
      const nodes = await tx.budgetNode.findMany({
        where: { versionId },
        select: { id: true, parentId: true, position: true, kind: true, name: true, unitCost: true, noCost: true, notFound: true },
      });
      const blockers = approvalBlockers(nodes.map((n) => ({ ...n, unitCost: n.unitCost === null ? null : n.unitCost.toFixed(2) })));
      if (isBlocked(blockers)) return { ok: false as const, error: "blocked" as const, blockers };
      const moved = await tx.budgetVersion.updateMany({
        where: { id: versionId, budgetId, status: "DRAFT", version: expectedVersion },
        data: { status: "APPROVED", approvedById: userId, approvedAt: new Date(), version: { increment: 1 } },
      });
      if (moved.count !== 1) return { ok: false as const, error: "conflict" as const };
      return { ok: true as const };
    }, NODE_TX);
  }

  /** Deletes the draft (plan D5): only when the budget has an approved version (else only_version: the screen offers to
   *  delete the budget), on the version the screen loaded. Its lines and adjustments go in cascade. */
  export async function deleteDraft(
    organizationId: string,
    budgetId: string,
    versionId: string,
    expectedVersion: number,
  ): Promise<{ ok: true } | { ok: false; error: "not_found" | "no_draft" | "conflict" | "only_version" }> {
    return tenantDb(organizationId).$transaction(async (tx) => {
      if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
      const v = await tx.budgetVersion.findFirst({ where: { id: versionId, budgetId }, select: { status: true } });
      if (!v) return { ok: false as const, error: "not_found" as const };
      if (v.status !== "DRAFT") return { ok: false as const, error: "no_draft" as const };
      if ((await tx.budgetVersion.count({ where: { budgetId, status: "APPROVED" } })) === 0) {
        return { ok: false as const, error: "only_version" as const };
      }
      const gone = await tx.budgetVersion.deleteMany({ where: { id: versionId, budgetId, status: "DRAFT", version: expectedVersion } });
      if (gone.count !== 1) return { ok: false as const, error: "conflict" as const };
      return { ok: true as const };
    }, NODE_TX);
  }

  /** Deletes a budget that never had an approved version (plan D6; the answer of 14/12), with its versions, lines and
   *  adjustments in cascade. Its number comes back only if it was the highest of the year (takeYearlyNumber). */
  export async function deleteBudget(
    organizationId: string,
    budgetId: string,
  ): Promise<{ ok: true } | { ok: false; error: "not_found" | "approved" }> {
    return tenantDb(organizationId).$transaction(async (tx) => {
      if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
      if ((await tx.budgetVersion.count({ where: { budgetId, status: "APPROVED" } })) > 0) {
        return { ok: false as const, error: "approved" as const };
      }
      const gone = await tx.budget.deleteMany({ where: { id: budgetId } });
      if (gone.count !== 1) return { ok: false as const, error: "not_found" as const };
      return { ok: true as const };
    }, NODE_TX);
  }
  ```

  Se o `typecheck` recusar o `tx` do `$transaction` como `VersionTx` (o tipo da transação do cliente estendido), usar
  o mesmo recurso do `inDraft` do 7c-2, que passa esse `tx` como `NodeTx`: o `Pick` é estrutural. Não usar `as any`.

- [ ] **Step 5: `src/app/actions/budget-versions.ts`**

  ```ts
  "use server";

  import { revalidatePath } from "next/cache";
  import { getOrgContext, hasRole } from "@/lib/tenant";
  import { canUseScreen } from "@/lib/access";
  import { approveVersion, deleteBudget, deleteDraft, newVersion } from "@/lib/budget/versions";
  import type { ApprovalBlockers } from "@/lib/budget/rules";

  export type VersionActionResult =
    | { ok: true }
    | {
        ok: false;
        error:
          | "unauthorized"
          | "forbidden"
          | "invalid"
          | "not_found"
          | "has_draft"
          | "no_draft"
          | "conflict"
          | "approved"
          | "only_version"
          | "unknown";
      }
    | { ok: false; error: "blocked"; blockers: ApprovalBlockers };

  const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
  const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

  /** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page). The
   *  role is resolved here: approving is OWNER/ADMIN (spec §1); the rest is for whoever has the screen. */
  async function gate(): Promise<{ organizationId: string; userId: string; admin: boolean } | null> {
    const ctx = await getOrgContext();
    if (!ctx || !canUseScreen(ctx, "orcamentos")) return null;
    return { organizationId: ctx.organizationId, userId: ctx.userId, admin: hasRole(ctx.role, "ADMIN") };
  }

  async function run(
    budgetId: string,
    what: string,
    write: () => Promise<{ ok: true } | Exclude<VersionActionResult, { ok: true }>>,
  ): Promise<VersionActionResult> {
    try {
      const r = await write();
      if (r.ok || r.error === "conflict" || r.error === "blocked") {
        revalidatePath("/app/orcamentos");
        revalidatePath(`/app/orcamentos/${budgetId}`);
      }
      return r;
    } catch (error) {
      console.error(`[orcamentos] ${what} failed`, budgetId, error);
      return { ok: false, error: "unknown" };
    }
  }

  /** A new version, the copy of the last one (plan 7c-3b-1, D2): whoever has the screen. */
  export async function newVersionAction(budgetId: unknown): Promise<VersionActionResult> {
    const g = await gate();
    if (!g) return { ok: false, error: "unauthorized" };
    if (!isId(budgetId)) return { ok: false, error: "not_found" };
    return run(budgetId, "new version", async () => {
      const r = await newVersion(g.organizationId, g.userId, budgetId);
      return r.ok ? { ok: true } : r;
    });
  }

  /** Approves the draft (D3): OWNER/ADMIN only, checked here and never from the client (A7). */
  export async function approveVersionAction(budgetId: unknown, versionId: unknown, expectedVersion: unknown): Promise<VersionActionResult> {
    const g = await gate();
    if (!g) return { ok: false, error: "unauthorized" };
    if (!g.admin) return { ok: false, error: "forbidden" };
    if (!isId(budgetId) || !isId(versionId)) return { ok: false, error: "not_found" };
    if (!isVersion(expectedVersion)) return { ok: false, error: "invalid" };
    return run(budgetId, "approve", () => approveVersion(g.organizationId, g.userId, budgetId, versionId, expectedVersion));
  }

  /** Deletes the draft (D5): whoever has the screen (C3). */
  export async function deleteDraftAction(budgetId: unknown, versionId: unknown, expectedVersion: unknown): Promise<VersionActionResult> {
    const g = await gate();
    if (!g) return { ok: false, error: "unauthorized" };
    if (!isId(budgetId) || !isId(versionId)) return { ok: false, error: "not_found" };
    if (!isVersion(expectedVersion)) return { ok: false, error: "invalid" };
    return run(budgetId, "delete draft", () => deleteDraft(g.organizationId, budgetId, versionId, expectedVersion));
  }

  /** Deletes a budget never approved (D6): whoever has the screen (C3). */
  export async function deleteBudgetAction(budgetId: unknown): Promise<VersionActionResult> {
    const g = await gate();
    if (!g) return { ok: false, error: "unauthorized" };
    if (!isId(budgetId)) return { ok: false, error: "not_found" };
    return run(budgetId, "delete budget", () => deleteBudget(g.organizationId, budgetId));
  }
  ```

- [ ] **Step 6: rodar e ver passar**

  Run: `npm run check:orcamentos:db`
  Expected: `56 checks passed` (47 + 9).

- [ ] **Step 7: as mutações (cada uma derruba o caso dela; desfazer depois de cada)**

  | Mutação em `versions.ts` | Caso que cai |
  |---|---|
  | o `INSERT` sem a coluna `"notFound"` (e sem `n."notFound"`) | a cópia (`3.notFound`, a linha 1003) |
  | `n."parentId"` no lugar de `p.new_id` | a cópia (o pai remapeado) |
  | `copyVersion` sem copiar os ajustes | a cópia (o ajuste vai junto) |
  | `totalCost: 0` na versão nova | a cópia (`version.totalCost`) |
  | `lockBudget` sem o `pg_advisory_xact_lock` | a trava da nova versão (não espera) e a de aprovar e apagar |
  | `newVersion` sem a conferência do DRAFT | "only without a draft" (`has_draft`) |
  | `approveVersion` sem o `isBlocked` | os bloqueios |
  | o `updateMany` da aprovação sem `version: expectedVersion` e sem a conferência antes | o `conflict` |
  | `deleteDraft` sem a contagem de APPROVED | `only_version` |
  | `deleteBudget` sem a contagem de APPROVED | "approved is refused" e o "approve and delete never cross" |
  | `lockBudget` sem o `findFirst` (a trava sempre) | outra empresa nunca espera a trava (as quatro esperam e o `stillPending` dá `true`) |

- [ ] **Step 8: a medida de aprovar, da cópia e de apagar**

  Em `scripts/measure-budget.ts`, imports: `approveVersion, deleteBudget, deleteDraft, newVersion`
  (`@/lib/budget/versions`). Depois do laço de "apagar um orçamento" da Task 0 (que fica, nos extras 7 a 9, medindo a
  cascata), acrescentar:

  ```ts
    // Plan 7c-3b-1, Task 2: approve, copy and delete a draft, on the first three extra budgets (approvable: no line
    // "sem custo"); delete a budget never approved, on the next three. budget_nodes at ~50 thousand lines.
    for (let i = 0; i < 3; i++) {
      const budgetId = extras[i];
      const draftId = (
        await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId, organizationId: org.id }, select: { id: true } })
      ).id;
      const approve = await measured(() => approveVersion(org.id, ACTOR.userId, budgetId, draftId, 0));
      assert.deepEqual(approve.value, { ok: true });
      keep("aprovar (4.997 linhas conferidas)", approve.sample);
      const copy = await measured(() => newVersion(org.id, ACTOR.userId, budgetId));
      assert.ok(copy.value.ok, JSON.stringify(copy.value));
      keep("nova versão (a cópia das 4.997 linhas e dos ajustes)", copy.sample);
      const copied = copy.value.versionId;
      const drop = await measured(() => deleteDraft(org.id, budgetId, copied, 0));
      assert.deepEqual(drop.value, { ok: true });
      keep("apagar o rascunho (4.997 linhas)", drop.sample);
      const gone = await measured(() => deleteBudget(org.id, extras[3 + i]));
      assert.deepEqual(gone.value, { ok: true });
      keep("apagar um orçamento nunca aprovado (4.997 linhas)", gone.sample);
    }
  ```

  (o `copy.value.versionId` só existe com `ok`: o `assert.ok` antes estreita o tipo; se o `typecheck` não estreitar,
  `if (!copy.value.ok) throw new Error(JSON.stringify(copy.value));`.)

  Run: `npm run measure:budget`
  Expected: as quatro linhas novas com 3 números cada; cada uma < 3 s. Passou disso: **parar** e avisar o auditor.
  Guardar a saída em `$S/7c3b1/medida-versoes.txt`.

- [ ] **Step 9: guias 03 e 06, e commit**

  Guia 03, na lista "**SQL cru ...: a lista das exceções**": "A lista em 14/12/2026:" vira "A lista em 15/12/2026:", e
  um item novo depois do "**O recálculo do orçamento num comando só**":

  ```markdown
    - **A cópia das linhas de uma versão** (Orçamentos), `copyVersion` em
      [budget/versions.ts](../../src/lib/budget/versions.ts): a nova versão copia as até 5.000 linhas da última num
      `INSERT ... SELECT` só, com o mapa dos ids novos (gerados no JS) por `unnest`, uma vez para o id e outra para o
      `parentId`. O porquê: 5.000 `create` seriam 5.000 idas ao banco. O `organizationId` vai à mão no `INSERT` e no
      `WHERE`, com a versão de origem, lida pelo `tenantDb` na mesma transação; o número de linhas gravadas tem de ser o
      lido (senão, `BudgetWriteMismatch` e rollback). O `check:orcamentos:db` compara todas as colunas de cada linha
      (a lista vem do `information_schema`) e o pai remapeado, numa árvore de 3 níveis.
  ```

  No item "**O orçamento (Orçamentos 7c):**", no fim: "As versões (7c-3b-1): toda escrita de versões (nova versão,
  aprovar, apagar o rascunho, apagar o orçamento) lê o orçamento pelo `tenantDb` e só então toma
  `pg_advisory_xact_lock(hashtext('budget_draft:<budgetId>'))`; dentro da trava, a nova versão confere que não há
  rascunho (no máximo um por orçamento, sem índice parcial), e a aprovação e a exclusão do orçamento nunca se cruzam."

  Guia 06, na lista do `check:orcamentos:db`, um item novo depois do da busca:
  "- as versões: a nova versão copia todas as colunas de cada linha (a lista do `information_schema`), o pai pelo mapa
  e os ajustes, numa árvore de 3 níveis; só sem rascunho; a trava (a nova versão espera e vê o outro rascunho; aprovar
  e apagar o orçamento esperam um ao outro; outra empresa nunca espera a trava); cada bloqueio da aprovação sozinho, o `conflict` e a versão aprovada que
  recusa toda gravação; apagar o rascunho (só com uma aprovada) e o orçamento nunca aprovado (o número do fim volta, o
  do meio não);". E "(as tabelas dos planos do 7b-2, Task 2, do 7c-1, do 7c-2 e do 7c-3a)" ganha "e do 7c-3b-1". No
  parágrafo do `measure:budget`: "e apagar um orçamento de 5.000 linhas (...)" vira "e, com a tabela a ~50 mil linhas,
  aprovar, a nova versão (a cópia), apagar o rascunho e apagar o orçamento"; "Rode quando mexer ..." ganha "nas versões
  (`src/lib/budget/versions.ts`)".

  Validações completas; commit "[Orçamentos] - Adiciona a nova versão, aprovar e apagar o rascunho e o orçamento",
  com o corpo e a co-autoria. O hash, a tabela das mutações e a medida vão ao auditor.

### Task 3: a busca pelo código em ordem numérica (D10)

**Files:**
- Modify: `src/lib/queries/budget-search.ts`
- Modify: `scripts/check-orcamentos-db.ts`
- Modify: `docs/guia/03-multi-tenancy.md`, `docs/guia/06-antes-de-commitar.md`

- [ ] **Step 1: o caso, que falha**

  No fim da lista do `scripts/check-orcamentos-db.ts`:

  ```ts
  check("search: the code in numeric order, also when picking the 30 (9000 before 10000, 10029 left out; D10)", async () => {
    const { versionId } = await draftOn(tables.a);
    // 31 items with a word no other case uses (the auditor's ajuste 2, like the 7c-3a's "lote"). As text, "10000" to
    // "10029" come before "9000" and take the 30 places; as a number, 9000 comes first and 10029 is left out. So the
    // inner ORDER BY (which 30) and the outer one (their order) each have a check that falls without length().
    for (let i = 0; i < 30; i++) await catalogItem(String(10_000 + i), `LOTEC ITEM ${i}`, "COMPOSITION");
    await catalogItem("9000", "LOTEC ITEM NOVE MIL", "COMPOSITION");
    const hits = await searchSinapi(ctx.orgA, versionId, "lotec", "COMPOSITION");
    assert.equal(hits?.length, 30);
    assert.equal(hits?.[0].code, "9000", "the smallest number first (the outer ORDER BY)");
    assert.ok(!hits?.some((h) => h.code === "10029"), "the largest number is the one left out (the inner ORDER BY)");
  });
  ```

  Os códigos não colidem: o fixture usa 1001–1006, 1998, 1999 e 2001–2005, e o caso do "lote" do 7c-3a usa
  9001–9035 como INPUT, com a palavra "lote" ("lotec" não a contém, e aquele caso roda antes).

- [ ] **Step 2: rodar e ver falhar**

  Run: `npm run check:orcamentos:db`
  Expected: FAIL no caso novo (o 9000 fica de fora das 30).

- [ ] **Step 3: as duas `ORDER BY`**

  Em `src/lib/queries/budget-search.ts`, as duas linhas

  ```sql
               ORDER BY (i."code" = ${exact}) DESC, ${starts} DESC, i."kind", i."code"
  ```

  e

  ```sql
       ORDER BY (i."code" = ${exact}) DESC, ${starts} DESC, i."kind", i."code"`;
  ```

  ganham `length(i."code"),` antes do último `i."code"`. O comentário acima delas termina com: "Then the kind and the
  code in numeric order (its length, then the text: SINAPI codes are digits; plan 7c-3b-1, D10). In both ORDER BY:
  inside, it picks the 30; the order stays total." E o comentário do JSDoc da função: "then the descriptions that
  start with the first word (plan 7c-3a, D1)" ganha "; then the kind and the code in numeric order (plan 7c-3b-1,
  D10)".

- [ ] **Step 4: rodar e ver passar; a mutação**

  Run: `npm run check:orcamentos:db`
  Expected: `57 checks passed`. Mutações (desfazer depois de cada): tirar o `length(i."code"),` só da `ORDER BY` de
  dentro: o caso novo cai (o 9000 fica de fora e o 10029 entra); tirar só da de fora: o caso novo cai (o 10000 vem
  primeiro). As duas rodadas vão ao auditor.

- [ ] **Step 5: guias e commit**

  Guia 03, no item "**A busca do orçamento no SINAPI**": "depois o tipo e o código (a ordem é total, e vale também na
  escolha das 30)" vira "depois o tipo e o código em ordem numérica (pelo tamanho e depois pelo texto; a ordem é total,
  e vale também na escolha das 30)". Guia 06, no item da busca do `check:orcamentos:db`: "a descrição que começa com a
  primeira palavra na frente, também dentro das 30" ganha "; o código em ordem numérica, também na escolha das 30
  (9000 antes de 10000)".

  Validações completas; commit "[Orçamentos] - Ordena a busca do SINAPI pelo código como número". O hash vai ao
  auditor.

### Task 4: a tela das versões, o i18n e o guia 04

**Files:**
- Modify: `src/lib/queries/budgets.ts`
- Modify: `src/app/[locale]/app/orcamentos/[id]/page.tsx`
- Create: `src/components/orcamentos/budget-version-actions.tsx`
- Modify: `src/components/orcamentos/budget-tree.tsx`
- Modify: `src/components/orcamentos/budget-inputs-panel.tsx`
- Modify: `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md`
- Modify: `docs/guia/04-modulos-e-permissoes.md`

**Interfaces:**
- Consumes: `approvalBlockers`, `isBlocked`, `versionParam`, `formatInputQuantity`, `ApprovalBlockers` (Task 1); as
  actions e `VersionActionResult` (Task 2); `TreeNode.position` e `notFound` (Task 2); `memberNames`
  (`src/lib/queries/obras.ts`).
- Produces: `BudgetVersionView.approvedAt: Date | null` e `approvedById: string | null`; o componente
  `BudgetVersionActions`; a prop `query: string` do `BudgetTree`.

- [ ] **Step 1: `approvedAt` e `approvedById` na leitura**

  Em `src/lib/queries/budgets.ts`, no tipo `BudgetVersionView`, depois de `table`:

  ```ts
    /** Who approved and when (plan 7c-3b-1, D8); null in a draft. */
    approvedAt: Date | null;
    approvedById: string | null;
  ```

  No `select` das versões do `getBudget`: `approvedAt: true, approvedById: true,`; no `map`:
  `approvedAt: v.approvedAt, approvedById: v.approvedById,`.

- [ ] **Step 2: as chaves (pt e en), pelo `add-i18n-obj.js`**

  Em `orcamentos`, um objeto novo `versions`:

  pt:

  ```json
  "versions": {
    "new": "Nova versão",
    "approve": "Aprovar a versão {number}",
    "approveConfirm": "Aprovar a versão {number}? Depois de aprovada, ela não muda mais.",
    "deleteDraft": "Apagar o rascunho",
    "deleteDraftConfirm": "Apagar o rascunho (versão {number})? As linhas e os ajustes dele somem; as versões aprovadas ficam.",
    "deleteBudget": "Apagar o orçamento",
    "deleteBudgetConfirm": "Apagar o orçamento {code}? Ele some da lista, com todas as linhas. Não dá para desfazer.",
    "view": "Ver",
    "viewing": "Em exibição",
    "readOnly": "Você está vendo a versão {number}, só para leitura.",
    "backToCurrent": "Voltar à versão atual",
    "approvedOn": "Aprovada em {date} por {name}",
    "approvedOnNoName": "Aprovada em {date}",
    "blocked": {
      "title": "Para aprovar, falta resolver:",
      "noService": "O orçamento não tem nenhum serviço.",
      "noCost": "{n, plural, one {# linha sem custo} other {# linhas sem custo}}: informe o preço que falta.",
      "notFound": "{n, plural, one {# linha não encontrada} other {# linhas não encontradas}} na tabela: troque ou apague.",
      "freeZero": "{n, plural, one {# item livre} other {# itens livres}} com custo zero.",
      "empty": "A etapa \"{name}\" está vazia: preencha ou apague.",
      "emptyMore": "{n, plural, one {# etapa vazia} other {# etapas vazias}} ao todo."
    },
    "error": {
      "unauthorized": "Sua sessão expirou. Entre de novo.",
      "forbidden": "Só o dono ou um administrador aprova uma versão.",
      "invalid": "Pedido inválido. Atualize a página.",
      "not_found": "Orçamento ou versão não encontrado.",
      "has_draft": "Já existe um rascunho aberto neste orçamento.",
      "no_draft": "Esta versão não é mais rascunho.",
      "conflict": "Alguém mudou o rascunho agora há pouco. A tela foi atualizada: confira e tente de novo.",
      "blocked": "Ainda há o que resolver antes de aprovar.",
      "approved": "Este orçamento tem versão aprovada e não pode ser apagado.",
      "only_version": "É a única versão: para apagar, apague o orçamento.",
      "unknown": "Não deu certo. Tente de novo."
    }
  }
  ```

  en:

  ```json
  "versions": {
    "new": "New version",
    "approve": "Approve version {number}",
    "approveConfirm": "Approve version {number}? Once approved, it no longer changes.",
    "deleteDraft": "Delete the draft",
    "deleteDraftConfirm": "Delete the draft (version {number})? Its lines and adjustments go; the approved versions stay.",
    "deleteBudget": "Delete the budget",
    "deleteBudgetConfirm": "Delete budget {code}? It leaves the list with all its lines. This cannot be undone.",
    "view": "View",
    "viewing": "Showing",
    "readOnly": "You are viewing version {number}, read only.",
    "backToCurrent": "Back to the current version",
    "approvedOn": "Approved on {date} by {name}",
    "approvedOnNoName": "Approved on {date}",
    "blocked": {
      "title": "To approve, resolve first:",
      "noService": "The budget has no service.",
      "noCost": "{n, plural, one {# line without cost} other {# lines without cost}}: enter the missing price.",
      "notFound": "{n, plural, one {# line not found} other {# lines not found}} in the table: replace or delete.",
      "freeZero": "{n, plural, one {# free item} other {# free items}} with zero cost.",
      "empty": "Stage \"{name}\" is empty: fill it or delete it.",
      "emptyMore": "{n, plural, one {# empty stage} other {# empty stages}} in all."
    },
    "error": {
      "unauthorized": "Your session expired. Sign in again.",
      "forbidden": "Only the owner or an admin approves a version.",
      "invalid": "Invalid request. Refresh the page.",
      "not_found": "Budget or version not found.",
      "has_draft": "This budget already has an open draft.",
      "no_draft": "This version is no longer a draft.",
      "conflict": "Someone changed the draft just now. The screen was refreshed: check and try again.",
      "blocked": "There is still something to resolve before approving.",
      "approved": "This budget has an approved version and cannot be deleted.",
      "only_version": "It is the only version: to delete it, delete the budget.",
      "unknown": "It did not work. Try again."
    }
  }
  ```

  A contagem: `4637 4637 0 0` (31 chaves novas). `CLAUDE.md`: "(4606 hoje)" vira "(4637 hoje)".

- [ ] **Step 3: `src/components/orcamentos/budget-version-actions.tsx`**

  ```tsx
  "use client";

  import { useState, useTransition } from "react";
  import { useTranslations } from "next-intl";
  import { Button } from "@/components/ui/button";
  import { useConfirm } from "@/components/ui/confirm";
  import { useRouter } from "@/i18n/navigation";
  import {
    approveVersionAction,
    deleteBudgetAction,
    deleteDraftAction,
    newVersionAction,
    type VersionActionResult,
  } from "@/app/actions/budget-versions";
  import { isBlocked, type ApprovalBlockers } from "@/lib/budget/rules";

  /**
   * The buttons of a budget's versions (plan 7c-3b-1): a new version, approve the draft (OWNER/ADMIN), delete the draft
   * and delete a budget never approved, each with its confirmation; the approval's blockers before the click (D4). The
   * server decides which buttons exist (props); every action checks again.
   */
  export function BudgetVersionActions({
    budgetId,
    code,
    draft,
    canNew,
    canApprove,
    canDeleteDraft,
    canDeleteBudget,
    blockers,
  }: {
    budgetId: string;
    code: string;
    /** The open draft, when the screen shows it. */
    draft: { id: string; number: number; version: number } | null;
    canNew: boolean;
    canApprove: boolean;
    canDeleteDraft: boolean;
    canDeleteBudget: boolean;
    /** The draft's blockers, when the screen shows it. */
    blockers: ApprovalBlockers | null;
  }) {
    const t = useTranslations("orcamentos.versions");
    const router = useRouter();
    const confirm = useConfirm();
    const [pending, start] = useTransition();
    const [error, setError] = useState<string | null>(null);
    const [refused, setRefused] = useState<ApprovalBlockers | null>(null);
    const base = `/app/orcamentos/${budgetId}`;
    const shown = refused ?? blockers;
    const blocked = shown !== null && isBlocked(shown);

    function run(write: () => Promise<VersionActionResult>, next?: string) {
      setError(null);
      setRefused(null);
      start(async () => {
        const r = await write();
        if (r.ok) {
          if (next) router.push(next);
          router.refresh();
          return;
        }
        if (r.error === "blocked" && "blockers" in r) setRefused(r.blockers);
        setError(t(`error.${r.error}`));
        if (["conflict", "blocked", "has_draft", "no_draft"].includes(r.error)) router.refresh();
      });
    }

    async function approve() {
      if (!draft) return;
      const ok = await confirm({ description: t("approveConfirm", { number: draft.number }), confirmLabel: t("approve", { number: draft.number }) });
      if (ok) run(() => approveVersionAction(budgetId, draft.id, draft.version));
    }
    async function removeDraft() {
      if (!draft) return;
      const ok = await confirm({ description: t("deleteDraftConfirm", { number: draft.number }), confirmLabel: t("deleteDraft"), variant: "danger" });
      if (ok) run(() => deleteDraftAction(budgetId, draft.id, draft.version), base);
    }
    async function removeBudget() {
      const ok = await confirm({ description: t("deleteBudgetConfirm", { code }), confirmLabel: t("deleteBudget"), variant: "danger" });
      if (ok) run(() => deleteBudgetAction(budgetId), "/app/orcamentos");
    }

    return (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          {canNew ? (
            <Button type="button" size="sm" disabled={pending} onClick={() => run(() => newVersionAction(budgetId), base)}>
              {t("new")}
            </Button>
          ) : null}
          {canApprove && draft ? (
            <Button type="button" size="sm" disabled={pending || blocked} onClick={approve}>
              {t("approve", { number: draft.number })}
            </Button>
          ) : null}
          {canDeleteDraft && draft ? (
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={removeDraft}>
              {t("deleteDraft")}
            </Button>
          ) : null}
          {canDeleteBudget ? (
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={removeBudget}>
              {t("deleteBudget")}
            </Button>
          ) : null}
        </div>
        {draft && shown && blocked ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40">
            <p className="font-medium">{t("blocked.title")}</p>
            <ul className="mt-1 list-disc pl-5">
              {shown.noService ? <li>{t("blocked.noService")}</li> : null}
              {shown.noCost > 0 ? <li>{t("blocked.noCost", { n: shown.noCost })}</li> : null}
              {shown.notFound > 0 ? <li>{t("blocked.notFound", { n: shown.notFound })}</li> : null}
              {shown.freeZero > 0 ? <li>{t("blocked.freeZero", { n: shown.freeZero })}</li> : null}
              {shown.empty ? (
                <li>
                  {t("blocked.empty", { name: shown.empty.first })}
                  {shown.empty.count > 1 ? <> {t("blocked.emptyMore", { n: shown.empty.count })}</> : null}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }
  ```

  Conferir no `src/components/ui/confirm.tsx` os nomes das opções (`description`, `confirmLabel`, `variant: "danger"`):
  são os que o arquivo exporta hoje.

- [ ] **Step 4: a página**

  Em `src/app/[locale]/app/orcamentos/[id]/page.tsx`:
  - imports: `hasRole` (junto do `requireOrgContext`, de `@/lib/tenant`), `buttonVariants`
    (`@/components/ui/button`), `Link` (`@/i18n/navigation`), `approvalBlockers` e `versionParam`
    (`@/lib/budget/rules`), `memberNames` (`@/lib/queries/obras`), `BudgetVersionActions`
    (`@/components/orcamentos/budget-version-actions`);
  - o tipo do `searchParams` vira `Promise<{ insumos?: string | string[]; versao?: string | string[] }>`;
  - o JSDoc ganha: "?versao=N shows that version, read only unless it is the draft (plan 7c-3b-1, D8); a number that
    is not one of this budget's versions is notFound (the auditor's A4)";
  - o trecho de `const shown = ...` até o `const inputs = ...` vira:

  ```tsx
    const sp = await searchParams;
    const asked = versionParam(sp.versao);
    if (asked === "invalid") notFound();
    const chosen = asked === null ? null : (budget.versions.find((v) => v.number === asked) ?? null);
    if (asked !== null && chosen === null) notFound();
    const shown = chosen ?? budget.draft ?? budget.versions[0] ?? null;
    const showingDraft = shown !== null && shown.status === "DRAFT";
    const query = chosen ? `versao=${chosen.number}` : "";
    const tree = shown ? await getBudgetTree(ctx.organizationId, shown.id) : null;
    // The input list costs a recipe explosion of the whole version: only when asked (plan 7c-3a, D6), like the
    // contact's mailbox (?caixa=1).
    const insumos = Array.isArray(sp.insumos) ? sp.insumos[0] : sp.insumos;
    const inputs = shown && insumos === "1" ? await getBudgetInputs(ctx.organizationId, shown.id) : null;
    const hasApproved = budget.versions.some((v) => v.status === "APPROVED");
    const blockers = showingDraft && tree ? approvalBlockers(tree.nodes) : null;
    const approvers = await memberNames(ctx.organizationId, budget.versions.map((v) => v.approvedById));
    const day = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "America/Sao_Paulo" });
    const base = `/app/orcamentos/${budget.id}`;
  ```

  - a seção das versões vira:

  ```tsx
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">{t("detail.versions")}</h2>
          <ul className="flex flex-col gap-2">
            {budget.versions.map((v) => (
              <li key={v.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{t("versionLabel", { number: v.number, status: t(`status.${v.status}`) })}</p>
                  {shown?.id === v.id ? (
                    <span className="text-xs text-muted-foreground">{t("versions.viewing")}</span>
                  ) : (
                    <Link href={`${base}?versao=${v.number}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      {t("versions.view")}
                    </Link>
                  )}
                </div>
                <p className="text-muted-foreground">
                  {t("detail.table")}: {tableLabel(v.table)} · {t("detail.bdi")}: {pct.format(Number(v.bdi))}% ·{" "}
                  {t("detail.tax")}: {pct.format(Number(v.tax))}% · {t("detail.cost")}:{" "}
                  <span className="tabular-nums">{brl(v.totalCost)}</span> · {t("detail.price")}:{" "}
                  <span className="tabular-nums">{brl(v.totalPrice)}</span>
                </p>
                {v.approvedAt ? (
                  <p className="text-muted-foreground">
                    {v.approvedById && approvers.has(v.approvedById)
                      ? t("versions.approvedOn", { date: day.format(v.approvedAt), name: approvers.get(v.approvedById)! })
                      : t("versions.approvedOnNoName", { date: day.format(v.approvedAt) })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          <BudgetVersionActions
            budgetId={budget.id}
            code={budget.code}
            draft={showingDraft && shown ? { id: shown.id, number: shown.number, version: shown.version } : null}
            canNew={budget.draft === null}
            canApprove={hasRole(ctx.role, "ADMIN")}
            canDeleteDraft={hasApproved}
            canDeleteBudget={!hasApproved}
            blockers={blockers}
          />
        </section>

        {chosen && !showingDraft ? (
          <p className="text-sm text-muted-foreground">
            {t("versions.readOnly", { number: chosen.number })}{" "}
            <Link href={base} className="underline">
              {t("versions.backToCurrent")}
            </Link>
          </p>
        ) : null}

        {tree ? <BudgetTree budgetId={budget.id} tree={tree} editable={showingDraft} inputs={inputs} query={query} /> : null}
  ```

  O `canDeleteBudget` aparece também quando a tela mostra a única versão em rascunho (a v1 nunca aprovada), que é o
  caso dele. O `canDeleteDraft` só vale com o `draft` em exibição (o componente pede os dois).

- [ ] **Step 5: o `BudgetTree` com `?versao=N` e a quantidade do painel**

  Em `src/components/orcamentos/budget-tree.tsx`, a prop nova `query: string` (documentada: "The page's ?versao=N, kept
  in the input list's links (plan 7c-3b-1, D8)"), e o `href` do botão da lista (hoje
  `` inputs ? `/app/orcamentos/${budgetId}` : `/app/orcamentos/${budgetId}?insumos=1` ``) vira:

  ```tsx
            href={inputs ? `/app/orcamentos/${budgetId}${query ? `?${query}` : ""}` : `/app/orcamentos/${budgetId}?${query ? `${query}&` : ""}insumos=1`}
  ```

  Em `src/components/orcamentos/budget-inputs-panel.tsx`: import `formatInputQuantity` de `@/lib/budget/rules`, e
  `const qty = (s: string) => Number(s).toLocaleString(locale, { maximumFractionDigits: 4 });` vira
  `const qty = (s: string) => formatInputQuantity(s, locale);`.

- [ ] **Step 6: guia 04**

  No parágrafo de **Orçamentos**, depois de "... só no rascunho, com o `version` como as outras gravações.":

  "As versões ([src/app/actions/budget-versions.ts](../../src/app/actions/budget-versions.ts)): aprovar o rascunho é de
  OWNER/ADMIN (o botão só aparece para eles, e `approveVersionAction` confere de novo e responde `forbidden`), com os
  bloqueios da spec (sem custo, não encontrado, item livre a 0, nenhum serviço e etapa vazia) e o `version`; a versão
  aprovada não muda mais. A nova versão (a cópia da última, só sem rascunho aberto), apagar o rascunho (só com uma
  versão aprovada) e apagar o orçamento que nunca teve versão aprovada são de quem tem a tela `orcamentos`, com
  confirmação. `?versao=N` mostra uma versão só para leitura; um número que não é deste orçamento dá 404."

- [ ] **Step 7: validar e commitar**

  Validações completas (o `typecheck` pega a prop `query` em todo uso do `BudgetTree`). A contagem das chaves:
  `4637 4637 0 0`.

  Commit "[Orçamentos] - Mostra as versões com Ver, Aprovar, Nova versão e Apagar", com o corpo e a co-autoria. O hash
  vai ao auditor.

### Task 5: a prova local, o push e o PR em rascunho

Antes: uma caixa única, avisando o auditor antes de abrir, com o OK para (1) a semente local, (2) o Chrome de
automação nas telas locais, com os cliques que gravam no Postgres local, (3) o push e (4) o PR em rascunho.

- [ ] **Step 1: a semente `$S/7c3b1/seed-7c3b1.ts` (fora do repositório)**

  Cópia do `$S/7c3a/seed-7c3a.ts` (a mesma trava de `localhost:5433`, a mesma empresa de demonstração local, o mesmo
  `info|up|down`, o mesmo JWT do membro com 2 h, apagado no `down` e nunca impresso), com a tag `TESTE-7C3B1`, o mesmo
  catálogo do 7c-3a e os orçamentos:

  | Orçamento | Estado | Para |
  |---|---|---|
  | A "TESTE-7C3B1 Aprovar" | rascunho v1: etapa "Fundação" > subetapa "Escavação" > 3005 × 10 e 3002 × 2; e a etapa "Vazia" | os bloqueios e a aprovação |
  | B "TESTE-7C3B1 Versões" | v1 aprovada (Fundação > Escavação > 3005 × 10, o 1004 ajustado a 25,00) | nova versão, `?versao`, apagar o rascunho |
  | C "TESTE-7C3B1 Apagar" | rascunho v1 nunca aprovado, o maior número do ano | apagar o orçamento e o número que volta |
  | D "TESTE-7C3B1 5.000 linhas" | rascunho com 5.000 linhas aprováveis (sem "sem custo"), na forma do B do 7c-3a | as medidas |

  O custo de cada linha sai do motor, como no 7c-3a (o invariante); o `expect(<orçamento>)` devolve, pelo banco, as
  versões, os números e os bloqueios (`approvalBlockers` sobre as linhas), para o roteiro comparar.

- [ ] **Step 2: o roteiro `$S/7c3b1/7c3b1_tela.py` (fora do repositório), fase por fase**

  Com `BU_CDP_URL=http://127.0.0.1:9333` e `BH_TELEMETRY=0`, no `npm run dev` (nunca o `npm run start`), com o
  `keep_front()` do 7c-3a (a janela coberta fica "hidden" e o React não revela o conteúdo). Cada fase imprime
  `True`/`False`; um `False` para tudo e vai ao auditor.

  | Fase | O que confere |
  |---|---|
  | bloqueios | A: o quadro "Para aprovar, falta resolver:" com "A etapa \"Vazia\" está vazia: preencha ou apague." e o botão Aprovar desligado; apagar a etapa "Vazia" (confirmação): o quadro some e o botão liga |
  | aprovar | A: Aprovar → a confirmação → "v1 · Aprovada", "Aprovada em <hoje> por <nome>", a montagem só de leitura (sem "Adicionar etapa"), o botão "Nova versão" aparece e "Apagar o orçamento" some |
  | nova versão | B: "Nova versão" → v2 em rascunho, a montagem editável com as mesmas linhas e os mesmos totais da v1, e o 1004 ajustado na lista de insumos |
  | versão antiga | B: "Ver" na v1 → `?versao=1`, o aviso "só para leitura", sem botões de gravação: a árvore sem "+ Serviço", "+ Subetapa", "+ Item livre" e sem os botões de linha; a lista de insumos com `?versao=1&insumos=1`, sem "Ajustar" e sem "Voltar ao preço da Caixa"; "Voltar à versão atual" → a v2 |
  | 404 | `?versao=99`, `?versao=0` e `?versao=abc`: a página 404 |
  | apagar o rascunho | B: "Apagar o rascunho" → a confirmação (cancelar: nada muda) → confirmar: a v2 some, a tela mostra a v1, "Nova versão" volta |
  | apagar o orçamento | C: "Apagar o orçamento" → a confirmação com o código → a lista sem C; criar um orçamento novo: o código de C de volta |
  | conflito | A' (um rascunho novo de B): duas abas; aprovar na velha depois de uma gravação na nova: o aviso de conflito e a tela atualizada |
  | membro | o membro com a tela: sem o botão Aprovar; COM "Nova versão", "Apagar o rascunho" e "Apagar o orçamento" (A7); o POST da `approveVersionAction` com a sessão do membro responde `forbidden` |
  | en | os botões, a confirmação e um bloqueio em inglês |
  | 5000 | D: o quadro dos bloqueios (nenhum) e o tempo do clique em Aprovar até a tela atualizada; "Nova versão" até a tela da v2 pronta; "Apagar o rascunho" até a tela da v1 pronta. Critério: cada um ≤ 3 s; passou: **parar** antes do PR e decidir com o auditor |
  | chamadas | o POST das quatro actions sem sessão: `unauthorized` (como o `chamadas.sh` do 7c-2, a URL sem `/pt`) |

  No fim: `down`, `info` com tudo 0 e o cookie apagado; o dev parado pelo PID (conferindo a linha de comando).

- [ ] **Step 3: o push e o PR em rascunho**

  ```bash
  git push -u origin feature/orcamentos-7c3b1
  gh pr create --draft --base main --title "[Orçamentos] - 7c-3b-1: versões, aprovar e apagar" --body-file "$S/7c3b1/pr-body-7c3b1.md"
  ```

  O corpo (sem id, sem nome de empresa ou pessoa): o que entra, **Migration em produção: SIM** (o bloco do README §8,
  o passo 0 e os três arquivos `.sql`), os checks e as contagens, as medidas (antes e depois do índice), a prova
  local fase por fase e o roteiro da prova em produção. O PR vai ao auditor; o responsável aplica a migration e põe o
  label `migration-aplicada`; `gh pr ready` só com o APROVADO, o `validate` verde e o label.

### Depois do merge: a prova em produção (com a caixa)

Depois do merge e do build novo estável, com o OK da caixa (avisando o auditor antes), na empresa de teste da produção
e com a hora de Brasília ao auditor antes de cada gravação. Um orçamento novo só para isto (C5; ele fica para sempre na
empresa de teste, porque o aprovado não se apaga): criar com uma etapa, uma subetapa e um serviço; ver o bloqueio da
etapa vazia; aprovar; "Nova versão"; `?versao=1`; apagar o rascunho. E um segundo orçamento, nunca aprovado, apagado
pelo botão. O roteiro vai em `$S/7c3b1/prod/` e passa pelo auditor antes.

## Autorrevisão

- **Cobertura das decisões do auditor:** C1 (este PR e o "Fora deste PR"); C2 (Task 0, D7, a migration por arquivo);
  C3 (D5, D6, a spec §1, o guia 04); C5 (a prova em produção); C7 (D10, Task 3). A1 (D2, o caso da cópia com o
  `information_schema` e os 3 níveis, a exceção no guia 03); A2 (`lockBudget`, o caso de outra empresa); A3 (D4, o caso
  puro e as mutações por regra); A4 (`versionParam`, o `notFound()` da página, o caso da versão aprovada); A5 (o caso
  da quantidade, com a nota do D9); A7 (a fase "membro"); A8 (Task 0 e Task 2, a fase 5000).
- **Da spec:** "Rascunho → Aprovar (OWNER/ADMIN)" e "a aprovada é imutável" (D3, o caso de `no_draft`); os cinco
  bloqueios (D4); "a nova versão é uma cópia da última" e "no máximo um rascunho" (D1, D2); "o rascunho pode ser
  apagado; a aprovada, não" (D5); apagar o orçamento e o número (D6). A troca de mês fica para o 3b-2.
- **Nomes e tipos:** `BlockerNode`, `ApprovalBlockers`, `approvalBlockers`, `isBlocked`, `versionParam`,
  `formatInputQuantity` (Task 1) são os que as Tasks 2 e 4 usam; `newVersion`, `approveVersion`, `deleteDraft`,
  `deleteBudget`, `copyVersion`, `VersionActionResult` e as quatro actions (Task 2) idem; `TreeNode.position` e
  `notFound` (Task 2) entram no `approvalBlockers(tree.nodes)` da página (Task 4).
- **As contagens:** `check:orcamentos` 32 → 35; `check:orcamentos:db` 47 → 56 → 57; as chaves 4606 → 4637.
- **A migration:** só o índice; os arquivos de produção, o passo 0 e a conferência (Task 0, Step 5).
