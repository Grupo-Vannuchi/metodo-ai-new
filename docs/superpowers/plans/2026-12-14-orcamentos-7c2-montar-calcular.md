# Orçamentos 7c-2: montar e calcular o orçamento — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** no rascunho, quem tem a tela Orçamentos monta o orçamento (etapas e subetapas até 4 níveis, e serviços até o
nível 5: composição SINAPI, insumo SINAPI ou item livre), com a busca na tabela da versão, o custo calculado pela
receita ao centavo e os totais por grupo e do orçamento. Sem migration: as colunas são do 7c-1.

**Architecture:**
- **Motor puro** (`src/lib/budget/engine.ts`): a explosão da receita, o custo da composição (publicado + ajustes, ou pela
  receita quando "sem custo"), o insumo, as contas do §3 e os totais, em `Decimal` de 60 dígitos, com um único ajudante
  de arredondamento. Testado sem banco no `check:orcamentos`.
- **Carga e escrita** (`src/lib/budget/pricing.ts`, `src/lib/budget/nodes.ts`): a receita do mês e os preços da tabela
  da versão, só ao adicionar um serviço SINAPI (a "foto", P1); as seis operações nos nós, cada uma numa transação que
  sobe o `version` do rascunho, grava e recalcula em memória a partir dos custos guardados; as linhas que mudaram vão
  num `UPDATE ... FROM unnest(...)` só (P4). A troca de BDI/Impostos no cabeçalho usa o mesmo recálculo.
- **Busca** (`src/lib/queries/budget-search.ts`): no cadastro do mês da tabela da versão, por código ou descrição sem
  acento, com o custo e a marca "sem custo"/"sem preço" antes de escolher.
- **Tela:** a "Montagem" no detalhe do orçamento, com a árvore, a busca, o item livre e o resumo.

**Tech Stack:** Next.js 16 (server actions), Prisma 6.19 (`engineType = "client"`, `PrismaPg`, `Prisma.Decimal` =
decimal.js), zod 4, next-intl, lucide-react. Sem dependência nova.

## Global Constraints

- Spec: [2026-12-08-orcamentos-design.md](../specs/2026-12-08-orcamentos-design.md) §3 (Estrutura, O custo unitário,
  As contas), §4 (o nível da proposta), §6 e §7. Plano anterior:
  [2026-12-14-orcamentos-7c1-orcamento-existe.md](2026-12-14-orcamentos-7c1-orcamento-existe.md) (D1: o publicado não é
  guardado; D6: o BDI/Impostos recalcula na transação do cabeçalho).
- Da spec, literal (§3):
  - "Os grupos (etapas e subetapas) vão até 4 níveis, como o cronograma. Os serviços ficam nas pontas e podem chegar
    ao nível 5."
  - "O teto é de 5.000 linhas por versão, entre etapas, subetapas e serviços (`BUDGET_MAX_NODES`, decisão 15). O plano
    do 7c mede o cálculo e a tela com 5.000 linhas. Se a tela ficar lenta, ela abre com as etapas recolhidas."
  - "A busca procura pelo código ou pela descrição, na tabela do orçamento. A composição 'sem custo' aparece marcada
    na busca, antes de a pessoa escolher."
  - "A quantidade é maior que zero, com até 3 casas."
  - "A foto. O custo unitário é guardado na linha quando o serviço entra. Ele só muda pelo ajuste de insumo ou pela
    atualização de mês, que gera uma nova versão."
  - "A composição usa o custo publicado da tabela. Com insumos ajustados no orçamento, a conta é: publicado +
    Σ (quantidade explodida do insumo na composição × (preço do orçamento − preço da Caixa na mesma UF e regime)). A
    quantidade explodida é o produto dos coeficientes pelos níveis da receita. A conta é feita em decimal
    (`Prisma.Decimal`), sem arredondar no meio, e o resultado é arredondado a 2 casas uma vez só, no fim."
  - "A composição 'sem custo' (publicado 0) tem o custo calculado pela receita: os insumos, pelo preço do orçamento (o
    da Caixa ou o ajustado); as filhas com custo, pelo publicado delas, mais os ajustes; as filhas 'sem custo', pela
    própria receita, de forma recursiva e com detecção de ciclo. Enquanto faltar o preço de algum insumo da receita, a
    linha continua 'sem custo' e o orçamento não é aprovado."
  - "O insumo SINAPI como serviço usa o preço do orçamento (o da Caixa ou o ajustado). Sem preço naquela UF, ele fica
    'sem custo', com a mesma regra."
  - "custo da linha = round(qtd × custo unitário, 2). PU de venda = round(custo unitário × (1 + BDI) ÷ (1 − Impostos),
    2). preço da linha = round(qtd × PU de venda, 2). grupo = Σ das linhas abaixo (custo e preço); total = Σ dos grupos.
    impostos = round(preço total × Impostos, 2); BDI em R$ = preço total − custo total − impostos."
  - "Edição simultânea: a versão tem um campo `version`, e cada gravação usa `updateMany` condicionado a ele."
- Respostas do auditor à prévia (14/12), literal:
  - "Q1 SIM. Serviço só dentro de grupo, em níveis 2 a 5, e grupos em níveis 1 a 4. O §4 ('um serviço mais raso que
    o nível entra como está') pede que um grupo possa misturar subgrupos e serviços, então NÃO proíba a mistura."
  - "Q2 SIM, ↑↓ só dentro do mesmo pai. A troca com o vizinho são 2 gravações na mesma transação."
  - "Q4 SIM ao unnest, com o P4. [...] o JS é a fonte única da conta (decimal.js), e o SQL só grava."
  - "Q5 SIM: o custo 0 fica no rascunho e o negativo é recusado, com os tetos do P6."
  - "Q6 SIM à base 0, condicionado a uma MEDIDA." (feita; ver "A medida do Q6")
- Ajustes do auditor (P1–P9), literal:
  - "P1. [...] o motor de receita (explode, sem custo, preço) roda SÓ ao adicionar um serviço SINAPI; o recálculo de
    cada gravação usa o unitCost GUARDADO das outras linhas, nunca relê a tabela; a troca de BDI/Impostos recalcula só
    o PU, o preço e os totais. Ponha uma mutação: 'o recálculo relê o preço da tabela' tem de cair num caso em que o
    preço na tabela mudou depois que a linha entrou."
  - "P2. [...] toda entrada do motor é convertida com `new D(x.toString())` na fronteira, e o motor só aceita D; o
    arredondamento é EXPLÍCITO e um só, `toDecimalPlaces(2, D.ROUND_HALF_UP)`, num ajudante único usado por linha, PU,
    preço e impostos; mutação: trocar o D pelo Prisma.Decimal numa multiplicação tem de cair num caso de 3 níveis com
    mais de 20 dígitos significativos que muda o centavo."
  - "P3. [...] A detecção de ciclo vale também para o explode da composição COM custo, não só para a 'sem custo'.
    Ciclo → null, e a linha fica 'sem custo', nunca em laço. A carga por largura no pricing.ts usa um conjunto de
    visitados e um teto de níveis (sugiro 20). Tenha um caso para cada."
  - "P4. [...] `$executeRaw` com o template do Prisma.sql, NUNCA o Unsafe; os casts explícitos (`::text[]`,
    `::numeric[]`); o WHERE com `organizationId`, `versionId` e `id = ANY`; os ids vêm dos nós lidos na MESMA
    transação, depois do updateMany do version; o número de linhas gravadas tem de ser igual ao esperado, senão throw e
    rollback. Na lista de exceções do guia 03, ponha o motivo (5.000 updateMany = 5.000 idas ao Supabase). Faça o
    mesmo para a busca."
  - "P5. (a) Recebe o versionId (ou budgetId) e deriva no SERVIDOR a tabela e o mês da versão da empresa. Nunca aceite
    tableId nem mês do cliente. (b) O translate cobre maiúsculas E minúsculas acentuadas. Se o collate do banco for C, o
    lower() não abaixa 'Ç' nem 'Ã' [...] Normalize o termo do mesmo jeito. (c) Escape `%`, `_` e `\` do termo, com ESCAPE
    no LIKE. (d) Termo de no máximo 100 caracteres e no máximo 6 palavras; LIMIT 30. (e) LEFT JOIN no preço da tabela,
    porque o item pode estar sem preço. Teste 'escavacao' na prova local e na prova em produção."
  - "P6. [...] tetos no zod do item livre e da quantidade (proponha os números); o motor confere se cada valor cabe na
    sua coluna ANTES de gravar, e devolve o erro 'too_large', nunca o 22003 do Postgres; caso no check com o máximo que
    cabe e com +0,01."
  - "P7. [...] O cliente manda SÓ o kind, o code, a quantidade e o parentId. O nome, a unidade e o unitCost vêm do
    banco [...] O parentId é conferido como GROUP da MESMA versão e empresa, e o nível como pai + 1 ≤ 5. O mesmo vale
    para mover e apagar: o nó tem de ser da versão. Inclua um caso com o nó de outra versão e um com o de outra empresa."
  - "P8. [...] As linhas 'sem custo' (unitCost null) entram como 0 nas somas. O resumo e cada grupo mostram 'N linhas
    sem custo, fora do total'. [...] A versão grava os totais sem elas."
  - "P9. A medida (T5) informa o tempo e também o NÚMERO DE CONSULTAS por operação: abrir a página, 1 gravação com
    recálculo e a troca de BDI. [...] Se a gravação ler os 5.000 nós a cada clique, informe o tamanho lido."
  - Nit do 7c-1 que entra aqui: na tela SINAPI, a mensagem "em uso" aparece dentro da linha da tabela e aperta as
    colunas. Levar o erro para fora da tabela.
  - Notas para o 7c-3 (não entram): o grupo vazio na aprovação. E, com qualquer insumo ajustado na versão, toda
    composição publicada passa a depender do explode: sem receita, ela vira "sem custo" mesmo que o ajuste não esteja
    nela. Na medida do Q6, contar também as "publicadas sem receita no Analítico" (0 = caso teórico).
- O modo de trabalho (14/12, com o Eduardo fora): T1 a T4 com commit LOCAL e o APROVADO do auditor por task; a parte
  B da T5 (a semente e o Chrome locais, o push e o PR) espera uma caixa única com o Eduardo; a parte A da T5 (a medida,
  um script como os `check:*:db`) roda logo depois da T4, com commit local e o APROVADO do auditor, sem a caixa (decisão
  do auditor). Nada em produção, nada de push.
- Regras do repositório: `tenantDb` em tudo (o SQL cru só nas duas exceções novas, com o `organizationId` à mão, e
  registradas no guia 03); por id, `findFirst` + `updateMany`/`deleteMany`; i18n com as mesmas chaves nos dois
  idiomas; o guia de cada fonte mexida no mesmo commit; validações completas antes de cada commit, **com o servidor dev
  parado** (o `build` e o dev escrevem no `.next`).
- As validações completas: `npm run typecheck && npm run lint && npm run build && npm run check:isolation && npm run
  check:node && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:orcamentos &&
  npm run check:orcamentos:db`.
- A contagem das chaves (imprime: no pt, no en, só no pt, só no en; hoje `4528 4528 0 0`):

  ```bash
  node -e "const f=o=>Object.entries(o).flatMap(([k,v])=>v&&typeof v==='object'?f(v).map(x=>k+'.'+x):[k]);const p=new Set(f(require('./src/messages/pt.json'))),e=new Set(f(require('./src/messages/en.json')));console.log(p.size,e.size,[...p].filter(k=>!e.has(k)).length,[...e].filter(k=>!p.has(k)).length)"
  ```

## A medida do Q6 (14/12/2026, arquivo real, Postgres local)

Importação de SP nos dois regimes numa empresa temporária (apagada no fim, sobra 0), com uma consulta recursiva sobre a
receita do mês até 20 níveis:

| Tabela | Composições | Sem custo | Publicadas > 0 | Com insumo sem preço na receita explodida | Em ciclo | Profundidade máxima |
|---|---|---|---|---|---|---|
| SP Onerado | 10.710 | 2.194 | 8.516 | **0** (0 insumos) | 0 | 6 |
| SP Desonerado | 10.710 | 2.194 | 8.516 | **0** (0 insumos) | 0 | 6 |

A "base 0" do delta (o insumo ajustado sem preço da Caixa, numa composição publicada) é caso teórico: fica com um
comentário e um caso no check. O teto de 20 níveis da carga tem folga sobre os 6 medidos.

## O caso de precisão do P2

Achado por busca exaustiva (o aleatório com valores realistas não acha: precisa de uma sequência longa de 4 e 9):
publicado 1,00; receita de 3 níveis com coeficientes 1,3244467 × 0,0028147 × 0,7410113; o insumo de 10,00 ajustado
para 11,81. O exato é 1,00499999999999999999997: com 60 dígitos arredonda para **1,00**, com 20 dígitos (o padrão do
decimal.js) vira 1,0050000000000000000 e arredonda para **1,01**.

---


## Decisões deste plano

- **D1. A foto (P1).** O motor de receita (explosão, "sem custo", preço do insumo) só roda ao **adicionar um serviço
  SINAPI** (e, no 7c-3, ao ajustar um insumo e ao trocar de mês). Toda outra gravação, e a troca de BDI/Impostos, usa o
  `unitCost` **guardado** na linha e nunca relê a tabela. O que muda nelas é só o PU, o preço e os totais.
- **D2. A precisão (P2).** `export const D = Prisma.Decimal.clone({ precision: 60 })`. Tudo o que entra no motor passa
  por `toD(x) = new D(x.toString())`, e a conversão fica dentro do motor: o `priceBook(raw)` do `engine.ts` converte
  cada valor, e o `pricing.ts` passa os valores crus do Prisma (B3). O que vem do banco é um `Prisma.Decimal` de
  precisão 20, e `a.times(b)` usa a precisão de `a`. O arredondamento é um só,
  `money(x) = x.toDecimalPlaces(2, D.ROUND_HALF_UP)`, usado no custo unitário, no PU, no custo e no preço da linha e
  nos impostos. Nada mais arredonda.
- **D3. Ciclo e profundidade (P3).** `explode` e `compositionCost` levam o caminho das composições abertas: uma
  composição que aparece de novo no caminho devolve `null` (a linha fica "sem custo"), nunca um laço. A carga por
  largura em `pricing.ts` guarda as composições visitadas (a alcançada em duas profundidades, A → D e A → B → D,
  entra uma vez só: B5) e para em 20 níveis; o que passar disso fica sem receita e, portanto, sem custo. A medida do
  Q6 achou 0 ciclos e profundidade 6.
- **D4. A árvore (Q1, Q2, P7).**
  - Grupo: nível 1 (na raiz) a 4 (pai grupo de nível ≤ 3).
  - Serviço (composição, insumo ou item livre): nível 2 a 5, sempre dentro de um grupo.
  - Um grupo pode misturar subgrupos e serviços.
  - A ordem é o `position` entre irmãos; "subir" e "descer" trocam o `position` com o vizinho do mesmo pai, em 2
    gravações na mesma transação; um nó novo entra no fim.
  - Apagar um grupo leva os filhos (FK em `Cascade`).
  - Toda operação confere que o nó (e o pai) são da versão do rascunho, pelo `tenantDb`: nó de outra versão ou de
    outra empresa é `not_found`.
  - O teto é de 5.000 nós por versão (`BUDGET_MAX_NODES`), contado na transação, depois de subir o `version`.
- **D5. Os tetos (P6).**
  - Quantidade: > 0, até 9.999.999,999, com 3 casas.
  - Custo unitário do item livre: ≥ 0, até 999.999.999,99, com 2 casas.
  - Nome do grupo: até 160 caracteres. Descrição do item livre: até 500. Unidade: até 20.
  - Em execução, antes de gravar: custo unitário e PU cabem em `Decimal(14,2)` (até 999.999.999.999,99), e o custo e
    o preço de cada linha, de cada grupo e da versão cabem em `Decimal(16,2)` (até 99.999.999.999.999,99). Senão,
    `too_large`, com a transação desfeita, nunca o 22003 do Postgres.
  - O custo unitário de um serviço SINAPI é conferido antes do `create` (B6).
  - As casas da quantidade e do custo são decididas pelo texto do número, `String(n)`, nunca por `n × 10^p` (B2).
- **D6. Uma gravação (P1, P4).** Numa transação só:
  1. `updateMany` no rascunho, com `where { id, status: DRAFT, version }` e `data { version: +1 }`. Se der 0, a
     resposta é `not_found`, `no_draft` ou `conflict`, conforme a versão exista, esteja aprovada ou tenha outro
     `version`.
  2. A gravação do nó.
  3. O recálculo: os nós da versão lidos (só os campos de conta), cada serviço recalculado a partir do `unitCost` e
     da `quantity` guardados, os grupos somados de baixo para cima, e a versão.
  4. As linhas que mudaram, num `UPDATE ... FROM unnest(...)` só, com a contagem conferida.
  5. Os totais da versão.
  Um erro de validação depois do passo 1 lança uma exceção tipada, que desfaz a transação (e o `version`) e vira o
  código de erro.
- **D7. Os totais honestos (P8).** A linha "sem custo" (`unitCost` null) tem PU null e custo e preço 0; os grupos e a
  versão somam só as que têm custo. A leitura da árvore conta, por grupo e no total, quantas linhas estão sem custo, e
  a tela mostra "N linhas sem custo, fora do total".
- **D8. A busca (P5).** Recebe o id da versão e deriva no servidor a tabela e o mês (da empresa, pelo `tenantDb`). O
  termo é cortado em 100 caracteres e 6 palavras; cada palavra é procurada na descrição sem acento e em minúsculas (o
  `translate` cobre as maiúsculas e as minúsculas acentuadas, porque com o collate C o `lower()` não abaixa "Ç" nem
  "Ã"), com `%`, `_` e `\` escapados (`ESCAPE '\'`); um termo só de dígitos procura também pelo começo do código. O
  preço vem por `LEFT JOIN` na tabela da versão. São 30 resultados no máximo, a composição com publicado 0 marcada
  "sem custo" e o insumo sem preço marcado "sem preço". SQL cru com `Prisma.sql`/`Prisma.join`, na lista de exceções
  do guia 03.
- **D9. A tela.** A seção "Montagem" do detalhe troca o aviso do 7c-1. Ela tem a árvore numa tabela (código e
  descrição, unidade, quantidade, custo unitário, PU, custo e preço), os botões "+ Etapa" (e "+ Subetapa" no grupo),
  "+ Serviço" (o painel de busca), "+ Item livre", a quantidade editável, ↑↓ e apagar com confirmação, e o resumo
  (custo, BDI em R$, impostos em R$, preço final e as linhas sem custo). Sem rascunho, a montagem é só leitura. Abre
  com os grupos abertos. A medida da T5 decide se, acima de um número de linhas, ela abre recolhida.
- **D10. Quem faz o quê.** Montar e editar o rascunho: quem tem a tela `orcamentos` (spec §1), como o cabeçalho.

## Mapa dos arquivos

| Arquivo | Task | O quê |
|---|---|---|
| `src/lib/budget/engine.ts` | 1 | `D`, `toD`, `priceBook`, `money`, `explode`, `compositionCost`, `inputCost`, `lineMoney`, `rollUp`, `summary`, `fits` |
| `src/lib/budget/rules.ts` | 1 | `BUDGET_MAX_NODES`, os tetos, os zod dos nós |
| `scripts/check-orcamentos.ts` | 1 | os casos do motor |
| `src/lib/budget/pricing.ts` | 2 | a carga da receita e dos preços, por largura |
| `src/lib/budget/nodes.ts` | 2 | as seis operações, a transação, o recálculo e o `unnest` |
| `src/lib/budget/budgets.ts` | 2 | o `updateBudgetHeader` recalcula na mesma transação |
| `src/lib/queries/budget-tree.ts` | 2 | a árvore lida, com as contas "sem custo" |
| `scripts/check-orcamentos-db.ts` | 2, 3 | os casos de banco |
| `src/lib/queries/budget-search.ts` | 3 | a busca |
| `docs/guia/03-multi-tenancy.md` | 2, 3 | as duas exceções de SQL cru, com o motivo |
| `src/app/actions/budget-nodes.ts` | 4 | as actions dos nós e da busca |
| `src/components/orcamentos/budget-tree.tsx`, `budget-search-panel.tsx`, `budget-free-item-form.tsx` | 4 | a montagem |
| `src/app/[locale]/app/orcamentos/[id]/page.tsx` | 4 | a seção "Montagem" |
| `src/components/sinapi/delete-table-button.tsx` | 4 | o nit: o erro vira um aviso, fora da tabela |
| `src/messages/pt.json`, `en.json`, `CLAUDE.md`, `docs/guia/04-modulos-e-permissoes.md` | 4 | i18n e guia |
| `scripts/measure-budget.ts`, `package.json`, `docs/guia/06-antes-de-commitar.md` | 5 | a medida com 5.000 nós |
| `$S/7c2/seed-7c2.js`, `$S/7c2/7c2_tela.py` (fora do repositório) | 5 | a semente e a prova na tela |

---


### Antes das tasks: a branch e o commit do plano

Depois do APROVADO do auditor, com a pasta na `main` atualizada:

```bash
git switch main && git pull --ff-only && git switch -c feature/orcamentos-7c2
```

O plano vai para `docs/superpowers/plans/2026-12-14-orcamentos-7c2-montar-calcular.md`, num commit só de docs
("[Orçamentos] - Adiciona o plano do 7c-2 (montar e calcular)"), com as validações completas antes.

### Task 1: o motor puro e as regras dos nós

**Files:**
- Create: `src/lib/budget/engine.ts`
- Modify: `src/lib/budget/rules.ts` (os tetos e os zod dos nós)
- Modify: `scripts/check-orcamentos.ts` (6 casos)
- Create (fora do repositório): `$S/7c2/mutar-t1.py`

**Interfaces:**
- Produces (`src/lib/budget/engine.ts`, puro):
  - `D` (decimal.js com 60 dígitos), `type Dec`, `toD(x)`, `money(x: Dec): Dec`
  - `type RecipeLine = { kind: "INPUT" | "COMPOSITION"; code: string; coefficient: Dec }`
  - `type PriceBook = { recipes; inputPrice; compositionCost; adjusted }` (mapas por código, só `Dec`)
  - `type RawValue`, `type RawRecipeLine`, `type RawPriceBook` (as linhas como o Prisma as dá) e
    `priceBook(raw): PriceBook`, a fronteira: todo valor passa pelo `toD` aqui dentro (B3 do auditor)
  - `explode(book, code, path?): Map<string, Dec> | null`
  - `compositionCost(book, code, path?): Dec | null`, `inputCost(book, code): Dec | null`
  - `MAX_UNIT`, `MAX_TOTAL`, `class TooLarge`, `fits(x, max)`
  - `type LineMoney`, `lineMoney(quantity, unitCost, bdi, tax): LineMoney`
  - `type MoneyNode`, `type NodeMoney`, `rollUp(nodes, bdi, tax)`, `summary(totalCost, totalPrice, tax)`
- Produces (`src/lib/budget/rules.ts`): `BUDGET_MAX_NODES = 5000`, `BUDGET_GROUP_MAX_DEPTH = 4`,
  `BUDGET_SERVICE_MAX_DEPTH = 5`, `BUDGET_QUANTITY_MAX`, `BUDGET_FREE_COST_MAX`, `groupSchema`, `serviceSchema`,
  `freeItemSchema`, `nodeEditSchema`, `moveSchema` e os tipos `*Input`/saída.

- [ ] **Step 1: os casos, vermelhos**

Em `scripts/check-orcamentos.ts`, os imports:

```ts
import { Prisma } from "@prisma/client";
import {
  D,
  MAX_TOTAL,
  MAX_UNIT,
  TooLarge,
  compositionCost,
  explode,
  fits,
  inputCost,
  lineMoney,
  money,
  priceBook,
  rollUp,
  summary,
  toD,
  type MoneyNode,
  type PriceBook,
} from "../src/lib/budget/engine";
import {
  BUDGET_MAX_NODES,
  freeItemSchema,
  groupSchema,
  nodeEditSchema,
  serviceSchema,
} from "../src/lib/budget/rules";
```

Um ajudante, antes da lista `cases`:

```ts
type RecipeSpec = Record<string, ["INPUT" | "COMPOSITION", string, string][]>;

/** A price book for the engine cases, from plain strings, through the engine's own border (priceBook), like the rows
 *  pricing.ts reads. */
function book(v: {
  recipes?: RecipeSpec;
  inputs?: Record<string, string | null>;
  comps?: Record<string, string>;
  adjusted?: Record<string, string>;
}): PriceBook {
  return priceBook({
    recipes: Object.entries(v.recipes ?? {}).flatMap(([compositionCode, lines]) =>
      lines.map(([kind, itemCode, coefficient]) => ({ compositionCode, kind, itemCode, coefficient })),
    ),
    inputPrices: Object.entries(v.inputs ?? {}).map(([code, value]) => ({ code, value })),
    compositionCosts: Object.entries(v.comps ?? {}).map(([code, value]) => ({ code, value })),
    adjusted: Object.entries(v.adjusted ?? {}).map(([code, price]) => ({ code, price })),
  });
}

/** P → Q (2,5) and x (0,1234567); Q → R (0,3) and x (1,5); R → x (0,0000001) and y (4). */
const THREE_LEVELS: RecipeSpec = {
  P: [
    ["COMPOSITION", "Q", "2.5"],
    ["INPUT", "x", "0.1234567"],
  ],
  Q: [
    ["COMPOSITION", "R", "0.3"],
    ["INPUT", "x", "1.5"],
  ],
  R: [
    ["INPUT", "x", "0.0000001"],
    ["INPUT", "y", "4"],
  ],
};
```

No fim da lista `cases`:

```ts
  {
    name: "budget engine: explode multiplies the coefficients down three levels, never rounding; a cycle or no recipe is null",
    fn: () => {
      const b = book({ recipes: { ...THREE_LEVELS, S: [["COMPOSITION", "T", "1"]], T: [["COMPOSITION", "S", "1"]] } });
      const p = explode(b, "P");
      assert.ok(p);
      assert.equal(p.get("x")?.toString(), "3.873456775", "0,1234567 + 2,5 × (1,5 + 0,3 × 0,0000001)");
      assert.equal(p.get("y")?.toString(), "3", "2,5 × 0,3 × 4");
      assert.equal(explode(b, "S"), null, "S → T → S is a cycle: null, never a loop");
      assert.equal(explode(b, "Z"), null, "a composition without a recipe");
      assert.equal(explode(book({ recipes: { P: [["COMPOSITION", "Z", "1"]] } }), "P"), null, "a child without a recipe");
    },
  },
  {
    name: "budget engine: a published composition plus its adjusted inputs; 60 digits keep the cent (1,00, not 1,01)",
    fn: () => {
      const base = { recipes: THREE_LEVELS, inputs: { x: "10.00", y: "20.00" }, comps: { P: "100.00", Q: "5", R: "1" } };
      assert.equal(compositionCost(book(base), "P")?.toString(), "100", "no adjustment: the published cost");
      assert.equal(compositionCost(book({ comps: { L: "7.50" } }), "L")?.toString(), "7.5", "no adjustment, no recipe needed");
      const adjusted = compositionCost(book({ ...base, adjusted: { x: "12.00" } }), "P");
      assert.equal(adjusted?.toString(), "107.74691355", "100 + 3,873456775 × (12 − 10), not rounded");
      assert.equal(money(adjusted!).toFixed(2), "107.75");
      // Plan 7c-2, "O caso de precisão do P2": the exact value is 1,00499999999999999999997. The values come as the
      // database gives them, Prisma.Decimal with 20 digits: priceBook converts them at the border (the auditor's B3).
      const db = (s: string) => new Prisma.Decimal(s);
      const precise = compositionCost(
        priceBook({
          recipes: [
            { compositionCode: "A", kind: "COMPOSITION", itemCode: "B", coefficient: db("1.3244467") },
            { compositionCode: "B", kind: "COMPOSITION", itemCode: "C", coefficient: db("0.0028147") },
            { compositionCode: "C", kind: "INPUT", itemCode: "X", coefficient: db("0.7410113") },
          ],
          inputPrices: [{ code: "X", value: db("10.00") }],
          compositionCosts: [
            { code: "A", value: db("1.00") },
            { code: "B", value: db("5.00") },
            { code: "C", value: db("5.00") },
          ],
          adjusted: [{ code: "X", price: db("11.81") }],
        }),
        "A",
      );
      assert.equal(precise?.toString(), "1.00499999999999999999997");
      assert.equal(money(precise!).toFixed(2), "1.00", "with 20 digits this would be 1,01");
      assert.equal(new D("0.1").precision(), 1);
      assert.equal(D.precision, 60);
    },
  },
  {
    name: "budget engine: 'sem custo' by the recipe, recursively; a missing price keeps it null; cycles are null; base 0",
    fn: () => {
      const recipes: RecipeSpec = {
        ...THREE_LEVELS,
        N: [["INPUT", "x", "2"], ["COMPOSITION", "P", "0.5"], ["COMPOSITION", "M", "1"]],
        M: [["INPUT", "y", "3"]],
        U: [["INPUT", "nopr", "1"]],
        C1: [["COMPOSITION", "C2", "1"]],
        C2: [["COMPOSITION", "C1", "1"]],
        S: [["COMPOSITION", "T", "1"]],
        T: [["COMPOSITION", "S", "1"]],
        G: [["INPUT", "semcaixa", "2"]],
      };
      const comps = { P: "100.00", Q: "5", R: "1", N: "0", M: "0", U: "0", C1: "0", C2: "0", S: "10.00", T: "10.00", G: "50.00" };
      const inputs = { x: "10.00", y: "20.00", nopr: null, semcaixa: null };
      assert.equal(compositionCost(book({ recipes, comps, inputs }), "N")?.toString(), "130", "2 × 10 + 0,5 × 100 + 3 × 20");
      const adj = book({ recipes, comps, inputs, adjusted: { x: "12.00" } });
      assert.equal(compositionCost(adj, "N")?.toString(), "137.873456775", "the child P with its adjustment");
      assert.equal(compositionCost(adj, "U"), null, "an input without price: still 'sem custo'");
      assert.equal(compositionCost(book({ recipes, comps, inputs, adjusted: { nopr: "5" } }), "U")?.toString(), "5");
      assert.equal(compositionCost(adj, "C1"), null, "a cycle between 'sem custo' compositions");
      assert.equal(compositionCost(adj, "S"), null, "a cycle in a published one, once it is exploded (P3)");
      // The base 0 (Q6): the adjusted input without a Caixa price counts its whole price; measured 0 times in SP.
      assert.equal(compositionCost(book({ recipes, comps, inputs, adjusted: { semcaixa: "3" } }), "G")?.toString(), "56");
      assert.equal(compositionCost(adj, "NOPE"), null, "not in the table");
    },
  },
  {
    name: "budget engine: input cost; a line to the cent (PU 4 × CU at BDI 100 and taxes 50); too_large past the column",
    fn: () => {
      const b = book({ inputs: { x: "10.00", nopr: null }, adjusted: { x: "12.00" } });
      assert.equal(inputCost(b, "x")?.toString(), "12");
      assert.equal(inputCost(book({ inputs: { x: "10.00" } }), "x")?.toString(), "10");
      assert.equal(inputCost(b, "nopr"), null);
      assert.equal(inputCost(b, "absent"), null);
      const s1 = lineMoney(toD("2.5"), toD("107.75"), toD("25"), toD("8.65"));
      assert.deepEqual(
        [s1.unitPrice?.toFixed(2), s1.totalCost.toFixed(2), s1.totalPrice.toFixed(2)],
        ["147.44", "269.38", "368.60"],
        "PU = round(107,75 × 1,25 ÷ 0,9135); cost round(269,375) half up",
      );
      const four = lineMoney(toD("1"), toD("10.00"), toD("100"), toD("50"));
      assert.equal(four.unitPrice?.toFixed(2), "40.00");
      const none = lineMoney(toD("3"), null, toD("25"), toD("8.65"));
      assert.deepEqual([none.unitPrice, none.totalCost.toFixed(2), none.totalPrice.toFixed(2)], [null, "0.00", "0.00"]);
      assert.equal(fits(MAX_UNIT, MAX_UNIT), true);
      assert.equal(fits(MAX_UNIT.plus("0.01"), MAX_UNIT), false);
      assert.equal(fits(MAX_TOTAL, MAX_TOTAL), true);
      assert.equal(fits(MAX_TOTAL.plus("0.01"), MAX_TOTAL), false);
      assert.doesNotThrow(() => lineMoney(toD("1"), MAX_UNIT, toD("0"), toD("0")));
      assert.throws(() => lineMoney(toD("1"), MAX_UNIT.plus("0.01"), toD("0"), toD("0")), TooLarge);
      assert.throws(() => lineMoney(toD("100.001"), MAX_UNIT, toD("0"), toD("0")), TooLarge, "the line's total past (16,2)");
    },
  },
  {
    name: "budget engine: roll-up from the stored costs; lines without cost add 0 and count apart; the summary",
    fn: () => {
      const n = (id: string, parentId: string | null, kind: MoneyNode["kind"], quantity?: string, unitCost?: string | null) => ({
        id,
        parentId,
        kind,
        quantity: quantity === undefined ? null : toD(quantity),
        unitCost: unitCost === undefined || unitCost === null ? null : toD(unitCost),
      });
      const nodes: MoneyNode[] = [
        n("G1", null, "GROUP"),
        n("G2", "G1", "GROUP"),
        n("S1", "G2", "COMPOSITION", "2.5", "107.75"),
        n("S2", "G2", "INPUT", "1", null),
        n("S3", "G1", "COMPOSITION", "3", "10.00"),
        n("F", "G1", "FREE", "1", "0"),
      ];
      const r = rollUp(nodes, toD("25"), toD("8.65"));
      const show = (id: string) => {
        const m = r.byId.get(id)!;
        return [m.totalCost.toFixed(2), m.totalPrice.toFixed(2), m.noCost];
      };
      assert.deepEqual(show("G2"), ["269.38", "368.60", 1]);
      assert.deepEqual(show("G1"), ["299.38", "409.64", 1], "S1 + S3; S2 out of the total; F at 0 is not 'sem custo'");
      assert.deepEqual(show("S2"), ["0.00", "0.00", 1]);
      assert.deepEqual([r.totalCost.toFixed(2), r.totalPrice.toFixed(2), r.noCost], ["299.38", "409.64", 1]);
      const s = summary(r.totalCost, r.totalPrice, toD("8.65"));
      assert.deepEqual([s.taxes.toFixed(2), s.bdi.toFixed(2)], ["35.43", "74.83"], "taxes round(409,64 × 8,65%); BDI the rest");
      // 100 × MAX_UNIT = 99.999.999.999.999,00 fits; + 1,00 = 100.000.000.000.000,00 does not (the auditor's B1).
      const big = [n("G", null, "GROUP"), n("a", "G", "FREE", "100", MAX_UNIT.toFixed(2)), n("b", "G", "FREE", "1", "1.00")];
      assert.throws(() => rollUp(big, toD("0"), toD("0")), TooLarge, "a group past (16,2)");
    },
  },
  {
    name: "budget rules: the nodes (quantity above 0 with 3 places and its cap, the free item's cost, names, codes)",
    fn: () => {
      assert.equal(BUDGET_MAX_NODES, 5000);
      const svc = (v: object) => serviceSchema.safeParse({ parentId: "g1", kind: "COMPOSITION", code: "2001", quantity: 1, ...v });
      assert.equal(svc({}).data?.quantity, "1.000");
      assert.equal(svc({ quantity: 0 }).success, false, "zero is refused");
      assert.equal(svc({ quantity: -1 }).success, false);
      assert.equal(svc({ quantity: 1.0005 }).success, false, "four places are refused");
      assert.equal(svc({ quantity: 0.001 }).data?.quantity, "0.001");
      assert.equal(svc({ quantity: 9_999_999.999 }).data?.quantity, "9999999.999");
      assert.equal(svc({ quantity: 10_000_000 }).success, false);
      assert.equal(svc({ code: "20 01" }).success, false);
      assert.equal(svc({ kind: "FREE" }).success, false, "a free item goes through freeItemSchema");
      const free = (v: object) =>
        freeItemSchema.safeParse({ parentId: "g1", name: "Projeto", unit: "un", unitCost: 0, quantity: 1, ...v });
      assert.equal(free({}).data?.unitCost, "0.00", "0 stays in the draft (Q5)");
      assert.equal(free({ unitCost: -0.01 }).success, false);
      assert.equal(free({ unitCost: 999_999_999.99 }).data?.unitCost, "999999999.99");
      assert.equal(free({ unitCost: 343_065_156.54 }).data?.unitCost, "343065156.54", "decided on the text (B2)");
      assert.equal(free({ unitCost: 1.005 }).success, false, "three places in a cost are refused");
      assert.equal(free({ unitCost: 1_000_000_000 }).success, false);
      assert.equal(free({ name: " " }).success, false);
      assert.equal(free({ unit: "x".repeat(21) }).success, false);
      assert.equal(groupSchema.safeParse({ parentId: null, name: "x".repeat(161) }).success, false);
      assert.equal(groupSchema.parse({ parentId: "", name: " Fundação " }).parentId, null);
      assert.equal(nodeEditSchema.safeParse({}).success, false, "an edit changes something");
      assert.equal(nodeEditSchema.parse({ quantity: 2 }).quantity, "2.000");
    },
  },
```

Run: `npm run check:orcamentos`
Esperado: FAIL com `Cannot find module '../src/lib/budget/engine'`.

- [ ] **Step 2: `src/lib/budget/engine.ts`**

```ts
import { Prisma } from "@prisma/client";

/**
 * The budget engine (Orçamentos 7c-2, spec 2026-12-08 §3): the recipe explosion, the composition and input costs, a
 * line's money, the group and version totals. Pure: no database and no `server-only` (scripts/check-orcamentos.ts
 * imports it). Plan 7c-2, D1–D3, D5 and D7.
 */

/** decimal.js with 60 significant digits. Prisma's Decimal, and every value read from the database, has 20, and
 *  `a.times(b)` takes the precision of `a`: three levels of 7-place coefficients times a price can need more than 20
 *  digits, and cutting them in the middle moves the cent (plan 7c-2, "O caso de precisão do P2"). */
export const D = Prisma.Decimal.clone({ precision: 60 });
export type Dec = Prisma.Decimal;

const ZERO = new D(0);
const ONE = new D(1);
const HUNDRED = new D(100);

/** A value as the database gives it (Prisma.Decimal, 20 digits), a form value or a literal. */
export type RawValue = { toString(): string } | string | number;

/** The engine's only entry: any value as a 60-digit decimal (plan D2). */
export function toD(x: RawValue): Dec {
  return new D(x.toString());
}

/** The single rounding: two places, half up (spec §3, "arredondado a 2 casas uma vez só, no fim"). */
export function money(x: Dec): Dec {
  return x.toDecimalPlaces(2, D.ROUND_HALF_UP);
}

export type RecipeLine = { kind: "INPUT" | "COMPOSITION"; code: string; coefficient: Dec };

/** What the engine reads, by code. Built only by priceBook (below), where every value becomes a D. */
export type PriceBook = {
  /** The month's recipes by composition; missing = no recipe loaded. */
  recipes: ReadonlyMap<string, readonly RecipeLine[]>;
  /** The table's input prices; null = no price in this state and regime; missing = not in the table. */
  inputPrice: ReadonlyMap<string, Dec | null>;
  /** The table's published composition costs; 0 = "sem custo"; missing = not in the table. */
  compositionCost: ReadonlyMap<string, Dec>;
  /** The version's adjusted input prices (BudgetInputPrice, 7c-3). */
  adjusted: ReadonlyMap<string, Dec>;
};

/** A recipe line as the month's "Analítico" gives it. */
export type RawRecipeLine = { compositionCode: string; kind: "INPUT" | "COMPOSITION"; itemCode: string; coefficient: RawValue };

/** The rows src/lib/budget/pricing.ts reads, before the conversion: the recipe lines (in file order), the table's
 *  prices and the version's adjusted inputs. */
export type RawPriceBook = {
  recipes: Iterable<RawRecipeLine>;
  inputPrices: Iterable<{ code: string; value: RawValue | null }>;
  compositionCosts: Iterable<{ code: string; value: RawValue | null }>;
  adjusted: Iterable<{ code: string; price: RawValue }>;
};

/**
 * The engine's border (plan D2; the auditor's B3): EVERY value becomes a 60-digit D here, so no caller can hand the
 * engine a 20-digit Prisma.Decimal. A composition whose price row has no value is left out (not in the table).
 */
export function priceBook(raw: RawPriceBook): PriceBook {
  const recipes = new Map<string, RecipeLine[]>();
  for (const l of raw.recipes) {
    const line: RecipeLine = { kind: l.kind, code: l.itemCode, coefficient: toD(l.coefficient) };
    const list = recipes.get(l.compositionCode);
    if (list) list.push(line);
    else recipes.set(l.compositionCode, [line]);
  }
  const inputPrice = new Map<string, Dec | null>();
  for (const p of raw.inputPrices) inputPrice.set(p.code, p.value === null ? null : toD(p.value));
  const compositionCost = new Map<string, Dec>();
  for (const c of raw.compositionCosts) if (c.value !== null) compositionCost.set(c.code, toD(c.value));
  const adjusted = new Map<string, Dec>();
  for (const a of raw.adjusted) adjusted.set(a.code, toD(a.price));
  return { recipes, inputPrice, compositionCost, adjusted };
}

/**
 * The exploded quantity of each input in one unit of `code`: the product of the coefficients down the levels, never
 * rounded. null when a composition comes back on its own way down (a cycle) or has no recipe: the line stays "sem
 * custo", never a loop (plan D3).
 */
export function explode(book: PriceBook, code: string, path: ReadonlySet<string> = new Set()): Map<string, Dec> | null {
  if (path.has(code)) return null;
  const lines = book.recipes.get(code);
  if (!lines) return null;
  const down = new Set(path).add(code);
  const out = new Map<string, Dec>();
  for (const line of lines) {
    if (line.kind === "INPUT") {
      out.set(line.code, (out.get(line.code) ?? ZERO).plus(line.coefficient));
      continue;
    }
    const child = explode(book, line.code, down);
    if (!child) return null;
    for (const [input, qty] of child) out.set(input, (out.get(input) ?? ZERO).plus(qty.times(line.coefficient)));
  }
  return out;
}

/** The budget price of an input: the adjusted one, else the Caixa's; null without either (spec §3). */
export function inputCost(book: PriceBook, code: string): Dec | null {
  return book.adjusted.get(code) ?? book.inputPrice.get(code) ?? null;
}

/**
 * The cost of one unit of a composition, never rounded (the caller rounds once, with `money`).
 * - Published > 0: the published cost plus, for each adjusted input of its exploded recipe, quantity × (budget price −
 *   Caixa price).
 * - Published 0 ("sem custo"): by the recipe, the inputs at the budget price and the child compositions by this same
 *   rule.
 * null: not in the table, a cycle, no recipe, or an input without price (plan D3).
 */
export function compositionCost(book: PriceBook, code: string, path: ReadonlySet<string> = new Set()): Dec | null {
  if (path.has(code)) return null;
  const published = book.compositionCost.get(code);
  if (published === undefined) return null;
  if (published.gt(ZERO)) {
    if (book.adjusted.size === 0) return published;
    const exploded = explode(book, code, path);
    if (!exploded) return null;
    let cost = published;
    for (const [input, qty] of exploded) {
      const adjusted = book.adjusted.get(input);
      if (adjusted === undefined) continue;
      // The Caixa price is the base of the delta; without one, 0. The Q6 measure (plan 7c-2) found no published
      // composition whose exploded recipe has an input without price, in SP with both regimes: a theoretical edge.
      const caixa = book.inputPrice.get(input) ?? ZERO;
      cost = cost.plus(qty.times(adjusted.minus(caixa)));
    }
    return cost;
  }
  const lines = book.recipes.get(code);
  if (!lines) return null;
  const down = new Set(path).add(code);
  let cost = ZERO;
  for (const line of lines) {
    const unit = line.kind === "INPUT" ? inputCost(book, line.code) : compositionCost(book, line.code, down);
    if (unit === null) return null;
    cost = cost.plus(line.coefficient.times(unit));
  }
  return cost;
}

/** The largest values the columns hold: unit cost and PU in Decimal(14,2), the totals in Decimal(16,2) (plan D5). */
export const MAX_UNIT = new D("999999999999.99");
export const MAX_TOTAL = new D("99999999999999.99");

/** A value past its column: the write is undone and the answer is "too_large", never Postgres' 22003 (plan D5). */
export class TooLarge extends Error {
  constructor() {
    super("too_large");
    this.name = "TooLarge";
  }
}

export function fits(x: Dec, max: Dec): boolean {
  return x.lte(max);
}

export type LineMoney = { unitPrice: Dec | null; totalCost: Dec; totalPrice: Dec };

/**
 * A service line (spec §3): PU = round(CU × (1 + BDI) ÷ (1 − Impostos)); cost and price = round(qty × CU) and
 * round(qty × PU). Without a unit cost ("sem custo"), no PU and 0 in both (plan D7). BDI and taxes in percent.
 * Throws TooLarge when a value does not fit its column.
 */
export function lineMoney(quantity: Dec, unitCost: Dec | null, bdi: Dec, tax: Dec): LineMoney {
  if (unitCost === null) return { unitPrice: null, totalCost: ZERO, totalPrice: ZERO };
  const unitPrice = money(unitCost.times(ONE.plus(bdi.div(HUNDRED))).div(ONE.minus(tax.div(HUNDRED))));
  const totalCost = money(quantity.times(unitCost));
  const totalPrice = money(quantity.times(unitPrice));
  if (!fits(unitCost, MAX_UNIT) || !fits(unitPrice, MAX_UNIT) || !fits(totalCost, MAX_TOTAL) || !fits(totalPrice, MAX_TOTAL)) {
    throw new TooLarge();
  }
  return { unitPrice, totalCost, totalPrice };
}

/** What the roll-up reads of a node: its place, its kind and, for a service, the stored quantity and unit cost. */
export type MoneyNode = {
  id: string;
  parentId: string | null;
  kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
  quantity: Dec | null;
  unitCost: Dec | null;
};
/** A node's money; `noCost` counts the lines without a unit cost at or under it. */
export type NodeMoney = LineMoney & { noCost: number };

/**
 * Every node's money from the STORED unit costs and quantities (plan D1, never the table): each service by lineMoney,
 * each group as the sum of the nodes under it, and the version's totals. Lines without cost add 0 and count apart
 * (plan D7). Throws TooLarge when a sum does not fit Decimal(16,2).
 */
export function rollUp(
  nodes: readonly MoneyNode[],
  bdi: Dec,
  tax: Dec,
): { byId: Map<string, NodeMoney>; totalCost: Dec; totalPrice: Dec; noCost: number } {
  const children = new Map<string | null, MoneyNode[]>();
  for (const n of nodes) {
    const list = children.get(n.parentId);
    if (list) list.push(n);
    else children.set(n.parentId, [n]);
  }
  const byId = new Map<string, NodeMoney>();
  const sum = (list: readonly MoneyNode[]) => {
    let totalCost = ZERO;
    let totalPrice = ZERO;
    let noCost = 0;
    for (const child of list) {
      const m = visit(child);
      totalCost = totalCost.plus(m.totalCost);
      totalPrice = totalPrice.plus(m.totalPrice);
      noCost += m.noCost;
    }
    if (!fits(totalCost, MAX_TOTAL) || !fits(totalPrice, MAX_TOTAL)) throw new TooLarge();
    return { totalCost, totalPrice, noCost };
  };
  const visit = (n: MoneyNode): NodeMoney => {
    const m: NodeMoney =
      n.kind === "GROUP"
        ? { unitPrice: null, ...sum(children.get(n.id) ?? []) }
        : { ...lineMoney(n.quantity ?? ZERO, n.unitCost, bdi, tax), noCost: n.unitCost === null ? 1 : 0 };
    byId.set(n.id, m);
    return m;
  };
  return { byId, ...sum(children.get(null) ?? []) };
}

/** The version's summary (spec §3): taxes = round(price × Impostos); BDI in R$ = price − cost − taxes. */
export function summary(totalCost: Dec, totalPrice: Dec, tax: Dec): { cost: Dec; price: Dec; taxes: Dec; bdi: Dec } {
  const taxes = money(totalPrice.times(tax).div(HUNDRED));
  return { cost: totalCost, price: totalPrice, taxes, bdi: totalPrice.minus(totalCost).minus(taxes) };
}
```

- [ ] **Step 3: as regras dos nós, em `src/lib/budget/rules.ts`**

No fim do arquivo:

```ts
/** Spec §3 (decision 15): the most nodes (stages, sub-stages and services) one version holds. */
export const BUDGET_MAX_NODES = 5000;
/** Groups go from level 1 to 4; a service sits inside a group, from level 2 to 5 (spec §3; plan 7c-2, D4). */
export const BUDGET_GROUP_MAX_DEPTH = 4;
export const BUDGET_SERVICE_MAX_DEPTH = 5;
/** Plan 7c-2, D5: a quantity fits Decimal(14,3) with room; the free item's unit cost fits Decimal(14,2) with room
 *  for a PU of 4 × CU (BDI 100% and taxes 50%). The totals are checked by the engine before every write. */
export const BUDGET_QUANTITY_MAX = 9_999_999.999;
export const BUDGET_FREE_COST_MAX = 999_999_999.99;

/**
 * The number as text with exactly `p` places, or null when it has more (plan 7c-2, the auditor's B2). Decided on
 * `String(n)`, the shortest text that reads back as n: `n × 10^p` drifts above ~R$ 100 million (343.065.156,54 would be
 * refused). No sign and no exponent: the callers check the range first, and 1e-7 has more places than allowed anyway.
 */
function decimalText(n: number, p: number): string | null {
  const s = String(n);
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return frac.length <= p ? `${whole}.${frac.padEnd(p, "0")}` : null;
}

/** Spec §3: above 0, up to 3 places; kept as text with 3 places for the Decimal. */
const quantity = z
  .number()
  .gt(0)
  .max(BUDGET_QUANTITY_MAX)
  .refine((n) => decimalText(n, 3) !== null)
  .transform((n) => decimalText(n, 3)!);

/** The free item's unit cost: 0 stays in the draft (it only blocks the approval, 7c-3); a negative one is refused. */
const freeCost = z
  .number()
  .min(0)
  .max(BUDGET_FREE_COST_MAX)
  .refine((n) => decimalText(n, 2) !== null)
  .transform((n) => decimalText(n, 2)!);

const parentId = z.string().trim().min(1).max(64);

/** A stage or sub-stage: at the root (no parent) or inside a group. */
export const groupSchema = z.object({ parentId: optionalId, name: z.string().trim().min(1).max(160) });

/** A SINAPI service: the client sends only these four (plan 7c-2, P7); name, unit and unit cost come from the table. */
export const serviceSchema = z.object({
  parentId,
  kind: z.enum(["COMPOSITION", "INPUT"]),
  code: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z.-]{1,20}$/),
  quantity,
});

/** A free item (spec §3: projects, fees, mobilization, special equipment). */
export const freeItemSchema = z.object({
  parentId,
  name: z.string().trim().min(1).max(500),
  unit: z.string().trim().min(1).max(20),
  unitCost: freeCost,
  quantity,
});

/** An edit: a group's name; a service's quantity; a free item's name, unit, cost or quantity (nodes.ts checks which
 *  fields the node's kind takes). At least one field. */
export const nodeEditSchema = z
  .object({
    name: z.string().trim().min(1).max(500).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    unitCost: freeCost.optional(),
    quantity: quantity.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined));

export const moveSchema = z.enum(["up", "down"]);

export type GroupInput = z.input<typeof groupSchema>;
export type GroupData = z.output<typeof groupSchema>;
export type ServiceInput = z.input<typeof serviceSchema>;
export type ServiceData = z.output<typeof serviceSchema>;
export type FreeItemInput = z.input<typeof freeItemSchema>;
export type FreeItemData = z.output<typeof freeItemSchema>;
export type NodeEditInput = z.input<typeof nodeEditSchema>;
export type NodeEditData = z.output<typeof nodeEditSchema>;
```

(`optionalId` é o de cima, do 7c-1: `""` vira `null`.)

Run: `npm run check:orcamentos`
Esperado: PASS, 26 casos (20 + 6). E `npx --no-install tsc --noEmit` e o `eslint` dos dois arquivos, limpos.

- [ ] **Step 4: as mutações**

`$S/7c2/mutar-t1.py`, o esqueleto do `mutar-t3.py` do 7c-1 (aplica, roda `npm run check:orcamentos`, restaura, md5),
sobre `src/lib/budget/engine.ts`:

| Mutação | Trecho | Esperado |
|---|---|---|
| E1 (P2) | `cost = cost.plus(qty.times(adjusted.minus(caixa)));` → `cost = cost.plus(new Prisma.Decimal(qty.toString()).times(adjusted.minus(caixa)));` | PEGA no caso "60 digits keep the cent" (1,01) |
| E2 (P3) | no `explode`, sem a linha `if (path.has(code)) return null;` | PEGA (estoura a pilha no ciclo S → T) |
| E3 (P3) | no `compositionCost`, sem `if (path.has(code)) return null;` | PEGA (o ciclo C1 → C2 estoura a pilha) |
| E4 | na receita da "sem custo", `if (unit === null) return null;` → `if (unit === null) continue;` | PEGA ("a missing price keeps it null") |
| E5 | `money`: `D.ROUND_HALF_UP` → `D.ROUND_DOWN` | PEGA (269,375 → 269,37) |
| E6 | no `explode`, `qty.times(line.coefficient)` → `qty` | PEGA (x deixa de ser 3,873456775) |
| E7 (P8) | no `rollUp`, `noCost: n.unitCost === null ? 1 : 0` → `noCost: 0` | PEGA no caso do roll-up |
| E8 (D5) | no `lineMoney`, o `if (!fits(...)) throw` removido | PEGA ("too_large past the column") |
| E9 (Q6) | `const caixa = book.inputPrice.get(input) ?? ZERO;` → `?? adjusted;` | PEGA no caso da base 0 (56 viraria 50) |
| E10 | no `compositionCost`, `if (book.adjusted.size === 0) return published;` removido | PEGA ("no adjustment, no recipe needed": sem receita, o explode daria null) |
| E11 (B2) | `rules.ts`: no `freeCost`, `.refine((n) => decimalText(n, 2) !== null)` → `.refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6)` (a regra antiga) | PEGA (343.065.156,54 recusado) |
| E12 (B3) | no `priceBook`, cada `toD(v)` → `(typeof v === "string" ? toD(v) : (v as Dec))` (o valor do banco passa cru, as strings dos outros casos continuam convertidas) | PEGA no caso "60 digits keep the cent" (o publicado com 20 dígitos dá 1,01) |

Esperado: E1–E12 PEGAM, cada uma no caso indicado; md5 OK.

- [ ] **Step 5: validar e commitar**

Run (com o servidor dev parado): as validações completas. Esperado: verde; `check:orcamentos` 26.

```bash
git add src/lib/budget/engine.ts src/lib/budget/rules.ts scripts/check-orcamentos.ts
git commit -F - <<'EOF'
[Orçamentos] - Adiciona o motor do orçamento (receita, custo, contas e totais)

O que muda:
- src/lib/budget/engine.ts: a fronteira (priceBook converte todo valor do banco), a
  explosão da receita, o custo da composição (publicado
  + ajustes, ou pela receita quando "sem custo"), o insumo, a linha ao centavo e os
  totais, em decimal de 60 dígitos com um arredondamento só; ciclo vira "sem custo".
- As regras dos nós (níveis, teto de 5.000, quantidade e item livre) no rules.ts.
- 6 casos no check:orcamentos (26), com o caso de precisão de 3 níveis; mutações no
  scratchpad.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```


### Task 2: a carga de preços, as gravações dos nós e o recálculo

**Files:**
- Create: `src/lib/budget/pricing.ts`
- Create: `src/lib/budget/nodes.ts`
- Create: `src/lib/queries/budget-tree.ts`
- Modify: `src/lib/budget/budgets.ts` (o `updateBudgetHeader` recalcula; o erro `too_large`)
- Modify: `src/app/actions/budgets.ts` (o `too_large` no tipo do resultado do cabeçalho)
- Modify: `src/messages/pt.json`, `en.json` (`orcamentos.form.error.too_large`)
- Modify: `scripts/check-orcamentos-db.ts` (casos 28 a 39)
- Modify: `docs/guia/03-multi-tenancy.md` (a exceção de SQL cru do recálculo)
- Create (fora do repositório): `$S/7c2/mutar-t2.py`

**Interfaces:**
- Consumes: Task 1 (`toD`, `money`, `compositionCost`, `inputCost`, `rollUp`, `TooLarge`, `fits`, `MAX_UNIT`,
  `priceBook`, `type Dec`, `type PriceBook`, `type RawRecipeLine`, os tetos e os tipos `GroupData`, `ServiceData`, `FreeItemData`, `NodeEditData`).
- Produces:
  - `pricing.ts`: `RECIPE_MAX_LEVELS = 20`; `priceBookFor(tx, v: { versionId; tableId; month }, root: { kind; code })`
  - `nodes.ts`: `type NodeError`, `type NodeResult`; `addGroup`, `addService`, `addFreeItem`, `updateNode`, `moveNode`,
    `deleteNode` (todas `(organizationId, versionId, expectedVersion, ...) => Promise<NodeResult>`); `recompute(tx,
    organizationId, draft)`; `writeNodeMoney(tx, organizationId, versionId, rows)`; `class BudgetWriteMismatch`
  - `budget-tree.ts`: `type TreeNode`, `type BudgetTree`, `getBudgetTree(organizationId, versionId)`
  - `updateBudgetHeader` ganha o erro `"too_large"`.

- [ ] **Step 1: os casos 28 a 39, vermelhos**

Em `scripts/check-orcamentos-db.ts`, os imports novos:

```ts
import { toD, lineMoney, money } from "@/lib/budget/engine";
import {
  BudgetWriteMismatch,
  addFreeItem,
  addGroup,
  addService,
  deleteNode,
  moveNode,
  updateNode,
  writeNodeMoney,
} from "@/lib/budget/nodes";
import { getBudgetTree } from "@/lib/queries/budget-tree";
import { freeItemSchema, groupSchema, nodeEditSchema, serviceSchema } from "@/lib/budget/rules";
import { compositionCost as fixtureCompositionCost, inputPrice as fixtureInputPrice } from "./lib/sinapi-fixture";
```

(se `compositionCost` e `inputPrice` da planilha já estiverem importados com esses nomes, use os de lá e tire os
apelidos.)

Os ajudantes, depois dos do 7c-1:

```ts
const AUG = new Date("2026-08-10T15:00:00Z");
const g = (parentId: string | null, name: string) => groupSchema.parse({ parentId: parentId ?? "", name });
const svc = (parentId: string, kind: "COMPOSITION" | "INPUT", code: string, quantity: number) =>
  serviceSchema.parse({ parentId, kind, code, quantity });
const free = (parentId: string, name: string, unitCost: number, quantity: number) =>
  freeItemSchema.parse({ parentId, name, unit: "un", unitCost, quantity });
/** A new budget on table A with BDI 25 and taxes 8,65, and its draft version (version 0). */
async function draftOn(tableId: string, org = ctx.orgA) {
  const made = await createBudget(org, OWNER, newBudget(tableId), AUG);
  assert.ok(made.ok);
  const v = await prisma.budgetVersion.findFirst({ where: { budgetId: made.id, organizationId: org } });
  assert.ok(v);
  return { budgetId: made.id, versionId: v.id };
}
/** The nodes of a version, by name. */
async function nodesOf(versionId: string, org = ctx.orgA) {
  const rows = await prisma.budgetNode.findMany({ where: { versionId, organizationId: org } });
  return new Map(rows.map((r) => [r.name, r]));
}
const SP = (code: string) => fixtureInputPrice(code, "SP", "ONERADO");
const SPC = (code: string) => fixtureCompositionCost(code, "SP", "ONERADO");
/** Raw catalog rows in table A's month (or another month), like the fixture's import: an item, its price in table A
 *  and a recipe. Only codes the fixture does not use (3xxx, 4xxx, 5xxx, 9xxx). */
async function tableA() {
  return (await prisma.sinapiTable.findFirst({ where: { id: tables.a, organizationId: ctx.orgA } }))!;
}
async function catalogItem(code: string, description: string, kind: "COMPOSITION" | "INPUT", month?: Date) {
  const t = await tableA();
  await prisma.sinapiItem.create({
    data: { organizationId: ctx.orgA, month: month ?? t.month, kind, code, description, unit: "M3", importId: t.importId },
  });
}
async function priceInA(kind: "COMPOSITION" | "INPUT", code: string, value: string) {
  await prisma.sinapiPrice.create({ data: { organizationId: ctx.orgA, tableId: tables.a, kind, code, value } });
}
async function recipeInA(code: string, lines: ["INPUT" | "COMPOSITION", string, string][]) {
  const t = await tableA();
  await prisma.sinapiRecipeLine.createMany({
    data: lines.map(([kind, itemCode, coefficient], i) => ({
      organizationId: ctx.orgA,
      month: t.month,
      compositionCode: code,
      position: i + 1,
      kind,
      itemCode,
      coefficient,
      importId: t.importId,
    })),
  });
}
```

Os casos, depois do último:

```ts
check("nodes: stages and SINAPI services; name, unit and cost come from the table; the totals by group and version", async () => {
  const { versionId } = await draftOn(tables.a);
  let v = 0;
  const step = async (r: Promise<{ ok: boolean; version?: number }>) => {
    const out = await r;
    assert.ok(out.ok, JSON.stringify(out));
    v = out.version!;
  };
  await step(addGroup(ctx.orgA, versionId, v, g(null, "Fundação")));
  const fund = (await nodesOf(versionId)).get("Fundação")!;
  await step(addGroup(ctx.orgA, versionId, v, g(fund.id, "Sapatas")));
  const sap = (await nodesOf(versionId)).get("Sapatas")!;
  await step(addService(ctx.orgA, versionId, v, svc(sap.id, "COMPOSITION", "2001", 2.5)));
  await step(addService(ctx.orgA, versionId, v, svc(fund.id, "INPUT", "1005", 4)));
  await step(addService(ctx.orgA, versionId, v, svc(sap.id, "COMPOSITION", "2004", 1)));
  assert.equal(v, 5, "every write raised the version once");
  const by = await nodesOf(versionId);
  const c2001 = by.get("COMPOSICAO SINTETICA 2001")!;
  assert.deepEqual([c2001.unit, c2001.depth, c2001.unitCost?.toFixed(2), c2001.noCost], ["M2", 3, SPC("2001").toFixed(2), false]);
  assert.equal(by.get("INSUMO SINTETICO 1005")?.unitCost?.toFixed(2), SP("1005")!.toFixed(2));
  const c2004 = by.get("COMPOSICAO SINTETICA 2004 SEM CUSTO")!;
  assert.deepEqual([c2004.unitCost, c2004.noCost, c2004.unitPrice], [null, true, null], "1999 has no price: 'sem custo'");
  const l1 = lineMoney(toD("2.5"), toD(SPC("2001")), toD("25"), toD("8.65"));
  const l2 = lineMoney(toD("4"), toD(SP("1005")!), toD("25"), toD("8.65"));
  assert.equal(c2001.totalPrice.toFixed(2), l1.totalPrice.toFixed(2));
  assert.equal(by.get("Sapatas")?.totalPrice.toFixed(2), l1.totalPrice.toFixed(2), "the line without cost adds 0");
  assert.equal(by.get("Fundação")?.totalCost.toFixed(2), l1.totalCost.plus(l2.totalCost).toFixed(2));
  const version = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(version?.totalPrice.toFixed(2), l1.totalPrice.plus(l2.totalPrice).toFixed(2));
  const tree = await getBudgetTree(ctx.orgA, versionId);
  assert.deepEqual(
    tree?.nodes.map((n) => `${n.depth}:${n.name}`),
    ["1:Fundação", "2:Sapatas", "3:COMPOSICAO SINTETICA 2001", "3:COMPOSICAO SINTETICA 2004 SEM CUSTO", "2:INSUMO SINTETICO 1005"],
  );
  assert.equal(tree?.nodes.find((n) => n.name === "Sapatas")?.noCostBelow, 1);
  assert.equal(tree?.summary.noCost, 1);
  assert.equal(tree?.version, 5);
});

check("nodes: groups to level 4 and services to 5, inside a group; a parent of another version or company is not_found", async () => {
  const { versionId } = await draftOn(tables.a);
  let v = 0;
  let parent: string | null = null;
  for (const name of ["L1", "L2", "L3", "L4"]) {
    const r = await addGroup(ctx.orgA, versionId, v, g(parent, name));
    assert.ok(r.ok);
    v = r.version;
    parent = (await nodesOf(versionId)).get(name)!.id;
  }
  assert.deepEqual(await addGroup(ctx.orgA, versionId, v, g(parent, "L5")), { ok: false, error: "too_deep" });
  const deep = await addService(ctx.orgA, versionId, v, svc(parent!, "COMPOSITION", "2002", 1));
  assert.ok(deep.ok, "a service at level 5");
  v = deep.version;
  const service = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2002")!;
  assert.deepEqual(await addService(ctx.orgA, versionId, v, svc(service.id, "INPUT", "1001", 1)), {
    ok: false,
    error: "not_found",
  });
  const other = await draftOn(tables.a);
  const r1 = await addGroup(ctx.orgA, other.versionId, 0, g(null, "Outra"));
  assert.ok(r1.ok);
  const otherGroup = (await nodesOf(other.versionId)).get("Outra")!;
  assert.deepEqual(await addService(ctx.orgA, versionId, v, svc(otherGroup.id, "INPUT", "1001", 1)), {
    ok: false,
    error: "not_found",
  });
  assert.deepEqual(await addGroup(ctx.orgB, versionId, v, g(null, "Da B")), { ok: false, error: "not_found" });
  assert.deepEqual(await addService(ctx.orgA, versionId, v, svc(parent!, "COMPOSITION", "9999", 1)), {
    ok: false,
    error: "not_in_table",
  });
  const after = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(after?.version, v, "the refused writes rolled the version back");
});

check("nodes: a stale version is conflict and writes nothing; an approved version is no_draft", async () => {
  const { versionId } = await draftOn(tables.a);
  assert.ok((await addGroup(ctx.orgA, versionId, 0, g(null, "A"))).ok);
  assert.deepEqual(await addGroup(ctx.orgA, versionId, 0, g(null, "B")), { ok: false, error: "conflict" });
  assert.equal((await nodesOf(versionId)).has("B"), false);
  await prisma.budgetVersion.updateMany({ where: { id: versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
  assert.deepEqual(await addGroup(ctx.orgA, versionId, 1, g(null, "C")), { ok: false, error: "no_draft" });
});

check("nodes: the photo — a table price changed after the line went in never moves it; only adding reads the table", async () => {
  const { versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2003", 1));
  assert.ok(r.ok);
  const where = { organizationId: ctx.orgA, tableId: tables.a, kind: "COMPOSITION" as const, code: "2003" };
  await prisma.sinapiPrice.updateMany({ where, data: { value: "999.99" } });
  try {
    const line = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2003")!;
    r = await updateNode(ctx.orgA, versionId, r.version, line.id, nodeEditSchema.parse({ quantity: 2 }));
    assert.ok(r.ok);
    const kept = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2003")!;
    assert.equal(kept.unitCost?.toFixed(2), SPC("2003").toFixed(2), "the stored unit cost, not the new table price");
    assert.equal(kept.totalCost.toFixed(2), money(toD(SPC("2003")).times(2)).toFixed(2));
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2003", 1));
    assert.ok(r.ok);
    const lines = await prisma.budgetNode.findMany({ where: { versionId, organizationId: ctx.orgA, code: "2003" } });
    assert.deepEqual(lines.map((l) => l.unitCost?.toFixed(2)).sort(), [SPC("2003").toFixed(2), "999.99"].sort());
  } finally {
    await prisma.sinapiPrice.updateMany({ where, data: { value: SPC("2003").toFixed(2) } });
  }
});

check("nodes: edits by kind; up and down swap with the sibling; deleting a group takes its children and its totals", async () => {
  const { versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  r = await addFreeItem(ctx.orgA, versionId, r.version, free(gid, "Projeto", 0, 1));
  assert.ok(r.ok);
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "INPUT", "1001", 3));
  assert.ok(r.ok);
  const by = await nodesOf(versionId);
  const projeto = by.get("Projeto")!;
  const input = by.get("INSUMO SINTETICO 1001")!;
  assert.equal(projeto.unitCost?.toFixed(2), "0.00", "a free item at 0 stays in the draft");
  r = await updateNode(ctx.orgA, versionId, r.version, projeto.id, nodeEditSchema.parse({ unitCost: 1500, name: "Projeto executivo" }));
  assert.ok(r.ok);
  assert.deepEqual(await updateNode(ctx.orgA, versionId, r.version, input.id, nodeEditSchema.parse({ name: "x" })), {
    ok: false,
    error: "invalid",
  });
  assert.deepEqual(await updateNode(ctx.orgA, versionId, r.version, gid, nodeEditSchema.parse({ quantity: 1 })), {
    ok: false,
    error: "invalid",
  });
  r = await moveNode(ctx.orgA, versionId, r.version, input.id, "up");
  assert.ok(r.ok);
  const order = (await getBudgetTree(ctx.orgA, versionId))!.nodes.map((n) => n.name);
  assert.deepEqual(order, ["G", "INSUMO SINTETICO 1001", "Projeto executivo"]);
  const before = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.ok(before && before.totalCost.gt(0));
  r = await deleteNode(ctx.orgA, versionId, r.version, gid);
  assert.ok(r.ok);
  assert.equal(await prisma.budgetNode.count({ where: { versionId, organizationId: ctx.orgA } }), 0);
  const after = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.deepEqual([after?.totalCost.toFixed(2), after?.totalPrice.toFixed(2)], ["0.00", "0.00"]);
});

check("nodes: too_many at 5.000 and too_large past the column, both undone (version and rows)", async () => {
  const { versionId } = await draftOn(tables.a);
  await prisma.budgetNode.createMany({
    data: Array.from({ length: 4999 }, (_, i) => ({
      organizationId: ctx.orgA,
      versionId,
      position: i + 1,
      depth: 1,
      kind: "GROUP" as const,
      name: `G${i + 1}`,
    })),
  });
  const r = await addGroup(ctx.orgA, versionId, 0, g(null, "the 5.000th"));
  assert.ok(r.ok);
  assert.deepEqual(await addGroup(ctx.orgA, versionId, r.version, g(null, "the 5.001st")), { ok: false, error: "too_many" });
  const big = await draftOn(tables.a);
  const b1 = await addGroup(ctx.orgA, big.versionId, 0, g(null, "G"));
  assert.ok(b1.ok);
  const gid = (await nodesOf(big.versionId)).get("G")!.id;
  assert.deepEqual(await addFreeItem(ctx.orgA, big.versionId, b1.version, free(gid, "Grande", 999_999_999.99, 9_999_999.999)), {
    ok: false,
    error: "too_large",
  });
  assert.equal((await nodesOf(big.versionId)).has("Grande"), false);
  const v = await prisma.budgetVersion.findFirst({ where: { id: big.versionId, organizationId: ctx.orgA } });
  assert.equal(v?.version, b1.version);
});

check("header: BDI and taxes recompute every line's PU and price from the stored costs, in one statement", async () => {
  const { budgetId, versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  for (const code of ["2001", "2002", "2003"]) {
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", code, 1.5));
    assert.ok(r.ok);
  }
  const h = await updateBudgetHeader(ctx.orgA, OWNER, budgetId, r.version, header({ bdi: 30, tax: 10 }));
  assert.ok(h.ok);
  const lines = await prisma.budgetNode.findMany({ where: { versionId, organizationId: ctx.orgA, kind: "COMPOSITION" } });
  for (const l of lines) {
    const m = lineMoney(toD("1.5"), toD(l.unitCost!), toD("30"), toD("10"));
    assert.deepEqual([l.unitPrice?.toFixed(2), l.totalPrice.toFixed(2)], [m.unitPrice?.toFixed(2), m.totalPrice.toFixed(2)]);
  }
  const sum = lines.reduce((s, l) => s.plus(toD(l.totalPrice)), toD(0));
  const version = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(version?.totalPrice.toFixed(2), sum.toFixed(2));
});

check("nodes: the one-statement write counts its rows: another version's or company's node is refused, rolled back", async () => {
  const mine = await draftOn(tables.a);
  const r = await addGroup(ctx.orgA, mine.versionId, 0, g(null, "Minha"));
  assert.ok(r.ok);
  const theirs = await draftOn(tables.b, ctx.orgB);
  const rb = await addGroup(ctx.orgB, theirs.versionId, 0, g(null, "Da B"));
  assert.ok(rb.ok);
  const theirNode = (await nodesOf(theirs.versionId, ctx.orgB)).get("Da B")!;
  const row = { id: theirNode.id, unitPrice: null, totalCost: toD("1"), totalPrice: toD("1") };
  await assert.rejects(
    prisma.$transaction((tx) => writeNodeMoney(tx, ctx.orgA, mine.versionId, [row])),
    BudgetWriteMismatch,
  );
  await assert.rejects(
    prisma.$transaction((tx) => writeNodeMoney(tx, ctx.orgB, mine.versionId, [row])),
    BudgetWriteMismatch,
    "the right company but another version",
  );
  const still = await prisma.budgetNode.findFirst({ where: { id: theirNode.id, organizationId: ctx.orgB } });
  assert.equal(still?.totalCost.toFixed(2), "0.00");
  const mineNode = (await nodesOf(mine.versionId)).get("Minha")!;
  assert.deepEqual(await deleteNode(ctx.orgA, theirs.versionId, 0, mineNode.id), { ok: false, error: "not_found" });
  assert.deepEqual(await deleteNode(ctx.orgA, mine.versionId, r.version, theirNode.id), { ok: false, error: "not_found" });
});

check("pricing: a recipe cycle in the month loads without a loop, and the line stays 'sem custo' when it is exploded", async () => {
  const { versionId } = await draftOn(tables.a);
  const month = (await prisma.sinapiTable.findFirst({ where: { id: tables.a, organizationId: ctx.orgA } }))!.month;
  const importId = (await prisma.sinapiTable.findFirst({ where: { id: tables.a, organizationId: ctx.orgA } }))!.importId;
  // 2002 → 2001, and 2001 → 2002 is already in the fixture: a cycle, only in this month of company A.
  const extra = await prisma.sinapiRecipeLine.create({
    data: { organizationId: ctx.orgA, month, compositionCode: "2002", position: 99, kind: "COMPOSITION", itemCode: "2001", coefficient: "1", importId },
  });
  try {
    await prisma.budgetInputPrice.create({ data: { organizationId: ctx.orgA, versionId, code: "1001", price: "50.00" } });
    let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
    assert.ok(r.ok);
    const gid = (await nodesOf(versionId)).get("G")!.id;
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2001", 1));
    assert.ok(r.ok, "no loop");
    const line = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2001")!;
    assert.deepEqual([line.unitCost, line.noCost], [null, true], "the cycle, exploded for the adjustment: 'sem custo'");
  } finally {
    await prisma.sinapiRecipeLine.deleteMany({ where: { id: extra.id, organizationId: ctx.orgA } });
  }
});

check("nodes: a node of ANOTHER DRAFT of the same company is not_found for update, move and delete, and stays intact (P7)", async () => {
  const one = await draftOn(tables.a);
  const two = await draftOn(tables.a);
  const r1 = await addGroup(ctx.orgA, one.versionId, 0, g(null, "Do rascunho 1"));
  assert.ok(r1.ok);
  let r2 = await addGroup(ctx.orgA, two.versionId, 0, g(null, "Primeira"));
  assert.ok(r2.ok);
  r2 = await addGroup(ctx.orgA, two.versionId, r2.version, g(null, "Segunda"));
  assert.ok(r2.ok);
  const theirs = (await nodesOf(two.versionId)).get("Segunda")!;
  const notFound = { ok: false, error: "not_found" };
  const edit = nodeEditSchema.parse({ name: "Mudado" });
  assert.deepEqual(await updateNode(ctx.orgA, one.versionId, r1.version, theirs.id, edit), notFound);
  assert.deepEqual(await moveNode(ctx.orgA, one.versionId, r1.version, theirs.id, "up"), notFound);
  assert.deepEqual(await moveNode(ctx.orgA, one.versionId, r1.version, theirs.id, "down"), notFound);
  assert.deepEqual(await deleteNode(ctx.orgA, one.versionId, r1.version, theirs.id), notFound);
  const after = (await nodesOf(two.versionId)).get("Segunda");
  assert.deepEqual([after?.name, after?.position], ["Segunda", 2], "the other draft's node: same name, same place, still there");
  const v1 = await prisma.budgetVersion.findFirst({ where: { id: one.versionId, organizationId: ctx.orgA } });
  assert.equal(v1?.version, r1.version, "the refused writes rolled the version back");
});

check("pricing: a composition reached at two depths (A → D and A → B → D) loads once; the exploded quantity is right (P3)", async () => {
  const { versionId } = await draftOn(tables.a);
  for (const [code, name] of [["5001", "LOSANGO A"], ["5002", "LOSANGO B"], ["5003", "LOSANGO D"]] as const) {
    await catalogItem(code, name, "COMPOSITION");
  }
  await catalogItem("5101", "INSUMO DO LOSANGO X", "INPUT");
  await catalogItem("5102", "INSUMO DO LOSANGO Y", "INPUT");
  await priceInA("COMPOSITION", "5001", "100.00");
  await priceInA("COMPOSITION", "5002", "20.00");
  await priceInA("COMPOSITION", "5003", "7.00");
  await priceInA("INPUT", "5101", "10.00");
  await priceInA("INPUT", "5102", "3.00");
  await recipeInA("5001", [["COMPOSITION", "5003", "2"], ["COMPOSITION", "5002", "3"]]);
  await recipeInA("5002", [["COMPOSITION", "5003", "0.5"]]);
  await recipeInA("5003", [["INPUT", "5101", "1.5"], ["INPUT", "5102", "4"]]);
  await prisma.budgetInputPrice.create({ data: { organizationId: ctx.orgA, versionId, code: "5101", price: "12.00" } });
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "5001", 1));
  assert.ok(r.ok);
  // X in one A: 2 × 1,5 (A → D) + 3 × 0,5 × 1,5 (A → B → D) = 5,25; 100 + 5,25 × (12 − 10) = 110,50. D loaded twice
  // would double its lines: 10,5 × 2 → 121,00.
  assert.equal((await nodesOf(versionId)).get("LOSANGO A")?.unitCost?.toFixed(2), "110.50");
});

check("nodes: a SINAPI unit cost past Decimal(14,2) is too_large before the create, never Postgres' 22003 (P6)", async () => {
  const { versionId } = await draftOn(tables.a);
  await catalogItem("4001", "COMPOSICAO GIGANTE", "COMPOSITION");
  await catalogItem("4101", "INSUMO DA GIGANTE", "INPUT");
  await priceInA("COMPOSITION", "4001", "999999999999.99");
  await priceInA("INPUT", "4101", "1.00");
  await recipeInA("4001", [["INPUT", "4101", "1"]]);
  await prisma.budgetInputPrice.create({ data: { organizationId: ctx.orgA, versionId, code: "4101", price: "2.00" } });
  const r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  // 999.999.999.999,99 + 1 × (2 − 1) = 1.000.000.000.000,99: one digit past the column.
  assert.deepEqual(await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "4001", 1)), {
    ok: false,
    error: "too_large",
  });
  assert.equal((await nodesOf(versionId)).has("COMPOSICAO GIGANTE"), false);
  const v = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(v?.version, r.version, "rolled back");
});
```

Run: `npm run check:orcamentos:db`
Esperado: FAIL com `Cannot find module '@/lib/budget/nodes'`.

- [ ] **Step 2: `src/lib/budget/pricing.ts`**

```ts
import "server-only";
import type { TenantDb } from "@/lib/tenant-db";
import { priceBook, type PriceBook, type RawRecipeLine } from "@/lib/budget/engine";

/** The deepest a recipe is loaded (plan 7c-2, D3): the Q6 measure found 6 levels in the real file. */
export const RECIPE_MAX_LEVELS = 20;

type PricingTx = Pick<TenantDb, "sinapiRecipeLine" | "sinapiPrice" | "budgetInputPrice">;

/**
 * The price book of ONE SINAPI service, only when it is added (the "photo", plan D1): the month's recipe of the
 * composition, level by level from the root, with a visited set and RECIPE_MAX_LEVELS (a cycle or a deeper recipe never
 * loops; what is left out has no recipe and stays "sem custo"); the version's table prices of every composition and
 * input it reaches; the version's adjusted input prices. Through the company's tenantDb transaction. The values go
 * to the engine as Prisma gives them: priceBook converts every one (plan D2; the auditor's B3).
 */
export async function priceBookFor(
  tx: PricingTx,
  v: { versionId: string; tableId: string; month: Date },
  root: { kind: "COMPOSITION" | "INPUT"; code: string },
): Promise<PriceBook> {
  const lines: RawRecipeLine[] = [];
  const compositions = new Set<string>();
  const inputs = new Set<string>();
  if (root.kind === "INPUT") inputs.add(root.code);
  else {
    compositions.add(root.code);
    let frontier = [root.code];
    for (let level = 0; frontier.length > 0 && level < RECIPE_MAX_LEVELS; level++) {
      const found = await tx.sinapiRecipeLine.findMany({
        where: { month: v.month, compositionCode: { in: frontier } },
        orderBy: [{ compositionCode: "asc" }, { position: "asc" }],
        select: { compositionCode: true, kind: true, itemCode: true, coefficient: true },
      });
      const next: string[] = [];
      for (const l of found) {
        lines.push(l);
        if (l.kind === "INPUT") inputs.add(l.itemCode);
        // Visited: a composition reached at two depths (A → D and A → B → D, common with the auxiliary compositions)
        // loads once; twice would double its lines in the recipe and the cost, silently (the auditor's B5).
        else if (!compositions.has(l.itemCode)) {
          compositions.add(l.itemCode);
          next.push(l.itemCode);
        }
      }
      frontier = next;
    }
  }
  const prices = await tx.sinapiPrice.findMany({
    where: {
      tableId: v.tableId,
      OR: [
        { kind: "COMPOSITION", code: { in: [...compositions] } },
        { kind: "INPUT", code: { in: [...inputs] } },
      ],
    },
    select: { kind: true, code: true, value: true },
  });
  const adjusted = await tx.budgetInputPrice.findMany({ where: { versionId: v.versionId }, select: { code: true, price: true } });
  return priceBook({
    recipes: lines,
    inputPrices: prices.filter((p) => p.kind === "INPUT"),
    compositionCosts: prices.filter((p) => p.kind === "COMPOSITION"),
    adjusted,
  });
}
```

- [ ] **Step 3: `src/lib/budget/nodes.ts`**

```ts
import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { MAX_UNIT, TooLarge, compositionCost, fits, inputCost, money, rollUp, toD, type Dec } from "@/lib/budget/engine";
import { priceBookFor } from "@/lib/budget/pricing";
import {
  BUDGET_GROUP_MAX_DEPTH,
  BUDGET_MAX_NODES,
  BUDGET_SERVICE_MAX_DEPTH,
  type FreeItemData,
  type GroupData,
  type NodeEditData,
  type ServiceData,
} from "@/lib/budget/rules";

/**
 * The writes of a budget version's nodes (Orçamentos 7c-2, plan D4 and D6): one transaction each, through the company's
 * tenantDb. The draft's version goes up first (else not_found, no_draft or conflict); a check that fails after that
 * throws, so the transaction and the version roll back. Then every node's money is recomputed from the STORED unit
 * costs (plan D1) and the changed rows go in one statement.
 */

export type NodeError = "not_found" | "no_draft" | "conflict" | "invalid" | "too_deep" | "too_many" | "not_in_table" | "too_large";
export type NodeResult = { ok: true; version: number } | { ok: false; error: NodeError };

/** A check that failed after the version went up: thrown, so the transaction rolls it back. */
class NodeRefused extends Error {
  constructor(readonly code: NodeError) {
    super(code);
    this.name = "NodeRefused";
  }
}

/** The one-statement write touched a different number of rows than it was given (plan P4): roll back. */
export class BudgetWriteMismatch extends Error {
  constructor(sent: number, written: number) {
    super(`budget nodes: sent ${sent}, written ${written}`);
    this.name = "BudgetWriteMismatch";
  }
}

const NODE_TX = { maxWait: 5_000, timeout: 20_000 } as const;

type NodeTx = Pick<Prisma.TransactionClient, "$executeRaw"> &
  Pick<TenantDb, "budgetVersion" | "budgetNode" | "sinapiItem" | "sinapiRecipeLine" | "sinapiPrice" | "budgetInputPrice">;
type Draft = { id: string; bdi: Dec; tax: Dec; tableId: string; month: Date };
type MoneyRow = { id: string; unitPrice: Dec | null; totalCost: Dec; totalPrice: Dec };

async function inDraft(
  organizationId: string,
  versionId: string,
  expectedVersion: number,
  write: (tx: NodeTx, draft: Draft) => Promise<void>,
): Promise<NodeResult> {
  try {
    return await tenantDb(organizationId).$transaction(async (tx) => {
      const moved = await tx.budgetVersion.updateMany({
        where: { id: versionId, status: "DRAFT", version: expectedVersion },
        data: { version: { increment: 1 } },
      });
      if (moved.count !== 1) {
        const found = await tx.budgetVersion.findFirst({ where: { id: versionId }, select: { status: true } });
        const error: NodeError = !found ? "not_found" : found.status !== "DRAFT" ? "no_draft" : "conflict";
        return { ok: false as const, error };
      }
      const v = await tx.budgetVersion.findFirst({
        where: { id: versionId },
        select: { bdi: true, tax: true, sinapiTableId: true, sinapiTable: { select: { month: true } } },
      });
      if (!v) throw new NodeRefused("not_found");
      const draft: Draft = { id: versionId, bdi: toD(v.bdi), tax: toD(v.tax), tableId: v.sinapiTableId, month: v.sinapiTable.month };
      await write(tx, draft);
      await recompute(tx, organizationId, draft);
      return { ok: true as const, version: expectedVersion + 1 };
    }, NODE_TX);
  } catch (error) {
    if (error instanceof NodeRefused) return { ok: false, error: error.code };
    if (error instanceof TooLarge) return { ok: false, error: "too_large" };
    throw error;
  }
}

/** A group of THIS version (plan P7): a node of another version or company, or a service, is not_found. */
async function groupOf(tx: NodeTx, versionId: string, id: string) {
  const parent = await tx.budgetNode.findFirst({ where: { id, versionId, kind: "GROUP" }, select: { id: true, depth: true } });
  if (!parent) throw new NodeRefused("not_found");
  return parent;
}

/** The next position among the siblings, after the 5,000 cap (spec §3), counted inside the transaction. */
async function place(tx: NodeTx, versionId: string, parentId: string | null): Promise<number> {
  if ((await tx.budgetNode.count({ where: { versionId } })) >= BUDGET_MAX_NODES) throw new NodeRefused("too_many");
  const last = await tx.budgetNode.findFirst({
    where: { versionId, parentId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  return (last?.position ?? 0) + 1;
}

export async function addGroup(organizationId: string, versionId: string, expectedVersion: number, data: GroupData) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const depth = data.parentId ? (await groupOf(tx, d.id, data.parentId)).depth + 1 : 1;
    if (depth > BUDGET_GROUP_MAX_DEPTH) throw new NodeRefused("too_deep");
    const position = await place(tx, d.id, data.parentId);
    await tx.budgetNode.create({
      data: { organizationId, versionId: d.id, parentId: data.parentId, position, depth, kind: "GROUP", name: data.name },
    });
  });
}

/** A SINAPI service: the name, the unit and the unit cost come from the month's catalog and the version's table, never
 *  from the client (plan P7); the recipe engine runs here and only here (plan D1). */
export async function addService(organizationId: string, versionId: string, expectedVersion: number, data: ServiceData) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const parent = await groupOf(tx, d.id, data.parentId);
    const depth = parent.depth + 1;
    if (depth > BUDGET_SERVICE_MAX_DEPTH) throw new NodeRefused("too_deep");
    const item = await tx.sinapiItem.findFirst({
      where: { month: d.month, kind: data.kind, code: data.code },
      select: { description: true, unit: true },
    });
    if (!item) throw new NodeRefused("not_in_table");
    const book = await priceBookFor(tx, { versionId: d.id, tableId: d.tableId, month: d.month }, data);
    const cost = data.kind === "INPUT" ? inputCost(book, data.code) : compositionCost(book, data.code);
    const unitCost = cost === null ? null : money(cost);
    // Checked before the create (P6; the auditor's B6): past Decimal(14,2), the insert itself would fail with 22003.
    if (unitCost !== null && !fits(unitCost, MAX_UNIT)) throw new TooLarge();
    const position = await place(tx, d.id, parent.id);
    await tx.budgetNode.create({
      data: {
        organizationId,
        versionId: d.id,
        parentId: parent.id,
        position,
        depth,
        kind: data.kind,
        code: data.code,
        name: item.description,
        unit: item.unit,
        quantity: data.quantity,
        unitCost: unitCost === null ? null : unitCost.toFixed(2),
        noCost: unitCost === null,
      },
    });
  });
}

export async function addFreeItem(organizationId: string, versionId: string, expectedVersion: number, data: FreeItemData) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const parent = await groupOf(tx, d.id, data.parentId);
    const depth = parent.depth + 1;
    if (depth > BUDGET_SERVICE_MAX_DEPTH) throw new NodeRefused("too_deep");
    const position = await place(tx, d.id, parent.id);
    await tx.budgetNode.create({
      data: {
        organizationId,
        versionId: d.id,
        parentId: parent.id,
        position,
        depth,
        kind: "FREE",
        name: data.name,
        unit: data.unit,
        quantity: data.quantity,
        unitCost: data.unitCost,
      },
    });
  });
}

/** The fields each kind takes: a group's name (up to 160); a SINAPI line's quantity (its name, unit and cost are the
 *  table's photo); a free item's name, unit, cost and quantity. */
const EDITABLE = {
  GROUP: ["name"],
  COMPOSITION: ["quantity"],
  INPUT: ["quantity"],
  FREE: ["name", "unit", "unitCost", "quantity"],
} as const;

export async function updateNode(
  organizationId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  edit: NodeEditData,
) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const node = await tx.budgetNode.findFirst({ where: { id: nodeId, versionId: d.id }, select: { kind: true } });
    if (!node) throw new NodeRefused("not_found");
    const given = Object.entries(edit).filter(([, value]) => value !== undefined);
    const allowed: readonly string[] = EDITABLE[node.kind];
    if (given.some(([key]) => !allowed.includes(key))) throw new NodeRefused("invalid");
    if (node.kind === "GROUP" && edit.name !== undefined && edit.name.length > 160) throw new NodeRefused("invalid");
    const done = await tx.budgetNode.updateMany({ where: { id: nodeId, versionId: d.id }, data: Object.fromEntries(given) });
    if (done.count !== 1) throw new NodeRefused("not_found");
  });
}

/** Up or down among the siblings: the two positions swap, in this transaction (plan D4). At the edge, nothing moves. */
export async function moveNode(
  organizationId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  direction: "up" | "down",
) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const node = await tx.budgetNode.findFirst({
      where: { id: nodeId, versionId: d.id },
      select: { id: true, parentId: true, position: true },
    });
    if (!node) throw new NodeRefused("not_found");
    const neighbor = await tx.budgetNode.findFirst({
      where: {
        versionId: d.id,
        parentId: node.parentId,
        position: direction === "up" ? { lt: node.position } : { gt: node.position },
      },
      orderBy: { position: direction === "up" ? "desc" : "asc" },
      select: { id: true, position: true },
    });
    if (!neighbor) return;
    const a = await tx.budgetNode.updateMany({ where: { id: node.id, versionId: d.id }, data: { position: neighbor.position } });
    const b = await tx.budgetNode.updateMany({ where: { id: neighbor.id, versionId: d.id }, data: { position: node.position } });
    if (a.count !== 1 || b.count !== 1) throw new NodeRefused("not_found");
  });
}

/** Deletes a node of this version; a group takes its children with it (onDelete: Cascade). */
export async function deleteNode(organizationId: string, versionId: string, expectedVersion: number, nodeId: string) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const gone = await tx.budgetNode.deleteMany({ where: { id: nodeId, versionId: d.id } });
    if (gone.count !== 1) throw new NodeRefused("not_found");
  });
}

const sameMoney = (a: { toString(): string } | null, b: Dec | null) => (a === null || b === null ? a === b : toD(a).eq(b));

/**
 * Every node's money from the stored unit costs and quantities (plan D1: never the SINAPI table), the rows that
 * changed in one statement and the version's totals. Runs in the transaction of each write and of the header (the
 * BDI and the taxes). Throws TooLarge when a value does not fit its column (plan D5).
 */
export async function recompute(tx: NodeTx, organizationId: string, draft: { id: string; bdi: Dec; tax: Dec }): Promise<void> {
  const nodes = await tx.budgetNode.findMany({
    where: { versionId: draft.id },
    select: {
      id: true,
      parentId: true,
      kind: true,
      quantity: true,
      unitCost: true,
      unitPrice: true,
      totalCost: true,
      totalPrice: true,
    },
  });
  const r = rollUp(
    nodes.map((n) => ({
      id: n.id,
      parentId: n.parentId,
      kind: n.kind,
      quantity: n.quantity === null ? null : toD(n.quantity),
      unitCost: n.unitCost === null ? null : toD(n.unitCost),
    })),
    draft.bdi,
    draft.tax,
  );
  const changed: MoneyRow[] = [];
  for (const n of nodes) {
    const m = r.byId.get(n.id);
    if (!m) continue;
    const same = sameMoney(n.unitPrice, m.unitPrice) && sameMoney(n.totalCost, m.totalCost) && sameMoney(n.totalPrice, m.totalPrice);
    if (!same) changed.push({ id: n.id, ...m });
  }
  await writeNodeMoney(tx, organizationId, draft.id, changed);
  const totals = await tx.budgetVersion.updateMany({
    where: { id: draft.id },
    data: { totalCost: r.totalCost.toFixed(2), totalPrice: r.totalPrice.toFixed(2) },
  });
  if (totals.count !== 1) throw new NodeRefused("not_found");
}

/**
 * The changed rows of a recompute in ONE statement (plan P4: 5,000 updateMany would be 5,000 round trips to the
 * database). SQL by hand (guia 03, the exceptions list): the company, the version and the ids in the WHERE; the number
 * of rows written must be the number sent, else BudgetWriteMismatch and the transaction rolls back. The money is
 * computed in JS (decimal.js): the SQL only writes it.
 */
export async function writeNodeMoney(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  organizationId: string,
  versionId: string,
  rows: readonly MoneyRow[],
): Promise<void> {
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  const written = await tx.$executeRaw`
    UPDATE "budget_nodes" AS n
       SET "unitPrice" = v.unit_price, "totalCost" = v.total_cost, "totalPrice" = v.total_price, "updatedAt" = now()
      FROM unnest(${ids}::text[], ${rows.map((r) => (r.unitPrice === null ? null : r.unitPrice.toFixed(2)))}::numeric[],
                  ${rows.map((r) => r.totalCost.toFixed(2))}::numeric[], ${rows.map((r) => r.totalPrice.toFixed(2))}::numeric[])
           AS v(id, unit_price, total_cost, total_price)
     WHERE n."id" = v.id AND n."organizationId" = ${organizationId} AND n."versionId" = ${versionId}
       AND n."id" = ANY(${ids}::text[])`;
  if (written !== rows.length) throw new BudgetWriteMismatch(rows.length, written);
}
```

- [ ] **Step 4: a árvore lida, `src/lib/queries/budget-tree.ts`**

```ts
import "server-only";
import type { BudgetNodeKind, BudgetVersionStatus } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { summary, toD } from "@/lib/budget/engine";

export type TreeNode = {
  id: string;
  parentId: string | null;
  depth: number;
  kind: BudgetNodeKind;
  code: string | null;
  name: string;
  unit: string | null;
  quantity: string | null;
  unitCost: string | null;
  unitPrice: string | null;
  totalCost: string;
  totalPrice: string;
  noCost: boolean;
  /** For a group: the lines without cost under it, out of its total (plan D7). */
  noCostBelow: number;
};

export type BudgetTree = {
  versionId: string;
  version: number;
  status: BudgetVersionStatus;
  /** Depth first, by position: the order the screen shows. */
  nodes: TreeNode[];
  summary: { cost: string; price: string; taxes: string; bdi: string; noCost: number };
};

/** A version's nodes in the screen's order, with the "sem custo" counts and the summary (spec §3). null when the
 *  version is not this company's. */
export async function getBudgetTree(organizationId: string, versionId: string): Promise<BudgetTree | null> {
  const db = tenantDb(organizationId);
  const v = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: { id: true, version: true, status: true, tax: true, totalCost: true, totalPrice: true },
  });
  if (!v) return null;
  const rows = await db.budgetNode.findMany({
    where: { versionId },
    orderBy: [{ depth: "asc" }, { position: "asc" }],
    select: {
      id: true,
      parentId: true,
      depth: true,
      kind: true,
      code: true,
      name: true,
      unit: true,
      quantity: true,
      unitCost: true,
      unitPrice: true,
      totalCost: true,
      totalPrice: true,
      noCost: true,
    },
  });
  const children = new Map<string | null, typeof rows>();
  for (const r of rows) {
    const list = children.get(r.parentId);
    if (list) list.push(r);
    else children.set(r.parentId, [r]);
  }
  const nodes: TreeNode[] = [];
  const walk = (parentId: string | null): number => {
    let noCost = 0;
    for (const r of children.get(parentId) ?? []) {
      const node: TreeNode = {
        id: r.id,
        parentId: r.parentId,
        depth: r.depth,
        kind: r.kind,
        code: r.code,
        name: r.name,
        unit: r.unit,
        quantity: r.quantity === null ? null : r.quantity.toFixed(3),
        unitCost: r.unitCost === null ? null : r.unitCost.toFixed(2),
        unitPrice: r.unitPrice === null ? null : r.unitPrice.toFixed(2),
        totalCost: r.totalCost.toFixed(2),
        totalPrice: r.totalPrice.toFixed(2),
        noCost: r.kind !== "GROUP" && r.unitCost === null,
        noCostBelow: 0,
      };
      nodes.push(node);
      if (r.kind === "GROUP") {
        node.noCostBelow = walk(r.id);
        noCost += node.noCostBelow;
      } else if (node.noCost) noCost += 1;
    }
    return noCost;
  };
  const noCost = walk(null);
  const s = summary(toD(v.totalCost), toD(v.totalPrice), toD(v.tax));
  return {
    versionId: v.id,
    version: v.version,
    status: v.status,
    nodes,
    summary: { cost: s.cost.toFixed(2), price: s.price.toFixed(2), taxes: s.taxes.toFixed(2), bdi: s.bdi.toFixed(2), noCost },
  };
}
```

- [ ] **Step 5: o cabeçalho recalcula (o D6 do 7c-1)**

Em `src/lib/budget/budgets.ts`:
- o import: `import { TooLarge, toD } from "@/lib/budget/engine";` e `import { recompute } from "@/lib/budget/nodes";`;
- o tipo de retorno do `updateBudgetHeader` ganha `"too_large"` na união dos erros;
- na transação, logo depois do `if (moved.count !== 1) return { ok: false as const, error: "conflict" as const };`:

  ```ts
      // The BDI or the taxes may have changed: every line's PU and price, from the stored costs (plan 7c-2, D1).
      await recompute(tx, organizationId, { id: draft.id, bdi: toD(input.bdi), tax: toD(input.tax) });
  ```

- o `return db.$transaction(...)` fica dentro de um `try`, com
  `catch (error) { if (error instanceof TooLarge) return { ok: false, error: "too_large" }; throw error; }`.

Em `src/app/actions/budgets.ts`, o `BudgetHeaderResult` ganha `"too_large"`. Nas mensagens, depois de
`orcamentos.form.error.conflict`:
- pt: `"too_large": "Um valor ficou grande demais para o orçamento (o preço de uma linha ou o total)."`
- en: `"too_large": "A value became too large for the budget (a line's price or the total)."`

- [ ] **Step 6: o guia 03**

Na lista das exceções de SQL cru (onde estão as do `bulk-insert.ts`), um item novo:

```markdown
- `writeNodeMoney` ([src/lib/budget/nodes.ts](../../src/lib/budget/nodes.ts)): grava, num `UPDATE ... FROM unnest(...)`
  só, as linhas do orçamento cujo PU, custo ou preço mudou num recálculo. Motivo: uma troca de BDI com 5.000 linhas
  seriam 5.000 `updateMany`, 5.000 idas ao banco. A conta é feita em JS (decimal.js); o SQL só grava. O `WHERE` leva o
  `organizationId`, o `versionId` e `id = ANY(...)`, os ids vêm dos nós lidos na mesma transação, e o número de linhas
  gravadas tem de ser o enviado (senão, `BudgetWriteMismatch` e rollback).
```

- [ ] **Step 7: verde, e as mutações**

Run: `npm run check:orcamentos:db`
Esperado: PASS, 39 casos.

`$S/7c2/mutar-t2.py`, o esqueleto do `mutar-t4.py` do 7c-1 (vários arquivos, md5 de cada um), com um tempo máximo de
180 s por rodada (um laço sem fim conta como PEGA):

| Mutação | Arquivo: trecho | Esperado |
|---|---|---|
| N1 | `nodes.ts`: `where: { id: versionId, status: "DRAFT", version: expectedVersion }` → sem o `version` | PEGA em "a stale version is conflict" |
| N2 (P1) | `nodes.ts`: no `recompute`, antes do `rollUp`, reler o preço da tabela (substituir o `unitCost` de cada COMPOSITION/INPUT pelo `value` da `SinapiPrice` da tabela da versão, numa consulta) | PEGA em "the photo" |
| N3 | `nodes.ts`: no `place`, sem a linha do `BUDGET_MAX_NODES` | PEGA em "too_many at 5.000" |
| N4 (P7) | `nodes.ts`: no `groupOf`, `where: { id, versionId, kind: "GROUP" }` → `where: { id, kind: "GROUP" }` | PEGA em "a parent of another version" |
| N5 (P4) | `nodes.ts`: sem o `if (written !== rows.length) throw` | PEGA em "the one-statement write counts its rows" |
| N6 (P4) | `nodes.ts`: o `WHERE` do `unnest` sem `AND n."versionId" = ${versionId}` | PEGA no mesmo caso (a outra versão seria gravada) |
| N7 | `nodes.ts`: no `inDraft`, sem `if (error instanceof TooLarge) return ...` | PEGA em "too_large past the column" (a exceção sobe) |
| N8 | `budgets.ts`: sem a chamada do `recompute` no cabeçalho | PEGA em "header: BDI and taxes recompute" |
| N9 (P7) | `nodes.ts`: no `deleteNode`, `where: { id: nodeId, versionId: d.id }` → `where: { id: nodeId }` | PEGA em "a node of ANOTHER DRAFT" (apaga o nó do rascunho 2); no caso do one-statement ela passaria, porque o nó é da B e o `tenantDb` já o filtra |
| N10 | `nodes.ts`: no `updateNode`, sem o `if (given.some(...)) throw` | PEGA em "edits by kind" |
| N11 (P3) | `pricing.ts`: sem o `compositions.has(...)` (os visitados) | PEGA em "a composition reached at two depths" (121,00, não 110,50) |
| N12 (P3) | `pricing.ts`: sem o `level < RECIPE_MAX_LEVELS` | PASSA: equivalente (os visitados limitam), registrar |
| N13 (P3) | `pricing.ts`: N11 e N12 juntas | PEGA no caso "a recipe cycle in the month" (o tempo máximo estoura: laço sem fim) |
| N14 (P7) | `nodes.ts`: no `updateNode`, os dois `where: { id: nodeId, versionId: d.id }` → `where: { id: nodeId }` | PEGA em "a node of ANOTHER DRAFT" (o nome muda). Só um dos dois é equivalente: o outro ainda filtra |
| N15 (P7) | `nodes.ts`: no `moveNode`, a busca do nó `where: { id: nodeId, versionId: d.id }` → `where: { id: nodeId }` | PEGA em "a node of ANOTHER DRAFT" (para baixo não há vizinho no rascunho 1: a resposta seria ok) |
| N16 (P6) | `nodes.ts`: no `addService`, sem o `if (unitCost !== null && !fits(unitCost, MAX_UNIT)) throw` | PEGA em "a SINAPI unit cost past Decimal(14,2)" (o 22003 sobe) |

Esperado: N1–N11 e N13–N16 PEGAM, cada uma no caso indicado; N12 PASSA, equivalente registrado; md5 OK.

- [ ] **Step 8: validar e commitar**

Run (com o servidor dev parado): as validações completas e a contagem das chaves (4529 4529 0 0).

```bash
git add src/lib/budget/pricing.ts src/lib/budget/nodes.ts src/lib/queries/budget-tree.ts src/lib/budget/budgets.ts \
  src/app/actions/budgets.ts src/messages/pt.json src/messages/en.json scripts/check-orcamentos-db.ts \
  docs/guia/03-multi-tenancy.md
git commit -F - <<'EOF'
[Orçamentos] - Monta o orçamento: grupos, serviços, item livre e o recálculo

O que muda:
- pricing.ts: a receita do mês e os preços da tabela da versão, por largura, só ao
  adicionar um serviço SINAPI (a foto), com os visitados e o teto de 20 níveis; os
  valores vão crus para o priceBook do motor, que os converte.
- nodes.ts: adicionar grupo, serviço e item livre, editar, subir/descer e apagar,
  cada um numa transação com o version (conflict), o teto de 5.000 e os níveis; o
  recálculo pelos custos guardados, gravado num UPDATE por unnest com a contagem.
- O cabeçalho recalcula o PU e o preço quando o BDI ou os Impostos mudam.
- A árvore lida, com as linhas sem custo fora do total.
- 12 casos no check:orcamentos:db (39), com um ciclo e um losango na receita, o nó de
  outro rascunho e o custo que não cabe; guia 03; mutações.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```


### Task 3: a busca na tabela da versão

**Files:**
- Create: `src/lib/queries/budget-search.ts`
- Modify: `scripts/check-orcamentos.ts` (1 caso: o termo)
- Modify: `scripts/check-orcamentos-db.ts` (casos 40 a 42)
- Modify: `docs/guia/03-multi-tenancy.md` (a exceção de SQL cru da busca)
- Create (fora do repositório): `$S/7c2/mutar-t3.py`

**Interfaces:**
- Produces (`src/lib/budget/rules.ts`, puro, para o check sem banco importar):
  - `SEARCH_MAX_CHARS = 100`, `SEARCH_MAX_WORDS = 6`
  - `searchWords(term: string): string[] | null` (sem acento, minúsculas, cortado; null se vazio)
- Produces (`src/lib/queries/budget-search.ts`):
  - `SEARCH_LIMIT = 30`
  - `type SinapiHit = { kind: "COMPOSITION" | "INPUT"; code: string; description: string; unit: string; cost: string |
    null; noCost: boolean }`
  - `searchSinapi(organizationId, versionId, term, kind: "COMPOSITION" | "INPUT" | null): Promise<SinapiHit[] | null>`
    (null: a versão não é da empresa)

- [ ] **Step 1: os casos, vermelhos**

`scripts/check-orcamentos.ts`, o import `searchWords` de `../src/lib/budget/rules` e o caso:

```ts
  {
    name: "budget search term: no accents, lower case, at most 100 characters and 6 words; empty is null",
    fn: () => {
      assert.deepEqual(searchWords("  ESCAVAÇÃO   Manual "), ["escavacao", "manual"]);
      assert.deepEqual(searchWords("a b c d e f g h"), ["a", "b", "c", "d", "e", "f"]);
      assert.equal(searchWords("x".repeat(150))?.[0].length, 100);
      assert.equal(searchWords("   "), null);
      assert.deepEqual(searchWords("50%_\\"), ["50%_\\"], "the wildcards are escaped in the query, not dropped here");
    },
  },
```

`scripts/check-orcamentos-db.ts`, o import `import { searchSinapi } from "@/lib/queries/budget-search";` e os casos
(o `catalogItem` é o ajudante da Task 2):

```ts
check("search: by words without accents ('escavacao' finds 'ESCAVAÇÃO') and by code; 'sem custo' and 'sem preço' marked", async () => {
  const { versionId } = await draftOn(tables.a);
  await catalogItem("3001", "ESCAVAÇÃO MANUAL DE VALA", "COMPOSITION");
  await prisma.sinapiPrice.create({
    data: { organizationId: ctx.orgA, tableId: tables.a, kind: "COMPOSITION", code: "3001", value: "0" },
  });
  await catalogItem("1998", "CIMENTO PORTLAND", "INPUT");
  const hit = await searchSinapi(ctx.orgA, versionId, "escavacao", null);
  assert.deepEqual(hit?.map((h) => [h.code, h.noCost]), [["3001", true]], "published 0: 'sem custo'");
  assert.equal((await searchSinapi(ctx.orgA, versionId, "Escavação  vala", null))?.length, 1);
  const cement = await searchSinapi(ctx.orgA, versionId, "cimento", "INPUT");
  assert.deepEqual(cement?.map((h) => [h.code, h.cost, h.noCost]), [["1998", null, true]], "no price row: 'sem preço'");
  const byCode = await searchSinapi(ctx.orgA, versionId, "200", null);
  assert.deepEqual(byCode?.map((h) => h.code), ["2001", "2002", "2003", "2004"]);
  assert.deepEqual(byCode?.map((h) => h.noCost), [false, false, false, true]);
  assert.equal(byCode?.[0].cost, SPC("2001").toFixed(2));
  const inputs = await searchSinapi(ctx.orgA, versionId, "sintetico", "INPUT");
  assert.ok(inputs && inputs.length > 0 && inputs.every((h) => h.kind === "INPUT"));
});

check("search: % and _ are literal; 6 words at most; 30 results; the version's month only", async () => {
  const { versionId } = await draftOn(tables.a);
  assert.deepEqual(await searchSinapi(ctx.orgA, versionId, "%", null), [], "a literal %, found in no description");
  assert.deepEqual(await searchSinapi(ctx.orgA, versionId, "_", null), []);
  for (let i = 1; i <= 35; i++) await catalogItem(`9${String(i).padStart(3, "0")}`, `ITEM DE LOTE ${i}`, "INPUT");
  assert.equal((await searchSinapi(ctx.orgA, versionId, "lote", null))?.length, 30);
  assert.equal(
    (await searchSinapi(ctx.orgA, versionId, "item de lote 35 item lote naoexiste", null))?.length,
    1,
    "the 7th word ('naoexiste', in no description) is dropped",
  );
  await catalogItem("3001", "ESCAVAÇÃO MANUAL DE VALA", "COMPOSITION", new Date("2026-05-01T00:00:00Z"));
  assert.equal((await searchSinapi(ctx.orgA, versionId, "3001", null))?.length, 1, "May's catalog is not the version's");
});

check("search: the table and the month come from the company's version; another company's version is null", async () => {
  const { versionId } = await draftOn(tables.a);
  assert.equal(await searchSinapi(ctx.orgB, versionId, "sintetica", null), null);
  assert.deepEqual(await searchSinapi(ctx.orgA, versionId, "   ", null), []);
});
```

(A frase do corte tem 7 palavras: as 6 primeiras estão todas na descrição do "ITEM DE LOTE 35", e a 7ª não está em
nenhuma. Sem o corte, a 7ª zeraria a busca.)

Run: `npm run check:orcamentos` e `npm run check:orcamentos:db`
Esperado: os dois FAIL, com `searchWords`/`searchSinapi` inexistentes.

- [ ] **Step 2: `searchWords`, em `src/lib/budget/rules.ts`**

```ts
export const SEARCH_MAX_CHARS = 100;
export const SEARCH_MAX_WORDS = 6;

/** The search term as the query compares it (plan 7c-2, P5): at most 100 characters, no accents, lower case, at most 6
 *  words. null when nothing is left. The LIKE wildcards stay here and are escaped by the query. */
export function searchWords(term: string): string[] | null {
  const plain = term
    .slice(0, SEARCH_MAX_CHARS)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const words = plain.split(/\s+/).filter(Boolean).slice(0, SEARCH_MAX_WORDS);
  return words.length > 0 ? words : null;
}
```

- [ ] **Step 3: `src/lib/queries/budget-search.ts`**

```ts
import "server-only";
import { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { searchWords } from "@/lib/budget/rules";

export const SEARCH_LIMIT = 30;

/** Both cases: with the C collation, lower() does not lower "Ç" or "Ã" (plan 7c-2, P5b). */
const ACCENTED = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç";
const PLAIN = "aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc";

/** LIKE's wildcards and its escape character, escaped for `ESCAPE '\'` (plan P5c). */
const like = (w: string) => w.replace(/[\\%_]/g, (c) => `\\${c}`);

export type SinapiHit = {
  kind: "COMPOSITION" | "INPUT";
  code: string;
  description: string;
  unit: string;
  /** The table's published cost or price, two places; null without a price row or value. */
  cost: string | null;
  /** A composition published at 0, or an input without price: marked before it is chosen (spec §3). */
  noCost: boolean;
};

/**
 * The SINAPI search of a budget version (spec §3; plan 7c-2, D8 and P5): the table and the month come from the
 * company's version, never from the client; each word in the description without accents, or the code's start for a
 * term of digits; the table's price by LEFT JOIN; at most 30. SQL by hand (guia 03, the exceptions list): Prisma has no
 * translate(), and the company is in every WHERE. null when the version is not this company's.
 */
export async function searchSinapi(
  organizationId: string,
  versionId: string,
  term: string,
  kind: "COMPOSITION" | "INPUT" | null,
): Promise<SinapiHit[] | null> {
  const db = tenantDb(organizationId);
  const v = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: { sinapiTableId: true, sinapiTable: { select: { month: true } } },
  });
  if (!v) return null;
  const words = searchWords(term);
  if (!words) return [];
  const described = Prisma.join(
    words.map(
      (w) => Prisma.sql`translate(lower(i."description"), ${ACCENTED}, ${PLAIN}) LIKE ${`%${like(w)}%`} ESCAPE '\\'`,
    ),
    " AND ",
  );
  const code = words.length === 1 && /^\d+$/.test(words[0]) ? words[0] : null;
  // The month as text: a Date could go typed as timestamptz, and the session's time zone would move it a day (the
  // auditor's N1). Today Supabase and the local Postgres run in UTC.
  const month = v.sinapiTable.month.toISOString().slice(0, 10);
  const rows = await db.$queryRaw<{ kind: string; code: string; description: string; unit: string; value: string | null }[]>`
    SELECT i."kind"::text AS kind, i."code", i."description", i."unit", p."value"::text AS value
      FROM "sinapi_items" i
      LEFT JOIN "sinapi_prices" p
        ON p."organizationId" = ${organizationId} AND p."tableId" = ${v.sinapiTableId}
       AND p."kind" = i."kind" AND p."code" = i."code"
     WHERE i."organizationId" = ${organizationId} AND i."month" = ${month}::date
       ${kind ? Prisma.sql`AND i."kind" = ${kind}::"SinapiItemKind"` : Prisma.empty}
       AND (${code ? Prisma.sql`i."code" LIKE ${`${like(code)}%`} ESCAPE '\\' OR` : Prisma.empty} (${described}))
     ORDER BY (i."code" = ${words.join(" ")}) DESC, i."kind", i."code"
     LIMIT ${SEARCH_LIMIT}`;
  return rows.map((r) => {
    const k = r.kind === "INPUT" ? "INPUT" : "COMPOSITION";
    const noCost = r.value === null || (k === "COMPOSITION" && Number(r.value) === 0);
    return { kind: k, code: r.code, description: r.description, unit: r.unit, cost: r.value, noCost };
  });
}
```

O `Number(r.value) === 0` só decide a marca "sem custo" (o valor exato segue como texto); nenhuma conta passa por ele.

Run: os dois checks. Esperado: PASS, `check:orcamentos` 27 e `check:orcamentos:db` 42.

- [ ] **Step 4: o guia 03**

Na lista das exceções de SQL cru, um item novo:

```markdown
- `searchSinapi` ([src/lib/queries/budget-search.ts](../../src/lib/queries/budget-search.ts)): a busca do orçamento no
  cadastro do mês da tabela da versão, sem acento (`translate`, que o Prisma não tem). A tabela e o mês saem da versão
  da empresa (pelo `tenantDb`), nunca do cliente; o `organizationId` está no `WHERE` do cadastro e no `ON` do preço; os
  curingas do termo vão escapados; 30 resultados no máximo.
```

- [ ] **Step 5: as mutações**

`$S/7c2/mutar-t3.py` (o esqueleto de sempre, rodando os dois checks):

| Mutação | Trecho | Esperado |
|---|---|---|
| S1 (P5b) | `translate(lower(i."description"), ${ACCENTED}, ${PLAIN})` → `lower(i."description")` | PEGA ("escavacao") |
| S2 (P5c) | `${`%${like(w)}%`}` → `${`%${w}%`}` | PEGA ("%" acharia tudo) |
| S3 (P5d) | sem o `LIMIT ${SEARCH_LIMIT}` | PEGA (35, não 30) |
| S4 (P5e) | `LEFT JOIN` → `JOIN` | PEGA ("sem preço" some) |
| S5 | sem `AND i."month" = ...` | PEGA (o 3001 de maio apareceria) |
| S6 (P5a) | `const db = tenantDb(organizationId);` → `const db = prisma;` (com o import do `prisma`) | PEGA (a versão da A achada para a B) |
| S7 (P5d) | no `searchWords`, sem o `.slice(0, SEARCH_MAX_WORDS)` | PEGA (a 7ª palavra "naoexiste" zera a busca) |

Esperado: S1–S7 PEGAM; md5 OK.

- [ ] **Step 6: validar e commitar**

```bash
git add src/lib/queries/budget-search.ts src/lib/budget/rules.ts scripts/check-orcamentos.ts \
  scripts/check-orcamentos-db.ts docs/guia/03-multi-tenancy.md
git commit -F - <<'EOF'
[Orçamentos] - Busca composições e insumos na tabela do orçamento

O que muda:
- searchSinapi: por palavras sem acento (com maiúsculas e minúsculas acentuadas) ou
  pelo começo do código, no cadastro do mês da tabela da versão da empresa, com o
  preço por LEFT JOIN e a marca "sem custo"/"sem preço"; curingas escapados; 30.
- searchWords no rules.ts (100 caracteres, 6 palavras).
- 1 caso no check:orcamentos (27) e 3 no :db (42); guia 03; mutações.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```


### Task 4: a tela da montagem, as actions e o ajuste da tela SINAPI

**Files:**
- Create: `src/app/actions/budget-nodes.ts`
- Create: `src/components/orcamentos/budget-tree.tsx`, `budget-search-panel.tsx`, `budget-free-item-form.tsx`
- Modify: `src/app/[locale]/app/orcamentos/[id]/page.tsx` (a "Montagem" no lugar do aviso)
- Modify: `src/components/sinapi/delete-table-button.tsx` (o erro num aviso, fora da tabela)
- Modify: `src/messages/pt.json`, `en.json` (`orcamentos.build.*`; sai `orcamentos.detail.building`)
- Modify: `CLAUDE.md` (a contagem), `docs/guia/04-modulos-e-permissoes.md`

**Interfaces:**
- Consumes: Task 1 (`groupSchema`, `serviceSchema`, `freeItemSchema`, `nodeEditSchema`, `moveSchema`, os tipos
  `GroupInput`/`ServiceInput`/`FreeItemInput`/`NodeEditInput`, `BUDGET_GROUP_MAX_DEPTH`, `BUDGET_QUANTITY_MAX`,
  `BUDGET_FREE_COST_MAX`); Task 2 (`addGroup`, `addService`, `addFreeItem`, `updateNode`, `moveNode`, `deleteNode`,
  todas `(organizationId, versionId, expectedVersion, ...)` → `NodeResult`; `getBudgetTree(organizationId, versionId)
  → BudgetTree | null`; `TreeNode`); Task 3 (`searchSinapi(organizationId, versionId, term, kind) → SinapiHit[] |
  null`).
- Produces (`src/app/actions/budget-nodes.ts`): `type NodeActionResult = NodeResult | { ok: false; error:
  "unauthorized" | "unknown" }`; `addGroupAction`, `addServiceAction`, `addFreeItemAction`, `updateNodeAction`,
  `moveNodeAction`, `deleteNodeAction` (todas `(budgetId, versionId, expectedVersion, ...)`); `searchSinapiAction(
  versionId, term, kind) → SinapiHit[] | null`.

Esta task não tem caso novo no check: as actions são finas (a regra está nas Tasks 1 a 3, com os casos lá), e a tela é
provada na Task 5, no Chrome local. O vermelho daqui é o `typecheck` (a página usa o que ainda não existe).

- [ ] **Step 1: a página primeiro (o vermelho)**

Em `src/app/[locale]/app/orcamentos/[id]/page.tsx`:
- os imports `import { getBudgetTree } from "@/lib/queries/budget-tree";` e
  `import { BudgetTree } from "@/components/orcamentos/budget-tree";`;
- o comentário da função passa a ser:

  ```tsx
  /** One budget: the header (editable while a draft is open, plan 7c-1, D6), its versions and the build (plan 7c-2,
   *  D9): the open draft's, or the newest version's, read only, when there is no draft. */
  ```

- depois da linha do `options`:

  ```tsx
  const shown = budget.draft ?? budget.versions[0] ?? null;
  const tree = shown ? await getBudgetTree(ctx.organizationId, shown.id) : null;
  ```

- o `<p className="rounded-xl border border-dashed ...">{t("detail.building")}</p>` do fim sai, e no lugar dele:

  ```tsx
      {tree ? <BudgetTree budgetId={budget.id} tree={tree} editable={budget.draft !== null} /> : null}
  ```

Run: `npm run typecheck`. Esperado: FAIL, `Cannot find module '@/components/orcamentos/budget-tree'`.

- [ ] **Step 2: as actions, `src/app/actions/budget-nodes.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import {
  addFreeItem,
  addGroup,
  addService,
  deleteNode,
  moveNode,
  updateNode,
  type NodeResult,
} from "@/lib/budget/nodes";
import { searchSinapi, type SinapiHit } from "@/lib/queries/budget-search";
import {
  freeItemSchema,
  groupSchema,
  moveSchema,
  nodeEditSchema,
  serviceSchema,
  type FreeItemInput,
  type GroupInput,
  type NodeEditInput,
  type ServiceInput,
} from "@/lib/budget/rules";

export type NodeActionResult = NodeResult | { ok: false; error: "unauthorized" | "unknown" };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page).
 *  Building the draft is for whoever has the screen (spec §1). */
async function organization(): Promise<string | null> {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "orcamentos") ? ctx.organizationId : null;
}

/** The gate, the ids and the version, then the write. The rules are in nodes.ts, on the company's version: budgetId
 *  only names the page to revalidate. */
async function run(
  budgetId: unknown,
  versionId: unknown,
  expectedVersion: unknown,
  write: (organizationId: string, versionId: string, expectedVersion: number) => Promise<NodeResult>,
): Promise<NodeActionResult> {
  const org = await organization();
  if (!org) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId) || !isId(versionId)) return { ok: false, error: "not_found" };
  if (!isVersion(expectedVersion)) return { ok: false, error: "invalid" };
  try {
    const r = await write(org, versionId, expectedVersion);
    if (r.ok) revalidatePath(`/app/orcamentos/${budgetId}`);
    return r;
  } catch (error) {
    console.error("[orcamentos] node write failed", versionId, error);
    return { ok: false, error: "unknown" };
  }
}

export async function addGroupAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  input: GroupInput,
): Promise<NodeActionResult> {
  const parsed = groupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => addGroup(org, v, e, parsed.data));
}

/** The client sends only the kind, the code, the quantity and the parent (plan 7c-2, P7). */
export async function addServiceAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  input: ServiceInput,
): Promise<NodeActionResult> {
  const parsed = serviceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => addService(org, v, e, parsed.data));
}

export async function addFreeItemAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  input: FreeItemInput,
): Promise<NodeActionResult> {
  const parsed = freeItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => addFreeItem(org, v, e, parsed.data));
}

export async function updateNodeAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  input: NodeEditInput,
): Promise<NodeActionResult> {
  const parsed = nodeEditSchema.safeParse(input);
  if (!parsed.success || !isId(nodeId)) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => updateNode(org, v, e, nodeId, parsed.data));
}

export async function moveNodeAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  direction: "up" | "down",
): Promise<NodeActionResult> {
  const parsed = moveSchema.safeParse(direction);
  if (!parsed.success || !isId(nodeId)) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => moveNode(org, v, e, nodeId, parsed.data));
}

export async function deleteNodeAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
): Promise<NodeActionResult> {
  if (!isId(nodeId)) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => deleteNode(org, v, e, nodeId));
}

/** The search of the version's table (plan 7c-2, P5): the table and the month come from the company's version, on
 *  the server. null when refused or failed; the screen shows "nada encontrado". */
export async function searchSinapiAction(
  versionId: string,
  term: string,
  kind: "COMPOSITION" | "INPUT" | null,
): Promise<SinapiHit[] | null> {
  const org = await organization();
  if (!org || !isId(versionId) || typeof term !== "string") return null;
  if (kind !== null && kind !== "COMPOSITION" && kind !== "INPUT") return null;
  try {
    return await searchSinapi(org, versionId, term, kind);
  } catch (error) {
    console.error("[orcamentos] search failed", versionId, error);
    return null;
  }
}
```

- [ ] **Step 3: os textos**

No `pt.json`, dentro de `orcamentos`, o bloco novo `build` (inserido como texto, logo depois do bloco `detail`, sem
reformatar o arquivo); a linha `"building": ...` do `detail` sai:

```json
"build": {
  "title": "Montagem",
  "readOnly": "Sem rascunho aberto: a montagem só se lê.",
  "addStage": "+ Etapa",
  "addSubstage": "+ Subetapa",
  "addService": "+ Serviço",
  "addFree": "+ Item livre",
  "col": {
    "item": "Item",
    "unit": "Un.",
    "quantity": "Qtd.",
    "unitCost": "Custo unit.",
    "unitPrice": "Preço unit.",
    "totalCost": "Custo",
    "totalPrice": "Preço"
  },
  "noCost": "sem custo",
  "noCostBelow": "{n, plural, one {# linha sem custo, fora do total} other {# linhas sem custo, fora do total}}",
  "empty": "Nenhuma etapa ainda. Comece por \"+ Etapa\".",
  "up": "Subir",
  "down": "Descer",
  "remove": "Apagar",
  "confirmRemove": "Apagar \"{name}\"? Uma etapa leva junto tudo o que está dentro dela.",
  "edit": "Mudar a quantidade",
  "save": "Salvar",
  "cancel": "Cancelar",
  "collapse": "Recolher",
  "expand": "Abrir",
  "groupName": "Nome da etapa",
  "summary": { "cost": "Custo", "bdi": "BDI", "taxes": "Impostos", "price": "Preço final" },
  "search": {
    "title": "Adicionar serviço em \"{parent}\"",
    "placeholder": "Código ou descrição",
    "go": "Buscar",
    "kind": "Tipo",
    "all": "Todos",
    "compositions": "Composições",
    "inputs": "Insumos",
    "noCost": "sem custo",
    "noPrice": "sem preço",
    "none": "Nada encontrado.",
    "quantity": "Quantidade",
    "add": "Adicionar",
    "close": "Fechar"
  },
  "free": {
    "title": "Item livre em \"{parent}\"",
    "name": "Descrição",
    "unit": "Unidade",
    "unitCost": "Custo unitário",
    "quantity": "Quantidade",
    "add": "Adicionar"
  },
  "error": {
    "unauthorized": "Você não tem acesso aos orçamentos.",
    "not_found": "O item não foi encontrado nesta versão.",
    "no_draft": "Esta versão não está mais em rascunho.",
    "conflict": "Outra pessoa salvou este orçamento antes. A montagem foi atualizada: confira e faça de novo.",
    "invalid": "Confira os campos: a quantidade é maior que zero, com até 3 casas, e o custo tem até 2.",
    "too_deep": "Chegou ao último nível: etapas vão até o nível 4, e serviços até o 5.",
    "too_many": "A versão chegou ao teto de 5.000 linhas.",
    "not_in_table": "Este código não está na tabela do orçamento.",
    "too_large": "Um valor ficou grande demais para o orçamento (o preço de uma linha ou o total).",
    "unknown": "Não deu para salvar. Tente de novo."
  }
}
```

No `en.json`, as mesmas chaves, no mesmo lugar (e a linha `"building"` sai):

```json
"build": {
  "title": "Build",
  "readOnly": "No open draft: the build is read only.",
  "addStage": "+ Stage",
  "addSubstage": "+ Sub-stage",
  "addService": "+ Service",
  "addFree": "+ Free item",
  "col": {
    "item": "Item",
    "unit": "Unit",
    "quantity": "Qty.",
    "unitCost": "Unit cost",
    "unitPrice": "Unit price",
    "totalCost": "Cost",
    "totalPrice": "Price"
  },
  "noCost": "no cost",
  "noCostBelow": "{n, plural, one {# line without cost, out of the total} other {# lines without cost, out of the total}}",
  "empty": "No stages yet. Start with \"+ Stage\".",
  "up": "Move up",
  "down": "Move down",
  "remove": "Delete",
  "confirmRemove": "Delete \"{name}\"? A stage takes everything inside it.",
  "edit": "Change the quantity",
  "save": "Save",
  "cancel": "Cancel",
  "collapse": "Collapse",
  "expand": "Expand",
  "groupName": "Stage name",
  "summary": { "cost": "Cost", "bdi": "BDI", "taxes": "Taxes", "price": "Final price" },
  "search": {
    "title": "Add a service to \"{parent}\"",
    "placeholder": "Code or description",
    "go": "Search",
    "kind": "Type",
    "all": "All",
    "compositions": "Compositions",
    "inputs": "Inputs",
    "noCost": "no cost",
    "noPrice": "no price",
    "none": "Nothing found.",
    "quantity": "Quantity",
    "add": "Add",
    "close": "Close"
  },
  "free": {
    "title": "Free item in \"{parent}\"",
    "name": "Description",
    "unit": "Unit",
    "unitCost": "Unit cost",
    "quantity": "Quantity",
    "add": "Add"
  },
  "error": {
    "unauthorized": "You do not have access to the budgets.",
    "not_found": "The item was not found in this version.",
    "no_draft": "This version is no longer a draft.",
    "conflict": "Someone else saved this budget first. The build was refreshed: check it and do it again.",
    "invalid": "Check the fields: the quantity is above zero, with up to 3 decimals, and the cost has up to 2.",
    "too_deep": "This is the last level: stages go to level 4, services to 5.",
    "too_many": "The version reached the cap of 5,000 lines.",
    "not_in_table": "This code is not in the budget's table.",
    "too_large": "A value became too large for the budget (a line's price or the total).",
    "unknown": "Could not save. Try again."
  }
}
```

São 59 chaves novas (6 + 7 + 13 + 4 + 13 + 6 + 10); sai 1 (`detail.building`); a Task 2 pôs 1
(`form.error.too_large`). Run: a contagem das chaves. Esperado: `4587 4587 0 0` (4528 + 1 + 59 − 1).

- [ ] **Step 4: `src/components/orcamentos/budget-tree.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { useRouter } from "@/i18n/navigation";
import {
  addGroupAction,
  deleteNodeAction,
  moveNodeAction,
  updateNodeAction,
  type NodeActionResult,
} from "@/app/actions/budget-nodes";
import { BUDGET_GROUP_MAX_DEPTH, BUDGET_QUANTITY_MAX } from "@/lib/budget/rules";
import type { BudgetTree as Tree, TreeNode } from "@/lib/queries/budget-tree";
import { BudgetSearchPanel } from "@/components/orcamentos/budget-search-panel";
import { BudgetFreeItemForm } from "@/components/orcamentos/budget-free-item-form";

const brl = (s: string | null) =>
  s === null ? "—" : Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

type Panel =
  | { kind: "group"; parentId: string | null; parentName: string }
  | { kind: "service" | "free"; parentId: string; parentName: string }
  | null;

const iconButton = "rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-50";

/**
 * The budget build (spec §3; plan 7c-2, D9): the tree with each group's totals, the add panels, the quantity edited in
 * place, up/down, delete and the summary. Read only without a draft. Every write sends the version it loaded; on a
 * conflict the screen refreshes to the newest tree and says so.
 */
export function BudgetTree({ budgetId, tree, editable }: { budgetId: string; tree: Tree; editable: boolean }) {
  const t = useTranslations("orcamentos.build");
  const locale = useLocale();
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [panel, setPanel] = useState<Panel>(null);
  const [groupName, setGroupName] = useState("");
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  // The version the screen writes with: each answer's, until a refresh brings a newer tree (React's "adjust state
  // while rendering": no effect, no extra render pass after paint).
  const [loaded, setLoaded] = useState(tree.version);
  const [version, setVersion] = useState(tree.version);
  if (tree.version !== loaded) {
    setLoaded(tree.version);
    setVersion(tree.version);
  }
  const qty = (s: string | null) =>
    s === null ? "" : Number(s).toLocaleString(locale, { maximumFractionDigits: 3 });

  /** One answer from any write of this screen (the panels call it too). */
  function finish(r: NodeActionResult, after?: () => void) {
    if (r.ok) {
      setVersion(r.version);
      after?.();
    } else setError(t(`error.${r.error}`));
    if (r.ok || r.error === "conflict") router.refresh();
  }
  function act(write: () => Promise<NodeActionResult>, after?: () => void) {
    setError(null);
    start(async () => finish(await write(), after));
  }

  const visible: TreeNode[] = [];
  let hiddenUnder: number | null = null;
  for (const n of tree.nodes) {
    if (hiddenUnder !== null && n.depth > hiddenUnder) continue;
    hiddenUnder = null;
    visible.push(n);
    if (n.kind === "GROUP" && collapsed.has(n.id)) hiddenUnder = n.depth;
  }
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const open = (p: Exclude<Panel, null>) => {
    setError(null);
    setPanel(p);
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("title")}</h2>
        {editable ? (
          <Button type="button" variant="outline" size="sm" onClick={() => open({ kind: "group", parentId: null, parentName: "" })}>
            {t("addStage")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
        )}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}

      {panel?.kind === "group" ? (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-4"
          onSubmit={(e) => {
            e.preventDefault();
            act(
              () => addGroupAction(budgetId, tree.versionId, version, { parentId: panel.parentId ?? undefined, name: groupName }),
              () => {
                setGroupName("");
                setPanel(null);
              },
            );
          }}
        >
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
            {panel.parentName ? `${t("groupName")} (${panel.parentName})` : t("groupName")}
            <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={160} required />
          </label>
          <Button type="submit" disabled={pending}>
            {t("save")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setPanel(null)}>
            {t("cancel")}
          </Button>
        </form>
      ) : null}
      {panel?.kind === "service" ? (
        <BudgetSearchPanel
          budgetId={budgetId}
          versionId={tree.versionId}
          version={version}
          parentId={panel.parentId}
          parentName={panel.parentName}
          onResult={(r) => finish(r, () => setPanel(null))}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel?.kind === "free" ? (
        <BudgetFreeItemForm
          budgetId={budgetId}
          versionId={tree.versionId}
          version={version}
          parentId={panel.parentId}
          parentName={panel.parentName}
          onResult={(r) => finish(r, () => setPanel(null))}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {tree.nodes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t("col.item")}</th>
                <th className="px-3 py-2 font-medium">{t("col.unit")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.quantity")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.unitCost")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.unitPrice")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.totalCost")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.totalPrice")}</th>
                {editable ? <th className="px-3 py-2" /> : null}
              </tr>
            </thead>
            <tbody>
              {visible.map((n) => (
                <tr
                  key={n.id}
                  className={`border-b border-border last:border-0 ${n.kind === "GROUP" ? "bg-muted/40 font-medium" : ""}`}
                >
                  <td className="px-3 py-2" style={{ paddingLeft: `${(n.depth - 1) * 16 + 12}px` }}>
                    {n.kind === "GROUP" ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-left"
                        onClick={() => toggle(n.id)}
                        aria-expanded={!collapsed.has(n.id)}
                        title={collapsed.has(n.id) ? t("expand") : t("collapse")}
                      >
                        {collapsed.has(n.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                        {n.name}
                      </button>
                    ) : (
                      <span>
                        {n.code ? <span className="tabular-nums text-muted-foreground">{n.code} · </span> : null}
                        {n.name}
                      </span>
                    )}
                    {n.kind === "GROUP" && n.noCostBelow > 0 ? (
                      <span className="ml-2 text-xs font-normal text-amber-600">{t("noCostBelow", { n: n.noCostBelow })}</span>
                    ) : null}
                    {n.noCost ? <span className="ml-2 text-xs text-amber-600">{t("noCost")}</span> : null}
                  </td>
                  <td className="px-3 py-2">{n.unit ?? ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {editing?.id === n.id ? (
                      <form
                        className="flex items-center justify-end gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          act(
                            () => updateNodeAction(budgetId, tree.versionId, version, n.id, { quantity: Number(editing.value) }),
                            () => setEditing(null),
                          );
                        }}
                      >
                        <Input
                          aria-label={`${t("col.quantity")}: ${n.name}`}
                          className="h-8 w-32 px-2 py-1 text-right"
                          type="number"
                          step="0.001"
                          min={0.001}
                          max={BUDGET_QUANTITY_MAX}
                          value={editing.value}
                          onChange={(e) => setEditing({ id: n.id, value: e.target.value })}
                          required
                          autoFocus
                        />
                        <Button type="submit" size="sm" disabled={pending}>
                          {t("save")}
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                          {t("cancel")}
                        </Button>
                      </form>
                    ) : n.kind !== "GROUP" && editable ? (
                      <button
                        type="button"
                        className="tabular-nums hover:underline"
                        title={t("edit")}
                        aria-label={`${t("edit")}: ${n.name}`}
                        onClick={() => setEditing({ id: n.id, value: n.quantity ?? "" })}
                      >
                        {qty(n.quantity)}
                      </button>
                    ) : (
                      qty(n.quantity)
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{n.kind === "GROUP" ? "" : brl(n.unitCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{n.kind === "GROUP" ? "" : brl(n.unitPrice)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{brl(n.totalCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{brl(n.totalPrice)}</td>
                  {editable ? (
                    <td className="whitespace-nowrap px-3 py-1 text-right">
                      {n.kind === "GROUP" ? (
                        <>
                          {n.depth < BUDGET_GROUP_MAX_DEPTH ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => open({ kind: "group", parentId: n.id, parentName: n.name })}
                            >
                              {t("addSubstage")}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => open({ kind: "service", parentId: n.id, parentName: n.name })}
                          >
                            {t("addService")}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => open({ kind: "free", parentId: n.id, parentName: n.name })}
                          >
                            {t("addFree")}
                          </Button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        title={t("up")}
                        aria-label={`${t("up")}: ${n.name}`}
                        className={iconButton}
                        disabled={pending}
                        onClick={() => act(() => moveNodeAction(budgetId, tree.versionId, version, n.id, "up"))}
                      >
                        <ArrowUp className="size-4" />
                      </button>
                      <button
                        type="button"
                        title={t("down")}
                        aria-label={`${t("down")}: ${n.name}`}
                        className={iconButton}
                        disabled={pending}
                        onClick={() => act(() => moveNodeAction(budgetId, tree.versionId, version, n.id, "down"))}
                      >
                        <ArrowDown className="size-4" />
                      </button>
                      <button
                        type="button"
                        title={t("remove")}
                        aria-label={`${t("remove")}: ${n.name}`}
                        className={`${iconButton} hover:text-red-600`}
                        disabled={pending}
                        onClick={async () => {
                          const ok = await confirm({
                            description: t("confirmRemove", { name: n.name }),
                            confirmLabel: t("remove"),
                            variant: "danger",
                          });
                          if (ok) act(() => deleteNodeAction(budgetId, tree.versionId, version, n.id));
                        }}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <dl className="grid gap-3 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">{t("summary.cost")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.cost)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("summary.bdi")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.bdi)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("summary.taxes")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.taxes)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("summary.price")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.price)}</dd>
        </div>
        {tree.summary.noCost > 0 ? (
          <p className="text-xs text-amber-600 sm:col-span-4">{t("noCostBelow", { n: tree.summary.noCost })}</p>
        ) : null}
      </dl>
    </section>
  );
}
```

Notas da tela:
- O dinheiro fica em R$ no formato do Brasil nos dois idiomas, como a lista e o detalhe do 7c-1; a quantidade segue o
  idioma da página (como o percentual do E1 do 7c-1).
- O cabeçalho (`BudgetForm`) lê o `version` da prop: depois de uma gravação da montagem, o `router.refresh()` entrega
  o número novo a ele também. Se a pessoa salvar o cabeçalho antes de a página voltar, recebe o `conflict` honesto do
  7c-1.
- Subir ou descer na ponta não move nada, mas a versão sobe (a Task 2 faz assim): é uma gravação vazia, sem dano.

- [ ] **Step 5: `src/components/orcamentos/budget-search-panel.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { addServiceAction, searchSinapiAction, type NodeActionResult } from "@/app/actions/budget-nodes";
import { BUDGET_QUANTITY_MAX } from "@/lib/budget/rules";
import type { SinapiHit } from "@/lib/queries/budget-search";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
type Kind = "COMPOSITION" | "INPUT";

/** Search the version's table and add one SINAPI service (spec §3): "sem custo" and "sem preço" show before the
 *  choice. Only the kind, the code, the quantity and the parent go to the server (plan 7c-2, P7). The search runs on
 *  the button or Enter, never on each key. */
export function BudgetSearchPanel({
  budgetId,
  versionId,
  version,
  parentId,
  parentName,
  onResult,
  onClose,
}: {
  budgetId: string;
  versionId: string;
  version: number;
  parentId: string;
  parentName: string;
  onResult: (r: NodeActionResult) => void;
  onClose: () => void;
}) {
  const t = useTranslations("orcamentos.build.search");
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState<Kind | null>(null);
  const [hits, setHits] = useState<SinapiHit[] | null>(null);
  const [picked, setPicked] = useState<SinapiHit | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [pending, start] = useTransition();
  const same = (a: SinapiHit | null, b: SinapiHit) => a !== null && a.kind === b.kind && a.code === b.code;

  function search(e: React.FormEvent) {
    e.preventDefault();
    setPicked(null);
    start(async () => setHits((await searchSinapiAction(versionId, term, kind)) ?? []));
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!picked) return;
    const chosen = picked;
    start(async () =>
      onResult(
        await addServiceAction(budgetId, versionId, version, {
          parentId,
          kind: chosen.kind,
          code: chosen.code,
          quantity: Number(quantity),
        }),
      ),
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t("title", { parent: parentName })}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
      <form onSubmit={search} className="flex flex-wrap items-end gap-2">
        <Input
          aria-label={t("placeholder")}
          className="min-w-64 flex-1"
          placeholder={t("placeholder")}
          value={term}
          maxLength={100}
          onChange={(e) => setTerm(e.target.value)}
          autoFocus
        />
        <select
          aria-label={t("kind")}
          className="h-11 rounded-lg border border-border bg-card px-3 text-sm"
          value={kind ?? ""}
          onChange={(e) => setKind(e.target.value === "" ? null : (e.target.value as Kind))}
        >
          <option value="">{t("all")}</option>
          <option value="COMPOSITION">{t("compositions")}</option>
          <option value="INPUT">{t("inputs")}</option>
        </select>
        <Button type="submit" disabled={pending}>
          {t("go")}
        </Button>
      </form>
      {hits !== null && hits.length === 0 ? <p className="text-sm text-muted-foreground">{t("none")}</p> : null}
      {hits && hits.length > 0 ? (
        <ul className="flex max-h-80 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {hits.map((h) => (
            <li key={`${h.kind}:${h.code}`}>
              <button
                type="button"
                aria-pressed={same(picked, h)}
                className={`flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted ${same(picked, h) ? "bg-muted" : ""}`}
                onClick={() => setPicked(h)}
              >
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{h.code}</span>
                <span className="flex-1">{h.description}</span>
                <span className="w-12 shrink-0 text-muted-foreground">{h.unit}</span>
                <span className="w-32 shrink-0 text-right tabular-nums">
                  {h.noCost || h.cost === null ? (
                    <span className="text-amber-600">{h.kind === "COMPOSITION" ? t("noCost") : t("noPrice")}</span>
                  ) : (
                    brl(h.cost)
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {picked ? (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="budget-service-quantity">{t("quantity")}</Label>
            <Input
              id="budget-service-quantity"
              className="w-36 text-right"
              type="number"
              step="0.001"
              min={0.001}
              max={BUDGET_QUANTITY_MAX}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
            />
          </div>
          <Button type="submit" disabled={pending}>
            {t("add")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
```

- [ ] **Step 6: `src/components/orcamentos/budget-free-item-form.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { addFreeItemAction, type NodeActionResult } from "@/app/actions/budget-nodes";
import { BUDGET_FREE_COST_MAX, BUDGET_QUANTITY_MAX } from "@/lib/budget/rules";

/** A free item (spec §3: projects, fees, mobilization, special equipment): description, unit and cost are typed. */
export function BudgetFreeItemForm({
  budgetId,
  versionId,
  version,
  parentId,
  parentName,
  onResult,
  onClose,
}: {
  budgetId: string;
  versionId: string;
  version: number;
  parentId: string;
  parentName: string;
  onResult: (r: NodeActionResult) => void;
  onClose: () => void;
}) {
  const t = useTranslations("orcamentos.build");
  const [v, setV] = useState({ name: "", unit: "un", unitCost: "0", quantity: "1" });
  const [pending, start] = useTransition();

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () =>
          onResult(
            await addFreeItemAction(budgetId, versionId, version, {
              parentId,
              name: v.name,
              unit: v.unit,
              unitCost: Number(v.unitCost),
              quantity: Number(v.quantity),
            }),
          ),
        );
      }}
    >
      <h3 className="w-full font-semibold">{t("free.title", { parent: parentName })}</h3>
      <div className="min-w-64 flex-1">
        <Label htmlFor="budget-free-name">{t("free.name")}</Label>
        <Input
          id="budget-free-name"
          value={v.name}
          maxLength={500}
          required
          autoFocus
          onChange={(e) => setV({ ...v, name: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor="budget-free-unit">{t("free.unit")}</Label>
        <Input
          id="budget-free-unit"
          className="w-24"
          value={v.unit}
          maxLength={20}
          required
          onChange={(e) => setV({ ...v, unit: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor="budget-free-cost">{t("free.unitCost")}</Label>
        <Input
          id="budget-free-cost"
          className="w-36 text-right"
          type="number"
          step="0.01"
          min={0}
          max={BUDGET_FREE_COST_MAX}
          value={v.unitCost}
          required
          onChange={(e) => setV({ ...v, unitCost: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor="budget-free-quantity">{t("free.quantity")}</Label>
        <Input
          id="budget-free-quantity"
          className="w-32 text-right"
          type="number"
          step="0.001"
          min={0.001}
          max={BUDGET_QUANTITY_MAX}
          value={v.quantity}
          required
          onChange={(e) => setV({ ...v, quantity: e.target.value })}
        />
      </div>
      <Button type="submit" disabled={pending}>
        {t("free.add")}
      </Button>
      <Button type="button" variant="ghost" onClick={onClose}>
        {t("cancel")}
      </Button>
    </form>
  );
}
```

Run: `npm run typecheck`. Esperado: limpo (a página da Step 1 acha o componente).

- [ ] **Step 7: o nit da tela SINAPI, `src/components/sinapi/delete-table-button.tsx` inteiro**

O erro deixa de ser um `<span role="alert">` dentro da célula (que apertava as colunas) e vira um aviso de erro, como
os avisos de sucesso:

```tsx
"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ui/confirm";
import { useNotify, useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";
import { deleteSinapiTable } from "@/app/actions/sinapi";

/** Deletes one ready table (OWNER/ADMIN; spec §2). `label` is the table as the list shows it ("SP · 10/2026 · Onerado").
 *  A refusal ("em uso") is an error toast, outside the table (plan 7c-2: the 7c-1 nit). */
export function DeleteTableButton({ id, label }: { id: string; label: string }) {
  const t = useTranslations("sinapi.delete");
  const confirm = useConfirm();
  const notify = useNotify();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();

  async function onDelete() {
    if (!(await confirm({ description: t("confirm", { table: label }), confirmLabel: t("label"), variant: "danger" }))) {
      return;
    }
    start(async () => {
      const r = await deleteSinapiTable(id);
      if (r.ok) {
        notify("deleted");
        router.refresh();
      } else toast(t(`error.${r.error === "unauthorized" ? "forbidden" : r.error}`), { variant: "error" });
    });
  }

  return (
    <button
      type="button"
      onClick={() => void onDelete()}
      disabled={pending}
      title={t("label")}
      aria-label={`${t("label")}: ${label}`}
      className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-50"
    >
      {pending ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
    </button>
  );
}
```

- [ ] **Step 8: os guias e a contagem**

- `docs/guia/04-modulos-e-permissoes.md`, no trecho do Orçamentos, a frase "A montagem do orçamento (etapas, serviços
  e totais) chega no 7c-2." vira:

  "A montagem (etapas até o nível 4; serviços até o 5: composição, insumo ou item livre) é de quem tem a tela
  `orcamentos`, só no rascunho ([src/app/actions/budget-nodes.ts](../../src/app/actions/budget-nodes.ts)): cada
  gravação leva o `version` da versão, e quem salvou com o velho recebe `conflict`. A busca do SINAPI lê a tabela e o
  mês da versão da empresa, nunca do cliente."
- `CLAUDE.md`: "(4528 hoje)" → "(4587 hoje)".

Run: a contagem das chaves. Esperado: `4587 4587 0 0`.

- [ ] **Step 9: validar e commitar**

Com o servidor dev parado: as validações completas. Esperado: todas verdes (o `check:orcamentos` e o
`check:orcamentos:db` com os mesmos números da Task 3). Depois:

```bash
git add src/app/actions/budget-nodes.ts src/components/orcamentos/budget-tree.tsx \
  src/components/orcamentos/budget-search-panel.tsx src/components/orcamentos/budget-free-item-form.tsx \
  "src/app/[locale]/app/orcamentos/[id]/page.tsx" src/components/sinapi/delete-table-button.tsx \
  src/messages/pt.json src/messages/en.json CLAUDE.md docs/guia/04-modulos-e-permissoes.md
git commit -F - <<'EOF'
[Orçamentos] - Mostra a montagem do orçamento: árvore, busca, item livre e resumo

O que muda:
- Actions dos nós e da busca: a tela orcamentos, e o version em cada gravação.
- A "Montagem" no detalhe: a árvore com os totais por grupo, a busca na tabela
  da versão com "sem custo" e "sem preço", o item livre, a quantidade editável,
  subir, descer e apagar, e o resumo com as linhas sem custo fora do total.
- Tabelas SINAPI: o erro de apagar vira um aviso, fora da tabela (nit do 7c-1).
- i18n nos dois idiomas, guia 04 e CLAUDE.md.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```


### Task 5: a medida com 5.000 linhas, a prova na tela e o PR em rascunho

Esta task tem duas partes:
- **A (Steps 1 a 4), a medida do P9:** um script do repositório que, como os `check:*:db`, grava só no Postgres local,
  numa empresa temporária apagada no fim. Não usa navegador, semente nem rede. Roda logo depois da T4, com commit
  local e o APROVADO do auditor, sem a caixa (decisão do auditor, 14/12).
- **B (Steps 5 a 10), depois da caixa ÚNICA com o Eduardo:** antes do Step 5, avisar o auditor e só então pedir ao
  Eduardo, pela caixa, o OK para (1) a semente no Postgres local (com o usuário MEMBER sintético e o JWT dele, como no
  7c-1); (2) o Chrome de automação clicando o que grava no banco LOCAL (montar, editar, mover, apagar e trocar o BDI,
  como dono e como membro); (3) o push e o PR em rascunho. Nada na produção. Tela de login: parar e pedir ao Eduardo,
  nunca digitar senha.

**Files:**
- Create: `scripts/measure-budget.ts`
- Modify: `package.json` (o script `measure:budget`), `docs/guia/06-antes-de-commitar.md`
- Só no scratchpad, nada no repositório: `$S/7c2/seed-7c2.js`, `$S/7c2/7c2_tela.py`, `$S/7c2/member-cookie.txt`
  (criado pelo `up`, apagado pelo `down`, nunca impresso), `$S/7c2/action-ids.json`, `$S/7c2/pr-body-7c2.md`

**Interfaces:**
- Consumes: Task 1 (`BUDGET_MAX_NODES`, `newBudgetSchema`, `budgetHeaderSchema`, `nodeEditSchema`, `serviceSchema`);
  Task 2 (`addService`, `updateNode`, `getBudgetTree`, o `updateBudgetHeader` que recalcula); Task 3 (`searchSinapi`);
  Task 4 (a tela e as actions, para a parte B); do 7c-1, `createBudget`, `getBudget` e o `assertLocalDatabase`.

#### Parte A: a medida

- [ ] **Step 1: `scripts/measure-budget.ts`**

```ts
/**
 * Measures the budget build at its cap (Orçamentos 7c-2, plan Task 5; the auditor's P9): one version with 5,000 nodes
 * and, for each operation, the time, the round trips to the database (every statement the `pg` driver sends, BEGIN and
 * COMMIT included), the rows read back (and their size as JSON) and the rows written. The operations: open the page
 * (getBudget + getBudgetTree), add one SINAPI service (a 6-level recipe with one adjusted input: the engine's longest
 * path, plan Q6), change one quantity (the recompute of the 5,000), change the BDI (the 5,000 rows rewritten in one
 * statement) and the search over a catalog the size of a real state (15,700 items). Prints only numbers.
 *
 * Writes only to the local Postgres, in a temporary company (`ORC-MEDIR-<stamp>`) that is ALWAYS deleted with all it
 * holds, even when a run fails. A run that is killed leaves it behind: delete by hand the organization whose `slug`
 * starts with `orc-medir-` (its budgets, budget_settings and sinapi_* rows first).
 *
 * Run: npm run measure:budget   (local only: the local Postgres up and a valid .env)
 */
import assert from "node:assert/strict";
import pg from "pg";
import { PrismaClient, type Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import { prisma as appPrisma } from "@/lib/prisma";
import { createBudget, updateBudgetHeader } from "@/lib/budget/budgets";
import { addService, updateNode } from "@/lib/budget/nodes";
import { getBudget } from "@/lib/queries/budgets";
import { getBudgetTree } from "@/lib/queries/budget-tree";
import { searchSinapi } from "@/lib/queries/budget-search";
import { BUDGET_MAX_NODES, budgetHeaderSchema, newBudgetSchema, nodeEditSchema, serviceSchema } from "@/lib/budget/rules";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("measure:budget", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Every statement the pg driver sends while `on`, from both clients (the app's, which the code measured uses, and
 *  this script's): the round trips, the rows read back and the rows an INSERT, UPDATE or DELETE touched. */
const meter = { on: false, queries: 0, rows: 0, bytes: 0, written: 0 };
const asJson = (rows: unknown) => JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
const clientProto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
const sendQuery = clientProto.query;
clientProto.query = function (this: unknown, ...args: unknown[]) {
  const out = sendQuery.apply(this, args);
  if (meter.on) {
    meter.queries++;
    if (out instanceof Promise) {
      void out.then(
        (r: { rows?: unknown[]; command?: string; rowCount?: number | null }) => {
          meter.rows += r?.rows?.length ?? 0;
          meter.bytes += Buffer.byteLength(asJson(r?.rows ?? []));
          if (r?.command === "INSERT" || r?.command === "UPDATE" || r?.command === "DELETE") meter.written += r.rowCount ?? 0;
        },
        () => undefined,
      );
    }
  }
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
/** An input of the chain's last level, adjusted in the version: the engine explodes the whole recipe (plan D1). */
const ADJUSTED = "10055";
const ADDS = 3;
const nodeId = (s: string) => `med-${stamp}-${s}`;

async function inChunks<T>(rows: readonly T[], size: number, write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}

/** A ready SP table of October with a catalog the size of a real state; the chain has the only recipe. */
async function catalog(organizationId: string): Promise<string> {
  const imp = await prisma.sinapiImport.create({
    data: { organizationId, month: MONTH, ufs: ["SP"], regimes: ["ONERADO"], status: "READY", createdById: ACTOR.userId },
  });
  const table = await prisma.sinapiTable.create({
    data: {
      organizationId,
      month: MONTH,
      uf: "SP",
      regime: "ONERADO",
      importId: imp.id,
      ready: true,
      inputCount: CATALOG_INPUTS,
      compositionCount: CATALOG_COMPOSITIONS,
      createdById: ACTOR.userId,
    },
  });
  const base = { organizationId, month: MONTH, unit: "UN", importId: imp.id };
  const compositions = Array.from({ length: CATALOG_COMPOSITIONS }, (_, i) => ({
    ...base,
    kind: "COMPOSITION" as const,
    code: String(80_000 + i),
    description: i % 500 === 0 ? `ESCAVAÇÃO MANUAL DE VALA ${i}` : `COMPOSICAO MEDIDA ${i}`,
  }));
  const inputs = Array.from({ length: CATALOG_INPUTS }, (_, i) => ({
    ...base,
    kind: "INPUT" as const,
    code: String(10_000 + i),
    description: `INSUMO MEDIDO ${i}`,
  }));
  await inChunks([...compositions, ...inputs], 2_000, (data) => prisma.sinapiItem.createMany({ data }));
  const prices = [
    ...compositions.map((c, i) => ({ code: c.code, kind: c.kind, value: ((i % 900) + 100).toFixed(2) })),
    ...inputs.map((c, i) => ({ code: c.code, kind: c.kind, value: ((i % 300) + 1).toFixed(2) })),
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
    return [...own, ...next].map((l, p) => ({ organizationId, month: MONTH, compositionCode: code, position: p + 1, importId: imp.id, ...l }));
  });
  await prisma.sinapiRecipeLine.createMany({ data: lines });
  return table.id;
}

/** 10 stages × 10 sub-stages and the services round-robin under the 100 sub-stages, BUDGET_MAX_NODES − ADDS nodes in
 *  all (the measured additions end at the cap). A mix like a real budget: compositions, inputs, free items and some
 *  lines "sem custo". Only the costs: the warm-up's recompute fills the money. */
function nodesFor(organizationId: string, versionId: string): Prisma.BudgetNodeCreateManyInput[] {
  const rows: Prisma.BudgetNodeCreateManyInput[] = [];
  const subs: string[] = [];
  for (let a = 1; a <= 10; a++) {
    rows.push({ id: nodeId(`g${a}`), organizationId, versionId, position: a, depth: 1, kind: "GROUP", name: `Etapa ${a}` });
    for (let b = 1; b <= 10; b++) {
      subs.push(nodeId(`g${a}.${b}`));
      rows.push({
        id: nodeId(`g${a}.${b}`),
        organizationId,
        versionId,
        parentId: nodeId(`g${a}`),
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
    const noCost = kind === "COMPOSITION" && i % 33 === 0;
    rows.push({
      id: nodeId(`s${i}`),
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
  const header = (bdi: number) => budgetHeaderSchema.parse({ title: "Medida 5.000", bdi, tax: 8.65 });
  const made = await createBudget(org.id, ACTOR, newBudgetSchema.parse({ ...header(25), sinapiTableId: tableId }));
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

  let treeBytes = 0;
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

    const many = await measured(() => searchSinapi(org.id, versionId, "medida", null));
    assert.equal(many.value?.length, 30);
    keep("buscar 'medida' (10.678 batem, 30 voltam)", many.sample);

    const few = await measured(() => searchSinapi(org.id, versionId, "escavacao", null));
    assert.equal(few.value?.length, 22);
    keep("buscar 'escavacao' (22 batem)", few.sample);
  }

  const n = (x: number) => Math.round(x).toLocaleString("pt-BR");
  console.log(`nós na versão: ${n(BUDGET_MAX_NODES)}; árvore que a página manda à tela (JSON): ${n(treeBytes / 1024)} KB`);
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
  // Budgets first: budget_versions.sinapiTableId → sinapi_tables is RESTRICT (versions, nodes and adjusted prices go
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
```

As contas do script: das 10.700 composições, 22 têm "ESCAVAÇÃO" (os múltiplos de 500, de 0 a 10.500) e 10.678
"MEDIDA"; as 5.000 linhas são 110 grupos e 4.890 serviços (4.887 do `createMany` + 3 adicionados).

- [ ] **Step 2: o `package.json` e o guia 06**

No `package.json`, logo depois do `measure:sinapi`:

```json
    "measure:budget": "tsx --tsconfig scripts/tsconfig.server.json --env-file=.env scripts/measure-budget.ts",
```

No `docs/guia/06-antes-de-commitar.md`, depois do parágrafo que termina em "o arquivo fica fora do repositório.":

```markdown
A medida do orçamento no teto é `npm run measure:budget`: uma versão com 5.000 linhas e, para abrir a página, adicionar
um serviço SINAPI, mudar uma quantidade, trocar o BDI e buscar, o tempo, as idas ao banco (cada comando que o driver
`pg` manda, `BEGIN` e `COMMIT` incluídos), as linhas lidas e as gravadas. Só números, no Postgres local, numa empresa
temporária (`ORC-MEDIR-<carimbo>`) apagada no fim; se você matar o script no meio, apague à mão a organização cujo
`slug` começa com `orc-medir-` (antes, os orçamentos e as linhas `sinapi_*` dela). Rode quando mexer no recálculo
(`src/lib/budget/nodes.ts`, `engine.ts`) ou na leitura da árvore (`src/lib/queries/budget-tree.ts`).
```

- [ ] **Step 3: rodar e registrar**

Com o servidor dev parado: `npm run measure:budget </dev/null`. Esperado: as linhas de número, sem `❌`, e
`sobra: 0 empresa(s) orc-medir-`. Os números vão para `$S/7c2/medida.txt` e para o auditor, com a leitura:
- a gravação lê os 5.000 nós a cada clique (é o recálculo pelos custos guardados, D1): informar as linhas e os KB lidos,
  como o P9 pede;
- mudar 1 quantidade grava só as linhas que mudaram (a linha, os grupos acima dela e a versão), e trocar o BDI grava as
  5.000;
- se alguma operação passar de 2 s, parar e avisar o auditor antes do commit: é mudança de plano (recalcular só o
  caminho da linha até a raiz, por exemplo).

- [ ] **Step 4: validar e commitar**

As validações completas (com o dev parado). Depois:

```bash
git add scripts/measure-budget.ts package.json docs/guia/06-antes-de-commitar.md
git commit -F - <<'EOF'
[Orçamentos] - Mede a montagem com 5.000 linhas: tempo e idas ao banco

O que muda:
- npm run measure:budget: uma versão com 5.000 linhas e, para abrir, adicionar
  um serviço SINAPI, mudar uma quantidade, trocar o BDI e buscar, o tempo, as
  idas ao banco, as linhas lidas e as gravadas. Só no Postgres local, numa
  empresa temporária apagada no fim.
- Guia 06 com a medida.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

#### Parte B: a prova na tela e o PR (só depois da caixa ÚNICA com o Eduardo)

- [ ] **Step 5: a semente, `$S/7c2/seed-7c2.js`**

Copiado do `$S/7c1/seed-7c1.js`, sem mudança: a guarda (só `localhost:5433`), o `demo()` (a "MétodoAI Demo"), o
módulo `orcamentos` (instala se faltar, ACTIVE; DORMANT para tudo), o usuário MEMBER sintético sem senha e o JWT da
sessão dele, válido por 2 h, gravado em `member-cookie.txt` sem imprimir (B5). Muda:
- `TAG = "TESTE-7C2"`, `EMAIL = "membro-7c2@metodo.local"`, o estado em `7c2-state.json`;
- `info` conta: orçamentos, versões, nós, `sinapi_*`, o padrão, o membro e o cookie da Demo;
- `up` recusa se algo não for 0 e cria:
  - a tabela pronta SP · 10/2026 · Onerado com o catálogo pequeno abaixo;
  - o orçamento A "TESTE-7C2 Montagem" (rascunho vazio, BDI 25 e Impostos 8,65), pelo mesmo caminho do 7c-1 (o
    número pelo `takeYearlyNumber` não roda num script JS: a semente grava `0001/26` direto, numa Demo sem orçamentos);
  - o orçamento B "TESTE-7C2 5.000 linhas" (`0002/26`), com as 5.000 linhas do mesmo gerador do `measure-budget.ts`
    (10 etapas × 10 subetapas e os serviços em rodízio) e o dinheiro já calculado em JS (Decimal, a mesma conta do
    `lineMoney`), para a tela abrir sem recálculo;
- `down` apaga os orçamentos, a tabela, o catálogo, o padrão, o membro, o cookie e o módulo, se o `up` o instalou; e
  imprime as contagens, que voltam a 0.

O catálogo de 10/2026 (preços na tabela; o 3001 publicado 0 e sem receita, logo "sem custo"; o 1998 sem linha de
preço, logo "sem preço"):

| Tipo | Código | Descrição | Un. | Preço |
|---|---|---|---|---|
| Composição | 3001 | ESCAVAÇÃO MANUAL DE VALA | M3 | 0,00 |
| Composição | 3002 | CONCRETO FCK 25 MPA, PREPARO MECÂNICO | M3 | 512,34 |
| Composição | 3003 | ARMAÇÃO DE AÇO CA-50 | KG | 14,87 |
| Insumo | 1001 | AREIA MÉDIA | M3 | 85,00 |
| Insumo | 1002 | PEDRA BRITADA | M3 | 97,50 |
| Insumo | 1003 | AÇO CA-50 | KG | 9,80 |
| Insumo | 1998 | CIMENTO PORTLAND | KG | (sem linha) |

Receitas: 3002 = 1001 × 0,35 + 1002 × 0,8 + 3003 × 1; 3003 = 1003 × 1,1. Sem insumo ajustado (o ajuste é do 7c-3),
o custo de uma composição publicada é o publicado.

Run: `NODE_PATH="$PWD/node_modules" node $S/7c2/seed-7c2.js info`, depois `up`. Esperado: tudo 0 no `info`; o `up`
imprime os dois códigos e as contagens (B com 5.000 nós).

- [ ] **Step 6: a prova na tela, `$S/7c2/7c2_tela.py`**

Copiado do `$S/7c1/7c1_tela.py` (os ajudantes `front`, `shot`, `wait`, `open_path`, `main_text`, `click_text`,
`fill`, `alert_text`, `report`), no servidor dev (`npm run dev`, porta 3000), pelo browser-harness
(`BU_CDP_URL=http://127.0.0.1:9333`, `BH_TELEMETRY=0`). Não usamos o `npm run start` local: com `NODE_ENV=production`, a
trava do WhatsApp (`dev-guard.ts`) deixa de valer, e o `.env` local aponta para a Evolution real. As fases, cada uma
com print em `$S/7c2/` e as conferências impressas como `True`/`False`:

1. `dono` (no orçamento A): "+ Etapa" Fundação; "+ Subetapa" Sapatas; em Sapatas, "+ Serviço", buscar "escavacao" →
   aparece "3001 ESCAVAÇÃO MANUAL DE VALA" marcado "sem custo"; buscar "cimento" com Insumos → "1998" marcado "sem
   preço"; buscar "3002" → adicionar com 2,5; adicionar o 3001 com 10; "+ Item livre" em Sapatas: "Projeto
   estrutural", un, 1.500,00 × 1; em Fundação, "+ Serviço" do insumo 1003 com 120. Conferir (BDI 25, Impostos 8,65):
   - 3002: PU R$ 701,07, custo R$ 1.280,85, preço R$ 1.752,68; o item livre: PU R$ 2.052,55; 1003: PU R$ 13,41, custo
     R$ 1.176,00, preço R$ 1.609,20; o 3001 com "sem custo" e "—";
   - Sapatas: R$ 2.780,85 e R$ 3.805,23, com "1 linha sem custo, fora do total"; Fundação: R$ 3.956,85 e R$ 5.414,43;
   - o resumo: custo R$ 3.956,85, impostos R$ 468,35, BDI R$ 989,23, preço final R$ 5.414,43, e "1 linha sem custo,
     fora do total".
2. `editar`: a quantidade do 3002 de 2,5 para 3 → custo R$ 1.537,02 e preço R$ 2.103,21; Sapatas R$ 3.037,02 e
   R$ 4.155,76; o resumo: custo R$ 4.213,02, impostos R$ 498,67, BDI R$ 1.053,27, preço R$ 5.764,96. ↑ no 1003 → ele
   fica antes de Sapatas; ↓ volta. Recolher Fundação esconde as linhas de dentro; abrir mostra de novo.
3. `bdi`: no cabeçalho, BDI 25 → 30 e salvar → 3002 PU R$ 729,11 e preço R$ 2.187,33; item livre R$ 2.134,65; 1003 PU
   R$ 13,95 e preço R$ 1.674,00; o resumo: custo R$ 4.213,02 (não muda), impostos R$ 518,65, BDI R$ 1.264,31, preço
   R$ 5.995,98.
4. `conflito`: duas abas no orçamento A; na aba 2 muda uma quantidade; na aba 1 (com a versão velha) muda outra →
   "Outra pessoa salvou este orçamento antes. A montagem foi atualizada: confira e faça de novo.", e a aba 1 mostra a
   quantidade da aba 2; refazer na aba 1 grava.
5. `en`: `/en/app/orcamentos/<A>` mostra "Build", "+ Stage", "Final price" e a quantidade no formato inglês.
6. `apagar`: apagar Fundação com a confirmação → a montagem volta a "Nenhuma etapa ainda", e o resumo a R$ 0,00.
7. `membro` (o cookie do membro numa janela isolada, como no 7c-1): o membro abre o orçamento A, cria a etapa
   "Etapa do membro" e adiciona o 3002 (D10: quem tem a tela monta).
8. `chamadas`: um POST à `addGroupAction` sem sessão (os ids das actions lidos dos chunks do dev, como no 7c-1) →
   `{"ok":false,"error":"unauthorized"}`; com o cookie do membro e o `versionId` de B, mas o `expectedVersion` velho →
   `conflict`.
9. `5000` (o orçamento B): abrir e medir, pelo `performance` da página, o tempo até a 5.000ª linha existir e o
   tamanho do documento (`decodedBodySize`); recolher e abrir uma etapa. O número é do dev, pessimista (o React de
   desenvolvimento é mais lento que o de produção).

A regra do D9, com a fase 9: se a tela levar mais de 5 s no dev para mostrar as 5.000 linhas, ou o documento passar de
5 MB, a montagem passa a abrir com as etapas recolhidas quando a versão tiver mais de 500 linhas (o estado inicial do
`collapsed` com os ids dos grupos de nível 1). Isso é mudança de código depois do APROVADO da Task 4: volta ao
auditor ANTES, com os números.

Depois da prova: `node $S/7c2/seed-7c2.js down` e `info` (tudo 0, cookie apagado).

- [ ] **Step 7: push e PR em rascunho**

```bash
git push -u origin feature/orcamentos-7c2
gh pr create --draft --base main --title "[Orçamentos] 7c-2: montar e calcular o orçamento" --body-file "$S/7c2/pr-body-7c2.md"
```

O corpo (`$S/7c2/pr-body-7c2.md`), sem nome de empresa, de pessoa, id ou telefone: o que entra (a árvore, a busca, o
motor, os totais honestos, a edição com `version`, a medida); **sem migration** (as colunas são do 7c-1); as
validações; os números da medida; a prova na tela; e o que fica para o 7c-3 (ajustar insumo, versões, aprovar, o grupo
vazio na aprovação); e o roteiro da prova em produção depois do merge, na empresa de teste: buscar "escavacao" e achar
as ESCAVAÇÃO reais da tabela de SP (P5), montar um pedaço no orçamento que já está lá e trocar o BDI (N3 do auditor).
Termina com a linha de co-autoria. `gh pr ready` só com o APROVADO do auditor e o validate verde.


---

## Autorrevisão

**A spec (§3) e os ajustes contra as tasks:**

| O quê | Onde |
|---|---|
| Grupos até o nível 4, serviços até o 5, a mistura permitida (Q1, §4) | T1 (`BUDGET_GROUP_MAX_DEPTH`, `BUDGET_SERVICE_MAX_DEPTH`), T2 (`too_deep`, casos), T4 (sem "+ Subetapa" no nível 4) |
| Teto de 5.000 por versão | T1 (`BUDGET_MAX_NODES`), T2 (`too_many`, caso), T5 (a medida no teto) |
| "Se a tela ficar lenta, ela abre com as etapas recolhidas" | T4 (recolher e abrir), T5 (a regra do D9 com os números da fase 9) |
| A busca por código ou descrição, o "sem custo" marcado antes da escolha | T3 (`searchSinapi`, casos), T4 (o painel) |
| A quantidade > 0 com 3 casas | T1 (zod e casos), T4 (os campos com `step="0.001"`) |
| A foto: o custo guardado, nunca relido (P1) | D1; T2 (recálculo pelos custos guardados, a mutação "relê a tabela") |
| Publicado + ajustes; "sem custo" pela receita, recursivo, com ciclo (P3) | T1 (`compositionCost`, `explode`), T2 (`priceBookFor` com visitados e 20 níveis) |
| O insumo como serviço | T1 (`inputCost`), T2 (`addService`) |
| As contas ao centavo, um arredondamento só, 60 dígitos (P2) | D2; T1 (`money`, o caso de precisão de 3 níveis) |
| Os totais honestos, "N linhas sem custo, fora do total" (P8) | D7; T1 (`rollUp`), T2 (`getBudgetTree`), T4 (grupo e resumo) |
| O item livre | T1 (`freeItemSchema`), T2 (`addFreeItem`), T4 (o formulário) |
| Edição simultânea pelo `version` | D6; T2 (`inDraft`, casos de `conflict`), T4 (o `conflict` atualiza a tela) |
| O `unnest` com a contagem e o guia 03 (P4) | T2 (`writeNodeMoney`) |
| A busca derivada no servidor, `translate`, escape, limites, `LEFT JOIN` (P5) | T3; "escavacao" na T5 (fase 1) |
| `too_large`, nunca 22003 (P6) | T1 (`fits`, `TooLarge`), T2 (caso), T4 (a mensagem) |
| Só kind, code, quantidade e pai do cliente; o nó da versão e da empresa (P7) | T2 (casos), T4 (`addServiceAction`) |
| A medida com tempo e idas ao banco, e o tamanho lido (P9) | T5, parte A |
| O nit da tela SINAPI | T4, Step 7 |
| O BDI/Impostos do cabeçalho recalcula (D6 do 7c-1) | T2, Step 5; T5 (fase `bdi`) |
| B1: o grupo que estoura de verdade (+ 1,00) | T1, caso do roll-up |
| B2: as casas pelo texto do número | T1 (`decimalText`, 343.065.156,54, 1,005 e 1,0005; E11) |
| B3: a conversão dentro do motor | T1 (`priceBook`, o caso de precisão com `Prisma.Decimal`; E12), T2 (`pricing.ts` cru) |
| B4: o nó de outro rascunho da mesma empresa | T2 (caso; N9, N14 e N15) |
| B5: o losango na receita | T2 (caso; N11 passa a PEGAR) |
| B6: o custo conferido antes do `create` | T2 (caso; N16) |
| N1–N3: o mês como texto, o regex com escapes, a prova em produção no PR | T3 e T5 |

**Fora do 7c-2, de propósito:** ajustar insumo, versões, aprovar, atualizar o mês (7c-3); o grupo vazio na aprovação
(nota do auditor para o 7c-3).

**Nomes conferidos entre as tasks:** os zod e os tetos da T1 são os que a T4 e a T5 importam; `NodeResult` e as seis
operações da T2 têm a assinatura `(organizationId, versionId, expectedVersion, ...)` que as actions da T4 chamam;
`TreeNode` e `BudgetTree` (T2) têm os campos que a árvore da T4 lê; `SinapiHit` e `searchSinapi` (T3) são os do painel
de busca. O `Button` (variantes `primary`, `outline`, `ghost`; tamanhos `sm`, `md`), o `Input` e o `Label` de
`@/components/ui/field`, o `useConfirm` (`description`, `confirmLabel`, `variant: "danger"`), o `useToast` (`{ variant:
"error" }`) e o `useRouter` de `@/i18n/navigation` foram lidos no código atual.

**A contagem das chaves:** 4528 hoje; a T2 põe 1 (`orcamentos.form.error.too_large`), a T4 põe 59 e tira 1
(`orcamentos.detail.building`): 4587 no fim.

**Decidido pelo auditor (14/12):** a parte A da T5 (a medida) roda logo depois da T4, com commit local e o APROVADO
dele, sem a caixa; só a parte B vai para a caixa única. A regra do D9 volta a ele com os números.

**Os casos:** `check:orcamentos` 26 (T1) e 27 (T3); `check:orcamentos:db` 39 (T2) e 42 (T3).
