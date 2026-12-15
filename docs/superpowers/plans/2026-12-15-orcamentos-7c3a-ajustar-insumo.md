# Orçamentos 7c-3a: ajustar o preço de um insumo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** no rascunho, quem tem a tela Orçamentos abre a lista "Insumos do orçamento" (cada insumo das receitas
explodidas e dos insumos diretos, com a quantidade total, o preço da Caixa, o preço do orçamento e o valor), troca o
preço de um insumo ou volta ao da Caixa, e só as linhas que usam aquele insumo são recalculadas, ao centavo; a linha
"sem custo" ganha custo quando o preço que faltava é informado. Junto: a busca põe na frente a descrição que começa com
a primeira palavra, e quatro acertos de tela que a prova do 7c-2 pediu. Sem migration: `budget_input_prices` é do 7c-1.

**Architecture:**
- **Motor puro** (`src/lib/budget/engine.ts`, `src/lib/budget/inputs.ts`): quem um ajuste toca (`touchedBy`) e a lista de
  insumos (`inputList`), sobre o mesmo `PriceBook` do 7c-2. Testados sem banco no `check:orcamentos`.
- **Carga e escrita** (`src/lib/budget/pricing.ts`, `nodes.ts`, `input-prices.ts`): a receita do mês carregada para
  muitos códigos de uma vez; o ajuste e a volta ao preço da Caixa, cada um na transação do `inDraft` (sobe o `version`,
  grava o `BudgetInputPrice`, calcula o custo novo só das linhas tocadas e recalcula), com o custo novo gravado no MESMO
  `UPDATE ... FROM unnest(...)` do recálculo.
- **Leitura** (`src/lib/queries/budget-inputs.ts`): a lista, calculada só quando pedida (`?insumos=1`).
- **Tela:** o painel "Insumos do orçamento" na montagem, com ajustar e voltar; os acertos 2, 3, 6 e 7.

**Tech Stack:** Next.js 16 (server actions), Prisma 6.19 (`engineType = "client"`, `PrismaPg`, `Prisma.Decimal` =
decimal.js), zod 4, next-intl, lucide-react. Sem dependência nova.

## Global Constraints

- Spec: [2026-12-08-orcamentos-design.md](../specs/2026-12-08-orcamentos-design.md) §3 ("O custo unitário (a 'foto')",
  "Ajustar o preço de um insumo", "As contas") e §10, ponto 5. Planos anteriores:
  [7c-1](2026-12-14-orcamentos-7c1-orcamento-existe.md) e [7c-2](2026-12-14-orcamentos-7c2-montar-calcular.md) (D1 a
  foto, D2 a precisão, D3 ciclo e profundidade, D6 uma gravação).
- Da spec, literal (§3):
  - "A foto. O custo unitário é guardado na linha quando o serviço entra. Ele só muda pelo ajuste de insumo ou pela
    atualização de mês, que gera uma nova versão."
  - "A composição usa o custo publicado da tabela. Com insumos ajustados no orçamento, a conta é: publicado +
    Σ (quantidade explodida do insumo na composição × (preço do orçamento − preço da Caixa na mesma UF e regime))."
  - "A composição 'sem custo' (publicado 0) tem o custo calculado pela receita [...] Enquanto faltar o preço de algum
    insumo da receita, a linha continua 'sem custo' e o orçamento não é aprovado."
  - "O insumo SINAPI como serviço usa o preço do orçamento (o da Caixa ou o ajustado). Sem preço naquela UF, ele fica
    'sem custo', com a mesma regra."
  - "A lista 'Insumos do orçamento' mostra cada insumo usado, tanto pelas receitas explodidas quanto pelos insumos
    diretos. Para cada um: a quantidade total, o preço da Caixa e o preço do orçamento, em ordem de valor. Os insumos sem
    preço aparecem em destaque."
  - "Trocar o preço marca o insumo como 'ajustado' e recalcula só as linhas do orçamento que o usam. O cadastro da
    tabela nunca muda."
  - §10, ponto 5: a lista de insumos é calculada sob demanda pela receita do mês da tabela; só os ajustes
    (`BudgetInputPrice`) e o custo da linha são guardados.
- A ordem do auditor (15/12), literal: "Pode escrever o plano do 7c-3a, sem código e na divisão que decidi: a busca (5)
  cedo, com a descrição que começa com a 1ª palavra antes de (kind, code), mantendo a ordem total e com um caso no :db;
  o ajuste de insumo: a lista 'Insumos do orçamento', trocar e voltar ao preço da Caixa, o recálculo só das linhas que
  usam o insumo, e o 'sem custo' que ganha custo quando o preço que falta é informado; os itens de tela 2, 3, 6 e 7. As
  respostas 1, 2 e 3 são do 7c-3b, que vem depois; registre-as no plano do 3a, numa seção 'Decidido para o 7c-3b'."
- Os itens que a prova do 7c-2 deixou para o 7c-3 (aceitos pelo auditor em 14/12):
  1. gravar com 5.000 linhas leva ~5 s no dev (a nota e a medida: D10);
  2. um espaço (`{" "}`) antes dos selos "sem custo" e "N linhas sem custo";
  3. fechar o form da quantidade quando a resposta é `conflict`;
  4. a etapa vazia na aprovação (é do 7c-3b);
  5. a ordem da busca (D1), o mais importante;
  6. a confirmação de apagar com um texto para a linha e outro para a etapa;
  7. a descrição longa em até 2 linhas, com o `title`.
- A nota do 7c-2 para o 7c-3, literal: "com qualquer insumo ajustado na versão, toda composição publicada passa a
  depender do explode: sem receita, ela vira 'sem custo' mesmo que o ajuste não esteja nela. Na medida do Q6, contar
  também as 'publicadas sem receita no Analítico' (0 = caso teórico)." (Task 0 e D3.)
- Regras do repositório: `tenantDb` em tudo (o SQL cru só nas exceções do guia 03, com o `organizationId` à mão); por
  id, `findFirst` + `updateMany`/`deleteMany`, nunca `upsert`; i18n com as mesmas chaves nos dois idiomas; o guia de
  cada fonte mexida no mesmo commit; o nome do ERP de referência não aparece em nada.
- Fluxo: cada task termina num commit local e vai ao auditor com o hash; a próxima só começa com o APROVADO. O PR nasce
  em rascunho; `gh pr ready` só com o APROVADO e o `validate` verde. Push, PR, navegador, dados de teste e cliques que
  gravam: com o OK do responsável pela caixa, avisando o auditor antes. Merge: do responsável. Fase que dá `False` na
  prova: parar e mandar a saída ao auditor.
- As validações completas, **com o servidor dev parado** (o `build` e o dev escrevem no `.next`):

  ```bash
  npm run typecheck && npm run lint && npm run build && npm run check:isolation && npm run check:node && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:orcamentos && npm run check:orcamentos:db
  ```

- A contagem das chaves (imprime: no pt, no en, só no pt, só no en; hoje `4587 4587 0 0`):

  ```bash
  node -e "const f=o=>Object.entries(o).flatMap(([k,v])=>v&&typeof v==='object'?f(v).map(x=>k+'.'+x):[k]);const p=new Set(f(require('./src/messages/pt.json'))),e=new Set(f(require('./src/messages/en.json')));console.log(p.size,e.size,[...p].filter(k=>!e.has(k)).length,[...e].filter(k=>!p.has(k)).length)"
  ```

- `pt.json` e `en.json` têm 3 `\r` soltos: editar só pelo `add-i18n-obj.js` do scratchpad (divide em `\n`, não
  reformata) ou em binário; nunca `JSON.stringify` no arquivo todo.

## Decisões deste plano

- **D1. A ordem da busca (item 5).** Depois do código exato, vem a descrição que **começa** com a primeira palavra do
  termo (a mesma forma sem acento e minúscula do `searchWords`, comparada com o mesmo `translate(lower(...))` e o
  `LIKE` escapado); depois, `kind` e `code`, como hoje. A ordem fica total (o item é único por empresa, mês, `kind` e
  `code`). A expressão entra **nas duas** `ORDER BY`: dentro da subconsulta, que escolhe as 30, e fora, que ordena a
  resposta. Sem ela dentro, 30 itens que só contêm a palavra cortariam o que começa com ela. Termo só de dígitos: a
  regra roda igual e não muda nada (a descrição não começa com o código).
- **D2. A carga por muitos códigos.** `priceBookForCodes(tx, v, { compositions, inputs })` generaliza o `priceBookFor`
  do 7c-2 (que passa a chamar o novo com uma raiz só): a receita do mês por largura a partir de todas as composições
  dadas, com o mesmo conjunto de visitados e o mesmo teto de 20 níveis; os preços da tabela da versão de toda
  composição e insumo alcançados **e de todo insumo ajustado** (a lista mostra o preço da Caixa dele, mesmo sem linha
  que o use); os ajustes da versão. Uma consulta por nível, uma dos ajustes e uma dos preços, com listas `IN` de até
  alguns milhares de códigos (o teto de 5.000 linhas limita).
- **D3. Quem o ajuste toca, e o invariante.** Um ajuste (ou a volta) do insumo X recalcula o custo unitário de:
  - toda linha **insumo** de código X: `inputCost` (o ajustado, senão o da Caixa, senão `null`);
  - toda linha **composição** em que X aparece na receita explodida, em qualquer nível, **ou cuja receita não explode**
    (ciclo, receita ausente ou funda demais): `compositionCost` do 7c-2.

  O segundo caso segue o P3 do 7c-2, que continua valendo (com ajuste na versão, a composição publicada depende do
  explode; ciclo ou sem receita dá `null`). Sem ele, a mesma composição teria um custo se entrou antes do ajuste e
  outro ("sem custo") se entrou depois. Com ele vale o **invariante**: depois de qualquer gravação, o custo guardado de
  cada linha SINAPI é o que adicioná-la agora daria (a tabela da versão mais os ajustes). O `check:orcamentos:db` confere
  o invariante linha a linha. Toda outra linha (as composições que não usam X, os insumos de outro código, o item livre)
  guarda o custo que tinha: a foto (D1 do 7c-2) só muda pelo ajuste do insumo que ela usa. A Task 0 mede no arquivo
  real quantas composições publicadas **não explodem**, em duas colunas por regime: sem receita própria, e com receita
  mas uma filha sem receita ou um ciclo (o `explode` do motor dá `null`); se der mais que 0 em qualquer coluna, a
  execução **para** e o auditor decide antes da Task 3.
- **D4. O ajuste.**
  - O preço é **maior que 0**, com até 2 casas, até 999.999.999,99 (o teto do item livre, `BUDGET_FREE_COST_MAX`). O 0
    é recusado: um preço que falta continua faltando, e um insumo "de graça" mascararia o "sem custo".
  - O código é de um **insumo** do cadastro do mês da tabela da versão (`sinapiItem`, `kind = INPUT`); senão,
    `not_in_table`. O insumo que só existe no Analítico (o "SEM PREÇO" do arquivo real) está no cadastro (plano 7b-2,
    D11), então pode ser ajustado: é o caso do "sem custo" que ganha custo.
  - Gravar: `findFirst` por `versionId` e `code`, e `updateMany` pelo `id` ou `create` (nunca `upsert`), com o
    `updatedById` de quem ajustou. Duas gravações ao mesmo tempo não brigam pela linha: a segunda já para no `version`
    do rascunho (`conflict`).
  - Voltar ao preço da Caixa: `deleteMany` por `versionId` e `code`; nenhuma linha apagada é `not_found`.
  - As duas passam pelo `inDraft` do 7c-2: `not_found`, `no_draft` e `conflict` antes de gravar; `too_large` quando o
    custo novo de uma linha passa de `Decimal(14,2)` ou um total passa de `Decimal(16,2)`, com tudo desfeito (o ajuste,
    o `version` e as linhas).
- **D5. Um comando só.** O `inDraft` aceita que a gravação devolva os custos novos (`Repriced`: id do nó → custo ou
  `null`). O `recompute` usa esses custos no lugar dos guardados, e o `writeNodeMoney` grava, no mesmo
  `UPDATE ... FROM unnest(...)`, também o `unitCost` e o `noCost` (`noCost = unitCost === null` para as linhas
  recalculadas; as outras regravam o que já tinham). O custo novo não custa um comando a mais: vai no mesmo `UPDATE` do
  recálculo. O `WHERE`, os `casts` e a contagem continuam os do P4 do 7c-2.
- **D6. A lista "Insumos do orçamento".**
  - Calculada a cada pedido, pela receita do mês da tabela da versão (spec §10, ponto 5): a página só a calcula com
    `?insumos=1` (como a caixa de e-mail do contato, `?caixa=1`). Sem o parâmetro, abrir a montagem não paga nada.
  - A quantidade de cada insumo é Σ (quantidade da linha × quantidade explodida) nas composições, mais a quantidade das
    linhas insumo; o item livre fica fora (não tem receita). Mostrada com até 4 casas.
  - O valor é round(quantidade × preço do orçamento, 2), só para ordenar e mostrar. Não é o total do orçamento: a
    composição publicada usa o publicado da Caixa, que não precisa ser a soma da receita.
  - A ordem: primeiro os **sem preço** (pelo código), depois por valor, do maior para o menor, e no empate pelo código
    (comparação numérica). Ordem total.
  - O insumo ajustado que nenhuma linha usa mais aparece com quantidade 0, para o ajuste nunca ficar escondido (ele
    vale de novo se a linha voltar).
  - As linhas de composição cuja receita não explode contam à parte (`unexploded`), com um aviso: os insumos delas não
    entram na lista.
- **D7. A tela da lista.** Um botão "Insumos do orçamento" no topo da montagem abre o painel (o link com
  `?insumos=1`, `scroll={false}`); o mesmo botão vira "Fechar os insumos". O painel mostra, por insumo: código e
  descrição (até 2 linhas, com o `title`), unidade, quantidade total, preço da Caixa, preço do orçamento (com o selo
  "ajustado") e o valor; a linha sem preço com fundo âmbar e o selo "sem preço". No rascunho, cada linha tem "Ajustar"
  (o preço editado no lugar, como a quantidade) e, se ajustado, "Voltar ao preço da Caixa". Sem rascunho, só leitura. A
  gravação usa o `version` da montagem e a mesma resposta (`finish`): no ok e no `conflict`, a página recarrega e a lista
  vem recalculada.
  - **O corte (decidido com o auditor depois da fase 5000 da Task 6).** O painel mostra as primeiras
    `BUDGET_INPUTS_FIRST` (200) linhas na ordem da lista e, além delas, todo insumo ajustado (o ajuste e a volta nunca
    ficam escondidos); abaixo da tabela, se houver escondidos, o botão "Mostrar todos os {n} insumos" (n = o total da
    lista). A regra é pura (`visibleInputs` em `rules.ts`), com um caso no `check:orcamentos`. O motivo: no dev, com
    5.000 linhas e 1.922 insumos, a tela com a lista inteira ficou pronta em ~3,7 s, contra ~1,0 s sem a lista, ~1,3 s
    disso a hidratação das linhas; a regra é 3 s. A lista continua calculada inteira no servidor (o total e a ordem).
- **D8. Quem faz o quê.** Ver a lista: quem tem a tela `orcamentos`. Ajustar e voltar: quem tem a tela, só no rascunho
  (spec §1, como a montagem).
- **D9. Os acertos de tela.**
  - (2) `{" "}` antes do selo do grupo ("N linhas sem custo") e do da linha ("sem custo").
  - (3) Na resposta `conflict`, o form da quantidade fecha (o `setEditing(null)` também no conflito), porque a árvore
    nova pode ter outra quantidade.
  - (6) A confirmação de apagar: "Apagar a etapa \"{name}\" e tudo o que está dentro dela?" para o grupo e
    "Apagar \"{name}\"?" para a linha. A chave `confirmRemove` sai; entram `confirmRemoveGroup` e `confirmRemoveLine`.
  - (7) A descrição da linha na montagem, na busca e na lista de insumos em até 2 linhas (`line-clamp-2`), com o texto
    inteiro no `title`. Na montagem, o selo "sem custo" fica fora do corte, abaixo da descrição: dentro dele, uma
    descrição longa o esconderia.
- **D10. A nota do (1) e as medidas.** A prova do 7c-2 mediu ~5 s para gravar com 5.000 linhas no dev, quase tudo no
  `router.refresh` (o servidor gasta uma fração, medida no `measure:budget`). O 7c-3a não muda isso. Ele mede:
  - no `measure:budget` (com receitas como as reais: 8 insumos, um insumo comum a todas e metade com uma filha), a
    lista com 5.000 linhas e o ajuste do insumo comum, que toca todas as composições (o pior caso);
  - na prova local, com um orçamento de 5.000 linhas e receitas geradas (a lista com milhares de insumos): o tempo até
    a tela pronta com a lista, e o do clique à tela atualizada no ajuste e na troca de quantidade, com a lista aberta e
    fechada. Se a tela com a lista passar de 3 s, a execução para antes do PR e a forma da lista é decidida com o
    auditor (o B4). Passou (~3,7 s com a lista inteira): o auditor decidiu o corte do D7.

  Os números vão ao auditor. O remédio do (1), se houver, é decidido depois, fora do 3a.

## Decidido para o 7c-3b (registro; nada disto entra no 3a)

O 7c-3b leva as versões (a nova é uma cópia da última, em rascunho; apagar o rascunho; ver uma versão antiga só para
leitura), a aprovação (OWNER/ADMIN, com os bloqueios), o item 4, a troca de mês e apagar o orçamento. As respostas do
responsável, pela caixa do auditor (14/12):

1. **A etapa vazia: "Bloquear a aprovação".** Uma etapa ou subetapa sem nenhum serviço bloqueia a aprovação, com a
   mensagem "A etapa X está vazia: preencha ou apague".
2. **Trocar o mês com o rascunho aberto: "Trocar no próprio rascunho".** O rascunho passa para a tabela nova e é
   recalculado; os ajustes de insumo continuam; o sistema avisa as linhas que não existem no mês novo. Sem rascunho
   aberto, a troca cria um rascunho novo a partir da última versão aprovada.
3. **Apagar o orçamento nunca aprovado: "Pode, com confirmação".** Some da lista. Se era o último número do ano, o
   próximo reaproveita o número (o aviso foi lido). Sem migration.

Notas do auditor sobre o 7c-3a que o 3b precisa levar:

- **A cópia leva os ajustes.** A versão nova, cópia da última, copia também os `budget_input_prices` junto com os nós:
  o custo guardado de cada linha já conta com eles, e o invariante do D3 (o custo guardado é o que adicionar a linha
  agora daria) só continua valendo se os ajustes forem junto.
- **O ajuste na troca de mês.** Falta uma regra para o ajuste de um código que não existe no cadastro do mês novo
  (o D4 só aceita ajustar um insumo do cadastro do mês). Decidir no plano do 3b: apagar, manter sem efeito ou avisar.

## A medida da Task 0

Em 15/12/2026, no arquivo real do SINAPI de 10/2026 (SP, os dois regimes), importado pelo próprio código numa empresa
temporária do Postgres local, apagada no fim (sobra 0). O arquivo ficou fora do repositório e foi só lido. 57.096
linhas de receita; 10.710 composições com receita.

| Regime | Publicadas (> 0) | Sem receita própria | Filha sem receita ou ciclo | A receita mais funda |
|---|---|---|---|---|
| SP ONERADO | 8.516 | 0 | 0 | 6 níveis |
| SP DESONERADO | 8.516 | 0 | 0 | 6 níveis |

Nenhuma composição publicada deixa de explodir, e a mais funda fica longe do `RECIPE_MAX_LEVELS` (20). O D3 segue como
está: o segundo caso dele é teórico no arquivo de hoje e fica, com o comentário no código, para um mês que traga uma
receita quebrada. O auditor aceitou os números (15/12).

## Mapa dos arquivos

| Arquivo | Task | O quê |
|---|---|---|
| `$S/7c3a/sem-receita.ts` (fora do repositório) | 0 | a contagem das publicadas que não explodem no arquivo real |
| `src/lib/queries/budget-search.ts` | 1 | a ordem da busca (D1) |
| `scripts/check-orcamentos-db.ts` | 1, 3, 4 | os casos de banco |
| `src/lib/budget/engine.ts` | 2 | `touchedBy` |
| `src/lib/budget/inputs.ts` (novo, puro) | 2 | `inputList`, os tipos da lista |
| `src/lib/budget/rules.ts` | 2 | `inputPriceSchema`, `inputCodeSchema` (e o `sinapiCode` em comum com o serviço) |
| `scripts/check-orcamentos.ts` | 2 | os casos puros |
| `src/lib/budget/pricing.ts` | 3 | `priceBookForCodes` |
| `src/lib/budget/nodes.ts` | 3 | `inDraft` e `NodeRefused` exportados, `Repriced`, o `recompute` com custos novos, o `writeNodeMoney` com o custo |
| `src/lib/budget/input-prices.ts` (novo) | 3 | `setInputPrice`, `resetInputPrice` |
| `src/lib/queries/budget-inputs.ts` (novo) | 4 | `getBudgetInputs` |
| `src/app/actions/budget-nodes.ts` | 4 | `setInputPriceAction`, `resetInputPriceAction`, o `userId` no `run` |
| `src/app/[locale]/app/orcamentos/[id]/page.tsx` | 4 | `?insumos=1` |
| `src/components/orcamentos/budget-inputs-panel.tsx` (novo) | 4 | o painel |
| `src/components/orcamentos/budget-tree.tsx` | 4, 5 | o botão e o painel; os acertos 2, 3, 6 e 7 |
| `src/components/orcamentos/budget-search-panel.tsx` | 5 | o acerto 7 |
| `src/messages/pt.json`, `en.json`, `CLAUDE.md` | 4, 5 | as chaves e a contagem |
| `docs/guia/03-multi-tenancy.md` | 1, 3, 4 | a busca, o `writeNodeMoney` com o custo, a consulta nova |
| `docs/guia/04-modulos-e-permissoes.md` | 4 | quem ajusta |
| `docs/guia/06-antes-de-commitar.md` | 1, 2, 3, 4, 6 | as listas dos checks e a medida |
| `scripts/measure-budget.ts` | 6 | as receitas, a lista e o ajuste com 5.000 linhas |
| `$S/7c3a/seed-7c3a.ts`, `$S/7c3a/7c3a_tela.py` (fora do repositório) | 6 | a semente e a prova na tela |

`$S` é a pasta de rascunho da sessão de execução, fora do repositório (a mesma dos planos do 7c-1 e do 7c-2).

---

### Antes das tasks: a branch e o commit do plano

A branch `feature/orcamentos-7c3a` já existe, criada da `main` em `90bad32` (o merge do #366). O plano entra num commit
local só de docs ("[Orçamentos] - Adiciona o plano do 7c-3a (ajustar o preço de um insumo)"), com as validações
completas antes, e vai ao auditor com o hash; os ajustes que ele pedir entram em commits seguintes, e a Task 0 só
começa com o APROVADO.

### Task 0: a medida das publicadas que não explodem (só números, fora do repositório)

**Files:**
- Create: `$S/7c3a/sem-receita.ts` (scratchpad; nada dele, do xlsx ou da saída com dados vai para o repositório)

**Interfaces:**
- Consumes: `createImport`, `runSlice` de `src/lib/sinapi/import.ts` (como o `measure:sinapi`); `priceBook`, `explode`
  de `src/lib/budget/engine.ts` (puros).
- Produces: dois números por regime (e a profundidade da receita mais funda), que entram na seção "A medida da Task 0" deste plano no commit da Task 1.

- [ ] **Step 1: escrever o script**

  O arquivo real é só leitura: o caminho vem como argumento, o script lê os bytes de onde o arquivo está, a cada
  fatia, e nunca copia. Grava só no Postgres local, numa empresa temporária apagada no fim, mesmo com erro.

  ```ts
  // Conta, no arquivo real do SINAPI, as composições publicadas (> 0) que o motor não explode (plano 7c-3a, Task 0;
  // o B1 do auditor): sem receita própria, ou com receita mas uma filha sem receita ou um ciclo.
  // Rodar da raiz do repositório: npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env <este> <xlsx>
  import { readFile } from "node:fs/promises";
  import { PrismaClient } from "../../../../../../../../Projetos/metodo-ai-new/node_modules/@prisma/client";
  import { PrismaPg } from "../../../../../../../../Projetos/metodo-ai-new/node_modules/@prisma/adapter-pg";
  import { createImport, runSlice } from "../../../../../../../../Projetos/metodo-ai-new/src/lib/sinapi/import";
  import { explode, priceBook, type PriceBook } from "../../../../../../../../Projetos/metodo-ai-new/src/lib/budget/engine";
  import {
    assertLocalDatabase,
    assertLocalRedis,
    assertLocalStorage,
  } from "../../../../../../../../Projetos/metodo-ai-new/scripts/lib/local-db";

  // The same three guards as measure:sinapi: the local Postgres (and its port), no remote Redis for the import's
  // locks, the local disk for files.
  assertLocalDatabase("7c3a-t0", process.env.DATABASE_URL);
  assertLocalRedis("7c3a-t0");
  assertLocalStorage("7c3a-t0");
  if (new URL(process.env.DATABASE_URL!).port !== "5433") throw new Error("o Postgres local é o da porta 5433");
  const file = process.argv[2];
  if (!file) throw new Error("passe o caminho do .xlsx");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  const stamp = Date.now().toString(36);

  async function main(org: string) {
    const created = await createImport(org, { ufs: ["SP"], regimes: ["ONERADO", "DESONERADO"], fileRef: "private:measure", createdById: "7c3a-t0" });
    if (created === "in_progress") throw new Error("outra importação em andamento");
    for (let i = 0; i < 2000; i++) {
      const r = await runSlice(org, created.id, { readBytes: () => readFile(file) });
      if (r.status !== "reading" && r.status !== "busy") {
        if (r.status !== "ready") throw new Error(`importação: ${r.status}`);
        break;
      }
    }
    // Every recipe line of the month (the temporary import has one month), in a price book of the pure engine. The
    // prices do not matter here: explode reads only the recipes.
    const recipes = await prisma.sinapiRecipeLine.findMany({
      where: { organizationId: org },
      orderBy: [{ compositionCode: "asc" }, { position: "asc" }],
      select: { compositionCode: true, kind: true, itemCode: true, coefficient: true },
    });
    const book = priceBook({ recipes, inputPrices: [], compositionCosts: [], adjusted: [] });
    console.log(`linhas de receita: ${recipes.length}; composições com receita: ${book.recipes.size}`);

    const tables = await prisma.sinapiTable.findMany({ where: { organizationId: org }, select: { id: true, uf: true, regime: true }, orderBy: { regime: "asc" } });
    for (const t of tables) {
      const published = await prisma.sinapiPrice.findMany({
        where: { organizationId: org, tableId: t.id, kind: "COMPOSITION", value: { gt: 0 } },
        select: { code: true },
      });
      let noRecipe = 0;
      let childOrCycle = 0;
      let deepest = 0;
      for (const { code } of published) {
        if (!book.recipes.has(code)) noRecipe++;
        else if (explode(book, code) === null) childOrCycle++;
        else deepest = Math.max(deepest, depth(book, code));
      }
      console.log(
        `${t.uf} ${t.regime}: publicadas ${published.length}, sem receita própria ${noRecipe}, ` +
          `filha sem receita ou ciclo ${childOrCycle}; a receita mais funda tem ${deepest} nível(is)`,
      );
    }
  }

  // The levels of a recipe that explodes (so, no cycle): 1 when it has only inputs. To compare with
  // RECIPE_MAX_LEVELS (20) of pricing.ts: a deeper recipe would not load whole and would not explode in the app.
  const levels = new Map<string, number>();
  function depth(book: PriceBook, code: string): number {
    const known = levels.get(code);
    if (known !== undefined) return known;
    let d = 1;
    for (const line of book.recipes.get(code) ?? []) {
      if (line.kind === "COMPOSITION") d = Math.max(d, 1 + depth(book, line.code));
    }
    levels.set(code, d);
    return d;
  }

  (async () => {
    const org = await prisma.organization.create({ data: { name: `ORC-T0-${stamp}`, slug: `orc-t0-${stamp}` }, select: { id: true } });
    try {
      await main(org.id);
    } finally {
      const where = { organizationId: org.id };
      await prisma.sinapiPrice.deleteMany({ where });
      await prisma.sinapiTable.deleteMany({ where });
      await prisma.sinapiItem.deleteMany({ where });
      await prisma.sinapiRecipeLine.deleteMany({ where });
      await prisma.sinapiImport.deleteMany({ where });
      await prisma.organization.deleteMany({ where: { id: org.id } });
      console.log(`sobra: ${await prisma.organization.count({ where: { slug: { startsWith: "orc-t0-" } } })} empresa(s) orc-t0-`);
      await prisma.$disconnect();
    }
  })();
  ```

  Na execução, conferir antes os nomes exatos de `createImport` e do `readBytes` no `measure:sinapi`
  (`scripts/measure-sinapi-slice.ts`, linhas 106 a 125) e copiar de lá o que mudar.

- [ ] **Step 2: rodar com o Postgres local de pé e o dev parado**

  Run: `npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env "$S/7c3a/sem-receita.ts" "<o caminho do xlsx real>"`
  Expected: a linha das receitas; duas linhas `SP DESONERADO: publicadas N, sem receita própria A, filha sem receita
  ou ciclo B; a receita mais funda tem P nível(is)` e `SP ONERADO: ...`; e `sobra: 0 empresa(s)`.
  Com `A = 0` e `B = 0` nos dois regimes e `P ≤ 20`, D3 segue como está (caso teórico, com o comentário no código). Com
  mais que 0 em **qualquer** coluna, ou `P > 20`: **parar** e mandar os números ao auditor antes da Task 3.

### Task 1: a ordem da busca (item 5)

**Files:**
- Modify: `src/lib/queries/budget-search.ts:56-73`
- Modify: `scripts/check-orcamentos-db.ts` (um caso novo, depois de "search: the table and the month come from…")
- Modify: `docs/guia/03-multi-tenancy.md` (a entrada "A busca do orçamento no SINAPI"), `docs/guia/06-antes-de-commitar.md`
  (a linha "a busca:" da lista do `check:orcamentos:db`)
- Modify: este plano (a seção "A medida da Task 0", com os números)

**Interfaces:**
- Consumes: `searchWords` (rules.ts), `like`, `ACCENTED`, `PLAIN` (budget-search.ts).
- Produces: nenhuma assinatura nova; `searchSinapi` muda só a ordem.

- [ ] **Step 1: o caso que falha**

  Em `scripts/check-orcamentos-db.ts`, depois do caso "search: the table and the month come from the company's
  version…":

  ```ts
  check("search: the description that starts with the first word comes first, before (kind, code), inside the 30 too", async () => {
    const { versionId } = await draftOn(tables.a);
    await catalogItem("3101", "LOCACAO DE ESCAVADEIRA", "COMPOSITION");
    await catalogItem("3102", "ESCAVADEIRA HIDRAULICA", "COMPOSITION");
    await catalogItem("3103", "ESCAVADEIRA SOBRE ESTEIRA", "INPUT");
    // Before (kind, code) alone: the input first (the enum's order), then 3101 and 3102.
    const hits = await searchSinapi(ctx.orgA, versionId, "Escavadeira", null);
    assert.deepEqual(hits?.map((h) => h.code), ["3103", "3102", "3101"]);
    assert.deepEqual((await searchSinapi(ctx.orgA, versionId, "3101", null))?.map((h) => h.code), ["3101"], "the exact code");
    // 30 inputs that only contain the word, and one composition that starts with it: without the rule inside the
    // subquery, the 30 inputs fill the limit and the composition is cut.
    for (let i = 1; i <= 30; i++) await catalogItem(`32${String(i).padStart(2, "0")}`, `BOMBA DE RECALQUE ${i}`, "INPUT");
    await catalogItem("3299", "RECALQUE DE FUNDACAO", "COMPOSITION");
    const lot = await searchSinapi(ctx.orgA, versionId, "recalque", null);
    assert.equal(lot?.length, 30);
    assert.equal(lot?.[0].code, "3299");
    assert.deepEqual(
      lot?.slice(1).map((h) => h.code),
      Array.from({ length: 29 }, (_, i) => `32${String(i + 1).padStart(2, "0")}`),
      "then (kind, code)",
    );
  });
  ```

- [ ] **Step 2: rodar e ver falhar**

  Run: `npm run check:orcamentos:db`
  Expected: FAIL no caso novo, com `["3103", "3101", "3102"]` no lugar de `["3103", "3102", "3101"]`.

- [ ] **Step 3: a ordem**

  Em `src/lib/queries/budget-search.ts`, depois de `const exact = words.join(" ");`:

  ```ts
    // The description that starts with the first word comes right after the exact code (plan 7c-3a, D1): "escavação"
    // brings ESCAVAÇÃO ... before LOCAÇÃO DE ESCAVADEIRA. In both ORDER BY: inside, it picks the 30; (kind, code) keeps
    // the order total.
    const starts = Prisma.sql`(translate(lower(i."description"), ${ACCENTED}, ${PLAIN}) LIKE ${`${like(words[0])}%`} ESCAPE '\\')`;
  ```

  e as duas `ORDER BY` passam a ser:

  ```ts
               ORDER BY (i."code" = ${exact}) DESC, ${starts} DESC, i."kind", i."code"
  ```

  ```ts
       ORDER BY (i."code" = ${exact}) DESC, ${starts} DESC, i."kind", i."code"`;
  ```

  O comentário do topo de `searchSinapi` ganha, depois de "or the code's start for a term of digits;": "the exact code
  first, then the descriptions that start with the first word (plan 7c-3a, D1);".

- [ ] **Step 4: rodar e ver passar**

  Run: `npm run check:orcamentos:db`
  Expected: PASS, `✅ Orçamentos (database): 43 checks passed.`

- [ ] **Step 5: as mutações (cada uma tem de derrubar o caso; depois, o arquivo volta, conferido pelo md5)**

  | Mutação | Cai em |
  |---|---|
  | tirar `${starts} DESC` só da `ORDER BY` de dentro | `lot?.[0].code` (vem `3201`) |
  | tirar `${starts} DESC` das duas | a primeira ordem (`3103, 3101, 3102`) |
  | `like(words[0])` sem o `%` do fim (igualdade) | a primeira ordem |

- [ ] **Step 6: os guias e a medida da Task 0**

  - Guia 03, na entrada "A busca do orçamento no SINAPI", depois de "os curingas do termo vão escapados;": "o código
    exato vem primeiro, depois a descrição que começa com a primeira palavra, depois o tipo e o código (a ordem é
    total, e vale também na escolha das 30);".
  - Guia 06, na lista do `check:orcamentos:db`, a linha "a busca:" ganha, depois de "as 30 primeiras na ordem, com o
    preço da 30ª;": "a descrição que começa com a primeira palavra na frente, também dentro das 30;".
  - Este plano: uma seção nova "A medida da Task 0", logo depois de "Decidido para o 7c-3b", com a tabela dos números
    (regime, publicadas, sem receita própria, filha sem receita ou ciclo, a receita mais funda) e a data.

- [ ] **Step 7: as validações completas e o commit**

  ```bash
  git add src/lib/queries/budget-search.ts scripts/check-orcamentos-db.ts docs/guia/03-multi-tenancy.md docs/guia/06-antes-de-commitar.md docs/superpowers/plans/2026-12-15-orcamentos-7c3a-ajustar-insumo.md
  git commit -m "[Orçamentos] - Põe na frente da busca a descrição que começa com a palavra"
  ```

  Corpo: o que muda, o caso e as mutações; a linha de co-autoria. O hash vai ao auditor.

### Task 2: o motor puro — quem o ajuste toca e a lista

**Files:**
- Modify: `src/lib/budget/engine.ts` (depois de `explode`)
- Create: `src/lib/budget/inputs.ts`
- Modify: `src/lib/budget/rules.ts` (o `sinapiCode`, os dois esquemas e os tipos)
- Modify: `scripts/check-orcamentos.ts` (os imports e três casos)
- Modify: `docs/guia/06-antes-de-commitar.md` (a lista do `check:orcamentos`)

**Interfaces:**
- Consumes: `PriceBook`, `explode`, `inputCost`, `money`, `toD`, `Dec` (engine.ts).
- Produces:
  - `touchedBy(book: PriceBook, code: string, input: string): boolean` (engine.ts)
  - `type InputLine = { kind: "COMPOSITION" | "INPUT"; code: string; quantity: Dec }` (inputs.ts)
  - `type InputRow = { code: string; quantity: string; caixa: string | null; price: string | null; adjusted: boolean; value: string | null }` (inputs.ts)
  - `inputList(book: PriceBook, lines: readonly InputLine[]): { rows: InputRow[]; unexploded: number }` (inputs.ts)
  - `inputPriceSchema` (`{ code, price }` → `{ code: string; price: string }` com 2 casas), `inputCodeSchema`
    (`{ code }`), `type InputPriceInput`, `type InputPriceData` (rules.ts)

- [ ] **Step 1: os casos que falham**

  Em `scripts/check-orcamentos.ts`, no import do engine, acrescentar `touchedBy`; e:

  ```ts
  import { inputList } from "@/lib/budget/inputs";
  ```

  No import de `@/lib/budget/rules`, acrescentar `inputCodeSchema, inputPriceSchema`. Depois do caso "budget engine:
  roll-up from the stored costs…":

  ```ts
  {
    name: "budget engine: an adjusted input touches the compositions whose exploded recipe has it, and those it cannot explode",
    fn: () => {
      const b = book({
        recipes: { ...THREE_LEVELS, S: [["COMPOSITION", "T", "1"]], T: [["COMPOSITION", "S", "1"]], W: [["INPUT", "z", "1"]] },
      });
      assert.equal(touchedBy(b, "P", "y"), true, "y three levels down (P → Q → R → y)");
      assert.equal(touchedBy(b, "R", "x"), true);
      assert.equal(touchedBy(b, "W", "x"), false);
      assert.equal(touchedBy(b, "P", "z"), false);
      // Plan 7c-3a, D3: with an adjustment, a composition that does not explode is null (P3 of 7c-2): it is touched,
      // so adding it after the adjustment and repricing it give the same cost.
      assert.equal(touchedBy(b, "S", "x"), true, "a cycle");
      assert.equal(touchedBy(b, "NOREC", "x"), true, "no recipe");
    },
  },
  {
    name: "budget input list: the exploded recipes and the direct inputs summed; without price first, then by value and code",
    fn: () => {
      const b = book({
        recipes: { ...THREE_LEVELS, M: [["INPUT", "w", "2"]], S: [["COMPOSITION", "T", "1"]], T: [["COMPOSITION", "S", "1"]] },
        inputs: { x: "10.00", y: "20.00", w: null, u: "5.00", t: "10.00", v: "1.00" },
        adjusted: { x: "12.00", v: "2.00" },
      });
      const line = (kind: "COMPOSITION" | "INPUT", code: string, quantity: string) => ({ kind, code, quantity: toD(quantity) });
      const list = inputList(b, [
        line("COMPOSITION", "P", "2"), // x 3,873456775 × 2 and y 3 × 2
        line("INPUT", "x", "1"),
        line("INPUT", "u", "4"),
        line("INPUT", "t", "2"),
        line("COMPOSITION", "M", "1"), // w 2, without a price
        line("COMPOSITION", "S", "1"), // a cycle: left out, counted
      ]);
      assert.deepEqual(
        list.rows.map((r) => [r.code, r.quantity, r.caixa, r.price, r.adjusted, r.value]),
        [
          ["w", "2.0000", null, null, false, null],
          ["y", "6.0000", "20.00", "20.00", false, "120.00"],
          ["x", "8.7469", "10.00", "12.00", true, "104.96"], // 8,74691355 × 12 = 104,9629626
          ["t", "2.0000", "10.00", "10.00", false, "20.00"], // ties with u: by code
          ["u", "4.0000", "5.00", "5.00", false, "20.00"],
          ["v", "0.0000", "1.00", "2.00", true, "0.00"], // adjusted, no line uses it: shown
        ],
      );
      assert.equal(list.unexploded, 1);
      assert.deepEqual(inputList(book({}), []), { rows: [], unexploded: 0 });
    },
  },
  {
    name: "budget rules: the adjusted price (above 0, 2 places, up to 999.999.999,99) and the input code",
    fn: () => {
      const p = (v: object) => inputPriceSchema.safeParse({ code: "1001", price: 12.5, ...v });
      assert.deepEqual(p({}).data, { code: "1001", price: "12.50" });
      assert.equal(p({ price: 0 }).success, false, "0 is refused: a missing price stays missing");
      assert.equal(p({ price: -1 }).success, false);
      assert.equal(p({ price: 0.001 }).success, false, "three places are refused");
      assert.equal(p({ price: 0.01 }).data?.price, "0.01");
      assert.equal(p({ price: 999_999_999.99 }).data?.price, "999999999.99");
      assert.equal(p({ price: 1_000_000_000 }).success, false);
      assert.equal(p({ code: "10 01" }).success, false);
      assert.equal(p({ code: "" }).success, false);
      assert.equal(inputCodeSchema.safeParse({ code: " 1001 " }).data?.code, "1001");
      assert.equal(inputCodeSchema.safeParse({ code: "%" }).success, false);
    },
  },
  ```

- [ ] **Step 2: rodar e ver falhar**

  Run: `npm run check:orcamentos`
  Expected: FAIL no typecheck do tsx (`touchedBy`, `inputList`, `inputPriceSchema` não existem).

- [ ] **Step 3: `touchedBy` no engine.ts, depois de `explode`**

  ```ts
  /**
   * Whether an adjustment of `input` can move the cost of composition `code` (plan 7c-3a, D3): its exploded recipe has
   * the input, at any level, or the recipe cannot be exploded (a cycle, a missing or too deep recipe). The second case
   * keeps the cost of a line the same whether it was added before or after the adjustment: with any adjustment in the
   * version, such a composition costs null (plan 7c-2, P3).
   */
  export function touchedBy(book: PriceBook, code: string, input: string): boolean {
    const exploded = explode(book, code);
    return exploded === null || exploded.has(input);
  }
  ```

- [ ] **Step 4: `src/lib/budget/inputs.ts`**

  ```ts
  import { explode, inputCost, money, toD, type Dec, type PriceBook } from "@/lib/budget/engine";

  /**
   * The list "Insumos do orçamento" (spec §3; plan 7c-3a, D6), pure: no database and no `server-only`
   * (scripts/check-orcamentos.ts imports it). src/lib/queries/budget-inputs.ts loads the rows and adds the description.
   */

  /** A SINAPI line of the version as the list reads it: a composition or an input, with its quantity. */
  export type InputLine = { kind: "COMPOSITION" | "INPUT"; code: string; quantity: Dec };

  /** One input of the list. Quantities and money as text. */
  export type InputRow = {
    code: string;
    /** Σ line quantity × exploded quantity, plus the input lines; 4 places for the screen. */
    quantity: string;
    /** The table's price; null without one in the version's state and regime. */
    caixa: string | null;
    /** The budget price: the adjusted one, else the Caixa's; null without either ("sem preço"). */
    price: string | null;
    adjusted: boolean;
    /** round(quantity × price, 2): the order and a reference, not the budget's total; null without a price. */
    value: string | null;
  };

  const ZERO = toD(0);
  const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

  /**
   * Each input the version's SINAPI lines use (a composition line by its exploded recipe × its quantity, an input line
   * by its quantity) and each adjusted input, used or not, so an adjustment never hides. The ones without a price
   * first, by code; then by value, the largest first, and by code on a tie: a total order. `unexploded` counts the
   * composition lines whose recipe cannot be exploded: their inputs are unknown and left out.
   */
  export function inputList(book: PriceBook, lines: readonly InputLine[]): { rows: InputRow[]; unexploded: number } {
    const totals = new Map<string, Dec>();
    const add = (code: string, qty: Dec) => totals.set(code, (totals.get(code) ?? ZERO).plus(qty));
    const exploded = new Map<string, Map<string, Dec> | null>();
    let unexploded = 0;
    for (const l of lines) {
      if (l.kind === "INPUT") {
        add(l.code, l.quantity);
        continue;
      }
      if (!exploded.has(l.code)) exploded.set(l.code, explode(book, l.code));
      const recipe = exploded.get(l.code)!;
      if (recipe === null) {
        unexploded++;
        continue;
      }
      for (const [code, qty] of recipe) add(code, qty.times(l.quantity));
    }
    for (const code of book.adjusted.keys()) if (!totals.has(code)) totals.set(code, ZERO);
    const rows = [...totals].map(([code, qty]) => {
      const caixa = book.inputPrice.get(code) ?? null;
      const price = inputCost(book, code);
      const value = price === null ? null : money(qty.times(price));
      return { code, qty, caixa, price, value };
    });
    rows.sort((a, b) => {
      if (a.value === null || b.value === null) return a.value === b.value ? byCode(a.code, b.code) : a.value === null ? -1 : 1;
      return b.value.cmp(a.value) || byCode(a.code, b.code);
    });
    return {
      rows: rows.map((r) => ({
        code: r.code,
        quantity: r.qty.toFixed(4),
        caixa: r.caixa === null ? null : r.caixa.toFixed(2),
        price: r.price === null ? null : r.price.toFixed(2),
        adjusted: book.adjusted.has(r.code),
        value: r.value === null ? null : r.value.toFixed(2),
      })),
      unexploded,
    };
  }
  ```

- [ ] **Step 5: as regras em `rules.ts`**

  Antes do `serviceSchema`:

  ```ts
  /** A SINAPI code as the client sends it (a service, an adjusted input). */
  const sinapiCode = z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z.-]{1,20}$/);
  ```

  O `serviceSchema` passa a usar `code: sinapiCode`. Depois do `moveSchema`:

  ```ts
  /** Plan 7c-3a, D4: an adjusted input price, above 0 (a missing price stays missing) with 2 places, up to the free
   *  item's cap; the engine checks each repriced line against its column. */
  const inputPrice = z
    .number()
    .gt(0)
    .max(BUDGET_FREE_COST_MAX)
    .refine((n) => decimalText(n, 2) !== null)
    .transform((n) => decimalText(n, 2)!);

  export const inputPriceSchema = z.object({ code: sinapiCode, price: inputPrice });
  export const inputCodeSchema = z.object({ code: sinapiCode });
  ```

  E nos tipos: `export type InputPriceInput = z.input<typeof inputPriceSchema>;` e
  `export type InputPriceData = z.output<typeof inputPriceSchema>;`.

- [ ] **Step 6: rodar e ver passar**

  Run: `npm run check:orcamentos`
  Expected: PASS, `31 checks passed` (28 + 3).

- [ ] **Step 7: as mutações**

  | Mutação | Cai em |
  |---|---|
  | `touchedBy` sem o `exploded === null \|\|` | "a cycle" e "no recipe" |
  | `inputList` sem o laço dos ajustados sem uso | a linha de `v` |
  | a ordem sem "sem preço primeiro" (o `null` como 0) | `w` primeiro |
  | o empate sem o código (`\|\| 0`) | `t` antes de `u` (depende da ordem de entrada: `u` entra antes) |
  | `inputPrice` com `.min(0)` no lugar de `.gt(0)` | "0 is refused" |

- [ ] **Step 8: o guia 06 e o commit**

  Guia 06, na lista do `check:orcamentos`, no item do motor (`src/lib/budget/engine.ts`), acrescentar ao fim: "; quem
  um ajuste de insumo toca (a receita que o tem, em qualquer nível, ou a que não explode) e a lista de insumos
  (`src/lib/budget/inputs.ts`: as receitas explodidas e os insumos diretos somados, os sem preço primeiro, depois por
  valor e pelo código, e o ajustado sem uso)"; no item das regras, "e o preço ajustado (maior que 0, 2 casas, o teto)".

  Validações completas; commit "[Orçamentos] - Calcula no motor a lista de insumos e quem o ajuste toca"
  (`src/lib/budget/engine.ts src/lib/budget/inputs.ts src/lib/budget/rules.ts scripts/check-orcamentos.ts
  docs/guia/06-antes-de-commitar.md`). O hash vai ao auditor.

### Task 3: a carga por muitos códigos, o ajuste e o recálculo só das linhas que usam o insumo

**Files:**
- Modify: `src/lib/budget/pricing.ts` (todo)
- Modify: `src/lib/budget/nodes.ts:23-84` (os tipos, `inDraft`), `:241-311` (`recompute`, `writeNodeMoney`)
- Create: `src/lib/budget/input-prices.ts`
- Modify: `scripts/check-orcamentos-db.ts` (imports, o ajudante `assertPhoto`, o caso do `writeNodeMoney` e três casos)
- Modify: `docs/guia/03-multi-tenancy.md` (a entrada do `writeNodeMoney`), `docs/guia/06-antes-de-commitar.md`

**Interfaces:**
- Consumes: `touchedBy`, `compositionCost`, `inputCost`, `money`, `fits`, `MAX_UNIT`, `TooLarge` (engine.ts);
  `InputPriceData` (rules.ts).
- Produces:
  - `priceBookForCodes(tx: PricingTx, v: { versionId: string; tableId: string; month: Date }, roots: { compositions: Iterable<string>; inputs: Iterable<string> }): Promise<PriceBook>` (pricing.ts)
  - `export type Repriced = ReadonlyMap<string, Dec | null>`; `export type NodeTx`; `export type Draft`;
    `export class NodeRefused`; `export async function inDraft(organizationId, versionId, expectedVersion, write: (tx: NodeTx, draft: Draft) => Promise<Repriced | void>): Promise<NodeResult>`;
    `recompute(tx, organizationId, draft, repriced?: Repriced)` (nodes.ts)
  - `setInputPrice(organizationId: string, userId: string, versionId: string, expectedVersion: number, data: InputPriceData): Promise<NodeResult>`
  - `resetInputPrice(organizationId: string, versionId: string, expectedVersion: number, code: string): Promise<NodeResult>` (input-prices.ts)

- [ ] **Step 1: os casos que falham**

  Em `scripts/check-orcamentos-db.ts`, nos imports: `inputPriceSchema` (rules), `compositionCost as costOf,
  inputCost` (engine; o nome `compositionCost` já é o do fixture), `priceBookFor` (`@/lib/budget/pricing`),
  `setInputPrice, resetInputPrice` (`@/lib/budget/input-prices`) e `tenantDb` (`@/lib/tenant-db`). Perto de `svc` e
  `free`:

  ```ts
  const adj = (code: string, price: number) => inputPriceSchema.parse({ code, price });
  /** Plan 7c-3a, D3, the invariant: every SINAPI line's stored cost is what adding it now would give (the version's
   *  table and its adjustments), and "sem custo" exactly when that is null. Version on table A. */
  async function assertPhoto(versionId: string) {
    const t = await tableA();
    const lines = await prisma.budgetNode.findMany({
      where: { versionId, organizationId: ctx.orgA, kind: { in: ["COMPOSITION", "INPUT"] } },
    });
    for (const l of lines) {
      const root = { kind: l.kind as "COMPOSITION" | "INPUT", code: l.code! };
      const book = await priceBookFor(tenantDb(ctx.orgA), { versionId, tableId: t.id, month: t.month }, root);
      const cost = root.kind === "INPUT" ? inputCost(book, root.code) : costOf(book, root.code);
      assert.equal(l.unitCost?.toFixed(2) ?? null, cost === null ? null : money(cost).toFixed(2), `${l.name}: the stored cost`);
      assert.equal(l.noCost, cost === null, `${l.name}: "sem custo"`);
    }
  }
  ```

  No caso "nodes: the one-statement write counts its rows…", a linha passa a ter o custo:

  ```ts
    const row = { id: theirNode.id, unitCost: null, noCost: false, unitPrice: null, totalCost: toD("1"), totalPrice: toD("1") };
  ```

  Depois do último caso de "search:", os três casos:

  ```ts
  check("input price: only the lines that use the input are repriced, to the cent; the photo of the others stays; back undoes it", async () => {
    const { versionId } = await draftOn(tables.a);
    let v = 0;
    const step = async (r: Promise<{ ok: boolean; version?: number; error?: string }>) => {
      const out = await r;
      assert.ok(out.ok, JSON.stringify(out));
      v = out.version!;
    };
    await step(addGroup(ctx.orgA, versionId, v, g(null, "G1")));
    await step(addGroup(ctx.orgA, versionId, v, g(null, "G2")));
    const groups = await nodesOf(versionId);
    await step(addService(ctx.orgA, versionId, v, svc(groups.get("G1")!.id, "COMPOSITION", "2001", 2)));
    await step(addService(ctx.orgA, versionId, v, svc(groups.get("G1")!.id, "COMPOSITION", "2003", 1)));
    await step(addService(ctx.orgA, versionId, v, svc(groups.get("G2")!.id, "INPUT", "1005", 4)));
    const before = await nodesOf(versionId);
    // The photo: 2003 does not use 1006; its table price moves after it went in, and the adjustment must not read it.
    const where = { organizationId: ctx.orgA, tableId: tables.a, kind: "COMPOSITION" as const, code: "2003" };
    await prisma.sinapiPrice.updateMany({ where, data: { value: (SPC("2003") + 1).toFixed(2) } });
    try {
      await step(setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1006", 30)));
    } finally {
      await prisma.sinapiPrice.updateMany({ where, data: { value: SPC("2003").toFixed(2) } });
    }
    const after = await nodesOf(versionId);
    // 2001 → 1006 at 25,5 per unit (level 1): 25,5 × (30 − Caixa).
    const want = money(toD(SPC("2001")).plus(toD("25.5").times(toD(30).minus(SP("1006")!))));
    assert.notEqual(want.toFixed(2), toD(SPC("2001")).toFixed(2), "the case moves the cost");
    const c2001 = after.get("COMPOSICAO SINTETICA 2001")!;
    assert.equal(c2001.unitCost?.toFixed(2), want.toFixed(2));
    assert.equal(c2001.totalCost.toFixed(2), money(want.times(2)).toFixed(2));
    const c2003 = after.get("COMPOSICAO SINTETICA 2003")!;
    assert.equal(c2003.unitCost?.toFixed(2), toD(SPC("2003")).toFixed(2), "2003 keeps its photo");
    for (const name of ["COMPOSICAO SINTETICA 2003", "INSUMO SINTETICO 1005", "G2"]) {
      assert.equal(after.get(name)?.updatedAt.getTime(), before.get(name)?.updatedAt.getTime(), `${name}: not rewritten`);
    }
    assert.notEqual(after.get("G1")?.updatedAt.getTime(), before.get("G1")?.updatedAt.getTime(), "G1's totals moved");
    const row = await prisma.budgetInputPrice.findFirst({ where: { versionId, organizationId: ctx.orgA, code: "1006" } });
    assert.deepEqual([row?.price.toFixed(2), row?.updatedById], ["30.00", "check-owner"]);
    await assertPhoto(versionId);
    const version = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
    const lines = [...after.values()].filter((n) => n.kind !== "GROUP");
    assert.equal(version?.totalCost.toFixed(2), lines.reduce((s, n) => s.plus(toD(n.totalCost)), toD(0)).toFixed(2));

    await step(setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1006", 31.5)));
    assert.equal(await prisma.budgetInputPrice.count({ where: { versionId, organizationId: ctx.orgA } }), 1, "updated, not added");
    await step(resetInputPrice(ctx.orgA, versionId, v, "1006"));
    const back = await nodesOf(versionId);
    assert.equal(back.get("COMPOSICAO SINTETICA 2001")?.unitCost?.toFixed(2), toD(SPC("2001")).toFixed(2), "the published cost again");
    assert.equal(await prisma.budgetInputPrice.count({ where: { versionId, organizationId: ctx.orgA } }), 0);
    assert.deepEqual(await resetInputPrice(ctx.orgA, versionId, v, "1006"), { ok: false, error: "not_found" }, "nothing to undo");
    await assertPhoto(versionId);
  });

  check("input price: the missing price informed gives cost to the 'sem custo' composition and input; back, 'sem custo' again", async () => {
    const { versionId } = await draftOn(tables.a);
    let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
    assert.ok(r.ok);
    const gid = (await nodesOf(versionId)).get("G")!.id;
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2004", 3));
    assert.ok(r.ok);
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "INPUT", "1999", 2));
    assert.ok(r.ok, "the recipe-only input is in the catalog: it goes in 'sem custo'");
    assert.equal((await getBudgetTree(ctx.orgA, versionId))?.summary.noCost, 2);
    r = await setInputPrice(ctx.orgA, "check-owner", versionId, r.version, adj("1999", 3));
    assert.ok(r.ok, JSON.stringify(r));
    const by = await nodesOf(versionId);
    // 2004 (published 0) by its recipe: 2 × 1999 + 1 × 1004.
    const want = money(toD(2).times(3).plus(toD(SP("1004")!)));
    const c2004 = by.get("COMPOSICAO SINTETICA 2004 SEM CUSTO")!;
    assert.deepEqual([c2004.unitCost?.toFixed(2), c2004.noCost, c2004.totalCost.toFixed(2)], [want.toFixed(2), false, money(want.times(3)).toFixed(2)]);
    const i1999 = by.get("INSUMO SO DA RECEITA 1999")!;
    assert.deepEqual([i1999.unitCost?.toFixed(2), i1999.noCost, i1999.totalCost.toFixed(2)], ["3.00", false, "6.00"]);
    assert.equal((await getBudgetTree(ctx.orgA, versionId))?.summary.noCost, 0);
    await assertPhoto(versionId);
    r = await resetInputPrice(ctx.orgA, versionId, r.version, "1999");
    assert.ok(r.ok);
    const back = await nodesOf(versionId);
    for (const name of ["COMPOSICAO SINTETICA 2004 SEM CUSTO", "INSUMO SO DA RECEITA 1999"]) {
      const n = back.get(name)!;
      assert.deepEqual([n.unitCost, n.noCost, n.unitPrice, n.totalCost.toFixed(2)], [null, true, null, "0.00"], name);
    }
    assert.equal((await getBudgetTree(ctx.orgA, versionId))?.summary.noCost, 2);
  });

  check("input price: conflict, not_in_table, another company's version, too_large and no_draft, each refused and undone", async () => {
    const { versionId } = await draftOn(tables.a);
    let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
    assert.ok(r.ok);
    const gid = (await nodesOf(versionId)).get("G")!.id;
    await catalogItem("4002", "COMPOSICAO QUASE GIGANTE", "COMPOSITION");
    await catalogItem("4102", "INSUMO DA QUASE GIGANTE", "INPUT");
    await priceInA("COMPOSITION", "4002", "999999999.00");
    await priceInA("INPUT", "4102", "1.00");
    await recipeInA("4002", [["INPUT", "4102", "1000"]]);
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "4002", 1));
    assert.ok(r.ok, JSON.stringify(r));
    const v = r.version;
    const none = async () => prisma.budgetInputPrice.count({ where: { versionId, organizationId: ctx.orgA } });
    assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v - 1, adj("1001", 5)), { ok: false, error: "conflict" });
    assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("2001", 5)), { ok: false, error: "not_in_table" }, "a composition's code");
    assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("8888", 5)), { ok: false, error: "not_in_table" });
    assert.deepEqual(await setInputPrice(ctx.orgB, "u", versionId, v, adj("1001", 5)), { ok: false, error: "not_found" });
    assert.deepEqual(await resetInputPrice(ctx.orgB, versionId, v, "1001"), { ok: false, error: "not_found" });
    // 999.999.999,00 + 1.000 × (999.999.999,99 − 1,00): past Decimal(14,2).
    assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("4102", 999_999_999.99)), { ok: false, error: "too_large" });
    assert.equal(await none(), 0, "every refusal left no adjustment");
    const line = (await nodesOf(versionId)).get("COMPOSICAO QUASE GIGANTE")!;
    assert.equal(line.unitCost?.toFixed(2), "999999999.00", "the line is untouched");
    const row = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
    assert.equal(row?.version, v, "the version rolled back");
    await prisma.budgetVersion.updateMany({ where: { id: versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
    assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("1001", 5)), { ok: false, error: "no_draft" });
    assert.deepEqual(await resetInputPrice(ctx.orgA, versionId, v, "1001"), { ok: false, error: "no_draft" });
  });
  ```

- [ ] **Step 2: rodar e ver falhar**

  Run: `npm run check:orcamentos:db`
  Expected: FAIL no typecheck do tsx (`setInputPrice`, `resetInputPrice` não existem; a linha do `writeNodeMoney`
  tem campos a mais).

- [ ] **Step 3: `pricing.ts`**

  ```ts
  import "server-only";
  import type { TenantDb } from "@/lib/tenant-db";
  import { priceBook, type PriceBook, type RawRecipeLine } from "@/lib/budget/engine";

  /** The deepest a recipe is loaded (plan 7c-2, D3): the Q6 measure found 6 levels in the real file. */
  export const RECIPE_MAX_LEVELS = 20;

  type PricingTx = Pick<TenantDb, "sinapiRecipeLine" | "sinapiPrice" | "budgetInputPrice">;
  type VersionTable = { versionId: string; tableId: string; month: Date };

  /** The price book of ONE SINAPI service, only when it is added (the "photo", plan 7c-2, D1). */
  export function priceBookFor(
    tx: PricingTx,
    v: VersionTable,
    root: { kind: "COMPOSITION" | "INPUT"; code: string },
  ): Promise<PriceBook> {
    return priceBookForCodes(
      tx,
      v,
      root.kind === "INPUT" ? { compositions: [], inputs: [root.code] } : { compositions: [root.code], inputs: [] },
    );
  }

  /**
   * The price book of many SINAPI codes at once (plan 7c-3a, D2): one service when it is added, the lines an adjusted
   * input touches, the input list. The month's recipes level by level from the compositions given, with a visited set
   * and RECIPE_MAX_LEVELS (a cycle or a deeper recipe never loops; what is left out has no recipe and stays "sem
   * custo"); the version's adjusted prices; the version's table prices of every composition and input reached and of
   * every adjusted input (the list shows its Caixa price). Through the company's tenantDb (or its transaction). The
   * values go to the engine as Prisma gives them: priceBook converts every one (plan 7c-2, D2; the auditor's B3).
   */
  export async function priceBookForCodes(
    tx: PricingTx,
    v: VersionTable,
    roots: { compositions: Iterable<string>; inputs: Iterable<string> },
  ): Promise<PriceBook> {
    const lines: RawRecipeLine[] = [];
    const compositions = new Set(roots.compositions);
    const inputs = new Set(roots.inputs);
    let frontier = [...compositions];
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
    const adjusted = await tx.budgetInputPrice.findMany({ where: { versionId: v.versionId }, select: { code: true, price: true } });
    for (const a of adjusted) inputs.add(a.code);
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
    return priceBook({
      recipes: lines,
      inputPrices: prices.filter((p) => p.kind === "INPUT"),
      compositionCosts: prices.filter((p) => p.kind === "COMPOSITION"),
      adjusted,
    });
  }
  ```

  A única diferença para o 7c-2 com uma raiz só: os preços da Caixa dos ajustados entram no livro. O custo não muda
  (o delta já lia o preço da Caixa dos insumos da receita, e um ajustado fora da receita não entra na conta).

- [ ] **Step 4: `nodes.ts`**

  - Exportar `NodeRefused` (`export class NodeRefused`), `NodeTx` (`export type NodeTx`) e `Draft` (`export type Draft`).
  - Depois do `NodeResult`:

    ```ts
    /** The new unit cost of each repriced line, by node id (plan 7c-3a, D5): null is "sem custo". */
    export type Repriced = ReadonlyMap<string, Dec | null>;
    ```

  - `MoneyRow` passa a ser
    `type MoneyRow = { id: string; unitCost: Dec | null; noCost: boolean; unitPrice: Dec | null; totalCost: Dec; totalPrice: Dec };`.
  - `inDraft` vira `export async function inDraft(...)`, com
    `write: (tx: NodeTx, draft: Draft) => Promise<Repriced | void>` e, no corpo:

    ```ts
        const repriced = await write(tx, draft);
        await recompute(tx, organizationId, draft, repriced ?? undefined);
    ```

    O comentário de cima ganha: "A write may return new unit costs (an adjusted input, plan 7c-3a): the recompute
    takes them in place of the stored ones and writes them in the same statement."
  - `recompute`:

    ```ts
    export async function recompute(
      tx: NodeTx,
      organizationId: string,
      draft: { id: string; bdi: Dec; tax: Dec },
      repriced?: Repriced,
    ): Promise<void> {
      const nodes = await tx.budgetNode.findMany({
        where: { versionId: draft.id },
        select: {
          id: true,
          parentId: true,
          kind: true,
          quantity: true,
          unitCost: true,
          noCost: true,
          unitPrice: true,
          totalCost: true,
          totalPrice: true,
        },
      });
      // A repriced line takes its new cost (plan 7c-3a, D5); every other one keeps the stored cost (plan 7c-2, D1).
      const costOf = (n: (typeof nodes)[number]): Dec | null =>
        repriced?.has(n.id) ? (repriced.get(n.id) ?? null) : n.unitCost === null ? null : toD(n.unitCost);
      const r = rollUp(
        nodes.map((n) => ({
          id: n.id,
          parentId: n.parentId,
          kind: n.kind,
          quantity: n.quantity === null ? null : toD(n.quantity),
          unitCost: costOf(n),
        })),
        draft.bdi,
        draft.tax,
      );
      const changed: MoneyRow[] = [];
      for (const n of nodes) {
        const m = r.byId.get(n.id);
        if (!m) continue;
        const unitCost = costOf(n);
        const noCost = repriced?.has(n.id) ? unitCost === null : n.noCost;
        const same =
          sameMoney(n.unitCost, unitCost) &&
          n.noCost === noCost &&
          sameMoney(n.unitPrice, m.unitPrice) &&
          sameMoney(n.totalCost, m.totalCost) &&
          sameMoney(n.totalPrice, m.totalPrice);
        if (!same) {
          changed.push({ id: n.id, unitCost, noCost, unitPrice: m.unitPrice, totalCost: m.totalCost, totalPrice: m.totalPrice });
        }
      }
      await writeNodeMoney(tx, organizationId, draft.id, changed);
      const totals = await tx.budgetVersion.updateMany({
        where: { id: draft.id },
        data: { totalCost: r.totalCost.toFixed(2), totalPrice: r.totalPrice.toFixed(2) },
      });
      if (totals.count !== 1) throw new NodeRefused("not_found");
    }
    ```

  - `writeNodeMoney` grava também o custo:

    ```ts
      const written = await tx.$executeRaw`
        UPDATE "budget_nodes" AS n
           SET "unitCost" = v.unit_cost, "noCost" = v.no_cost, "unitPrice" = v.unit_price,
               "totalCost" = v.total_cost, "totalPrice" = v.total_price, "updatedAt" = now()
          FROM unnest(${ids}::text[], ${rows.map((r) => (r.unitCost === null ? null : r.unitCost.toFixed(2)))}::numeric[],
                      ${rows.map((r) => r.noCost)}::boolean[],
                      ${rows.map((r) => (r.unitPrice === null ? null : r.unitPrice.toFixed(2)))}::numeric[],
                      ${rows.map((r) => r.totalCost.toFixed(2))}::numeric[], ${rows.map((r) => r.totalPrice.toFixed(2))}::numeric[])
               AS v(id, unit_cost, no_cost, unit_price, total_cost, total_price)
         WHERE n."id" = v.id AND n."organizationId" = ${organizationId} AND n."versionId" = ${versionId}
           AND n."id" = ANY(${ids}::text[])`;
    ```

    O comentário dele ganha: "With an adjusted input, the repriced lines' unit cost and 'sem custo' go in the same
    statement (plan 7c-3a, D5)."

- [ ] **Step 5: `src/lib/budget/input-prices.ts`**

  ```ts
  import "server-only";
  import { MAX_UNIT, TooLarge, compositionCost, fits, inputCost, money, touchedBy, type Dec } from "@/lib/budget/engine";
  import { priceBookForCodes } from "@/lib/budget/pricing";
  import { NodeRefused, inDraft, type Draft, type NodeTx, type Repriced } from "@/lib/budget/nodes";
  import type { InputPriceData } from "@/lib/budget/rules";

  /**
   * The adjusted price of an input in a draft (spec §3, "Ajustar o preço de um insumo"; plan 7c-3a, D3 and D4): one
   * transaction through inDraft (the version first), the BudgetInputPrice written, and only the lines that use the
   * input repriced; the recompute writes their cost and money in one statement. The table's catalog never changes.
   */
  export async function setInputPrice(
    organizationId: string,
    userId: string,
    versionId: string,
    expectedVersion: number,
    data: InputPriceData,
  ) {
    return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
      const item = await tx.sinapiItem.findFirst({
        where: { month: d.month, kind: "INPUT", code: data.code },
        select: { id: true },
      });
      if (!item) throw new NodeRefused("not_in_table");
      const found = await tx.budgetInputPrice.findFirst({ where: { versionId: d.id, code: data.code }, select: { id: true } });
      if (found) {
        const done = await tx.budgetInputPrice.updateMany({
          where: { id: found.id, versionId: d.id },
          data: { price: data.price, updatedById: userId },
        });
        if (done.count !== 1) throw new NodeRefused("not_found");
      } else {
        await tx.budgetInputPrice.create({
          data: { organizationId, versionId: d.id, code: data.code, price: data.price, updatedById: userId },
        });
      }
      return repriceLines(tx, d, data.code);
    });
  }

  /** Back to the Caixa's price: the adjustment goes away and the lines that use the input are repriced (plan 7c-3a,
   *  D4). not_found when the input is not adjusted in this version. */
  export async function resetInputPrice(organizationId: string, versionId: string, expectedVersion: number, code: string) {
    return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
      const gone = await tx.budgetInputPrice.deleteMany({ where: { versionId: d.id, code } });
      if (gone.count !== 1) throw new NodeRefused("not_found");
      return repriceLines(tx, d, code);
    });
  }

  /**
   * The new unit cost of each SINAPI line an adjustment of `code` touches (plan 7c-3a, D3), by the version's table and
   * its adjustments AFTER the write: the input lines of that code, and the composition lines whose recipe has it or
   * cannot be exploded. Every other line keeps its stored cost (the photo). Throws TooLarge past Decimal(14,2), before
   * anything of the lines is written.
   */
  async function repriceLines(tx: NodeTx, d: Draft, code: string): Promise<Repriced> {
    const lines = await tx.budgetNode.findMany({
      where: { versionId: d.id, kind: { in: ["COMPOSITION", "INPUT"] } },
      select: { id: true, kind: true, code: true },
    });
    const compositions = new Set<string>();
    for (const l of lines) if (l.kind === "COMPOSITION" && l.code) compositions.add(l.code);
    const book = await priceBookForCodes(tx, { versionId: d.id, tableId: d.tableId, month: d.month }, { compositions, inputs: [code] });
    const byComposition = new Map<string, Dec | null | "untouched">();
    const repriced = new Map<string, Dec | null>();
    for (const l of lines) {
      if (!l.code) continue;
      let cost: Dec | null | "untouched";
      if (l.kind === "INPUT") cost = l.code === code ? inputCost(book, code) : "untouched";
      else {
        if (!byComposition.has(l.code)) {
          byComposition.set(l.code, touchedBy(book, l.code, code) ? compositionCost(book, l.code) : "untouched");
        }
        cost = byComposition.get(l.code)!;
      }
      if (cost === "untouched") continue;
      const unitCost = cost === null ? null : money(cost);
      if (unitCost !== null && !fits(unitCost, MAX_UNIT)) throw new TooLarge();
      repriced.set(l.id, unitCost);
    }
    return repriced;
  }
  ```

- [ ] **Step 6: rodar e ver passar**

  Run: `npm run check:orcamentos:db`
  Expected: PASS, `✅ Orçamentos (database): 46 checks passed.` (43 + 3). Os casos antigos de nós e do cabeçalho
  continuam verdes: o `recompute` sem `repriced` regrava o custo que leu.

- [ ] **Step 7: as mutações**

  | Mutação | Cai em |
  |---|---|
  | `touchedBy(...)` trocado por `true` no `repriceLines` | "2003 keeps its photo" (relê o preço da tabela que mudou) |
  | `repriceLines` só com as linhas insumo | o custo de 2001 |
  | o `writeNodeMoney` sem `"unitCost" = v.unit_cost` | o custo de 2001 guardado |
  | o `writeNodeMoney` sem `"noCost" = v.no_cost` | o `noCost` de 2004 e de 1999 |
  | o `resetInputPrice` devolvendo `new Map()` | "the published cost again" |
  | o `setInputPrice` sem conferir o cadastro | `8888` dá ok no lugar de `not_in_table` |
  | o `repriceLines` sem o `fits` | **passa**: o `lineMoney` do `recompute` também confere o custo unitário e lança o `TooLarge`; redundância de propósito (como a M2 do 7c-2). O `fits` fica |

- [ ] **Step 8: os guias**

  - Guia 03, na entrada "O recálculo do orçamento num comando só": "grava, num `UPDATE ... FROM unnest(...)` só, as
    linhas do orçamento cujo PU, custo ou preço mudou num recálculo" passa a "grava, num `UPDATE ... FROM unnest(...)`
    só, as linhas do orçamento cujo custo unitário, "sem custo", PU, custo ou preço mudou num recálculo (o custo
    unitário e o "sem custo" mudam só nas linhas que um ajuste de insumo recalcula, plano do 7c-3a)".
  - Guia 06, na lista do `check:orcamentos:db`, item "a montagem:", acrescentar: "; o ajuste de insumo, que recalcula
    ao centavo só as linhas que o usam (a foto das outras fica, mesmo com o preço da tabela mudado), volta ao preço da
    Caixa, dá custo à linha "sem custo" quando o preço que faltava é informado e é recusado e desfeito no conflito, no
    código fora do cadastro, na versão de outra empresa, no `too_large` e na versão aprovada; e o invariante: o custo
    guardado de cada linha é o que adicioná-la de novo daria".

- [ ] **Step 9: as validações completas e o commit**

  Commit "[Orçamentos] - Ajusta o preço de um insumo e recalcula só as linhas que o usam" (`src/lib/budget/pricing.ts
  src/lib/budget/nodes.ts src/lib/budget/input-prices.ts scripts/check-orcamentos-db.ts docs/guia/03-multi-tenancy.md
  docs/guia/06-antes-de-commitar.md`). O hash vai ao auditor.

### Task 4: a lista na tela, as actions e o i18n

**Files:**
- Create: `src/lib/queries/budget-inputs.ts`
- Modify: `src/app/actions/budget-nodes.ts` (o `organization` vira `member`, o `run` passa o `userId`, duas actions)
- Modify: `src/app/[locale]/app/orcamentos/[id]/page.tsx` (o `searchParams`, a consulta e a prop)
- Create: `src/components/orcamentos/budget-inputs-panel.tsx`
- Modify: `src/components/orcamentos/budget-tree.tsx` (a prop `inputs`, o botão e o painel)
- Modify: `src/messages/pt.json`, `src/messages/en.json` (17 chaves em `orcamentos.build.inputs`), `CLAUDE.md`
- Modify: `scripts/check-orcamentos-db.ts` (um caso)
- Modify: `docs/guia/03-multi-tenancy.md` ("Onde cada coisa vive"), `docs/guia/04-modulos-e-permissoes.md`,
  `docs/guia/06-antes-de-commitar.md`

**Interfaces:**
- Consumes: `priceBookForCodes` (Task 3), `inputList`, `InputRow` (Task 2), `setInputPrice`, `resetInputPrice`
  (Task 3), `inputPriceSchema`, `inputCodeSchema`, `InputPriceInput` (Task 2).
- Produces:
  - `type BudgetInputRow = InputRow & { description: string; unit: string }`;
    `type BudgetInputs = { rows: BudgetInputRow[]; unexploded: number }`;
    `getBudgetInputs(organizationId: string, versionId: string): Promise<BudgetInputs | null>` (budget-inputs.ts)
  - `setInputPriceAction(budgetId: string, versionId: string, expectedVersion: number, input: InputPriceInput): Promise<NodeActionResult>`;
    `resetInputPriceAction(budgetId: string, versionId: string, expectedVersion: number, code: string): Promise<NodeActionResult>`
  - `BudgetInputsPanel` (props abaixo); `BudgetTree` ganha a prop `inputs: BudgetInputs | null`.

- [ ] **Step 1: o caso que falha**

  Import `getBudgetInputs` de `@/lib/queries/budget-inputs`. Depois dos casos de "input price:":

  ```ts
  check("inputs: the list sums the exploded recipes and the direct inputs; without price first; the adjusted one kept", async () => {
    const { versionId } = await draftOn(tables.a);
    let v = 0;
    const step = async (r: Promise<{ ok: boolean; version?: number; error?: string }>) => {
      const out = await r;
      assert.ok(out.ok, JSON.stringify(out));
      v = out.version!;
    };
    await step(addGroup(ctx.orgA, versionId, v, g(null, "G")));
    const gid = (await nodesOf(versionId)).get("G")!.id;
    await step(addService(ctx.orgA, versionId, v, svc(gid, "COMPOSITION", "2003", 2)));
    await step(addService(ctx.orgA, versionId, v, svc(gid, "COMPOSITION", "2004", 1)));
    await step(addService(ctx.orgA, versionId, v, svc(gid, "INPUT", "1005", 4)));
    await step(addFreeItem(ctx.orgA, versionId, v, free(gid, "Projeto", 100, 1)));
    await step(setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1006", 9))); // used by no line
    const list = await getBudgetInputs(ctx.orgA, versionId);
    assert.ok(list);
    const row = (code: string) => list.rows.find((r) => r.code === code)!;
    assert.deepEqual(list.rows.map((r) => r.code).sort(), ["1001", "1002", "1004", "1005", "1006", "1999"], "no free item, once each");
    assert.equal(list.rows[0].code, "1999", "without a price, first");
    assert.deepEqual(
      [row("1999").quantity, row("1999").caixa, row("1999").price, row("1999").description, row("1999").unit],
      ["2.0000", null, null, "INSUMO SO DA RECEITA 1999", "M"],
    );
    // 1005: 2 × 0,6 (inside 2003) + 4 (the direct line).
    assert.deepEqual([row("1005").quantity, row("1005").caixa, row("1005").adjusted], ["5.2000", SP("1005")!.toFixed(2), false]);
    assert.equal(row("1001").quantity, "0.1091", "2 × 0,05 × 1,0912345 (2003 → 2002 → 1001)");
    assert.deepEqual(
      [row("1006").quantity, row("1006").caixa, row("1006").price, row("1006").adjusted, row("1006").value],
      ["0.0000", SP("1006")!.toFixed(2), "9.00", true, "0.00"],
      "adjusted and unused: shown, with the Caixa's price",
    );
    const values = list.rows.filter((r) => r.value !== null).map((r) => toD(r.value!));
    assert.ok(values.every((x, i) => i === 0 || values[i - 1].gte(x)), "by value, the largest first");
    assert.equal(list.unexploded, 0);
    assert.equal(await getBudgetInputs(ctx.orgB, versionId), null, "another company's version");
  });
  ```

- [ ] **Step 2: rodar e ver falhar**

  Run: `npm run check:orcamentos:db`
  Expected: FAIL no typecheck do tsx (`@/lib/queries/budget-inputs` não existe).

- [ ] **Step 3: `src/lib/queries/budget-inputs.ts`**

  ```ts
  import "server-only";
  import { tenantDb } from "@/lib/tenant-db";
  import { toD } from "@/lib/budget/engine";
  import { inputList, type InputLine, type InputRow } from "@/lib/budget/inputs";
  import { priceBookForCodes } from "@/lib/budget/pricing";

  export type BudgetInputRow = InputRow & { description: string; unit: string };
  export type BudgetInputs = { rows: BudgetInputRow[]; unexploded: number };

  /**
   * The list "Insumos do orçamento" of a version (spec §3 and §10, point 5; plan 7c-3a, D6): computed when asked (the
   * page's ?insumos=1) by the recipe of the table's month; only the adjustments and the lines' costs are stored. Only
   * through tenantDb. null when the version is not this company's.
   */
  export async function getBudgetInputs(organizationId: string, versionId: string): Promise<BudgetInputs | null> {
    const db = tenantDb(organizationId);
    const v = await db.budgetVersion.findFirst({
      where: { id: versionId },
      select: { sinapiTableId: true, sinapiTable: { select: { month: true } } },
    });
    if (!v) return null;
    const month = v.sinapiTable.month;
    const nodes = await db.budgetNode.findMany({
      where: { versionId, kind: { in: ["COMPOSITION", "INPUT"] } },
      select: { kind: true, code: true, quantity: true },
    });
    const lines: InputLine[] = [];
    for (const n of nodes) {
      if (!n.code || n.quantity === null || (n.kind !== "COMPOSITION" && n.kind !== "INPUT")) continue;
      lines.push({ kind: n.kind, code: n.code, quantity: toD(n.quantity) });
    }
    const book = await priceBookForCodes(
      db,
      { versionId, tableId: v.sinapiTableId, month },
      {
        compositions: lines.filter((l) => l.kind === "COMPOSITION").map((l) => l.code),
        inputs: lines.filter((l) => l.kind === "INPUT").map((l) => l.code),
      },
    );
    const list = inputList(book, lines);
    const items = await db.sinapiItem.findMany({
      where: { month, kind: "INPUT", code: { in: list.rows.map((r) => r.code) } },
      select: { code: true, description: true, unit: true },
    });
    const byCode = new Map(items.map((i) => [i.code, i]));
    return {
      rows: list.rows.map((r) => ({ ...r, description: byCode.get(r.code)?.description ?? "", unit: byCode.get(r.code)?.unit ?? "" })),
      unexploded: list.unexploded,
    };
  }
  ```

- [ ] **Step 4: rodar o caso**

  Run: `npm run check:orcamentos:db`
  Expected: PASS, `47 checks passed`.

  Mutações: o `priceBookForCodes` sem `for (const a of adjusted) inputs.add(a.code)` cai no preço da Caixa de 1006
  (`null`); a consulta sem os insumos diretos (`inputs: []`) cai na caixa de 1003 (null); a previsão de antes (a
  quantidade de 1005) estava errada, porque a quantidade sai das linhas. Por isso o caso ganhou, com o OK do auditor,
  a linha INPUT 1003 × 3 (um insumo que nenhuma receita usada alcança), o 1003 na lista ordenada e a asserção
  "a direct input no recipe reaches: its Caixa price from the direct line".

- [ ] **Step 5: as actions em `src/app/actions/budget-nodes.ts`**

  - Imports: `resetInputPrice, setInputPrice` de `@/lib/budget/input-prices`; `inputCodeSchema, inputPriceSchema,
    type InputPriceInput` de `@/lib/budget/rules`.
  - `organization()` vira:

    ```ts
    /** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page).
     *  Building the draft is for whoever has the screen (spec §1). */
    async function member(): Promise<{ organizationId: string; userId: string } | null> {
      const ctx = await getOrgContext();
      return ctx && canUseScreen(ctx, "orcamentos") ? { organizationId: ctx.organizationId, userId: ctx.userId } : null;
    }
    ```

  - `run` recebe `write: (organizationId: string, versionId: string, expectedVersion: number, userId: string) => Promise<NodeResult>`
    e chama `const m = await member(); if (!m) return { ok: false, error: "unauthorized" };` e
    `write(m.organizationId, versionId, expectedVersion, m.userId)`. As actions de hoje não mudam (ignoram o 4º
    argumento). O `searchSinapiAction` usa `const m = await member();` e `m.organizationId`.
  - As duas novas, depois do `deleteNodeAction`:

    ```ts
    /** Adjusts an input's price in the draft (spec §3; plan 7c-3a, D4): only the lines that use it are repriced. */
    export async function setInputPriceAction(
      budgetId: string,
      versionId: string,
      expectedVersion: number,
      input: InputPriceInput,
    ): Promise<NodeActionResult> {
      const parsed = inputPriceSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      return run(budgetId, versionId, expectedVersion, (org, v, e, userId) => setInputPrice(org, userId, v, e, parsed.data));
    }

    /** Back to the Caixa's price (plan 7c-3a, D4). */
    export async function resetInputPriceAction(
      budgetId: string,
      versionId: string,
      expectedVersion: number,
      code: string,
    ): Promise<NodeActionResult> {
      const parsed = inputCodeSchema.safeParse({ code });
      if (!parsed.success) return { ok: false, error: "invalid" };
      return run(budgetId, versionId, expectedVersion, (org, v, e) => resetInputPrice(org, v, e, parsed.data.code));
    }
    ```

- [ ] **Step 6: a página**

  Em `src/app/[locale]/app/orcamentos/[id]/page.tsx`:

  ```ts
  import { getBudgetInputs } from "@/lib/queries/budget-inputs";
  ```

  A assinatura passa a
  `export default async function BudgetPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ insumos?: string | string[] }> })`,
  e, depois do `tree`:

  ```ts
    // The input list costs a recipe explosion of the whole version: only when asked (plan 7c-3a, D6), like the
    // contact's mailbox (?caixa=1).
    const insumos = (await searchParams).insumos;
    const inputs = shown && (Array.isArray(insumos) ? insumos[0] : insumos) === "1" ? await getBudgetInputs(ctx.organizationId, shown.id) : null;
  ```

  e a montagem: `<BudgetTree budgetId={budget.id} tree={tree} editable={budget.draft !== null} inputs={inputs} />`. O
  comentário do componente ganha "and, with ?insumos=1, its input list (plan 7c-3a)".

- [ ] **Step 7: o painel `src/components/orcamentos/budget-inputs-panel.tsx`**

  ```tsx
  "use client";

  import { useState, useTransition } from "react";
  import { useLocale, useTranslations } from "next-intl";
  import { Button } from "@/components/ui/button";
  import { Input } from "@/components/ui/field";
  import { resetInputPriceAction, setInputPriceAction, type NodeActionResult } from "@/app/actions/budget-nodes";
  import { BUDGET_FREE_COST_MAX } from "@/lib/budget/rules";
  import type { BudgetInputs } from "@/lib/queries/budget-inputs";

  const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const link = "text-primary hover:underline disabled:opacity-50";

  /**
   * The list "Insumos do orçamento" (spec §3; plan 7c-3a, D6 and D7): each input with its total quantity, the Caixa's
   * price, the budget's and the value; the ones without a price first, marked. In a draft, a price is adjusted in place
   * or taken back to the Caixa's; the answer goes to the build's `finish` (the page refreshes and the list comes
   * recomputed).
   */
  export function BudgetInputsPanel({
    budgetId,
    versionId,
    version,
    editable,
    inputs,
    onResult,
  }: {
    budgetId: string;
    versionId: string;
    version: number;
    editable: boolean;
    inputs: BudgetInputs;
    onResult: (r: NodeActionResult) => void;
  }) {
    const t = useTranslations("orcamentos.build.inputs");
    const tb = useTranslations("orcamentos.build");
    const locale = useLocale();
    const [editing, setEditing] = useState<{ code: string; value: string } | null>(null);
    const [pending, start] = useTransition();
    const qty = (s: string) => Number(s).toLocaleString(locale, { maximumFractionDigits: 4 });

    function save(e: React.FormEvent) {
      e.preventDefault();
      if (!editing) return;
      const { code, value } = editing;
      start(async () => {
        const r = await setInputPriceAction(budgetId, versionId, version, { code, price: Number(value) });
        if (r.ok || r.error === "conflict") setEditing(null);
        onResult(r);
      });
    }
    function reset(code: string) {
      start(async () => onResult(await resetInputPriceAction(budgetId, versionId, version, code)));
    }

    return (
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
        <div>
          <h3 className="font-semibold">{t("title")}</h3>
          <p className="text-sm text-muted-foreground">{t("hint")}</p>
        </div>
        {inputs.unexploded > 0 ? <p className="text-sm text-amber-600">{t("unexploded", { n: inputs.unexploded })}</p> : null}
        {inputs.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-border bg-card text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("col.input")}</th>
                  <th className="px-3 py-2 font-medium">{t("col.unit")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("col.quantity")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("col.caixa")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("col.price")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("col.value")}</th>
                </tr>
              </thead>
              <tbody>
                {inputs.rows.map((r) => (
                  <tr key={r.code} className={`border-b border-border last:border-0 ${r.price === null ? "bg-amber-500/10" : ""}`}>
                    <td className="px-3 py-2">
                      <span className="line-clamp-2" title={`${r.code} · ${r.description}`}>
                        <span className="tabular-nums text-muted-foreground">{r.code} · </span>
                        {r.description}
                      </span>
                    </td>
                    <td className="px-3 py-2">{r.unit}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{qty(r.quantity)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.caixa === null ? <span className="text-amber-600">{t("noPrice")}</span> : brl(r.caixa)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {editing?.code === r.code ? (
                        <form className="flex items-center justify-end gap-1" onSubmit={save}>
                          <Input
                            aria-label={t("price", { code: r.code })}
                            className="h-8 w-32 px-2 py-1 text-right"
                            type="number"
                            step="0.01"
                            min={0.01}
                            max={BUDGET_FREE_COST_MAX}
                            value={editing.value}
                            onChange={(e) => setEditing({ code: r.code, value: e.target.value })}
                            required
                            autoFocus
                          />
                          <Button type="submit" size="sm" disabled={pending}>
                            {tb("save")}
                          </Button>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                            {tb("cancel")}
                          </Button>
                        </form>
                      ) : (
                        <div className="flex flex-col items-end gap-1">
                          <span>
                            {r.price === null ? <span className="text-amber-600">{t("noPrice")}</span> : brl(r.price)}
                            {r.adjusted ? (
                              <>
                                {" "}
                                <span className="text-xs text-sky-600">{t("adjusted")}</span>
                              </>
                            ) : null}
                          </span>
                          {editable ? (
                            <span className="flex gap-2 text-xs">
                              <button
                                type="button"
                                className={link}
                                disabled={pending}
                                aria-label={`${t("adjust")}: ${r.code}`}
                                onClick={() => setEditing({ code: r.code, value: r.price ?? "" })}
                              >
                                {t("adjust")}
                              </button>
                              {r.adjusted ? (
                                <button
                                  type="button"
                                  className={link}
                                  disabled={pending}
                                  aria-label={`${t("reset")}: ${r.code}`}
                                  onClick={() => reset(r.code)}
                                >
                                  {t("reset")}
                                </button>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.value === null ? "—" : brl(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  }
  ```

- [ ] **Step 8: a montagem (`budget-tree.tsx`)**

  - Imports: `Link` de `@/i18n/navigation`; `buttonVariants` de `@/components/ui/button`; `BudgetInputsPanel`; o tipo
    `BudgetInputs` de `@/lib/queries/budget-inputs`.
  - A assinatura:
    `export function BudgetTree({ budgetId, tree, editable, inputs }: { budgetId: string; tree: Tree; editable: boolean; inputs: BudgetInputs | null })`.
  - No cabeçalho, o "+ Etapa" (ou o aviso de só leitura) entra num `div` novo, com o link antes dele:

    ```tsx
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={inputs ? `/app/orcamentos/${budgetId}` : `/app/orcamentos/${budgetId}?insumos=1`}
              scroll={false}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {inputs ? t("inputs.close") : t("inputs.open")}
            </Link>
            {editable ? (
              <Button type="button" variant="outline" size="sm" onClick={() => open({ kind: "group", parentId: null, parentName: "" })}>
                {t("addStage")}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
            )}
          </div>
    ```

  - Depois do bloco do erro e antes dos painéis:

    ```tsx
        {inputs ? (
          <BudgetInputsPanel
            budgetId={budgetId}
            versionId={tree.versionId}
            version={version}
            editable={editable}
            inputs={inputs}
            onResult={(r) => finish(r)}
          />
        ) : null}
    ```

  - O comentário do componente ganha "the input list with ?insumos=1 (plan 7c-3a)".

- [ ] **Step 9: as chaves**

  Com `node "$S/add-i18n-obj.js" src/messages/pt.json "$S/7c3a/i18n-pt.json"` (e o mesmo no `en`), o objeto
  `inputs` no fim de `orcamentos.build`:

  ```json
  [[["orcamentos", "build"], "inputs", {
    "open": "Insumos do orçamento",
    "close": "Fechar os insumos",
    "title": "Insumos do orçamento",
    "hint": "Cada insumo das composições (pela receita) e dos insumos diretos, com a quantidade total. Ajustar um preço recalcula só as linhas que usam o insumo; a tabela da Caixa não muda.",
    "adjusted": "ajustado",
    "noPrice": "sem preço",
    "adjust": "Ajustar",
    "price": "Preço do orçamento de {code}",
    "reset": "Voltar ao preço da Caixa",
    "empty": "Nenhum insumo ainda: adicione composições ou insumos do SINAPI.",
    "unexploded": "{n, plural, one {# composição sem receita completa no mês: os insumos dela não aparecem aqui.} other {# composições sem receita completa no mês: os insumos delas não aparecem aqui.}}"
  }], [["orcamentos", "build", "inputs"], "col", {
    "input": "Insumo", "unit": "Un.", "quantity": "Qtd. total", "caixa": "Preço da Caixa", "price": "Preço do orçamento", "value": "Valor"
  }]]
  ```

  ```json
  [[["orcamentos", "build"], "inputs", {
    "open": "Budget inputs",
    "close": "Close the inputs",
    "title": "Budget inputs",
    "hint": "Every input of the compositions (by their recipe) and of the direct inputs, with the total quantity. Adjusting a price recomputes only the lines that use the input; the Caixa table does not change.",
    "adjusted": "adjusted",
    "noPrice": "no price",
    "adjust": "Adjust",
    "price": "Budget price of {code}",
    "reset": "Back to the Caixa price",
    "empty": "No inputs yet: add SINAPI compositions or inputs.",
    "unexploded": "{n, plural, one {# composition without a complete recipe for the month: its inputs are not listed here.} other {# compositions without a complete recipe for the month: their inputs are not listed here.}}"
  }], [["orcamentos", "build", "inputs"], "col", {
    "input": "Input", "unit": "Unit", "quantity": "Total qty.", "caixa": "Caixa price", "price": "Budget price", "value": "Value"
  }]]
  ```

  Na execução, conferir antes o formato de entrada do `add-i18n-obj.js` (o cabeçalho dele) e se ele cria o objeto
  aninhado `col` na segunda entrada; se não criar, `col` vai como objeto dentro do primeiro.
  Run: a contagem. Expected: `4604 4604 0 0` (4587 + 17). `CLAUDE.md`: "(4587 hoje)" → "(4604 hoje)".

- [ ] **Step 10: os guias**

  - Guia 03, "Onde cada coisa vive", depois de "[budget-search.ts](...) (a busca no SINAPI, em SQL cru, na lista das
    exceções abaixo)": ", e [budget-inputs.ts](../../src/lib/queries/budget-inputs.ts) (a lista de insumos de uma
    versão, calculada pela receita só quando a página pede, `?insumos=1`)". "Os três primeiros leem só por `tenantDb`"
    vira "Todos menos a busca leem só por `tenantDb`".
  - Guia 04, no parágrafo do Orçamentos, depois de "A busca do SINAPI lê a tabela e o mês da versão da empresa, nunca
    do cliente.": "A lista "Insumos do orçamento" (a página com `?insumos=1`) é de quem tem a tela; ajustar o preço de
    um insumo, ou voltar ao da Caixa, só no rascunho, com o `version` como as outras gravações."
  - Guia 06, na lista do `check:orcamentos:db`, item "a montagem:", acrescentar: "; a lista de insumos (as receitas
    explodidas e os insumos diretos somados, os sem preço primeiro, o ajustado sem uso, a versão de outra empresa
    `null`)".

- [ ] **Step 11: as validações completas e o commit**

  Commit "[Orçamentos] - Mostra os insumos do orçamento e o ajuste de preço na montagem" (os arquivos da Task 4). O
  hash vai ao auditor. A tela é conferida na prova local (Task 6).

- **Nota (depois da fase 5000 da Task 6):** o painel ganhou o corte do D7 num commit à parte, com o auditor:
  `BUDGET_INPUTS_FIRST` e `visibleInputs(rows, all)` em `src/lib/budget/rules.ts` (o caso puro no
  `check:orcamentos`, que cai sem o `|| r.adjusted` e com `i <= BUDGET_INPUTS_FIRST`), o estado `all` no
  `budget-inputs-panel.tsx` e a chave `orcamentos.build.inputs.showAll` ("Mostrar todos os {n, number} insumos" /
  "Show all {n, number} inputs"; 4605 → 4606, e o `CLAUDE.md` junto). O `{n, number}` e não o `{n}` simples: no
  next-intl, o simples sai como `String(n)` ("1922"); a prova da fase 5000 pegou.

### Task 5: os acertos de tela 2, 3, 6 e 7

**Files:**
- Modify: `src/components/orcamentos/budget-tree.tsx:61-67` (o `finish`), `:184-205` (o nome e os selos), `:315-322`
  (a confirmação)
- Modify: `src/components/orcamentos/budget-search-panel.tsx:109`
- Modify: `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md`

**Interfaces:** nenhuma nova.

- [ ] **Step 1: (3) o form da quantidade fecha no conflito, e o aviso some no ok**

  O `setError(null)` no ok (o B2 do auditor): sem ele, o aviso do conflito continua na tela depois da gravação seguinte
  que dá certo.

  ```ts
    /** One answer from any write of this screen (the panels call it too). */
    function finish(r: NodeActionResult, after?: () => void) {
      if (r.ok) {
        // A write that worked clears the warning of the one before (the auditor's B2).
        setError(null);
        setVersion(r.version);
        after?.();
      } else setError(t(`error.${r.error}`));
      // A conflict brings the newest tree: an open quantity form would keep the old value (the 7c-2 prova, item 3).
      if (!r.ok && r.error === "conflict") setEditing(null);
      if (r.ok || r.error === "conflict") router.refresh();
    }
  ```

- [ ] **Step 2: (2) e (7) o nome em até 2 linhas, e o espaço antes dos selos**

  A célula do item (o `td` da primeira coluna) passa a:

  ```tsx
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
                        <span className="line-clamp-2" title={n.code ? `${n.code} · ${n.name}` : n.name}>
                          {n.code ? <span className="tabular-nums text-muted-foreground">{n.code} · </span> : null}
                          {n.name}
                        </span>
                      )}
                      {n.kind === "GROUP" && n.noCostBelow > 0 ? (
                        <>
                          {" "}
                          <span className="ml-2 text-xs font-normal text-amber-600">{t("noCostBelow", { n: n.noCostBelow })}</span>
                        </>
                      ) : null}
                      {n.noCost ? (
                        <>
                          {" "}
                          <span className="ml-2 text-xs text-amber-600">{t("noCost")}</span>
                        </>
                      ) : null}
                    </td>
  ```

  No painel da busca, a descrição: `<span className="line-clamp-2 flex-1" title={h.description}>{h.description}</span>`.

- [ ] **Step 3: (6) a confirmação por tipo**

  ```tsx
                            const ok = await confirm({
                              description:
                                n.kind === "GROUP"
                                  ? t("confirmRemoveGroup", { name: n.name })
                                  : t("confirmRemoveLine", { name: n.name }),
                              confirmLabel: t("remove"),
                              variant: "danger",
                            });
  ```

  As chaves, pelo `add-i18n-obj.js`, no fim de `orcamentos.build`, e a `confirmRemove` apagada dos dois arquivos (uma
  linha em cada, por script que divide em `\n`):
  - pt: `"confirmRemoveGroup": "Apagar a etapa \"{name}\" e tudo o que está dentro dela?"`,
    `"confirmRemoveLine": "Apagar \"{name}\"?"`
  - en: `"confirmRemoveGroup": "Delete the stage \"{name}\" and everything in it?"`,
    `"confirmRemoveLine": "Delete \"{name}\"?"`

  Run: `grep -rn "confirmRemove\"" src/` → nada. A contagem: `4605 4605 0 0`. `CLAUDE.md`: "(4604 hoje)" → "(4605 hoje)".

- [ ] **Step 4: as validações completas e o commit**

  Commit "[Orçamentos] - Acerta a montagem: selo separado, conflito, apagar por tipo e descrição em 2 linhas"
  (`src/components/orcamentos/budget-tree.tsx src/components/orcamentos/budget-search-panel.tsx src/messages/pt.json
  src/messages/en.json CLAUDE.md`). O hash vai ao auditor. Os quatro acertos são conferidos na prova local (Task 6).

### Task 6: a medida com 5.000 linhas, a prova local e o PR em rascunho

**Parte A (sem caixa, como no 7c-2): a medida**

**Files:**
- Modify: `scripts/measure-budget.ts`
- Modify: `docs/guia/06-antes-de-commitar.md` (o parágrafo do `measure:budget`)

- [ ] **Step 1: receitas como as reais no catálogo da medida**

  Em `scripts/measure-budget.ts`, perto do `CHAIN`:

  ```ts
  /** The input in every generated recipe (a "servente"): adjusting it touches every composition line, the worst case
   *  of the adjustment (plan 7c-3a, D10). The generated recipes use the other inputs. */
  const COMMON = String(10_000 + CATALOG_INPUTS - 1);
  ```

  No `catalog()`, depois do `createMany` da cadeia:

  ```ts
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
        month: MONTH,
        compositionCode: c.code,
        position: p + 1,
        importId: imp.id,
        ...l,
      }));
    });
    await inChunks(recipes, 2_000, (data) => prisma.sinapiRecipeLine.createMany({ data }));
  ```

- [ ] **Step 2: a lista e o ajuste no laço de 3 rodadas**

  Imports: `getBudgetInputs` (`@/lib/queries/budget-inputs`), `resetInputPrice, setInputPrice`
  (`@/lib/budget/input-prices`), `inputPriceSchema` (rules). No laço, depois da busca "escavacao":

  ```ts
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
  ```

  Com `let inputRows = 0; let listBytes = 0;` ao lado de `treeBytes`, e no fim:
  `console.log(\`insumos na lista: ${n(inputRows)}; lista que a página manda à tela (JSON): ${n(listBytes / 1024)} KB\`);`.
  O comentário do topo ganha "the input list and the adjustment of the input every recipe has (plan 7c-3a)".

- [ ] **Step 3: rodar**

  Run: `npm run measure:budget`
  Expected: as linhas de sempre e as três novas, cada uma com 3 números; `sobra: 0 empresa(s) orc-medir-`. Os números
  vão ao auditor com o commit. Se o ajuste do insumo comum passar de 20 s (o `timeout` do `NODE_TX`), **parar** e
  avisar: o teto da transação vale para produção.

- [ ] **Step 4: o guia 06 e o commit**

  Guia 06, no parágrafo do `measure:budget`, depois de "trocar o BDI e buscar,": "listar os insumos e ajustar o preço
  do insumo que toda receita tem (as receitas geradas como as reais: 8 insumos, o comum e metade com uma filha),".
  "Rode quando mexer no recálculo (...)" ganha "na lista de insumos (`src/lib/queries/budget-inputs.ts`,
  `src/lib/budget/inputs.ts`)".

  Validações completas; commit "[Orçamentos] - Mede a lista e o ajuste de insumo com 5.000 linhas". O hash e os
  números vão ao auditor.

**Parte B (com a caixa): a prova local, o push e o PR**

Antes: uma caixa única, avisando o auditor antes de abrir, com o OK para (1) a semente local, (2) o Chrome de
automação nas telas locais, com os cliques que gravam no Postgres local, (3) o push e (4) o PR em rascunho.

- [ ] **Step 5: a semente `$S/7c3a/seed-7c3a.ts` (fora do repositório)**

  Cópia do `$S/7c2/seed-7c2.ts` (a mesma trava de `localhost:5433`, a mesma empresa de demonstração local, o mesmo
  `info|up|down`, o mesmo JWT do membro com 2 h, apagado no `down` e nunca impresso), com a tag `TESTE-7C3A` e o
  catálogo da prova:

  | Código | Tipo | Descrição | Un. | Preço | Receita |
  |---|---|---|---|---|---|
  | 1001 | insumo | AREIA MEDIA | M3 | 120,00 | — |
  | 1002 | insumo | CIMENTO PORTLAND CP II-32 | KG | 0,80 | — |
  | 1003 | insumo | PEDREIRO COM ENCARGOS COMPLEMENTARES | H | 30,00 | — |
  | 1004 | insumo | SERVENTE COM ENCARGOS COMPLEMENTARES | H | 22,00 | — |
  | 1999 | insumo | ADITIVO IMPERMEABILIZANTE (SEM PRECO) | L | sem linha de preço | — |
  | 3001 | composição | REATERRO MANUAL APILOADO APOS ESCAVAÇÃO DE VALA | M3 | 15,00 | 1004 × 0,3 |
  | 3002 | composição | ARGAMASSA TRAÇO 1:3 (EM VOLUME DE CIMENTO E AREIA MÉDIA ÚMIDA) PARA CONTRAPISO, PREPARO MECÂNICO COM BETONEIRA 400 L | M3 | 250,00 | 1001 × 1,2; 1002 × 400; 1004 × 6 |
  | 3003 | composição | ALVENARIA DE VEDAÇÃO DE BLOCOS CERÂMICOS | M2 | 80,00 | 3002 × 0,02; 1003 × 1; 1004 × 0,5 |
  | 3004 | composição | IMPERMEABILIZAÇÃO DE SUPERFÍCIE COM ADITIVO | M2 | 0,00 ("sem custo") | 1999 × 0,5; 1004 × 0,2 |
  | 3005 | composição | ESCAVAÇÃO MANUAL DE VALA | M3 | 40,00 | 1004 × 1,5 |

  O orçamento A "TESTE-7C3A Insumos" (rascunho, BDI 25 e Impostos 8,65) com uma etapa e as linhas 3002 × 2, 3003 × 10,
  3004 × 5 e 1003 × 4; o B "TESTE-7C3A 5.000 linhas"; e o membro.

  O B tem receitas geradas (o B4 do auditor), para a lista ter milhares de linhas, como num orçamento real grande:

  - um catálogo gerado, no mesmo mês e na mesma tabela: 2.400 insumos `20000` a `22399` ("INSUMO GERADO n", UN, preço
    `1 + (n % 500) / 10`) e 600 composições `30000` a `30599` ("SERVIÇO GERADO n", UN, publicado `100 + (n % 300)`);
  - a receita da composição `30000 + k`: 8 insumos, `20000 + ((k × 8 + j) % 2400)` com o coeficiente `(j + 1) / 4`,
    para j de 0 a 7 (4.800 linhas de receita; todo insumo do catálogo aparece em duas composições);
  - as 5.000 linhas na forma do B do 7c-2 (10 etapas, 10 subetapas em cada, os serviços divididos entre elas): a cada
    20, um item livre; a cada 4, um insumo `20000 + (i % 2400)`; a cada 33, a 3004 ("sem custo"); as outras, a
    composição `30000 + (i % 600)`;
  - o custo unitário de cada linha sai do motor (`priceBook` do catálogo semeado, `compositionCost` e `inputCost`),
    nunca inventado: o custo guardado é o que adicionar a linha agora daria (o invariante do D3), e os totais saem do
    mesmo `rollUp`.

  A lista do B com `?insumos=1` tem 1.922 insumos: 1.920 gerados, mais os da 3004 (1999 e 1004). Não os 2.400 e poucos
  que este plano dizia: 600 é múltiplo de 4, então as linhas de composição (as de índice não múltiplo de 4) só usam as
  450 composições com `k` não múltiplo de 4, e parte dos insumos diretos já está nas receitas delas. O roteiro compara
  a contagem com a do `expect("B")` (o `getBudgetInputs`), nunca com um número escrito.

- [ ] **Step 6: o roteiro `$S/7c3a/7c3a_tela.py` (fora do repositório), fase por fase**

  Com `BU_CDP_URL=http://127.0.0.1:9333` e `BH_TELEMETRY=0`, no `npm run dev` (nunca o `npm run start`). Cada fase
  imprime `True`/`False`; um `False` para tudo e vai ao auditor. Os valores esperados saem do banco local e do motor
  (o mesmo `rollUp`), nunca digitados à mão.

  | Fase | O que confere |
  |---|---|
  | busca | "escavação" traz 3005 antes de 3001 (D1) |
  | lista | `?insumos=1`: 1999 primeiro, em âmbar, "sem preço"; as quantidades e os valores iguais aos do `getBudgetInputs` |
  | ajustar | 1004 a 25,00: 3002 e 3003 (que usam o 1004, a 3003 também pela 3002) com o custo novo ao centavo; 3004 continua "sem custo" (falta o 1999); 1003 × 4 igual; o resumo ao centavo |
  | voltar | "Voltar ao preço da Caixa": os números de antes, ao centavo |
  | sem custo | 1999 a 12,00: 3004 perde o "sem custo" e ganha custo; o resumo perde "1 linha sem custo"; voltar: tudo de novo |
  | conflito | duas abas: a quantidade salva na velha dá o aviso e o form fecha (item 3); o ajuste na velha dá o aviso; depois, um ajuste que dá certo na mesma aba e o aviso some (o B2) |
  | apagar | a confirmação da etapa e a da linha (item 6), canceladas |
  | descrição | a 3002 em até 2 linhas, com o `title` inteiro (item 7), na montagem, na busca e na lista |
  | selo | o selo nunca colado ao nome (item 2): no grupo, "<nome> 1 linha sem custo, fora do total" com o espaço no `innerText`; na linha 3004, o selo visível abaixo da descrição, fora do corte |
  | en | a lista em inglês |
  | membro | o membro com a tela ajusta; a versão sem rascunho mostra a lista sem "Ajustar" |
  | 5000 | o B, sem e com `?insumos=1` (a lista com os 1.922 insumos; ver acima): (a) o tempo até a tela pronta com `?insumos=1`; (b) com a lista aberta, o clique de salvar uma quantidade até a tela atualizada; (c) um ajuste (o primeiro insumo gerado da lista) até a tela atualizada; e, para comparar, (a) e (b) sem a lista (a nota do 1). Se (a) passar de 3 s: **parar** antes do PR e decidir com o auditor (por exemplo, os N primeiros com "mostrar todos"). Passou (~3,7 s com a lista inteira); com o corte do D7, a rodada nova confere também: as linhas na tela antes do clique = min(200, contagem) + os ajustados além delas; (d) o clique em "Mostrar todos os {n} insumos" até as linhas na tela = a contagem do `expect("B")` (só o tempo, fora do critério). O critério continua (a) ≤ 3 s |
  | chamadas | o POST da action de ajuste sem sessão: `unauthorized`; com a versão velha: `conflict` (como o `chamadas.sh` do 7c-2, a URL sem `/pt`) |

  No fim: `down`, `info` com tudo 0 e o cookie apagado; o dev parado pelo PID (conferindo a linha de comando).

- [ ] **Step 7: o push e o PR em rascunho**

  ```bash
  git push -u origin feature/orcamentos-7c3a
  gh pr create --draft --base main --title "[Orçamentos] - 7c-3a: ajustar o preço de um insumo" --body-file "$S/7c3a/pr-body-7c3a.md"
  ```

  O corpo (sem id, sem nome de empresa ou pessoa): o que entra (a busca, a lista, o ajuste, os acertos), sem
  migration, os checks e as contagens, a medida, a prova local fase por fase, e o roteiro da prova em produção. O PR
  vai ao auditor; `gh pr ready` só com o APROVADO e o `validate` verde.

### Depois do merge: a prova em produção (com a caixa)

Depois do merge e do build novo estável, com o OK da caixa (avisando o auditor antes) e na empresa de teste da
produção, no orçamento 0001/26 que sobrou da prova do 7c-2 (a sobra (a), deixada para o 7c-3):

- G1: a lista abre com `?insumos=1`; as linhas e a ordem fazem sentido (os sem preço primeiro, se houver).
- G2: ajustar um insumo de uma das duas composições; o custo novo da linha = o de antes + a quantidade do insumo por
  unidade × (novo − Caixa), ao centavo (a quantidade por unidade sai da lista dividida pela quantidade da linha, se só
  ela usa o insumo); a outra linha não muda; o resumo ao centavo.
- G3: voltar ao preço da Caixa; o resumo volta exatamente aos números de antes do G2.
- G4: a busca "escavacao" com a descrição que começa com a palavra na frente.

Tudo volta ao estado de antes; o roteiro vai em `$S/7c3a/prod/`, como o do 7c-2.

## Autorrevisão

- **Cobertura da ordem do auditor:** a busca (Task 1, D1, um caso no `:db`, a ordem total); a lista (Tasks 2 e 4, D6,
  D7); trocar e voltar (Task 3, D4); o recálculo só das linhas que usam (Task 3, D3 e D5, o caso com a foto de 2003 e
  o `updatedAt`); o "sem custo" que ganha custo (Task 3, o caso de 2004 e 1999); os itens 2, 3, 6 e 7 (Task 5, D9);
  o (1) como nota e medida (D10, Task 6); "Decidido para o 7c-3b" (a seção, com as três respostas).
- **Da spec:** "em ordem de valor" e "os sem preço em destaque" (D6, D7); "o cadastro da tabela nunca muda" (o
  ajuste grava só `budget_input_prices` e os nós; nenhum `sinapi_*` é escrito); §10, ponto 5 (a lista não é guardada).
- **A nota do 7c-2 para o 7c-3:** a composição publicada que não explode com ajuste na versão (D3, a Task 0 mede as
  duas causas, o B1).
- **Nomes e tipos:** `touchedBy`, `inputList`, `InputLine`, `InputRow` (Task 2) são os que as Tasks 3, 4 e 6 usam;
  `priceBookForCodes`, `Repriced`, `inDraft`, `NodeRefused`, `setInputPrice`, `resetInputPrice` (Task 3) idem;
  `BudgetInputs`, `getBudgetInputs`, `setInputPriceAction`, `resetInputPriceAction` (Task 4) idem.
- **As contagens:** `check:orcamentos` 28 → 31 → 32 (o corte do D7); `check:orcamentos:db` 42 → 47; as chaves 4587 → 4604
  → 4605 → 4606.
- **Sem migration:** `budget_input_prices`, `unitCost`, `noCost` e o índice `[versionId, kind, code]` são do 7c-1.
