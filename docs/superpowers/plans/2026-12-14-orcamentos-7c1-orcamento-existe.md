# Orçamentos 7c-1: o orçamento existe (tabelas, cabeçalho, lista e padrão da empresa) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** quem tem a tela Orçamentos cria um orçamento (código "0001/26", título, cliente, a tabela SINAPI pronta, BDI e
Impostos), vê a lista e edita o cabeçalho do rascunho; OWNER/ADMIN define o padrão da empresa; uma tabela SINAPI
usada por um orçamento não pode mais ser apagada. Com a migration de todas as tabelas do orçamento.

**Architecture:**
- **Banco:** quatro modelos novos (`Budget`, `BudgetVersion`, `BudgetNode`, `BudgetInputPrice`) e duas colunas no
  `BudgetSettings` (`bdi`, `tax`), numa migration só, desenhada coluna por coluna para o 7c-2 (montar e calcular) e o
  7c-3 (ajustar, aprovar e versionar) só lerem e gravarem (D2). `BudgetVersion.sinapiTableId` é FK com `RESTRICT`:
  é ela que impede apagar a tabela em uso (D4).
- **Regras puras** em `src/lib/budget/rules.ts` (o código, o zod do cabeçalho e do padrão, os limites), testadas sem
  banco no `check:orcamentos`.
- **Banco da regra** em `src/lib/budget/budgets.ts` (criar com o número pelo `takeYearlyNumber`, editar o cabeçalho
  com a concorrência otimista, o padrão da empresa) e leitura em `src/lib/queries/budgets.ts`, tudo pelo `tenantDb`;
  provado no Postgres local pelo `check:orcamentos:db`.
- **Entrada e telas:** as actions em `src/app/actions/budgets.ts`; as páginas `/app/orcamentos` (lista + padrão),
  `/app/orcamentos/new` e `/app/orcamentos/[id]` (o cabeçalho; a montagem chega no 7c-2).

**Tech Stack:** Next.js 16 (server actions), Prisma 6.19 com `engineType = "client"` e `PrismaPg`, zod 4, next-intl,
react-hook-form, lucide-react. Sem dependência nova.

## Global Constraints

- Spec: [2026-12-08-orcamentos-design.md](../specs/2026-12-08-orcamentos-design.md), §1, §3 (o cabeçalho; a estrutura
  e as versões só no que o banco precisa agora), §6, §7 e §8. Plano anterior:
  [2026-12-11-orcamentos-7b2-envio-fatias.md](2026-12-11-orcamentos-7b2-envio-fatias.md).
- Da spec, literal (§1 e §3):
  - "montar e editar um rascunho: quem tem a tela `orcamentos`; aprovar, subir uma tabela e apagar uma tabela:
    OWNER/ADMIN"
  - "O padrão da empresa: BDI % e Impostos %, definidos por OWNER/ADMIN na tela Orçamentos. Eles vêm preenchidos em
    todo orçamento novo."
  - "O código: '0001/26', sequencial por empresa e ano de Brasília [...] o maior do ano de Brasília + 1 [...] nunca uma
    contagem; sob `pg_advisory_xact_lock(hashtext('budget_code:<org>'))`; `@@unique([organizationId, code])` como
    segunda rede, com nova tentativa no P2002, fora da transação."
  - "O cliente: com o CRM, a oportunidade, de onde vêm a empresa e o contato, ou a empresa e o contato direto; sem o
    CRM, o nome do cliente em texto."
  - "Os elos com o CRM (`opportunityId`, `companyId`, `contactId`) são ids entre módulos, sem FK, pela convenção. [...]
    a leitura mostra 'oportunidade removida' (ou 'empresa removida', 'contato removido'), sem quebrar"
  - "A tabela do orçamento: estado + mês + regime, escolhida entre as tabelas prontas da empresa. É obrigatória, e não
    há regime padrão: cada orçamento escolhe o seu."
  - "BDI % e Impostos %: vêm do padrão da empresa e podem ser editados. Os limites são 0 ≤ BDI ≤ 100% e
    0 ≤ Impostos ≤ 50%, validados no zod e testados no check. Com Impostos em 100%, a conta dividiria por zero."
  - "Edição simultânea: a versão tem um campo `version`, e cada gravação usa `updateMany` condicionado a ele. Quem
    salvou com a versão velha recebe `conflict`, como na compra e no RDO."
  - "apagar uma tabela em uso é recusado" (§7, ponta a ponta).
- Ajustes do auditor na aprovação da divisão (14/12), literal:
  - "A1. [...] o plano traz o desenho COMPLETO, coluna por coluna, do BudgetNode e do BudgetInputPrice, conferido
    contra o §3 [...] Regra: se o 7c-2 ou o 7c-3 precisarem mudar algo, só migration aditiva, avisada antes."
  - "A2. Numeração: reuse o takeYearlyNumber (src/lib/crm/yearly-number.ts [...]) com lockKey `budget_code:<org>`.
    Não copie o padrão manual do purchase-requests (nextYearCode + o lock na mão). Mantenha o @@unique como rede."
  - "A3. [...] a tabela é apagada ANTES dos itens e receitas do mês (quando é a última), na mesma transação, para o
    23503 desfazer tudo; o erro vira um código próprio (table_in_use), com texto em pt e en; caso novo no
    check:orcamentos:db e mutações (sem o Restrict; a ordem trocada) que precisam cair."
  - "A4. [...] ao gravar, o id de oportunidade, empresa ou contato é validado por tenantDb(...).findFirst: id de outra
    empresa é recusado; ao mostrar, o nome também vem por tenantDb, para um id de fora nunca resolver; caso no
    check:isolation; o hasModule("crm") é resolvido no server e vai como prop."
  - "A5. A spec §8 passa a dizer 8 PRs (7c-1, 7c-2, 7c-3), no mesmo commit do plano."
  - "A6. Desde o plano, a migration de produção vai em ARQUIVO .sql com BEGIN/COMMIT e o passo 0 com o resultado
    esperado, para o SQL Editor (a lição do #363)."
- Ajustes do auditor na aprovação da prévia (14/12), literal:
  - "B1. Spec §3 (cabeçalho): hoje ela diz nextYearCode + brasiliaYear2. Troque, no mesmo commit do plano (junto com
    a §8), para takeYearlyNumber com seqYear e seqNumber, mantendo o @@unique([org, code]) e o [org, seqYear,
    seqNumber]."
  - "B2. [...] o `version` fica no BudgetVersion. Na edição do cabeçalho, uma transação só: updateMany no rascunho
    (version + DRAFT), subindo o version; se der 0, conflict; só depois disso grava o título e o cliente no Budget.
    Escreva duas regras e teste-as: o cabeçalho só se edita com um rascunho aberto, e o título e o cliente ficam no
    Budget, valendo para todas as versões (a aprovada passa a mostrar o título novo). Registre isso na spec §3 como
    decisão."
  - "B3. Um rascunho por orçamento: NADA de índice parcial na migration (o Prisma 6 não o modela e acusaria drift). No
    7c-3, isso será garantido por pg_advisory_xact_lock('budget_draft:<budgetId>') mais a conferência. Deixe a nota
    escrita no plano agora, para o 7c-3 não precisar de migration."
  - "B4. Sem o CRM instalado (hasModule resolvido no server), qualquer id de oportunidade, empresa ou contato é
    recusado (invalid_client), e só vale o clientName. Ponha um caso no check."
  - "B5. O JWT do membro: a semente só roda contra localhost:5433, como as anteriores; o token vence em até 2 h; o
    arquivo é apagado no down e nunca é impresso. Escreva no plano o motivo: se o SESSION_SECRET local fosse igual ao
    de produção, o token passaria na assinatura lá. Por isso a validade curta e a remoção são obrigatórias."
  - "B6. As mutações do T2: aceito a 'ordem trocada dentro da transação' como equivalente (o 23503 desfaz tudo).
    Confirme no plano que o removeSinapiTable de hoje roda numa transação só."
  - Nota para o 7d e o 7e, literal: "o Budget → BudgetVersion em Cascade está ok porque não existe exclusão de
    orçamento. O que apontar para BudgetVersion depois (a Proposta e a Obra) tem de ser Restrict ou SetNull, nunca
    Cascade."
- Ajustes do auditor na aprovação do plano (14/12, sobre a14a7565), literal:
  - "C1. createBudget: a tabela é conferida FORA da transação. Se ela for apagada entre a conferência e o
    budgetVersion.create, o create estoura P2003 e hoje isso vira 'unknown'. Trate o isForeignKeyViolation no catch do
    laço como table_not_ready, com um comentário explicando a corrida. Não precisa de caso."
  - "C2. budgetFormOptions: use os ajudantes que já existem, companyOptions [...] e contactOptions [...], em vez de
    findMany em linha. Para a oportunidade, use o opportunityOptions [...] se o formato servir; se não servir, mantenha
    o seu e diga por quê numa linha."
- Exigência do auditor para o membro (14/12), literal: "semente com um usuário MEMBER na Demo e a sessão criada pela
  semente, sem digitar senha; o membro vê a lista, mas não vê o painel de envio nem o apagar; POST /api/sinapi/imports
  com a sessão dele → 403; as actions de continuar e apagar → forbidden."
- Regras do repositório: toda leitura e gravação de negócio pelo `tenantDb` (guia 03); por id, `findFirst` +
  `updateMany`/`deleteMany`, nunca `findUnique`/`update`/`delete`/`upsert`; i18n com as mesmas chaves nos dois
  idiomas; toda página nova chama `guardArea` logo depois do `requireOrgContext`; o guia de cada fonte de verdade
  mexida vai no mesmo commit; antes de cada commit, as validações completas.
- Fora do repositório: o arquivo real do SINAPI, o nome do ERP de referência, ids de empresa, nomes de pessoa,
  telefones e segredos. Dados de teste sintéticos e só no Postgres local.
- Migration: aplicada no LOCAL pelo `npm run db:migrate`; em produção, pelo Eduardo no SQL Editor, com o arquivo
  `.sql` do plano (A6), ANTES do merge; nunca `migrate dev/deploy/reset` contra produção.

---

## A divisão do 7c

Aprovada pelo auditor em 14/12 (a spec §8 passa a 8 PRs, Task 1):
- **7c-1 (este):** o orçamento existe. A migration de TODAS as tabelas do orçamento, a tabela SINAPI em uso protegida,
  criar com o código, o cabeçalho (título, cliente, tabela, BDI e Impostos), a lista, o padrão da empresa e o teste do
  MEMBER no local.
- **7c-2:** montar e calcular. A árvore (grupos até 4 níveis, serviço no 5, teto de 5.000), a busca, os 3 tipos de
  serviço, o motor (explosão da receita em `Decimal`, o "sem custo" recursivo com ciclo), os totais, a edição
  simultânea dos nós e a medida com 5.000 linhas. Sem migration.
- **7c-3:** ajustar, aprovar e versionar. "Insumos do orçamento" e o ajuste de preço, aprovar (OWNER/ADMIN) com as 4
  condições, nova versão, apagar o rascunho e "Atualizar para outro mês". Sem migration.

## Decisões deste plano

Marcadas **DESVIO** quando mudam o que a spec diz.

- **D1. As colunas servem ao 7c-2 e ao 7c-3 (A1).** O desenho abaixo foi conferido contra o §3 (a foto, as contas, o
  item livre, a quantidade com 3 casas, as condições de aprovar). Se o 7c-2 ou o 7c-3 precisarem de mais, só migration
  aditiva, avisada antes ao auditor.

  | Modelo | Coluna | Tipo | Para quê |
  |---|---|---|---|
  | `Budget` | `code`, `seqYear`, `seqNumber` | `String`, `Int`, `Int` | "0001/26" pelo `takeYearlyNumber` (D3) |
  | | `title` | `String` | o título, de todas as versões (D6) |
  | | `opportunityId`, `companyId`, `contactId` | `String?` | os elos com o CRM, sem FK (D5) |
  | | `clientName` | `String?` | o cliente digitado (sem o CRM) |
  | | `createdById` | `String?` | quem criou |
  | `BudgetVersion` | `budgetId` | FK `Budget`, `Cascade` | não há exclusão de orçamento (nota do auditor) |
  | | `number` | `Int` | 1, 2, … por orçamento, `@@unique([budgetId, number])` |
  | | `status` | `DRAFT` \| `APPROVED` | o 7c-3 aprova |
  | | `sinapiTableId` | FK `SinapiTable`, **`Restrict`** | a tabela em uso não se apaga (D4) |
  | | `bdi`, `tax` | `Decimal(5,2)` | %, com os limites do zod (D7) |
  | | `totalCost`, `totalPrice` | `Decimal(16,2)`, 0 | os totais; o 7c-2 calcula |
  | | `version` | `Int`, 0 | a concorrência otimista (D6) |
  | | `approvedById`, `approvedAt` | `String?`, `DateTime?` | o 7c-3 grava |
  | `BudgetNode` | `versionId` | FK `BudgetVersion`, `Cascade` | os nós vão com a versão (o rascunho apagado no 7c-3) |
  | | `parentId` | FK `BudgetNode`, `Cascade` | a árvore; apagar um grupo leva os filhos |
  | | `position` | `Int` | a ordem entre irmãos, a partir de 1 |
  | | `depth` | `Int` | 1–4 no grupo; até 5 no serviço |
  | | `kind` | `GROUP` \| `COMPOSITION` \| `INPUT` \| `FREE` | os três tipos de serviço + o grupo |
  | | `code` | `String?` | o código SINAPI (composição ou insumo) |
  | | `name` | `Text` | a foto da descrição, o nome do grupo ou a descrição digitada |
  | | `unit` | `String?` | a foto da unidade ou a digitada |
  | | `quantity` | `Decimal(14,3)?` | > 0, 3 casas; `null` no grupo |
  | | `unitCost` | `Decimal(14,2)?` | a foto do custo unitário; `null` = sem custo ou não encontrado |
  | | `noCost`, `notFound` | `Boolean` | as marcas que bloqueiam a aprovação |
  | | `unitPrice` | `Decimal(14,2)?` | o PU de venda |
  | | `totalCost`, `totalPrice` | `Decimal(16,2)`, 0 | da linha; no grupo, as somas |
  | `BudgetInputPrice` | `versionId` | FK `BudgetVersion`, `Cascade` | o ajuste vale para a versão |
  | | `code` | `String` | o insumo SINAPI, `@@unique([versionId, code])` |
  | | `price` | `Decimal(14,2)` | o preço do orçamento |
  | | `updatedById` | `String?` | quem ajustou |
  | `BudgetSettings` | `bdi`, `tax` | `Decimal(5,2)`, 0 | o padrão da empresa (D7) |

  **O custo publicado não é guardado na linha.** A tabela de um mês não muda: o mês republicado é recusado (7b-2, D5),
  o par já importado é pulado (D4 do 7b-2) e a tabela em uso não se apaga (D4). O 7c-2 e o 7c-3 releem o publicado da
  `SinapiPrice` da tabela da versão. Isso evita uma coluna que teria de ficar igual à tabela para sempre.
- **D2. Um rascunho por orçamento, sem índice parcial (B3).** O Prisma 6 não modela índice parcial, e um índice
  escrito à mão na migration acusaria drift. No 7c-3, "no máximo um rascunho" será garantido por
  `pg_advisory_xact_lock(hashtext('budget_draft:<budgetId>'))` mais a conferência, sem migration. No 7c-1 só existe a
  versão 1, criada em rascunho junto com o orçamento.
- **D3. O número (A2, B1).** `takeYearlyNumber(tx, "budget_code:<org>", lastInYear)`, dentro da transação que cria o
  orçamento e a versão 1. `lastInYear` é o `seqNumber` mais alto da empresa no ano (`findFirst` por `seqYear`,
  `orderBy seqNumber desc`). O código é `budgetCode(seqNumber, seqYear)` = "0001/26". Duas redes:
  `@@unique([organizationId, seqYear, seqNumber])` (um caminho futuro que esqueça a trava falha, como na proposta) e
  `@@unique([organizationId, code])` (a spec). Num P2002, nova tentativa FORA da transação, até 3 vezes. A spec §3
  passa a dizer isso (Task 1), no lugar do `nextYearCode` + `brasiliaYear2`.
- **D4. A tabela em uso (A3, B6).** `BudgetVersion.sinapiTableId` é FK com `RESTRICT`. O `removeSinapiTable` de hoje
  já roda numa transação só (`db.$transaction`: a trava do mês, o `deleteMany` da tabela, a contagem e os `deleteMany`
  do cadastro e da receita), e a tabela é apagada ANTES do cadastro e da receita. Com a tabela em uso, o
  `deleteMany` da tabela falha com a FK (P2003), a transação desfaz tudo, e a função devolve `"in_use"`; a action
  responde `table_in_use`, com texto em pt e en. Mutações (Task 2): sem a FK no banco local, o caso cai; o cadastro e a
  receita apagados fora da transação, o caso cai; a ordem trocada DENTRO da transação é equivalente (o 23503 desfaz
  tudo de qualquer jeito), aceita pelo auditor (B6).
- **D5. O cliente (A4, B4).** O server resolve `crm = canUseScreen(ctx, "crm")` (o módulo CRM instalado E a tela do
  membro) e passa como prop. Com `crm`, o formulário mostra a oportunidade, a empresa e o contato (`SearchSelect`); a
  oportunidade escolhida preenche a empresa e o contato dela, que a pessoa pode trocar. Na gravação:
  - sem `crm`, qualquer id de oportunidade, empresa ou contato é recusado (`invalid_client`), e só vale o
    `clientName`;
  - com `crm`, cada id é conferido por `tenantDb(org).<modelo>.findFirst`: um id de outra empresa ou inexistente é
    recusado (`invalid_client`), nunca trocado por `null` em silêncio;
  - na edição por alguém sem `crm`, os elos gravados ficam como estão (o formulário não os mostra e a action não os
    toca).
  Na leitura, o nome vem por `tenantDb`; o elo que não resolve aparece como "oportunidade removida", "empresa
  removida" ou "contato removido". Sem `crm`, a tela mostra só o `clientName`. O cliente é opcional: só o título é
  obrigatório.
- **D6. O cabeçalho e o `version` (B2).** O `version` fica no `BudgetVersion`. Editar o cabeçalho é uma transação só:
  1. `updateMany` no rascunho, com `where { id, version, status: DRAFT }` e `data { bdi, tax, version: +1 }`;
  2. se der 0 linhas, a resposta é `conflict` e nada mais é gravado;
  3. só depois, o título e o cliente no `Budget` (`updateMany` por id).
  Duas regras, testadas no `check:orcamentos:db` e registradas na spec §3 como decisão: **o cabeçalho só se edita com
  um rascunho aberto** (sem rascunho, `no_draft`), e **o título e o cliente ficam no `Budget` e valem para todas as
  versões** (a versão aprovada passa a mostrar o título novo). A tabela fica fixa na versão: trocar de mês, estado ou
  regime é o "Atualizar para outro mês" do 7c-3. No 7c-1 não há linhas, então mudar o BDI ou os Impostos não recalcula
  nada; o 7c-2 põe o recálculo dentro desta mesma transação.
- **D7. Os limites e o padrão.** BDI de 0 a 100 e Impostos de 0 a 50, com até 2 casas, no zod (`rules.ts`) e no
  `check:orcamentos`. O padrão da empresa é a mesma linha do `BudgetSettings` que guarda a última escolha do envio:
  `saveBudgetDefaults` usa o mesmo `findFirst` + `updateMany` ou `create`, com nova tentativa no P2002 (nota a do
  7b-2). Sem linha, o padrão é 0 e 0. Só OWNER/ADMIN grava (a tela esconde, a action confere).
- **D8. Quem faz o quê nesta parte.** Quem tem a tela `orcamentos` vê a lista, cria um orçamento e edita o cabeçalho
  do rascunho (spec §1: "montar e editar um rascunho"). O padrão da empresa é OWNER/ADMIN. Criar exige ao menos uma
  tabela SINAPI pronta: sem ela, a lista mostra o caminho para "Tabelas SINAPI" (só para quem tem essa tela).
- **D9. O teste do membro (exigência do auditor, B5).** Só no Postgres local, por uma semente no scratchpad:
  - um usuário MEMBER sintético na "MétodoAI Demo", sem senha utilizável;
  - a sessão dele é um JWT assinado pela própria semente com o `SESSION_SECRET` do `.env` local, válido por **até 2 h**,
    gravado num arquivo do scratchpad, **nunca impresso**, e apagado no `down`;
  - o motivo da validade curta e da remoção: se o `SESSION_SECRET` local fosse igual ao de produção, esse token
    passaria na assinatura lá;
  - a semente recusa qualquer banco que não seja `localhost:5433`.
  Com o cookie desse JWT, numa janela isolada do Chrome de automação e por `curl`: a lista SINAPI sem o painel e sem
  o apagar; `POST /api/sinapi/imports` → 403; `runSinapiSlice` e `deleteSinapiTable` chamadas pelo header
  `Next-Action` → `forbidden`; `saveBudgetDefaults` → `forbidden`; a lista de orçamentos e a criação, sim.
- **D10. A lista.** Os 500 mais novos (`BUDGET_LIST_MAX`), com o código, o título, o cliente, a tabela
  ("SP · 10/2026 · Onerado (sem desoneração)"), a versão mais nova com o estado ("v1 · Rascunho") e o preço total
  (R$ 0,00 até o 7c-2). Passando de 500, a tela diz que mostra só os mais novos.

## Mapa dos arquivos

| Arquivo | Task | O quê |
|---|---|---|
| `prisma/schema.prisma` | 1 | 2 enums, 4 modelos, 2 colunas no `BudgetSettings`, a relação na `SinapiTable` |
| `prisma/migrations/<carimbo>_orcamentos_budgets/migration.sql` | 1 | gerada pelo `npm run db:migrate` |
| `src/lib/tenant-models.ts` | 1 | os 4 modelos no `TENANT_MODELS` |
| `scripts/check-isolation.ts` | 1 | caso 29 (as 4 tabelas e o elo do cliente) e a limpeza |
| `README.md` (§7, §8) | 1 | o módulo; o bloco "Antes do merge" com o passo 0 e os arquivos `.sql` (A6) |
| `docs/guia/03-multi-tenancy.md` | 1, 2 | as tabelas novas, a FK `Restrict` dentro do módulo, o cliente sem FK |
| `docs/superpowers/specs/2026-12-08-orcamentos-design.md` | 1 | §3 (o número, as duas regras do cabeçalho), §8 (8 PRs) |
| `src/lib/sinapi/tables.ts` | 2 | `removeSinapiTable` devolve `"in_use"` |
| `src/app/actions/sinapi.ts` | 2 | o erro `table_in_use` |
| `src/components/sinapi/delete-table-button.tsx` | 2 | a mensagem do erro novo |
| `src/lib/budget/rules.ts` | 3 | `budgetCode`, `BUDGET_MAX_*`, o zod do cabeçalho e do padrão |
| `scripts/check-orcamentos.ts` | 3 | os casos das regras |
| `src/lib/budget/budgets.ts` | 4 | criar, editar o cabeçalho, o padrão da empresa |
| `src/lib/queries/budgets.ts` | 4 | a lista, o detalhe, as opções do formulário |
| `scripts/check-orcamentos-db.ts` | 2, 4 | os casos de banco e a limpeza dos orçamentos |
| `src/app/actions/budgets.ts` | 5 | as actions |
| `src/app/[locale]/app/orcamentos/page.tsx` | 5 | a lista e o padrão |
| `src/app/[locale]/app/orcamentos/new/page.tsx` | 5 | o novo orçamento |
| `src/app/[locale]/app/orcamentos/[id]/page.tsx` | 5 | o cabeçalho |
| `src/components/orcamentos/budget-form.tsx` | 5 | o formulário do cabeçalho (criar e editar) |
| `src/components/orcamentos/budget-defaults-form.tsx` | 5 | o padrão da empresa |
| `src/messages/pt.json`, `src/messages/en.json` | 2, 5 | as chaves novas |
| `CLAUDE.md`, `docs/guia/04-modulos-e-permissoes.md`, `src/config/modules.ts` | 5 | a contagem do i18n, quem faz o quê, o texto do módulo |
| `$S/7c1/seed-7c1.js`, `$S/7c1/7c1_tela.py` (fora do repositório) | 6 | a semente e a prova na tela |

---

### Antes das tasks: a branch e o commit do plano

Depois do APROVADO do auditor, com a pasta na `main` atualizada:

```bash
git switch main && git pull --ff-only && git switch -c feature/orcamentos-7c1
```

O plano vai para `docs/superpowers/plans/2026-12-14-orcamentos-7c1-orcamento-existe.md`, e a spec muda no mesmo commit
(A5, B1, B2):

- §3, "Cabeçalho": o item **O código** inteiro passa a ser:

  ```markdown
  - **O código:** "0001/26", sequencial por empresa e ano de Brasília, pelo ajudante comum das numerações anuais
    (`takeYearlyNumber`, `src/lib/crm/yearly-number.ts`, o mesmo da oportunidade e da proposta):
    - o maior `seqNumber` do ano de Brasília (`seqYear`) + 1, nunca uma contagem;
    - sob `pg_advisory_xact_lock(hashtext('budget_code:<org>'))`, na transação que cria o orçamento;
    - `@@unique([organizationId, seqYear, seqNumber])` e `@@unique([organizationId, code])` como segunda rede, com nova
      tentativa no P2002, fora da transação.
  ```

- §3, "Cabeçalho": um item novo, depois de **BDI % e Impostos %**:

  ```markdown
  - **O cabeçalho e as versões** (decisão de 14/12, plano do 7c-1): o título e o cliente ficam no orçamento e valem
    para todas as versões (a versão aprovada passa a mostrar o título novo); o BDI, os Impostos e a tabela são da
    versão. O cabeçalho só se edita com um rascunho aberto, numa transação: primeiro o rascunho, condicionado ao
    `version` (`conflict` se outra pessoa gravou antes), e só depois o título e o cliente.
  ```

- §8: o título vira "## 8. Entrega em 8 PRs", e o item do 7c passa a ser:

  ```markdown
  - **7c — o orçamento** (§3), em três PRs, por sugestão da Dev e com o OK do auditor (14/12):
    - **7c-1:** a migration de todas as tabelas do orçamento, a tabela SINAPI em uso protegida (`Restrict`), criar
      com o código, o cabeçalho (título, cliente, tabela, BDI e Impostos), a lista e o padrão da empresa. Com
      migration.
    - **7c-2:** montar e calcular: a árvore, a busca, os três tipos de serviço, o motor, os totais e a medida com
      5.000 linhas. Sem migration.
    - **7c-3:** ajustar o insumo, aprovar, as versões e "Atualizar para outro mês". Sem migration.
  ```

- `README.md`, o item "Orçamentos (em prévia)" do §7: "(entrega em 6 PRs, §8)" → "(entrega em 8 PRs, §8)". Antes do
  commit, `grep -rn "6 PRs" README.md docs/` não pode achar outra menção ao Orçamentos.

```bash
git add docs/superpowers/plans/2026-12-14-orcamentos-7c1-orcamento-existe.md \
  docs/superpowers/specs/2026-12-08-orcamentos-design.md README.md
git commit -F - <<'EOF'
[Orçamentos] - Adiciona o plano do 7c-1 (o orçamento existe)

O que muda:
- O plano do 7c-1: a migration de todas as tabelas do orçamento, a tabela SINAPI
  em uso protegida, criar com o código, o cabeçalho, a lista e o padrão da empresa.
- A spec §3: o código pelo takeYearlyNumber e a decisão do cabeçalho (título e
  cliente no orçamento; BDI, Impostos e tabela na versão; só com rascunho aberto).
- A spec §8 e o README: a entrega passa a 8 PRs (7c-1, 7c-2 e 7c-3).

Só documentação; nenhum código muda.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

As validações completas rodam antes deste commit também.

### Task 1: as tabelas do orçamento, o isolamento e o SQL de produção

**Files:**
- Modify: `prisma/schema.prisma` (enums e modelos novos depois do `BudgetSettings`; 2 colunas nele; 1 relação na
  `SinapiTable`)
- Create: `prisma/migrations/<carimbo>_orcamentos_budgets/migration.sql` (gerada)
- Modify: `src/lib/tenant-models.ts`
- Modify: `scripts/check-isolation.ts` (caso 29 e a limpeza)
- Modify: `README.md` (§7, tabela dos módulos e o item "Orçamentos"; §8, o bloco "Antes do merge")
- Modify: `docs/guia/03-multi-tenancy.md`
- Create (fora do repositório): `$S/7c1/producao/0-passo0.sql`, `1-migration.sql`, `2-conferencia.sql`

**Interfaces:**
- Produces: os modelos `Budget`, `BudgetVersion`, `BudgetNode`, `BudgetInputPrice` e os enums `BudgetVersionStatus`
  (`DRAFT`, `APPROVED`) e `BudgetNodeKind` (`GROUP`, `COMPOSITION`, `INPUT`, `FREE`) no `@prisma/client`; as colunas
  `BudgetSettings.bdi` e `BudgetSettings.tax`; `SinapiTable.versions`.

- [ ] **Step 1: o caso 29 do isolamento, vermelho**

Em `scripts/check-isolation.ts`, depois do caso 28 (logo antes do `console.log("\n✅ Tenant isolation: all checks
passed.")`):

```ts
    // 29) The budgets (Orçamentos 7c) are tenant-scoped: the budget, its versions, its lines and its adjusted prices,
    // and the same code may exist in two companies. A budget's CRM link is resolved only inside the company, as
    // createBudget and the budget page do (plan 7c-1, D5): org A's company and contact looked up with org B's filter
    // are not found.
    const budgetA = await prisma.budget.create({
      data: { organizationId: orgA.id, code: "0001/26", seqYear: 2026, seqNumber: 1, title: "Casa térrea" },
    });
    await prisma.budget.create({
      data: { organizationId: orgB.id, code: "0001/26", seqYear: 2026, seqNumber: 1, title: "Galpão" },
    });
    const budgetVersionA = await prisma.budgetVersion.create({
      data: {
        organizationId: orgA.id,
        budgetId: budgetA.id,
        number: 1,
        sinapiTableId: sinapiTableA.id,
        bdi: "25.00",
        tax: "8.65",
      },
    });
    const budgetGroupA = await prisma.budgetNode.create({
      data: { organizationId: orgA.id, versionId: budgetVersionA.id, position: 1, depth: 1, kind: "GROUP", name: "Fundação" },
    });
    await prisma.budgetNode.create({
      data: {
        organizationId: orgA.id,
        versionId: budgetVersionA.id,
        parentId: budgetGroupA.id,
        position: 1,
        depth: 2,
        kind: "FREE",
        name: "Projeto estrutural",
        unit: "un",
        quantity: "1.000",
        unitCost: "1500.00",
      },
    });
    await prisma.budgetInputPrice.create({
      data: { organizationId: orgA.id, versionId: budgetVersionA.id, code: "00001", price: "12.00" },
    });
    const [budgetsB, budgetVersionsB, budgetNodesB, budgetInputPricesB] = await Promise.all([
      prisma.budget.findMany({ where: { organizationId: orgB.id } }),
      prisma.budgetVersion.count({ where: { organizationId: orgB.id } }),
      prisma.budgetNode.count({ where: { organizationId: orgB.id } }),
      prisma.budgetInputPrice.count({ where: { organizationId: orgB.id } }),
    ]);
    assert(
      budgetsB.length === 1 &&
        budgetsB[0].title === "Galpão" &&
        budgetVersionsB === 0 &&
        budgetNodesB === 0 &&
        budgetInputPricesB === 0,
      "budgets, versions, lines and adjusted prices scoped to org B exclude org A's",
    );
    const wrongBudgetVersion = await prisma.budgetVersion.updateMany({
      where: { id: budgetVersionA.id, organizationId: orgB.id },
      data: { version: { increment: 1 } },
    });
    assert(wrongBudgetVersion.count === 0, "editing org A's budget version with org B filter affects 0 rows");
    const [companyAForB, contactAForB] = await Promise.all([
      prisma.company.findFirst({ where: { id: companyA.id, organizationId: orgB.id }, select: { id: true } }),
      prisma.contact.findFirst({ where: { id: contactA.id, organizationId: orgB.id }, select: { id: true } }),
    ]);
    assert(
      companyAForB === null && contactAForB === null,
      "a budget's CRM link to org A's company or contact does not resolve for org B",
    );
```

Na limpeza (`finally`), ANTES das linhas do SINAPI (a FK `RESTRICT` da versão para a tabela barraria a tabela):

```ts
    // Budgets (case 29) before the SINAPI tables: budget_versions.sinapiTableId → sinapi_tables is RESTRICT. The lines
    // and the adjusted prices go with their version, and the versions with their budget (onDelete: Cascade).
    await prisma.budget.deleteMany({ where: { organizationId: { in: created.orgs } } });
```

Run: `npm run check:isolation`
Esperado: FAIL em tempo de execução (o `tsx` não confere tipos): `TypeError: Cannot read properties of undefined
(reading 'create')` no `prisma.budget.create`, porque o client ainda não tem o modelo. O `npm run typecheck` acusa o
mesmo como "Property 'budget' does not exist on type 'PrismaClient'".

- [ ] **Step 2: o schema**

Em `prisma/schema.prisma`:

1. No `model SinapiTable`, depois de `prices SinapiPrice[]`:

   ```prisma
     /// The budget versions priced from this table: RESTRICT, so a table in use cannot be deleted (Orçamentos 7c-1).
     versions BudgetVersion[]
   ```

2. No `model BudgetSettings`, depois de `lastRegimes`:

   ```prisma
     /// The company's default BDI and taxes, percent (spec 2026-12-08 §1): OWNER/ADMIN set them, every new budget starts
     /// with them. 0–100 and 0–50, two decimals (src/lib/budget/rules.ts).
     bdi            Decimal        @default(0) @db.Decimal(5, 2)
     tax            Decimal        @default(0) @db.Decimal(5, 2)
   ```

3. Depois do `model BudgetSettings`:

   ```prisma
   enum BudgetVersionStatus {
     DRAFT
     APPROVED
   }

   enum BudgetNodeKind {
     GROUP
     COMPOSITION
     INPUT
     FREE
   }

   /// A budget (Orçamentos 7c, spec 2026-12-08 §3). The title and the client belong to the budget and hold for every
   /// version (plan 7c-1, D6). The CRM links are ids across modules, without FK (guia 03), read tolerant to the orphan.
   model Budget {
     id             String   @id @default(cuid())
     organizationId String
     /// "0001/26": the number in the Brasília year (takeYearlyNumber, lock budget_code:<org>).
     code           String
     seqYear        Int
     seqNumber      Int
     title          String
     opportunityId  String?
     companyId      String?
     contactId      String?
     /// The client typed by hand: the only client without the CRM.
     clientName     String?
     createdById    String?
     createdAt      DateTime @default(now())
     updatedAt      DateTime @updatedAt

     versions BudgetVersion[]

     @@unique([organizationId, code])
     // Backs the lock of takeYearlyNumber: a path that forgets it fails instead of repeating a number.
     @@unique([organizationId, seqYear, seqNumber])
     @@index([organizationId, createdAt])
     @@map("budgets")
   }

   /// A version of a budget: the SINAPI table it prices from, BDI and taxes, the totals. At most one open draft per
   /// budget (7c-3: the lock budget_draft:<budgetId> + a check, no partial index); an approved version never changes.
   model BudgetVersion {
     id             String              @id @default(cuid())
     organizationId String
     budgetId       String
     budget         Budget              @relation(fields: [budgetId], references: [id], onDelete: Cascade)
     number         Int
     status         BudgetVersionStatus @default(DRAFT)
     /// RESTRICT: a table in use by a budget cannot be deleted (plan 7c-1, D4).
     sinapiTableId  String
     sinapiTable    SinapiTable         @relation(fields: [sinapiTableId], references: [id], onDelete: Restrict)
     /// Percent: BDI 0–100, taxes 0–50, two decimals (src/lib/budget/rules.ts).
     bdi            Decimal             @db.Decimal(5, 2)
     tax            Decimal             @db.Decimal(5, 2)
     totalCost      Decimal             @default(0) @db.Decimal(16, 2)
     totalPrice     Decimal             @default(0) @db.Decimal(16, 2)
     /// Optimistic concurrency: every write of the draft is an updateMany on (id, version) that raises it.
     version        Int                 @default(0)
     approvedById   String?
     approvedAt     DateTime?
     createdById    String?
     createdAt      DateTime            @default(now())
     updatedAt      DateTime            @updatedAt

     nodes       BudgetNode[]
     inputPrices BudgetInputPrice[]

     @@unique([budgetId, number])
     @@index([organizationId, budgetId])
     @@index([organizationId, sinapiTableId])
     @@map("budget_versions")
   }

   /// A line of a version: a group (levels 1–4) or a service (up to level 5): a SINAPI composition or input, or a free
   /// item. Read and written by 7c-2 (build and compute) and 7c-3 (adjust, version). The published cost is not kept: the
   /// version's table never changes, so it is read again from SinapiPrice (plan 7c-1, D1).
   model BudgetNode {
     id             String         @id @default(cuid())
     organizationId String
     versionId      String
     budgetVersion  BudgetVersion  @relation(fields: [versionId], references: [id], onDelete: Cascade)
     parentId       String?
     parent         BudgetNode?    @relation("BudgetNodeTree", fields: [parentId], references: [id], onDelete: Cascade)
     children       BudgetNode[]   @relation("BudgetNodeTree")
     /// The order among siblings, from 1.
     position       Int
     /// 1–4 for a group, up to 5 for a service.
     depth          Int
     kind           BudgetNodeKind
     /// The SINAPI code (COMPOSITION, INPUT); null for GROUP and FREE.
     code           String?
     /// The snapshot of the SINAPI description, the group's name or the free item's description.
     name           String         @db.Text
     unit           String?
     /// Above 0, three decimals; null for a GROUP.
     quantity       Decimal?       @db.Decimal(14, 3)
     /// The unit cost "photo" (spec §3); null while unknown ("sem custo" or "não encontrado").
     unitCost       Decimal?       @db.Decimal(14, 2)
     noCost         Boolean        @default(false)
     notFound       Boolean        @default(false)
     /// The sale unit price: round(unitCost × (1 + BDI) ÷ (1 − taxes), 2).
     unitPrice      Decimal?       @db.Decimal(14, 2)
     totalCost      Decimal        @default(0) @db.Decimal(16, 2)
     totalPrice     Decimal        @default(0) @db.Decimal(16, 2)
     createdAt      DateTime       @default(now())
     updatedAt      DateTime       @updatedAt

     @@index([organizationId, versionId, parentId, position])
     @@index([versionId, kind, code])
     @@map("budget_nodes")
   }

   /// An input's price adjusted in a version (7c-3): it replaces the Caixa's price in that version only; the SINAPI table
   /// never changes.
   model BudgetInputPrice {
     id             String        @id @default(cuid())
     organizationId String
     versionId      String
     budgetVersion  BudgetVersion @relation(fields: [versionId], references: [id], onDelete: Cascade)
     /// The SINAPI input code.
     code           String
     price          Decimal       @db.Decimal(14, 2)
     updatedById    String?
     updatedAt      DateTime      @updatedAt

     @@unique([versionId, code])
     @@index([organizationId, versionId])
     @@map("budget_input_prices")
   }
   ```

Run: `npx --no-install prisma format` e depois `npx --no-install prisma validate`
Esperado: "The schema at prisma/schema.prisma is valid".

- [ ] **Step 3: a migration no banco local**

Run: `npm run db:migrate -- --name orcamentos_budgets`
Esperado: "Your database is now in sync with your schema" e a pasta `prisma/migrations/<carimbo>_orcamentos_budgets/`.
**Se acusar drift e pedir reset: PARAR e avisar o auditor. Nunca resetar o banco local.**

Conferir o SQL gerado (só cria; não mexe em dado existente):

```bash
M=$(ls -d prisma/migrations/*_orcamentos_budgets)/migration.sql
grep -c '^CREATE TYPE' "$M"            # 2: BudgetVersionStatus, BudgetNodeKind
grep -c '^CREATE TABLE' "$M"           # 4: budgets, budget_versions, budget_nodes, budget_input_prices
grep -c '^CREATE UNIQUE INDEX' "$M"    # 4: budgets (code), budgets (seq), budget_versions (budgetId, number),
                                       #    budget_input_prices (versionId, code)
grep -c '^CREATE INDEX' "$M"           # 6: budgets (createdAt), budget_versions ×2, budget_nodes ×2,
                                       #    budget_input_prices (organizationId, versionId)
grep -c 'FOREIGN KEY' "$M"             # 5
grep -n 'ON DELETE RESTRICT' "$M"      # só a de budget_versions."sinapiTableId"
grep -n 'ALTER TABLE "budget_settings" ADD COLUMN' "$M"   # bdi e tax, DECIMAL(5,2) NOT NULL DEFAULT 0
grep -n -i 'DROP\|DELETE FROM\|UPDATE ' "$M"             # nada
```

Qualquer número diferente: parar e mostrar o arquivo ao auditor antes de seguir.

- [ ] **Step 4: os modelos no isolamento**

Em `src/lib/tenant-models.ts`, depois de `"BudgetSettings",`:

```ts
  // Orçamentos 7c: the budget, its versions, lines and adjusted input prices (spec 2026-12-08 §6).
  "Budget",
  "BudgetVersion",
  "BudgetNode",
  "BudgetInputPrice",
```

Run: `npm run check:isolation`
Esperado: PASS, com "✅ Tenant isolation: all checks passed." (o caso 29 passa e a limpeza não tropeça no RESTRICT).

- [ ] **Step 5: os arquivos de produção (A6), fora do repositório**

Para o Eduardo colar no SQL Editor do Supabase, um arquivo por editor vazio:

`$S/7c1/producao/0-passo0.sql`:

```sql
-- PASSO 0 (Orçamentos 7c-1). Num editor VAZIO do SQL Editor, sozinho. Confere o projeto e que nada disto existe ainda.
-- Resultado esperado, numa linha: obras, opportunities, proposals, sinapi_tables | 0 | 0 | 0
-- Qualquer outro resultado: PARAR e avisar.
SELECT
  (SELECT string_agg(table_name, ', ' ORDER BY table_name) FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('proposals', 'opportunities', 'obras', 'sinapi_tables'))
    AS devem_existir,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
    ('budgets', 'budget_versions', 'budget_nodes', 'budget_input_prices')) AS tabelas_novas,
  (SELECT count(*) FROM pg_type WHERE typname IN ('BudgetVersionStatus', 'BudgetNodeKind')) AS enums_novos,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'budget_settings'
    AND column_name IN ('bdi', 'tax')) AS colunas_novas;
```

`$S/7c1/producao/1-migration.sql` é `BEGIN;`, o `migration.sql` gerado no Step 3 sem mudança nenhuma, e `COMMIT;`:

```bash
P="$S/7c1/producao"; mkdir -p "$P"
M=$(ls -d prisma/migrations/*_orcamentos_budgets)/migration.sql
{ echo "-- Orçamentos 7c-1. Num editor VAZIO, o arquivo inteiro. Só CRIA: 2 enums, 4 tabelas, 10 índices, 5 FKs e 2"
  echo "-- colunas no budget_settings (bdi e tax, com 0). Não apaga nem muda dado existente."
  echo "BEGIN;"; cat "$M"; echo; echo "COMMIT;"; } > "$P/1-migration.sql"
diff <(sed '1,3d;$d' "$P/1-migration.sql" | sed '$d') "$M" && echo "igual ao do repositório"
```

`$S/7c1/producao/2-conferencia.sql`: a mesma consulta do passo 0, com o resultado esperado
`obras, opportunities, proposals, sinapi_tables | 4 | 2 | 2`.

O `diff` acima tem de imprimir "igual ao do repositório". No PR, o bloco do README (Step 6) diz o mesmo, e na hora do
merge os três arquivos vão ao Eduardo pelo caminho completo do scratchpad (nunca colados no chat).

- [ ] **Step 6: README e guia 03**

`README.md`:
- §7, a linha `orcamentos` da tabela dos módulos: no fim de "Tabelas SINAPI por mês, estado e regime;", acrescentar
  "o orçamento (código, cliente, tabela, BDI e Impostos) e o padrão da empresa;" antes de "a proposta e o previsto...".
- §7, o item "Orçamentos (em prévia)": acrescentar a frase "No 7c-1, as tabelas do orçamento (`budgets`,
  `budget_versions`, `budget_nodes` e `budget_input_prices`, guia 03), a criação com o código, o cabeçalho, a lista e o
  padrão da empresa; a tabela SINAPI usada por um orçamento não se apaga."
- §8, um bloco novo antes de "### E-mail: caixa de entrada por IMAP":

  ```markdown
  **Antes do merge da branch `feature/orcamentos-7c1` (módulo Orçamentos, PR 7c-1: o orçamento existe):**
  - Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql` (confere o projeto e que nada disto existe
    ainda). Tem de dar `obras, opportunities, proposals, sinapi_tables | 0 | 0 | 0`. Outra coisa: parar.
  - O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
    `prisma/migrations/<carimbo>_orcamentos_budgets/migration.sql` inteiro e `COMMIT;`. Ela só **cria**: os enums
    `BudgetVersionStatus` e `BudgetNodeKind`, as tabelas `budgets`, `budget_versions`, `budget_nodes` e
    `budget_input_prices`, 10 índices, 5 FKs (a de `budget_versions` para `sinapi_tables` é `RESTRICT`) e as colunas
    `bdi` e `tax` do `budget_settings`, com 0. Não mexe em dado existente.
  - Conferir com o `2-conferencia.sql`: `obras, opportunities, proposals, sinapi_tables | 4 | 2 | 2`. Depois, o label
    `migration-aplicada` no PR.
  - **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
  - **Sem ela, quebra:** a tela "Orçamentos" lê `budgets`, e a exclusão de tabela SINAPI passa a depender da FK.
  ```

  (com o carimbo real no lugar de `<carimbo>`).

`docs/guia/03-multi-tenancy.md`, no item das Tabelas SINAPI (o que lista `sinapi_*` e `budget_settings`), um item
novo logo depois:

```markdown
- **O orçamento (Orçamentos 7c):** `budgets`, `budget_versions`, `budget_nodes` e `budget_input_prices`, todas com
  `organizationId` no `TENANT_MODELS`. Dentro do módulo, as FKs seguem a regra de sempre (versão → orçamento, linha e
  preço ajustado → versão, linha → linha mãe, em `Cascade`), e `budget_versions.sinapiTableId` → `sinapi_tables` é
  `RESTRICT`: é ela que impede apagar a tabela em uso. Os elos com o CRM (`opportunityId`, `companyId`, `contactId`) não
  têm FK, pela convenção: a gravação confere cada id por `tenantDb(org).<modelo>.findFirst` e recusa o de fora, e a
  leitura também busca o nome por `tenantDb`, mostrando "removida" quando o elo não resolve (caso 29 do
  `check:isolation`). O que apontar para `budget_versions` depois (a proposta, a obra) será `Restrict` ou `SetNull`,
  nunca `Cascade`.
```

- [ ] **Step 7: validar e commitar**

Run (com `</dev/null`): `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel &&
npm run check:orcamentos && npm run check:orcamentos:db`
Esperado: tudo verde. O `check:orcamentos:db` ainda não sabe dos orçamentos: ele passa porque não cria nenhum.

```bash
git add prisma/schema.prisma prisma/migrations/*_orcamentos_budgets src/lib/tenant-models.ts \
  scripts/check-isolation.ts README.md docs/guia/03-multi-tenancy.md
git commit -F - <<'EOF'
[Orçamentos] - Cria as tabelas do orçamento, com a tabela SINAPI em uso protegida

O que muda:
- Migration: budgets, budget_versions, budget_nodes e budget_input_prices, os enums
  das versões e dos nós, e o padrão de BDI e Impostos no budget_settings.
- budget_versions.sinapiTableId com RESTRICT: a tabela usada não se apaga.
- Os quatro modelos no TENANT_MODELS e o caso 29 do check:isolation, com o elo do
  cliente que não resolve fora da empresa.
- README §7 e §8 (o passo 0 e os arquivos .sql de produção) e guia 03.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

### Task 2: a tabela SINAPI em uso não se apaga

**Files:**
- Modify: `src/lib/whatsapp-cloud/prisma-errors.ts` (o `isForeignKeyViolation`)
- Modify: `src/lib/sinapi/tables.ts` (`removeSinapiTable` devolve `"in_use"`)
- Modify: `src/app/actions/sinapi.ts` (o erro `table_in_use`)
- Modify: `src/messages/pt.json`, `src/messages/en.json` (`sinapi.delete.error.table_in_use`)
- Modify: `scripts/check-orcamentos-db.ts` (caso 18 e a limpeza)
- Modify: `docs/guia/03-multi-tenancy.md` (uma frase no item das Tabelas SINAPI)
- Create (fora do repositório): `$S/7c1/mutar-t2.py`

**Interfaces:**
- Consumes: a FK `RESTRICT` de `budget_versions.sinapiTableId` (Task 1).
- Produces: `removeSinapiTable(organizationId, tableId): Promise<"deleted" | "not_found" | "in_use">`;
  `SinapiDeleteResult` com o erro `"table_in_use"`; `isForeignKeyViolation(e: unknown): boolean`.

- [ ] **Step 1: o caso 18, vermelho**

Em `scripts/check-orcamentos-db.ts`, depois do último `check(...)` (o do painel de envio):

```ts
check("a table in use by a budget is not deleted (in_use), and the table, its prices, the catalog and the recipe stay", async () => {
  const JUL = new Date("2026-07-01T00:00:00Z");
  const { id } = await upload(ctx.orgA, ["SP"], ["ONERADO"], { month: "07/2026" });
  assert.deepEqual((await runAll(ctx.orgA, id)).last, { status: "ready", skipped: [] });
  const table = await tableOf(ctx.orgA, JUL, "SP", "ONERADO");
  assert.ok(table?.ready);
  const budget = await prisma.budget.create({
    data: { organizationId: ctx.orgA, code: "9001/26", seqYear: 2026, seqNumber: 9001, title: "Em uso" },
  });
  await prisma.budgetVersion.create({
    data: { organizationId: ctx.orgA, budgetId: budget.id, number: 1, sinapiTableId: table.id, bdi: "0", tax: "0" },
  });
  const rows = async () => ({
    ...(await monthRows(ctx.orgA, JUL)),
    prices: await prisma.sinapiPrice.count({ where: { organizationId: ctx.orgA, tableId: table.id } }),
  });
  const before = await rows();
  assert.ok(before.tables === 1 && before.items > 0 && before.lines > 0 && before.prices > 0);
  assert.equal(await removeSinapiTable(ctx.orgA, table.id), "in_use");
  assert.deepEqual(await rows(), before, "the refused delete changed nothing (the transaction undid it all)");
  await prisma.budget.deleteMany({ where: { id: budget.id } });
  assert.equal(await removeSinapiTable(ctx.orgA, table.id), "deleted", "with the budget gone, the table goes");
  assert.deepEqual(await rows(), { tables: 0, items: 0, lines: 0, prices: 0 });
});
```

Na limpeza (`finally`), antes de `await prisma.sinapiPrice.deleteMany({ where });`:

```ts
      // Budgets first: budget_versions.sinapiTableId → sinapi_tables is RESTRICT (their versions go in cascade).
      await prisma.budget.deleteMany({ where });
```

Run: `npm run check:orcamentos:db`
Esperado: FAIL no caso novo: `Expected values to be strictly equal: 'in_use'` contra uma exceção do Prisma (a FK recusou
o `deleteMany`). A mensagem mostra o código do erro: tem de ser **P2003**. Se for outro (o adapter pode devolver
P2010 com `23503`, como o P2002 do 7b-2), anotar e avisar o auditor antes do Step 2, que então confere esse código.

- [ ] **Step 2: o erro da FK**

Em `src/lib/whatsapp-cloud/prisma-errors.ts`, depois do `isUniqueViolation`:

```ts
/** Violação de chave estrangeira (P2003): uma linha ainda aponta para a que se quis apagar (`onDelete: Restrict`). */
export function isForeignKeyViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003";
}
```

- [ ] **Step 3: `removeSinapiTable` devolve `"in_use"`**

Em `src/lib/sinapi/tables.ts`, o import passa a ser
`import { isForeignKeyViolation, isUniqueViolation } from "@/lib/whatsapp-cloud/prisma-errors";`, e a função fica:

```ts
/**
 * Deletes a ready table (its prices go in cascade). Only when no table of the month is left, ready or not, the
 * month's catalog and recipe go too (spec §2; note b: never by the `importId` here, because the catalog of the month
 * was written by its first import and serves every table of the month). Under the month lock, the same one the
 * import's slices take, in ONE transaction, the table before the catalog and the recipe: a table a budget version
 * prices from is refused by the RESTRICT foreign key (Orçamentos 7c-1, D4), and the transaction undoes everything.
 */
export async function removeSinapiTable(
  organizationId: string,
  tableId: string,
): Promise<"deleted" | "not_found" | "in_use"> {
  const db = tenantDb(organizationId);
  const table = await db.sinapiTable.findFirst({ where: { id: tableId, ready: true }, select: { month: true } });
  if (!table) return "not_found";
  try {
    return await db.$transaction(async (tx) => {
      await lockSinapiMonth(tx, organizationId, monthKey(table.month));
      const gone = await tx.sinapiTable.deleteMany({ where: { id: tableId, ready: true } });
      if (gone.count !== 1) return "not_found" as const;
      if ((await tx.sinapiTable.count({ where: { month: table.month } })) === 0) {
        await tx.sinapiItem.deleteMany({ where: { month: table.month } });
        await tx.sinapiRecipeLine.deleteMany({ where: { month: table.month } });
      }
      return "deleted" as const;
    }, DELETE_TX);
  } catch (error) {
    if (isForeignKeyViolation(error)) return "in_use";
    throw error;
  }
}
```

Run: `npm run check:orcamentos:db`
Esperado: PASS, 18 casos.

- [ ] **Step 4: a action e o texto**

Em `src/app/actions/sinapi.ts`:

```ts
export type SinapiDeleteResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "forbidden" | "not_found" | "table_in_use" | "unknown" };
```

e, em `deleteSinapiTable`, depois de `if (r === "not_found") return { ok: false, error: "not_found" };`:

```ts
    if (r === "in_use") return { ok: false, error: "table_in_use" };
```

O comentário da função ganha: "A table a budget prices from is refused (`table_in_use`, Orçamentos 7c-1)."

As mensagens, inseridas como texto depois de `sinapi.delete.error.not_found` (a ordem das chaves e o resto do arquivo
não mudam):
- `pt.json`: `"table_in_use": "Esta tabela é usada por um orçamento e não pode ser apagada."`
- `en.json`: `"table_in_use": "This table is used by a budget and cannot be deleted."`

O `DeleteTableButton` já mostra `t(\`error.${r.error}\`)`: não muda.

`docs/guia/03-multi-tenancy.md`, no item das Tabelas SINAPI, no fim da frase sobre apagar a tabela: "A tabela usada por
um orçamento não se apaga: a FK `RESTRICT` de `budget_versions` recusa, a transação desfaz tudo e a action responde
`table_in_use`."

Run: `npm run typecheck` e a contagem das chaves (não há script de paridade no repositório):

```bash
node -e 'const f=(o,p="")=>Object.entries(o).flatMap(([k,v])=>v&&typeof v==="object"?f(v,p+k+"."):[p+k]);
const a=f(require("./src/messages/pt.json")),b=f(require("./src/messages/en.json")),A=new Set(a),B=new Set(b);
console.log(a.length,b.length,a.filter(k=>!B.has(k)).length,b.filter(k=>!A.has(k)).length)'
```

Esperado: typecheck limpo; `4471 4471 0 0` (sobe 1 chave nos dois idiomas).

- [ ] **Step 5: as mutações**

`$S/7c1/mutar-t2.py` aplica cada mutação, roda `npm run check:orcamentos:db` e restaura o arquivo (ou o banco),
conferindo o md5 no fim:

```python
# Mutações da Task 2 do 7c-1. Rodar da raiz do repositório: PYTHONIOENCODING=utf-8 python $S/7c1/mutar-t2.py
import hashlib, subprocess, sys
F = "src/lib/sinapi/tables.ts"
orig = open(F, "rb").read()
md5 = hashlib.md5(orig).hexdigest()
TX_DELETE = """      if ((await tx.sinapiTable.count({ where: { month: table.month } })) === 0) {
        await tx.sinapiItem.deleteMany({ where: { month: table.month } });
        await tx.sinapiRecipeLine.deleteMany({ where: { month: table.month } });
      }
"""
MUTS = {
    # M1 sem o catch: a exceção da FK sobe em vez de "in_use".
    "M1-sem-catch": ("    if (isForeignKeyViolation(error)) return \"in_use\";\n", ""),
    # M2 o cadastro e a receita FORA da transação, antes dela: somem mesmo com a tabela recusada.
    "M2-fora-da-transacao": (
        "  try {\n    return await db.$transaction(",
        "  if ((await db.sinapiTable.count({ where: { month: table.month } })) === 1) {\n"
        "    await db.sinapiItem.deleteMany({ where: { month: table.month } });\n"
        "    await db.sinapiRecipeLine.deleteMany({ where: { month: table.month } });\n"
        "  }\n  try {\n    return await db.$transaction(",
    ),
    # M3 a ordem trocada DENTRO da transação: equivalente (o 23503 desfaz tudo), aceita pelo auditor (B6).
    "M3-ordem-trocada": (
        "      const gone = await tx.sinapiTable.deleteMany({ where: { id: tableId, ready: true } });\n"
        "      if (gone.count !== 1) return \"not_found\" as const;\n" + TX_DELETE,
        "      if ((await tx.sinapiTable.count({ where: { month: table.month } })) === 1) {\n"
        "        await tx.sinapiItem.deleteMany({ where: { month: table.month } });\n"
        "        await tx.sinapiRecipeLine.deleteMany({ where: { month: table.month } });\n"
        "      }\n"
        "      const gone = await tx.sinapiTable.deleteMany({ where: { id: tableId, ready: true } });\n"
        "      if (gone.count !== 1) return \"not_found\" as const;\n",
    ),
}
def run():
    r = subprocess.run("npm run check:orcamentos:db", shell=True, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL)
    out = r.stdout + r.stderr
    fail = [l for l in out.splitlines() if l.strip().startswith("✗")]
    return r.returncode, fail[:1]
try:
    for name, (old, new) in MUTS.items():
        src = orig.decode("utf-8").replace("\r\n", "\n")
        assert src.count(old) == 1, f"{name}: o trecho não está no arquivo"
        open(F, "w", encoding="utf-8", newline="\n").write(src.replace(old, new))
        code, fail = run()
        print(name, "→", "PEGA" if code != 0 else "PASSA", fail)
        open(F, "wb").write(orig)
    # M4 sem a FK no banco local: o caso 18 tem de cair. Depois, a FK volta igual à da migration.
    PSQL = 'docker exec -i metodoai-db psql -U metodoai -d metodoai -v ON_ERROR_STOP=1 -c '
    subprocess.run(PSQL + '"ALTER TABLE budget_versions DROP CONSTRAINT \\"budget_versions_sinapiTableId_fkey\\""',
                   shell=True, check=True)
    try:
        code, fail = run()
        print("M4-sem-a-FK →", "PEGA" if code != 0 else "PASSA", fail)
    finally:
        subprocess.run(PSQL + '"ALTER TABLE budget_versions ADD CONSTRAINT \\"budget_versions_sinapiTableId_fkey\\" '
                       'FOREIGN KEY (\\"sinapiTableId\\") REFERENCES sinapi_tables(id) ON DELETE RESTRICT ON UPDATE CASCADE"',
                       shell=True, check=True)
finally:
    open(F, "wb").write(orig)
    assert hashlib.md5(open(F, "rb").read()).hexdigest() == md5
    print("md5 OK")
```

Antes de rodar, conferir no `migration.sql` da Task 1 o nome da FK e o `ON UPDATE` (`grep -n sinapiTableId_fkey`): o
`ADD CONSTRAINT` do M4 tem de recriar a FK exatamente como a migration (o contêiner `metodoai-db`, o usuário e o banco
`metodoai` são os do `docker-compose.yml` e do `.env.example`; nenhuma senha passa pelo comando).

Esperado:
- M1 → PEGA, no caso 18 (a exceção sobe);
- M2 → PEGA, no caso 18 ("the refused delete changed nothing");
- M3 → PASSA (equivalente, B6; registrar);
- M4 → PEGA, no caso 18 (a tabela some com o orçamento apontando para ela);
- md5 OK.

Depois do M4, `npx --no-install prisma migrate status` tem de dizer "Database schema is up to date" (a FK voltou igual).

- [ ] **Step 6: validar e commitar**

Run: as validações completas (a mesma linha da Task 1). Esperado: verde; `check:orcamentos:db` com 18.

```bash
git add src/lib/whatsapp-cloud/prisma-errors.ts src/lib/sinapi/tables.ts src/app/actions/sinapi.ts \
  src/messages/pt.json src/messages/en.json scripts/check-orcamentos-db.ts docs/guia/03-multi-tenancy.md
git commit -F - <<'EOF'
[Orçamentos] - Recusa apagar a tabela SINAPI usada por um orçamento

O que muda:
- removeSinapiTable devolve "in_use" quando a FK RESTRICT do orçamento recusa; a
  transação única desfaz tudo (tabela, preços, cadastro e receita ficam).
- A action responde table_in_use, com a mensagem em pt e en.
- Caso 18 no check:orcamentos:db; mutações no scratchpad (sem o catch, fora da
  transação e sem a FK pegam; a ordem trocada na transação é equivalente).
- Guia 03.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

### Task 3: as regras puras do cabeçalho

**Files:**
- Create: `src/lib/budget/rules.ts`
- Modify: `scripts/check-orcamentos.ts` (3 casos; o comentário do topo e a linha final citam o orçamento)
- Create (fora do repositório): `$S/7c1/mutar-t3.py`

**Interfaces:**
- Produces (`src/lib/budget/rules.ts`, sem `server-only`, importável pelo check):
  - `budgetCode(seqNumber: number, seqYear: number): string` → "0001/26"
  - `BUDGET_LIST_MAX = 500`, `BUDGET_BDI_MAX = 100`, `BUDGET_TAX_MAX = 50`
  - `budgetHeaderSchema` (zod): `{ title, opportunityId, companyId, contactId, clientName, bdi, tax }`, com os ids e o
    `clientName` vazios virando `null` e os percentuais virando texto com 2 casas ("8.65")
  - `newBudgetSchema` = cabeçalho + `sinapiTableId`
  - `budgetDefaultsSchema`: `{ bdi, tax }`
  - tipos `BudgetHeaderInput`, `BudgetHeader`, `NewBudgetInput`, `NewBudget`, `BudgetDefaultsInput`, `BudgetDefaults`
  - `hasCrmLink(h: { opportunityId: string | null; companyId: string | null; contactId: string | null }): boolean`

- [ ] **Step 1: os casos, vermelhos**

Em `scripts/check-orcamentos.ts`, junto dos outros imports:

```ts
import {
  BUDGET_BDI_MAX,
  BUDGET_TAX_MAX,
  budgetCode,
  budgetDefaultsSchema,
  budgetHeaderSchema,
  hasCrmLink,
  newBudgetSchema,
} from "../src/lib/budget/rules";
```

e, no fim da lista `cases` (depois do caso "upload: the declared type, ..."):

```ts
  {
    name: "budget code: 4 digits and the two-digit year; past 9999 it just grows",
    fn: () => {
      assert.equal(budgetCode(1, 2026), "0001/26");
      assert.equal(budgetCode(12, 2027), "0012/27");
      assert.equal(budgetCode(9999, 2026), "9999/26");
      assert.equal(budgetCode(10000, 2026), "10000/26");
    },
  },
  {
    name: "budget header: BDI 0–100 and taxes 0–50, two decimals at most, kept as text for the Decimal",
    fn: () => {
      const base = { title: "Casa", bdi: 25, tax: 8.65 };
      const ok = (v: object) => budgetHeaderSchema.safeParse({ ...base, ...v });
      assert.equal(BUDGET_BDI_MAX, 100);
      assert.equal(BUDGET_TAX_MAX, 50);
      assert.deepEqual([ok({}).data?.bdi, ok({}).data?.tax], ["25.00", "8.65"]);
      assert.equal(ok({ bdi: 0, tax: 0 }).success, true);
      assert.equal(ok({ bdi: 100 }).data?.bdi, "100.00");
      assert.equal(ok({ tax: 50 }).data?.tax, "50.00");
      assert.equal(ok({ tax: 50.01 }).success, false, "taxes above 50% are refused");
      assert.equal(ok({ tax: 100 }).success, false, "100% of taxes would divide by zero");
      assert.equal(ok({ bdi: 100.01 }).success, false);
      assert.equal(ok({ bdi: -0.01 }).success, false);
      assert.equal(ok({ tax: 8.655 }).success, false, "three decimals are refused, never rounded in silence");
      assert.equal(ok({ bdi: 0.1 + 0.2 }).data?.bdi, "0.30", "float noise is not a third decimal");
      assert.equal(ok({ bdi: Number.NaN }).success, false);
      assert.equal(ok({ bdi: Number.POSITIVE_INFINITY }).success, false);
      assert.equal(ok({ bdi: "25" }).success, false, "a number, never a string");
      assert.deepEqual(budgetDefaultsSchema.parse({ bdi: 22.5, tax: 0 }), { bdi: "22.50", tax: "0.00" });
      assert.equal(budgetDefaultsSchema.safeParse({ bdi: 22.5, tax: 51 }).success, false);
    },
  },
  {
    name: "budget header: the title, the client (empty is null) and the CRM link; a new budget needs its table",
    fn: () => {
      const h = budgetHeaderSchema.parse({ title: "  Casa térrea  ", clientName: "   ", companyId: "", bdi: 0, tax: 0 });
      assert.deepEqual(
        [h.title, h.clientName, h.opportunityId, h.companyId, h.contactId],
        ["Casa térrea", null, null, null, null],
      );
      assert.equal(budgetHeaderSchema.safeParse({ title: "  ", bdi: 0, tax: 0 }).success, false, "a title is required");
      assert.equal(budgetHeaderSchema.safeParse({ title: "x".repeat(161), bdi: 0, tax: 0 }).success, false);
      assert.equal(budgetHeaderSchema.safeParse({ title: "x".repeat(160), bdi: 0, tax: 0 }).success, true);
      assert.equal(budgetHeaderSchema.safeParse({ title: "x", clientName: "y".repeat(161), bdi: 0, tax: 0 }).success, false);
      assert.equal(budgetHeaderSchema.safeParse({ title: "x", companyId: "c".repeat(65), bdi: 0, tax: 0 }).success, false);
      assert.equal(hasCrmLink(h), false);
      assert.equal(hasCrmLink({ ...h, contactId: "c1" }), true);
      assert.equal(hasCrmLink({ ...h, opportunityId: "o1" }), true);
      assert.equal(newBudgetSchema.safeParse({ title: "x", bdi: 0, tax: 0 }).success, false, "the table is required");
      assert.equal(newBudgetSchema.parse({ title: "x", bdi: 0, tax: 0, sinapiTableId: " t1 " }).sinapiTableId, "t1");
    },
  },
```

O comentário do topo do arquivo ganha a linha " * and the pure rules of the budget header (src/lib/budget/rules.ts:
the code, BDI and taxes, the client)." e a linha final passa a dizer
`Orçamentos (leitura do SINAPI e regras do orçamento): ${cases.length} checks passed, tmp.file never reached by the reader.`

Run: `npm run check:orcamentos`
Esperado: FAIL com `Cannot find module '../src/lib/budget/rules'`.

- [ ] **Step 2: `src/lib/budget/rules.ts`**

```ts
import { z } from "zod";

/**
 * The pure rules of the budget header (Orçamentos 7c-1, spec 2026-12-08 §3): the code, the BDI and taxes limits, the
 * client. No database and no `server-only`: scripts/check-orcamentos.ts imports it.
 */

/** "0001/26": the number with 4 digits and the two-digit Brasília year (the number comes from takeYearlyNumber). */
export function budgetCode(seqNumber: number, seqYear: number): string {
  return `${String(seqNumber).padStart(4, "0")}/${String(seqYear).slice(-2)}`;
}

/** The most budgets the list shows, newest first; past it, the screen says only the newest are shown. */
export const BUDGET_LIST_MAX = 500;
/** Spec §3: 0 ≤ BDI ≤ 100% and 0 ≤ taxes ≤ 50%. With taxes at 100%, the sale price would divide by zero. */
export const BUDGET_BDI_MAX = 100;
export const BUDGET_TAX_MAX = 50;

/** A percent between 0 and `max` with at most two decimals, kept as text with two decimals for a Decimal(5,2) column.
 *  Three decimals are refused, never rounded in silence; float noise (0.1 + 0.2) is not a third decimal. */
const percent = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6)
    .transform((n) => (Math.round(n * 100) / 100).toFixed(2));

/** An optional id from a select; "" (nothing chosen) is null. Checked against the company in budgets.ts, not here. */
const optionalId = z
  .string()
  .trim()
  .max(64)
  .optional()
  .transform((s) => (s ? s : null));

/** The budget header the form sends (create and edit). The CRM links are checked by budgets.ts (plan 7c-1, D5). */
export const budgetHeaderSchema = z.object({
  title: z.string().trim().min(1).max(160),
  opportunityId: optionalId,
  companyId: optionalId,
  contactId: optionalId,
  clientName: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((s) => (s ? s : null)),
  bdi: percent(BUDGET_BDI_MAX),
  tax: percent(BUDGET_TAX_MAX),
});

/** A new budget: the header and its SINAPI table (one of the company's ready tables, checked in budgets.ts). */
export const newBudgetSchema = budgetHeaderSchema.extend({
  sinapiTableId: z.string().trim().min(1).max(64),
});

/** The company's default BDI and taxes (OWNER/ADMIN). */
export const budgetDefaultsSchema = z.object({
  bdi: percent(BUDGET_BDI_MAX),
  tax: percent(BUDGET_TAX_MAX),
});

export type BudgetHeaderInput = z.input<typeof budgetHeaderSchema>;
export type BudgetHeader = z.output<typeof budgetHeaderSchema>;
export type NewBudgetInput = z.input<typeof newBudgetSchema>;
export type NewBudget = z.output<typeof newBudgetSchema>;
export type BudgetDefaultsInput = z.input<typeof budgetDefaultsSchema>;
export type BudgetDefaults = z.output<typeof budgetDefaultsSchema>;

/** True when the header points to the CRM. Without the CRM screen, any link is refused (plan 7c-1, D5). */
export function hasCrmLink(h: { opportunityId: string | null; companyId: string | null; contactId: string | null }) {
  return h.opportunityId !== null || h.companyId !== null || h.contactId !== null;
}
```

Run: `npm run check:orcamentos`
Esperado: PASS, 20 casos.

- [ ] **Step 3: as mutações**

`$S/7c1/mutar-t3.py`, com o mesmo esqueleto do `mutar-t2.py` (aplica, roda `npm run check:orcamentos`, restaura,
confere o md5), sobre `src/lib/budget/rules.ts`:

| Mutação | Trecho trocado | Esperado |
|---|---|---|
| N1 | `export const BUDGET_TAX_MAX = 50;` → `= 100;` | PEGA no caso "BDI 0–100 and taxes 0–50" |
| N2 | `.refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6)` → removida | PEGA (8.655 passaria) |
| N3 | `.max(max)` → `.max(max + 1)` | PEGA (50.01 passaria) |
| N4 | `padStart(4, "0")` → `padStart(3, "0")` | PEGA no caso do código |
| N5 | `title: z.string().trim().min(1)` → `title: z.string().min(1)` | PEGA ("  " passaria) |
| N6 | o `transform` do `optionalId` → `.transform((s) => s ?? null)` | PEGA ("" não viraria null) |

```python
# Mutações da Task 3 do 7c-1. Rodar da raiz: PYTHONIOENCODING=utf-8 python $S/7c1/mutar-t3.py
import hashlib, subprocess
F = "src/lib/budget/rules.ts"
orig = open(F, "rb").read(); md5 = hashlib.md5(orig).hexdigest()
MUTS = {
    "N1": ("export const BUDGET_TAX_MAX = 50;", "export const BUDGET_TAX_MAX = 100;"),
    "N2": ("    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6)\n", ""),
    "N3": ("    .max(max)\n", "    .max(max + 1)\n"),
    "N4": ('padStart(4, "0")', 'padStart(3, "0")'),
    "N5": ("  title: z.string().trim().min(1).max(160),", "  title: z.string().min(1).max(160),"),
    "N6": ("  .transform((s) => (s ? s : null));\n\n/** The budget header", "  .transform((s) => s ?? null);\n\n/** The budget header"),
}
try:
    for name, (old, new) in MUTS.items():
        src = orig.decode("utf-8").replace("\r\n", "\n")
        assert src.count(old) == 1, name
        open(F, "w", encoding="utf-8", newline="\n").write(src.replace(old, new))
        r = subprocess.run("npm run check:orcamentos", shell=True, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL)
        fail = [l for l in (r.stdout + r.stderr).splitlines() if l.strip().startswith("✗")][:1]
        print(name, "→", "PEGA" if r.returncode != 0 else "PASSA", fail)
        open(F, "wb").write(orig)
finally:
    open(F, "wb").write(orig)
    assert hashlib.md5(open(F, "rb").read()).hexdigest() == md5
    print("md5 OK")
```

Esperado: N1–N6 PEGAM, cada uma no caso da tabela; md5 OK.

- [ ] **Step 4: validar e commitar**

Run: as validações completas. Esperado: verde; `check:orcamentos` com 20.

```bash
git add src/lib/budget/rules.ts scripts/check-orcamentos.ts
git commit -F - <<'EOF'
[Orçamentos] - Adiciona as regras do cabeçalho do orçamento, com check sem banco

O que muda:
- src/lib/budget/rules.ts: o código "0001/26", o zod do cabeçalho e do padrão
  (título, cliente, tabela, BDI de 0 a 100 e Impostos de 0 a 50, com 2 casas).
- 3 casos no check:orcamentos (20 no total); mutações no scratchpad.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

### Task 4: criar, editar o cabeçalho e o padrão da empresa, no banco

**Files:**
- Create: `src/lib/budget/budgets.ts`
- Create: `src/lib/queries/budgets.ts`
- Modify: `scripts/check-orcamentos-db.ts` (casos 19 a 27, os ajudantes do CRM e a limpeza)
- Create (fora do repositório): `$S/7c1/mutar-t4.py`

**Interfaces:**
- Consumes: `takeYearlyNumber`, `YearlyNumberTx` (`src/lib/crm/yearly-number.ts`); `budgetCode`, `hasCrmLink`,
  `BudgetHeader`, `NewBudget`, `BudgetDefaults`, `BUDGET_LIST_MAX` (Task 3); `isUniqueViolation`,
  `isForeignKeyViolation` (Task 2); `companyOptions` (`src/lib/queries/companies.ts`), `contactOptions`
  (`src/lib/queries/contacts.ts`); os modelos da Task 1.
- Produces (`src/lib/budget/budgets.ts`, `server-only`):
  - `type BudgetActor = { userId: string; crm: boolean }` (`crm` = `canUseScreen(ctx, "crm")`, resolvido pelo chamador)
  - `createBudget(organizationId: string, actor: BudgetActor, input: NewBudget, now?: Date):
    Promise<{ ok: true; id: string; code: string } | { ok: false; error: "invalid_client" | "table_not_ready" }>`
  - `updateBudgetHeader(organizationId: string, actor: BudgetActor, budgetId: string, expectedVersion: number,
    input: BudgetHeader): Promise<{ ok: true; version: number } | { ok: false; error: "not_found" | "no_draft" |
    "conflict" | "invalid_client" }>`
  - `getBudgetDefaults(organizationId: string): Promise<{ bdi: string; tax: string }>` (texto com 2 casas)
  - `saveBudgetDefaults(organizationId: string, d: BudgetDefaults): Promise<void>`
- Produces (`src/lib/queries/budgets.ts`, `server-only`):
  - `type CrmLink = { id: string; name: string } | { id: string; removed: true }`
  - `type BudgetClient = { kind: "name"; text: string } | { kind: "removed"; what: "opportunity" | "company" |
    "contact" } | { kind: "crm" } | null`
  - `listBudgets(organizationId: string, crm: boolean): Promise<BudgetListRow[]>`
  - `getBudget(organizationId: string, budgetId: string, crm: boolean): Promise<BudgetDetail | null>`
  - `budgetFormOptions(organizationId: string, crm: boolean): Promise<BudgetFormOptions>`
  - os tipos `BudgetListRow`, `BudgetDetail`, `BudgetVersionView`, `BudgetTableRef`, `BudgetFormOptions`.

- [ ] **Step 1: os casos 19 a 27, vermelhos**

Em `scripts/check-orcamentos-db.ts`, os imports novos:

```ts
import { createBudget, getBudgetDefaults, saveBudgetDefaults, updateBudgetHeader } from "@/lib/budget/budgets";
import { getBudget, listBudgets } from "@/lib/queries/budgets";
import { budgetHeaderSchema, newBudgetSchema } from "@/lib/budget/rules";
```

Os ajudantes, depois de `importRow`:

```ts
/** A ready SP Onerado table of a month for the budget cases, through the real import (the synthetic file). */
async function readyTable(org: string, month: string, date: Date) {
  const { id } = await upload(org, ["SP"], ["ONERADO"], { month });
  assert.deepEqual((await runAll(org, id)).last, { status: "ready", skipped: [] });
  const table = await tableOf(org, date, "SP", "ONERADO");
  assert.ok(table?.ready);
  return table.id;
}

/** A company, a contact and an open opportunity of `org` (raw: the CRM's own actions are not under test). */
async function crmOf(org: string) {
  const company = await prisma.company.create({ data: { organizationId: org, name: `Cliente ${stamp}` } });
  const contact = await prisma.contact.create({ data: { organizationId: org, name: `Contato ${stamp}` } });
  const pipeline = await prisma.pipeline.create({ data: { organizationId: org, name: "Funil", order: 0, isDefault: true } });
  const stage = await prisma.stage.create({ data: { organizationId: org, pipelineId: pipeline.id, name: "Novo", order: 0 } });
  const opportunity = await prisma.opportunity.create({
    data: { organizationId: org, pipelineId: pipeline.id, stageId: stage.id, title: `Obra ${stamp}` },
  });
  return { company: company.id, contact: contact.id, opportunity: opportunity.id };
}

const header = (v: Record<string, unknown> = {}) => budgetHeaderSchema.parse({ title: "Casa térrea", bdi: 25, tax: 8.65, ...v });
const newBudget = (tableId: string, v: Record<string, unknown> = {}) =>
  newBudgetSchema.parse({ title: "Casa térrea", bdi: 25, tax: 8.65, sinapiTableId: tableId, ...v });
const OWNER = { userId: "check-owner", crm: true };
const tables = { a: "", b: "" };
```

Os casos, depois do caso 18:

```ts
check("budget: five created at once take 0001/26 to 0005/26, each with version 1 in draft on its table", async () => {
  tables.a = await readyTable(ctx.orgA, "06/2026", new Date("2026-06-01T00:00:00Z"));
  const now = new Date("2026-08-10T15:00:00Z");
  const made = await Promise.all(
    [1, 2, 3, 4, 5].map((i) => createBudget(ctx.orgA, OWNER, newBudget(tables.a, { title: `Obra ${i}` }), now)),
  );
  const codes = made.map((m) => (m.ok ? m.code : m.error)).sort();
  assert.deepEqual(codes, ["0001/26", "0002/26", "0003/26", "0004/26", "0005/26"]);
  const versions = await prisma.budgetVersion.findMany({ where: { organizationId: ctx.orgA } });
  assert.equal(versions.length, 5);
  for (const v of versions) {
    assert.deepEqual(
      [v.number, v.status, v.sinapiTableId, v.bdi.toFixed(2), v.tax.toFixed(2), v.version, v.totalPrice.toFixed(2)],
      [1, "DRAFT", tables.a, "25.00", "8.65", 0, "0.00"],
    );
  }
});

check("budget: the number follows the Brasília year (23:30 of 31/12 is still the old year), never a count", async () => {
  const lastOfYear = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), new Date("2027-01-01T02:30:00Z"));
  assert.deepEqual(lastOfYear.ok && lastOfYear.code, "0006/26");
  const firstOfYear = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), new Date("2027-01-01T03:30:00Z"));
  assert.deepEqual(firstOfYear.ok && firstOfYear.code, "0001/27");
  await prisma.budget.deleteMany({ where: { organizationId: ctx.orgA, seqYear: 2026, seqNumber: 3 } });
  await prisma.budget.create({
    data: {
      organizationId: ctx.orgA,
      code: "0040/26",
      seqYear: 2026,
      seqNumber: 40,
      title: "Antigo",
      createdAt: new Date("2026-01-05T12:00:00Z"),
    },
  });
  const next = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), new Date("2026-08-10T15:00:00Z"));
  assert.deepEqual(next.ok && next.code, "0041/26", "the highest + 1: not the count + 1, not the newest + 1");
});

check("budget client: without the CRM any link is refused; with it, another company's id is refused, never nulled", async () => {
  const mine = await crmOf(ctx.orgA);
  const theirs = await crmOf(ctx.orgB);
  const noCrm = { userId: "check-member", crm: false };
  const refused = await createBudget(ctx.orgA, noCrm, newBudget(tables.a, { companyId: mine.company }));
  assert.deepEqual(refused, { ok: false, error: "invalid_client" });
  const typed = await createBudget(ctx.orgA, noCrm, newBudget(tables.a, { clientName: "Sr. Cliente" }));
  assert.ok(typed.ok);
  for (const link of [{ companyId: theirs.company }, { contactId: theirs.contact }, { opportunityId: theirs.opportunity }]) {
    assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.a, link)), { ok: false, error: "invalid_client" });
  }
  assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.a, { opportunityId: "nope" })), {
    ok: false,
    error: "invalid_client",
  });
  const linked = await createBudget(
    ctx.orgA,
    OWNER,
    newBudget(tables.a, { opportunityId: mine.opportunity, companyId: mine.company, contactId: mine.contact }),
  );
  assert.ok(linked.ok);
  const row = await prisma.budget.findFirst({ where: { id: linked.id, organizationId: ctx.orgA } });
  assert.deepEqual([row?.opportunityId, row?.companyId, row?.contactId], [mine.opportunity, mine.company, mine.contact]);
});

check("budget table: another company's table, or one still importing, is refused (table_not_ready)", async () => {
  tables.b = await readyTable(ctx.orgB, "06/2026", new Date("2026-06-01T00:00:00Z"));
  assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.b)), { ok: false, error: "table_not_ready" });
  await prisma.sinapiTable.updateMany({ where: { id: tables.a, organizationId: ctx.orgA }, data: { ready: false } });
  try {
    assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.a)), { ok: false, error: "table_not_ready" });
  } finally {
    await prisma.sinapiTable.updateMany({ where: { id: tables.a, organizationId: ctx.orgA }, data: { ready: true } });
  }
});

check("budget header: one transaction, the draft first on its version (conflict for the stale one), then title and client", async () => {
  const made = await createBudget(ctx.orgA, OWNER, newBudget(tables.a, { title: "Antes" }));
  assert.ok(made.ok);
  const first = await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "Depois", bdi: 30, tax: 10 }));
  assert.deepEqual(first, { ok: true, version: 1 });
  const stale = await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "Perdida", bdi: 1 }));
  assert.deepEqual(stale, { ok: false, error: "conflict" });
  const budget = await prisma.budget.findFirst({ where: { id: made.id, organizationId: ctx.orgA } });
  const draft = await prisma.budgetVersion.findFirst({ where: { budgetId: made.id, organizationId: ctx.orgA } });
  assert.deepEqual(
    [budget?.title, draft?.bdi.toFixed(2), draft?.tax.toFixed(2), draft?.version],
    ["Depois", "30.00", "10.00", 1],
    "the stale save wrote nothing, not even the title",
  );
  assert.deepEqual(await updateBudgetHeader(ctx.orgB, OWNER, made.id, 1, header()), { ok: false, error: "not_found" });
});

check("budget header: only with an open draft; the title and client hold for every version, the approved one too", async () => {
  const made = await createBudget(ctx.orgA, OWNER, newBudget(tables.a, { title: "V1" }));
  assert.ok(made.ok);
  await prisma.budgetVersion.updateMany({
    where: { budgetId: made.id, organizationId: ctx.orgA },
    data: { status: "APPROVED", approvedAt: new Date() },
  });
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "X" })), {
    ok: false,
    error: "no_draft",
  });
  await prisma.budgetVersion.create({
    data: { organizationId: ctx.orgA, budgetId: made.id, number: 2, sinapiTableId: tables.a, bdi: "25", tax: "8.65" },
  });
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "Título novo", bdi: 12 })), {
    ok: true,
    version: 1,
  });
  const detail = await getBudget(ctx.orgA, made.id, true);
  assert.equal(detail?.title, "Título novo");
  const [v2, v1] = detail?.versions ?? [];
  assert.deepEqual([v2?.number, v2?.status, v2?.bdi], [2, "DRAFT", "12.00"]);
  assert.deepEqual([v1?.number, v1?.status, v1?.bdi], [1, "APPROVED", "25.00"], "the approved version keeps its BDI");
  assert.equal(detail?.draft?.number, 2);
});

check("budget client on edit: without the CRM the stored links stay; a removed link reads 'removed', never breaks", async () => {
  const mine = await crmOf(ctx.orgA);
  const made = await createBudget(ctx.orgA, OWNER, newBudget(tables.a, { companyId: mine.company, opportunityId: mine.opportunity }));
  assert.ok(made.ok);
  const member = { userId: "check-member", crm: false };
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, member, made.id, 0, header({ companyId: mine.company })), {
    ok: false,
    error: "invalid_client",
  });
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, member, made.id, 0, header({ title: "Sem CRM" })), { ok: true, version: 1 });
  const kept = await prisma.budget.findFirst({ where: { id: made.id, organizationId: ctx.orgA } });
  assert.deepEqual([kept?.title, kept?.companyId, kept?.opportunityId], ["Sem CRM", mine.company, mine.opportunity]);
  await prisma.opportunity.deleteMany({ where: { id: mine.opportunity, organizationId: ctx.orgA } });
  await prisma.company.deleteMany({ where: { id: mine.company, organizationId: ctx.orgA } });
  const detail = await getBudget(ctx.orgA, made.id, true);
  assert.deepEqual(detail?.opportunity, { id: mine.opportunity, removed: true });
  assert.deepEqual(detail?.company, { id: mine.company, removed: true });
  const listed = (await listBudgets(ctx.orgA, true)).find((r) => r.id === made.id);
  assert.deepEqual(listed?.client, { kind: "removed", what: "company" });
  assert.deepEqual((await listBudgets(ctx.orgA, false)).find((r) => r.id === made.id)?.client, { kind: "crm" });
  assert.equal((await getBudget(ctx.orgA, made.id, false))?.crmHidden, true);
});

check("budget defaults: 0 and 0 without a row; saved with the upload's last choice in one row, never a P2002 out", async () => {
  const org = ctx.orgB;
  await prisma.budgetSettings.deleteMany({ where: { organizationId: org } });
  assert.deepEqual(await getBudgetDefaults(org), { bdi: "0.00", tax: "0.00" });
  await Promise.all([
    saveBudgetDefaults(org, { bdi: "22.50", tax: "6.00" }),
    saveLastChoice(org, ["SP"], ["ONERADO"]),
  ]);
  assert.equal(await prisma.budgetSettings.count({ where: { organizationId: org } }), 1);
  await saveLastChoice(org, ["RJ"], ["DESONERADO"]);
  assert.deepEqual(await getBudgetDefaults(org), { bdi: "22.50", tax: "6.00" }, "the upload's choice keeps the defaults");
  await saveBudgetDefaults(org, { bdi: "0.00", tax: "50.00" });
  const row = await prisma.budgetSettings.findFirst({ where: { organizationId: org } });
  assert.deepEqual([row?.lastUfs, row?.bdi.toFixed(2), row?.tax.toFixed(2)], [["RJ"], "0.00", "50.00"]);
});

check("budget queries: the list and the detail of one company never show another's", async () => {
  const made = await createBudget(ctx.orgB, OWNER, newBudget(tables.b, { title: "Da B" }), new Date("2026-08-10T15:00:00Z"));
  assert.ok(made.ok);
  assert.equal(made.code, "0001/26", "the number is per company");
  assert.equal(await getBudget(ctx.orgA, made.id, true), null);
  assert.ok(!(await listBudgets(ctx.orgA, true)).some((r) => r.id === made.id));
  const listB = await listBudgets(ctx.orgB, true);
  assert.deepEqual(
    listB.map((r) => [r.code, r.title, r.table.uf, r.table.regime, r.latest.number, r.latest.status, r.latest.totalPrice]),
    [["0001/26", "Da B", "SP", "ONERADO", 1, "DRAFT", "0.00"]],
  );
});
```

A limpeza (`finally`), depois de `await prisma.budget.deleteMany({ where });` (Task 2), apaga o CRM que os casos
criaram:

```ts
      await prisma.opportunity.deleteMany({ where });
      await prisma.stage.deleteMany({ where });
      await prisma.pipeline.deleteMany({ where });
      await prisma.contact.deleteMany({ where });
      await prisma.company.deleteMany({ where });
```

O comentário do topo do arquivo passa a citar "and the budget (Orçamentos 7c-1): creation with the code, the header,
the client links and the company defaults (src/lib/budget/budgets.ts, src/lib/queries/budgets.ts)", e a instrução de
limpeza manual cita também `budgets` e o CRM das empresas `sinapi-db-`. A linha final passa a ser
`✅ Orçamentos (database): ${cases.length} checks passed.`

Run: `npm run check:orcamentos:db`
Esperado: FAIL com `Cannot find module '@/lib/budget/budgets'`.

- [ ] **Step 2: `src/lib/budget/budgets.ts`**

```ts
import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { takeYearlyNumber } from "@/lib/crm/yearly-number";
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/whatsapp-cloud/prisma-errors";
import { budgetCode, hasCrmLink, type BudgetDefaults, type BudgetHeader, type NewBudget } from "@/lib/budget/rules";

/**
 * The budget's writes (Orçamentos 7c-1): create with the code, edit the header of the draft, the company defaults.
 * Everything through tenantDb (guia 03); the CRM links are ids across modules without FK, checked here (plan D5).
 */

/** Who writes, and whether they may link the CRM: `canUseScreen(ctx, "crm")`, resolved by the caller (plan D5). */
export type BudgetActor = { userId: string; crm: boolean };

type ClientLinks = { opportunityId: string | null; companyId: string | null; contactId: string | null };

/** Each CRM id given must be of this company (tenantDb): another company's or a missing one is refused, never nulled. */
async function linksAreOurs(organizationId: string, h: ClientLinks): Promise<boolean> {
  const db = tenantDb(organizationId);
  const [opportunity, company, contact] = await Promise.all([
    h.opportunityId ? db.opportunity.findFirst({ where: { id: h.opportunityId }, select: { id: true } }) : true,
    h.companyId ? db.company.findFirst({ where: { id: h.companyId }, select: { id: true } }) : true,
    h.contactId ? db.contact.findFirst({ where: { id: h.contactId }, select: { id: true } }) : true,
  ]);
  return Boolean(opportunity && company && contact);
}

/**
 * Creates a budget and its version 1, in draft, on one of the company's ready tables. The number is the company's
 * highest in the Brasília year + 1 (takeYearlyNumber, lock `budget_code:<org>`), in the transaction that creates the
 * budget; the unique indexes back it, and a P2002 retries out of the transaction (spec §3). `now` exists for the check.
 */
export async function createBudget(
  organizationId: string,
  actor: BudgetActor,
  input: NewBudget,
  now?: Date,
): Promise<{ ok: true; id: string; code: string } | { ok: false; error: "invalid_client" | "table_not_ready" }> {
  if (hasCrmLink(input) && (!actor.crm || !(await linksAreOurs(organizationId, input)))) {
    return { ok: false, error: "invalid_client" };
  }
  const db = tenantDb(organizationId);
  const table = await db.sinapiTable.findFirst({ where: { id: input.sinapiTableId, ready: true }, select: { id: true } });
  if (!table) return { ok: false, error: "table_not_ready" };
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const { seqYear, first } = await takeYearlyNumber(
          tx,
          `budget_code:${organizationId}`,
          async (year) =>
            (
              await tx.budget.findFirst({
                where: { seqYear: year },
                orderBy: { seqNumber: "desc" },
                select: { seqNumber: true },
              })
            )?.seqNumber ?? null,
          now,
        );
        const code = budgetCode(first, seqYear);
        const budget = await tx.budget.create({
          data: {
            organizationId,
            code,
            seqYear,
            seqNumber: first,
            title: input.title,
            opportunityId: input.opportunityId,
            companyId: input.companyId,
            contactId: input.contactId,
            clientName: input.clientName,
            createdById: actor.userId,
          },
          select: { id: true },
        });
        await tx.budgetVersion.create({
          data: {
            organizationId,
            budgetId: budget.id,
            number: 1,
            sinapiTableId: table.id,
            bdi: input.bdi,
            tax: input.tax,
            createdById: actor.userId,
          },
        });
        return { ok: true as const, id: budget.id, code };
      });
    } catch (error) {
      // The table was checked out of the transaction: deleted in between, the version's RESTRICT foreign key refuses
      // the insert (P2003), and the answer is the same as for a table that is not ready (auditor, C1).
      if (isForeignKeyViolation(error)) return { ok: false, error: "table_not_ready" };
      if (!isUniqueViolation(error) || attempt >= 2) throw error;
    }
  }
}

/**
 * Edits the header (plan 7c-1, D6; spec §3, decision of 14/12). Only with an open draft. One transaction: the draft
 * first, on its `version` (`conflict` when someone saved before, and then nothing else is written), and only then the
 * title and the client on the budget, which hold for every version. Without the CRM, the stored links stay untouched
 * and any link given is refused.
 */
export async function updateBudgetHeader(
  organizationId: string,
  actor: BudgetActor,
  budgetId: string,
  expectedVersion: number,
  input: BudgetHeader,
): Promise<{ ok: true; version: number } | { ok: false; error: "not_found" | "no_draft" | "conflict" | "invalid_client" }> {
  const db = tenantDb(organizationId);
  const budget = await db.budget.findFirst({ where: { id: budgetId }, select: { id: true } });
  if (!budget) return { ok: false, error: "not_found" };
  if (hasCrmLink(input) && (!actor.crm || !(await linksAreOurs(organizationId, input)))) {
    return { ok: false, error: "invalid_client" };
  }
  const draft = await db.budgetVersion.findFirst({
    where: { budgetId, status: "DRAFT" },
    orderBy: { number: "desc" },
    select: { id: true },
  });
  if (!draft) return { ok: false, error: "no_draft" };
  return db.$transaction(async (tx) => {
    const moved = await tx.budgetVersion.updateMany({
      where: { id: draft.id, status: "DRAFT", version: expectedVersion },
      data: { bdi: input.bdi, tax: input.tax, version: { increment: 1 } },
    });
    if (moved.count !== 1) return { ok: false as const, error: "conflict" as const };
    const links = actor.crm
      ? { opportunityId: input.opportunityId, companyId: input.companyId, contactId: input.contactId }
      : {};
    await tx.budget.updateMany({
      where: { id: budgetId },
      data: { title: input.title, clientName: input.clientName, ...links },
    });
    return { ok: true as const, version: expectedVersion + 1 };
  });
}

/** The company's default BDI and taxes, as text with two decimals; "0.00" and "0.00" without a row (plan D7). */
export async function getBudgetDefaults(organizationId: string): Promise<{ bdi: string; tax: string }> {
  const row = await tenantDb(organizationId).budgetSettings.findFirst({ select: { bdi: true, tax: true } });
  return { bdi: row ? row.bdi.toFixed(2) : "0.00", tax: row ? row.tax.toFixed(2) : "0.00" };
}

/**
 * Saves the company defaults in the BudgetSettings row the upload's last choice also uses (src/lib/sinapi/tables.ts,
 * saveLastChoice). Without `upsert` (guia 03): `findFirst` + `updateMany` by id, or `create`; when two writes create at
 * once, the loser's P2002 makes it go round once more and update the row the other created.
 */
export async function saveBudgetDefaults(organizationId: string, d: BudgetDefaults): Promise<void> {
  const db = tenantDb(organizationId);
  const data = { bdi: d.bdi, tax: d.tax };
  for (let attempt = 0; ; attempt++) {
    const row = await db.budgetSettings.findFirst({ select: { id: true } });
    if (row) {
      await db.budgetSettings.updateMany({ where: { id: row.id }, data });
      return;
    }
    try {
      await db.budgetSettings.create({ data: { organizationId, ...data } });
      return;
    } catch (e) {
      if (!isUniqueViolation(e) || attempt > 0) throw e;
    }
  }
}
```

- [ ] **Step 3: `src/lib/queries/budgets.ts`**

```ts
import "server-only";
import type { BudgetVersionStatus, SinapiRegime } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { BUDGET_LIST_MAX } from "@/lib/budget/rules";
import { getBudgetDefaults } from "@/lib/budget/budgets";
import { companyOptions } from "@/lib/queries/companies";
import { contactOptions } from "@/lib/queries/contacts";

/** The SINAPI table of a version, as the screen labels it ("SP · 10/2026 · Onerado"). */
export type BudgetTableRef = { id: string; month: Date; uf: string; regime: SinapiRegime };

/** A CRM link read through tenantDb: its name, or "removed" when the record is gone (spec §3). */
export type CrmLink = { id: string; name: string } | { id: string; removed: true };

/** The client the list shows (plan 7c-1, D5): with the CRM, the company, else the opportunity, else the contact, else
 *  the typed name; without the CRM, the typed name, or just "linked to the CRM". */
export type BudgetClient =
  | { kind: "name"; text: string }
  | { kind: "removed"; what: "opportunity" | "company" | "contact" }
  | { kind: "crm" }
  | null;

export type BudgetListRow = {
  id: string;
  code: string;
  title: string;
  client: BudgetClient;
  table: BudgetTableRef;
  latest: { number: number; status: BudgetVersionStatus; totalPrice: string };
  createdAt: Date;
};

export type BudgetVersionView = {
  id: string;
  number: number;
  status: BudgetVersionStatus;
  version: number;
  bdi: string;
  tax: string;
  totalCost: string;
  totalPrice: string;
  table: BudgetTableRef;
};

export type BudgetDetail = {
  id: string;
  code: string;
  title: string;
  clientName: string | null;
  /** Null without the CRM, or without a link. */
  opportunity: CrmLink | null;
  company: CrmLink | null;
  contact: CrmLink | null;
  /** Without the CRM, but the budget points to it: the screen says so, without names. */
  crmHidden: boolean;
  /** Newest first. */
  versions: BudgetVersionView[];
  /** The open draft, if any (at most one: 7c-3). */
  draft: BudgetVersionView | null;
};

const TABLE = { select: { id: true, month: true, uf: true, regime: true } } as const;

/** Names of the CRM records, read in the company only: an id of another company or a deleted one never resolves. */
async function crmNames(organizationId: string, ids: { opportunity: string[]; company: string[]; contact: string[] }) {
  const db = tenantDb(organizationId);
  const [opportunities, companies, contacts] = await Promise.all([
    ids.opportunity.length
      ? db.opportunity.findMany({ where: { id: { in: ids.opportunity } }, select: { id: true, title: true, code: true } })
      : [],
    ids.company.length ? db.company.findMany({ where: { id: { in: ids.company } }, select: { id: true, name: true } }) : [],
    ids.contact.length ? db.contact.findMany({ where: { id: { in: ids.contact } }, select: { id: true, name: true } }) : [],
  ]);
  return {
    opportunity: new Map(opportunities.map((o) => [o.id, o.code ? `${o.code} · ${o.title}` : o.title])),
    company: new Map(companies.map((c) => [c.id, c.name])),
    contact: new Map(contacts.map((c) => [c.id, c.name])),
  };
}

const link = (id: string | null, names: Map<string, string>): CrmLink | null =>
  id === null ? null : names.has(id) ? { id, name: names.get(id)! } : { id, removed: true };

const ids = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => v !== null))];

/** The company's budgets, newest first (at most BUDGET_LIST_MAX), each with its newest version and its table. */
export async function listBudgets(organizationId: string, crm: boolean): Promise<BudgetListRow[]> {
  const rows = await tenantDb(organizationId).budget.findMany({
    orderBy: { createdAt: "desc" },
    take: BUDGET_LIST_MAX,
    select: {
      id: true,
      code: true,
      title: true,
      clientName: true,
      opportunityId: true,
      companyId: true,
      contactId: true,
      createdAt: true,
      versions: {
        orderBy: { number: "desc" },
        take: 1,
        select: { number: true, status: true, totalPrice: true, sinapiTable: TABLE },
      },
    },
  });
  const names = crm
    ? await crmNames(organizationId, {
        opportunity: ids(rows.map((r) => r.opportunityId)),
        company: ids(rows.map((r) => r.companyId)),
        contact: ids(rows.map((r) => r.contactId)),
      })
    : null;
  return rows.flatMap((r) => {
    const v = r.versions[0];
    if (!v) return [];
    return [
      {
        id: r.id,
        code: r.code,
        title: r.title,
        client: clientOf(r, names),
        table: v.sinapiTable,
        latest: { number: v.number, status: v.status, totalPrice: v.totalPrice.toFixed(2) },
        createdAt: r.createdAt,
      },
    ];
  });
}

function clientOf(
  r: { clientName: string | null; opportunityId: string | null; companyId: string | null; contactId: string | null },
  names: Awaited<ReturnType<typeof crmNames>> | null,
): BudgetClient {
  const linked = r.opportunityId !== null || r.companyId !== null || r.contactId !== null;
  if (!names) return r.clientName ? { kind: "name", text: r.clientName } : linked ? { kind: "crm" } : null;
  const order = [
    ["company", r.companyId, names.company],
    ["opportunity", r.opportunityId, names.opportunity],
    ["contact", r.contactId, names.contact],
  ] as const;
  for (const [what, id, map] of order) {
    if (id === null) continue;
    const name = map.get(id);
    return name ? { kind: "name", text: name } : { kind: "removed", what };
  }
  return r.clientName ? { kind: "name", text: r.clientName } : null;
}

/** One budget of the company with all its versions, newest first; null when it is not this company's. */
export async function getBudget(organizationId: string, budgetId: string, crm: boolean): Promise<BudgetDetail | null> {
  const b = await tenantDb(organizationId).budget.findFirst({
    where: { id: budgetId },
    select: {
      id: true,
      code: true,
      title: true,
      clientName: true,
      opportunityId: true,
      companyId: true,
      contactId: true,
      versions: {
        orderBy: { number: "desc" },
        select: {
          id: true,
          number: true,
          status: true,
          version: true,
          bdi: true,
          tax: true,
          totalCost: true,
          totalPrice: true,
          sinapiTable: TABLE,
        },
      },
    },
  });
  if (!b) return null;
  const versions: BudgetVersionView[] = b.versions.map((v) => ({
    id: v.id,
    number: v.number,
    status: v.status,
    version: v.version,
    bdi: v.bdi.toFixed(2),
    tax: v.tax.toFixed(2),
    totalCost: v.totalCost.toFixed(2),
    totalPrice: v.totalPrice.toFixed(2),
    table: v.sinapiTable,
  }));
  const linked = b.opportunityId !== null || b.companyId !== null || b.contactId !== null;
  const names = crm
    ? await crmNames(organizationId, { opportunity: ids([b.opportunityId]), company: ids([b.companyId]), contact: ids([b.contactId]) })
    : null;
  return {
    id: b.id,
    code: b.code,
    title: b.title,
    clientName: b.clientName,
    opportunity: names ? link(b.opportunityId, names.opportunity) : null,
    company: names ? link(b.companyId, names.company) : null,
    contact: names ? link(b.contactId, names.contact) : null,
    crmHidden: !crm && linked,
    versions,
    draft: versions.find((v) => v.status === "DRAFT") ?? null,
  };
}

export type BudgetFormOptions = {
  tables: BudgetTableRef[];
  defaults: { bdi: string; tax: string };
  /** Empty without the CRM (plan D5). The opportunity carries its company and contact, to fill the form. */
  opportunities: { id: string; name: string; companyId: string | null; contactId: string | null }[];
  companies: { id: string; name: string }[];
  contacts: { id: string; name: string }[];
};

/** What the header form needs: the ready tables (newest month first), the company defaults and, with the CRM, the
 *  opportunities (the 500 newest), companies and contacts of the company. The companies and contacts come from the
 *  CRM's own helpers; the opportunities do not use `opportunityOptions` (src/lib/queries/crm.ts), which lists only the
 *  open ones and without their company and contact, the two that fill the form. */
export async function budgetFormOptions(organizationId: string, crm: boolean): Promise<BudgetFormOptions> {
  const db = tenantDb(organizationId);
  const [tables, defaults, opportunities, companies, contacts] = await Promise.all([
    db.sinapiTable.findMany({
      where: { ready: true },
      orderBy: [{ month: "desc" }, { uf: "asc" }, { regime: "asc" }],
      select: { id: true, month: true, uf: true, regime: true },
    }),
    getBudgetDefaults(organizationId),
    crm
      ? db.opportunity.findMany({
          orderBy: { createdAt: "desc" },
          take: 500,
          select: { id: true, title: true, code: true, companyId: true, contactId: true },
        })
      : [],
    crm ? companyOptions(organizationId) : [],
    crm ? contactOptions(organizationId) : [],
  ]);
  return {
    tables,
    defaults,
    opportunities: opportunities.map((o) => ({
      id: o.id,
      name: o.code ? `${o.code} · ${o.title}` : o.title,
      companyId: o.companyId,
      contactId: o.contactId,
    })),
    companies,
    contacts,
  };
}
```

Run: `npm run check:orcamentos:db`
Esperado: PASS, 27 casos.

- [ ] **Step 4: as mutações**

`$S/7c1/mutar-t4.py`, com o mesmo esqueleto (aplica, roda `npm run check:orcamentos:db`, restaura, md5), sobre os
arquivos abaixo. Cada uma tem de cair no caso indicado:

| Mutação | Arquivo: trecho | Esperado |
|---|---|---|
| P1 | `budgets.ts`: `hasCrmLink(input) && (!actor.crm \|\| ...` (no `createBudget`) → `hasCrmLink(input) && (...` sem o `!actor.crm \|\|` | PEGA em "without the CRM any link is refused" |
| P2 | `budgets.ts`: no `linksAreOurs`, `db.company.findFirst(...)` → `true` | PEGA (a empresa da B passaria) |
| P3 | `budgets.ts`: `where: { id: input.sinapiTableId, ready: true }` → `where: { id: input.sinapiTableId }` | PEGA em "one still importing" |
| P4 | `budgets.ts`: `version: expectedVersion },` → `},` (sem o `version` no `where`) | PEGA em "conflict for the stale one" |
| P5 | `budgets.ts`: a gravação do título ANTES do `updateMany` do rascunho | PEGA ("the stale save wrote nothing, not even the title") |
| P6 | `budgets.ts`: `const links = actor.crm ? {...} : {};` → sempre `{...}` | PEGA em "without the CRM the stored links stay" |
| P7 | `budgets.ts`: `where: { seqYear: year }` → `where: {}` | PEGA no caso do ano (0001/27 viraria 0007/27) |
| P8 | `budgets.ts`: `orderBy: { seqNumber: "desc" }` → `orderBy: { createdAt: "desc" }` | PEGA em "not the newest + 1" (o 0040/26 é o maior, mas foi criado em janeiro: o mais novo é o 0006) |
| P9 | `queries/budgets.ts`: no `link`, `{ id, removed: true }` → `null` | PEGA em "a removed link reads 'removed'" |
| P10 | `queries/budgets.ts`: `crmHidden: !crm && linked` → `crmHidden: false` | PEGA no mesmo caso |
| P11 | `yearly-number.ts`: sem a linha do `pg_advisory_xact_lock` E `budgets.ts`: `attempt >= 2` → `attempt >= 0` | PEGA em "five created at once" (P2002 sobe) |

Registrar também, rodando 3 vezes cada: só sem a trava (o P2002 com nova tentativa pode salvar os cinco: equivalente
ou instável, anotar o que der) e só sem a nova tentativa (equivalente: a trava basta).

Esperado: P1–P11 PEGAM; md5 OK nos três arquivos.

- [ ] **Step 5: validar e commitar**

Run: as validações completas. Esperado: verde; `check:orcamentos:db` com 27.

```bash
git add src/lib/budget/budgets.ts src/lib/queries/budgets.ts scripts/check-orcamentos-db.ts
git commit -F - <<'EOF'
[Orçamentos] - Cria o orçamento com o código, edita o cabeçalho e guarda o padrão

O que muda:
- createBudget: o número "0001/26" pelo takeYearlyNumber (budget_code:<org>), a
  versão 1 em rascunho na tabela pronta, o cliente do CRM conferido na empresa.
- updateBudgetHeader: só com rascunho; o rascunho primeiro, pelo version
  (conflict), depois o título e o cliente, que valem para todas as versões.
- O padrão de BDI e Impostos na mesma linha do BudgetSettings.
- As consultas da lista e do detalhe, com o elo removido sem quebrar.
- Casos 19 a 27 no check:orcamentos:db; mutações no scratchpad.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

### Task 5: as actions e as telas (lista, novo, cabeçalho e padrão da empresa)

**Files:**
- Create: `src/app/actions/budgets.ts`
- Modify: `src/app/[locale]/app/orcamentos/page.tsx`
- Create: `src/app/[locale]/app/orcamentos/new/page.tsx`
- Create: `src/app/[locale]/app/orcamentos/[id]/page.tsx`
- Create: `src/components/orcamentos/budget-form.tsx`
- Create: `src/components/orcamentos/budget-defaults-form.tsx`
- Modify: `src/messages/pt.json`, `src/messages/en.json` (namespace `orcamentos`)
- Modify: `CLAUDE.md` (a contagem do i18n), `docs/guia/04-modulos-e-permissoes.md`, `src/config/modules.ts`

**Interfaces:**
- Consumes: Task 3 (`newBudgetSchema`, `budgetHeaderSchema`, `budgetDefaultsSchema`, os tipos `*Input`,
  `BUDGET_LIST_MAX`, `BUDGET_BDI_MAX`, `BUDGET_TAX_MAX`); Task 4 (`createBudget`, `updateBudgetHeader`,
  `saveBudgetDefaults`, `listBudgets`, `getBudget`, `budgetFormOptions` e os tipos); `formatSinapiMonth`
  (`src/lib/sinapi/format.ts`); `canUseScreen`, `hasRole`, `guardArea`.
- Produces (`src/app/actions/budgets.ts`):
  - `createBudgetAction(input: NewBudgetInput): Promise<{ ok: true; id: string } | { ok: false; error: "unauthorized" |
    "invalid" | "invalid_client" | "table_not_ready" | "unknown" }>`
  - `updateBudgetHeaderAction(budgetId: string, expectedVersion: number, input: BudgetHeaderInput): Promise<{ ok: true;
    version: number } | { ok: false; error: "unauthorized" | "invalid" | "invalid_client" | "not_found" | "no_draft" |
    "conflict" | "unknown" }>`
  - `saveBudgetDefaultsAction(input: BudgetDefaultsInput): Promise<{ ok: true } | { ok: false; error: "unauthorized" |
    "forbidden" | "invalid" | "unknown" }>`

Esta task não tem check automático novo: as actions são finas (a regra está nas Tasks 3 e 4, já cobertas), e a tela
é provada na Task 6. O vermelho daqui é o `typecheck` e o `check:page-guards`.

- [ ] **Step 1: as actions**

`src/app/actions/budgets.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import type { SessionRole } from "@/lib/session";
import { canUseScreen } from "@/lib/access";
import { createBudget, saveBudgetDefaults, updateBudgetHeader, type BudgetActor } from "@/lib/budget/budgets";
import {
  budgetDefaultsSchema,
  budgetHeaderSchema,
  newBudgetSchema,
  type BudgetDefaultsInput,
  type BudgetHeaderInput,
  type NewBudgetInput,
} from "@/lib/budget/rules";

export type BudgetCreateResult =
  | { ok: true; id: string }
  | { ok: false; error: "unauthorized" | "invalid" | "invalid_client" | "table_not_ready" | "unknown" };
export type BudgetHeaderResult =
  | { ok: true; version: number }
  | {
      ok: false;
      error: "unauthorized" | "invalid" | "invalid_client" | "not_found" | "no_draft" | "conflict" | "unknown";
    };
export type BudgetDefaultsResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "forbidden" | "invalid" | "unknown" };

/** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page). The
 *  CRM links need the `crm` screen too, resolved here and never from the client (plan 7c-1, D5). */
async function budgetContext(): Promise<{ organizationId: string; role: SessionRole; actor: BudgetActor } | null> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "orcamentos")) return null;
  return { organizationId: ctx.organizationId, role: ctx.role, actor: { userId: ctx.userId, crm: canUseScreen(ctx, "crm") } };
}

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

/** Creates a budget (anyone with the screen: spec §1, "montar e editar um rascunho"). */
export async function createBudgetAction(input: NewBudgetInput): Promise<BudgetCreateResult> {
  const gate = await budgetContext();
  if (!gate) return { ok: false, error: "unauthorized" };
  const parsed = newBudgetSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    const r = await createBudget(gate.organizationId, gate.actor, parsed.data);
    if (!r.ok) return r;
    revalidatePath("/app/orcamentos");
    return { ok: true, id: r.id };
  } catch (error) {
    console.error("[orcamentos] create failed", error);
    return { ok: false, error: "unknown" };
  }
}

/** Edits the header of the open draft, on the version the screen loaded (`conflict` when someone saved before). */
export async function updateBudgetHeaderAction(
  budgetId: string,
  expectedVersion: number,
  input: BudgetHeaderInput,
): Promise<BudgetHeaderResult> {
  const gate = await budgetContext();
  if (!gate) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId)) return { ok: false, error: "not_found" };
  const parsed = budgetHeaderSchema.safeParse(input);
  if (!parsed.success || !Number.isInteger(expectedVersion) || expectedVersion < 0) return { ok: false, error: "invalid" };
  try {
    const r = await updateBudgetHeader(gate.organizationId, gate.actor, budgetId, expectedVersion, parsed.data);
    if (r.ok) {
      revalidatePath("/app/orcamentos");
      revalidatePath(`/app/orcamentos/${budgetId}`);
    }
    return r;
  } catch (error) {
    console.error("[orcamentos] header failed", budgetId, error);
    return { ok: false, error: "unknown" };
  }
}

/** The company defaults: OWNER/ADMIN (spec §1). */
export async function saveBudgetDefaultsAction(input: BudgetDefaultsInput): Promise<BudgetDefaultsResult> {
  const gate = await budgetContext();
  if (!gate) return { ok: false, error: "unauthorized" };
  if (!hasRole(gate.role, "ADMIN")) return { ok: false, error: "forbidden" };
  const parsed = budgetDefaultsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    await saveBudgetDefaults(gate.organizationId, parsed.data);
    revalidatePath("/app/orcamentos");
    return { ok: true };
  } catch (error) {
    console.error("[orcamentos] defaults failed", error);
    return { ok: false, error: "unknown" };
  }
}
```

- [ ] **Step 2: os textos**

No `pt.json`, o namespace `orcamentos` passa a ser (as 4 chaves de hoje ficam iguais; as outras são novas, inseridas
como texto, sem reescrever o arquivo):

```json
"orcamentos": {
  "title": "Orçamentos",
  "subtitle": "Orçamentos de obra com as composições e os preços da tabela SINAPI.",
  "empty": "Nenhum orçamento ainda.",
  "goSinapi": "Ver as tabelas SINAPI",
  "new": "Novo orçamento",
  "noTables": "Para criar um orçamento, suba antes uma tabela SINAPI.",
  "truncated": "Mostrando os {n} orçamentos mais novos.",
  "col": {
    "code": "Código",
    "title": "Título",
    "client": "Cliente",
    "table": "Tabela",
    "version": "Versão",
    "total": "Preço total",
    "createdAt": "Criado em"
  },
  "status": { "DRAFT": "Rascunho", "APPROVED": "Aprovada" },
  "versionLabel": "v{number} · {status}",
  "client": {
    "removed": {
      "opportunity": "oportunidade removida",
      "company": "empresa removida",
      "contact": "contato removido"
    },
    "crm": "Vinculado ao CRM"
  },
  "defaults": {
    "title": "Padrão da empresa",
    "hint": "Vêm preenchidos em todo orçamento novo e podem ser mudados em cada um.",
    "save": "Salvar padrão",
    "error": {
      "forbidden": "Só o dono e os administradores mudam o padrão.",
      "invalid": "Confira os valores: BDI de 0 a 100% e Impostos de 0 a 50%, com até 2 casas.",
      "unknown": "Não deu para salvar. Tente de novo."
    }
  },
  "form": {
    "newTitle": "Novo orçamento",
    "editTitle": "Cabeçalho",
    "title": "Título",
    "opportunity": "Oportunidade",
    "company": "Empresa",
    "contact": "Contato",
    "clientName": "Cliente (nome)",
    "clientNameHint": "Use quando o cliente não está no CRM.",
    "table": "Tabela SINAPI",
    "tableHint": "Estado, mês e regime. Não muda depois de criado.",
    "bdi": "BDI (%)",
    "tax": "Impostos (%)",
    "limits": "BDI de 0 a 100% e Impostos de 0 a 50%, com até 2 casas.",
    "create": "Criar orçamento",
    "save": "Salvar cabeçalho",
    "cancel": "Cancelar",
    "error": {
      "unauthorized": "Você não tem acesso aos orçamentos.",
      "invalid": "Confira os campos: o título é obrigatório; BDI de 0 a 100% e Impostos de 0 a 50%, com até 2 casas.",
      "invalid_client": "O cliente escolhido não é desta empresa ou não existe mais.",
      "table_not_ready": "A tabela escolhida não está pronta ou não existe mais.",
      "not_found": "O orçamento não foi encontrado.",
      "no_draft": "Este orçamento não tem rascunho aberto.",
      "conflict": "Outra pessoa salvou este orçamento antes. Recarregue a página para ver a versão nova.",
      "unknown": "Não deu para salvar. Tente de novo."
    }
  },
  "detail": {
    "back": "Voltar",
    "client": "Cliente",
    "table": "Tabela",
    "bdi": "BDI",
    "tax": "Impostos",
    "versions": "Versões",
    "cost": "Custo",
    "price": "Preço",
    "building": "A montagem do orçamento (etapas, serviços e totais) chega na próxima etapa.",
    "noDraft": "Sem rascunho aberto: o cabeçalho não se edita.",
    "crmHidden": "Vinculado ao CRM (sem acesso para ver o nome)."
  }
}
```

No `en.json`, as mesmas chaves:

```json
"orcamentos": {
  "title": "Budgets",
  "subtitle": "Construction budgets with the SINAPI table's compositions and prices.",
  "empty": "No budgets yet.",
  "goSinapi": "See the SINAPI tables",
  "new": "New budget",
  "noTables": "To create a budget, upload a SINAPI table first.",
  "truncated": "Showing the {n} newest budgets.",
  "col": {
    "code": "Code",
    "title": "Title",
    "client": "Client",
    "table": "Table",
    "version": "Version",
    "total": "Total price",
    "createdAt": "Created on"
  },
  "status": { "DRAFT": "Draft", "APPROVED": "Approved" },
  "versionLabel": "v{number} · {status}",
  "client": {
    "removed": {
      "opportunity": "opportunity removed",
      "company": "company removed",
      "contact": "contact removed"
    },
    "crm": "Linked to the CRM"
  },
  "defaults": {
    "title": "Company defaults",
    "hint": "They come filled in every new budget and can be changed in each one.",
    "save": "Save defaults",
    "error": {
      "forbidden": "Only the owner and the admins change the defaults.",
      "invalid": "Check the values: BDI from 0 to 100% and taxes from 0 to 50%, with up to 2 decimals.",
      "unknown": "Could not save. Try again."
    }
  },
  "form": {
    "newTitle": "New budget",
    "editTitle": "Header",
    "title": "Title",
    "opportunity": "Opportunity",
    "company": "Company",
    "contact": "Contact",
    "clientName": "Client (name)",
    "clientNameHint": "Use it when the client is not in the CRM.",
    "table": "SINAPI table",
    "tableHint": "State, month and regime. It does not change after creation.",
    "bdi": "BDI (%)",
    "tax": "Taxes (%)",
    "limits": "BDI from 0 to 100% and taxes from 0 to 50%, with up to 2 decimals.",
    "create": "Create budget",
    "save": "Save header",
    "cancel": "Cancel",
    "error": {
      "unauthorized": "You do not have access to the budgets.",
      "invalid": "Check the fields: the title is required; BDI from 0 to 100% and taxes from 0 to 50%, with up to 2 decimals.",
      "invalid_client": "The chosen client is not from this company or no longer exists.",
      "table_not_ready": "The chosen table is not ready or no longer exists.",
      "not_found": "The budget was not found.",
      "no_draft": "This budget has no open draft.",
      "conflict": "Someone else saved this budget first. Reload the page to see the new version.",
      "unknown": "Could not save. Try again."
    }
  },
  "detail": {
    "back": "Back",
    "client": "Client",
    "table": "Table",
    "bdi": "BDI",
    "tax": "Taxes",
    "versions": "Versions",
    "cost": "Cost",
    "price": "Price",
    "building": "Building the budget (stages, services and totals) comes in the next step.",
    "noDraft": "No open draft: the header cannot be edited.",
    "crmHidden": "Linked to the CRM (no access to see the name)."
  }
}
```

São 58 chaves novas (as folhas): `new`, `noTables`, `truncated` (3); `col.*` (7); `status.*` (2); `versionLabel`
(1); `client.*` (4); `defaults.*` (6); `form.*` (24); `detail.*` (11). Todas são usadas pelas telas abaixo.

Run: a contagem das chaves da Task 2. Esperado: `4529 4529 0 0` (4471 da Task 2 + 58).

- [ ] **Step 3: `src/components/orcamentos/budget-form.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { SearchSelect } from "@/components/ui/search-select";
import { useNotify } from "@/components/ui/toast";
import { Link, useRouter } from "@/i18n/navigation";
import { createBudgetAction, updateBudgetHeaderAction } from "@/app/actions/budgets";
import { BUDGET_BDI_MAX, BUDGET_TAX_MAX } from "@/lib/budget/rules";

type Option = { id: string; name: string };
type OpportunityOption = Option & { companyId: string | null; contactId: string | null };

export type BudgetFormValues = {
  title: string;
  opportunityId: string;
  companyId: string;
  contactId: string;
  clientName: string;
  sinapiTableId: string;
  bdi: string;
  tax: string;
};

/**
 * The budget header (spec §3): create (no `budgetId`) or edit the open draft (`budgetId` + `version`, the draft's
 * optimistic version). The CRM selects only appear with `crm` (resolved by the page: canUseScreen(ctx, "crm")); the
 * table is chosen only on create (labels built by the page). The server checks everything again.
 */
export function BudgetForm({
  budgetId,
  version,
  defaults,
  crm,
  tables,
  tableLabel,
  opportunities,
  companies,
  contacts,
}: {
  budgetId?: string;
  version?: number;
  defaults: BudgetFormValues;
  crm: boolean;
  tables: Option[];
  tableLabel?: string;
  opportunities: OpportunityOption[];
  companies: Option[];
  contacts: Option[];
}) {
  const t = useTranslations("orcamentos.form");
  const router = useRouter();
  const notify = useNotify();
  const [values, setValues] = useState(defaults);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof BudgetFormValues) => (v: string) => setValues((p) => ({ ...p, [k]: v }));

  function pickOpportunity(id: string) {
    const o = opportunities.find((x) => x.id === id);
    setValues((p) => ({
      ...p,
      opportunityId: id,
      companyId: o?.companyId ?? p.companyId,
      contactId: o?.contactId ?? p.contactId,
    }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const header = {
      title: values.title,
      opportunityId: crm ? values.opportunityId : "",
      companyId: crm ? values.companyId : "",
      contactId: crm ? values.contactId : "",
      clientName: values.clientName,
      bdi: Number(values.bdi.replace(",", ".")),
      tax: Number(values.tax.replace(",", ".")),
    };
    start(async () => {
      if (budgetId === undefined) {
        const r = await createBudgetAction({ ...header, sinapiTableId: values.sinapiTableId });
        if (r.ok) router.push(`/app/orcamentos/${r.id}`);
        else setError(t(`error.${r.error}`));
        return;
      }
      const r = await updateBudgetHeaderAction(budgetId, version ?? 0, header);
      if (r.ok) {
        notify("saved");
        router.refresh();
      } else setError(t(`error.${r.error}`));
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div>
        <Label htmlFor="budget-title">{t("title")}</Label>
        <Input id="budget-title" value={values.title} onChange={(e) => set("title")(e.target.value)} maxLength={160} required />
      </div>

      {crm ? (
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <Label htmlFor="budget-opportunity">{t("opportunity")}</Label>
            <SearchSelect id="budget-opportunity" options={opportunities} value={values.opportunityId} onChange={pickOpportunity} />
          </div>
          <div>
            <Label htmlFor="budget-company">{t("company")}</Label>
            <SearchSelect id="budget-company" options={companies} value={values.companyId} onChange={set("companyId")} />
          </div>
          <div>
            <Label htmlFor="budget-contact">{t("contact")}</Label>
            <SearchSelect id="budget-contact" options={contacts} value={values.contactId} onChange={set("contactId")} />
          </div>
        </div>
      ) : null}

      <div>
        <Label htmlFor="budget-client-name">{t("clientName")}</Label>
        <Input
          id="budget-client-name"
          value={values.clientName}
          onChange={(e) => set("clientName")(e.target.value)}
          maxLength={160}
        />
        <p className="mt-1 text-xs text-muted-foreground">{t("clientNameHint")}</p>
      </div>

      <div>
        <Label htmlFor="budget-table">{t("table")}</Label>
        {budgetId === undefined ? (
          <select
            id="budget-table"
            value={values.sinapiTableId}
            onChange={(e) => set("sinapiTableId")(e.target.value)}
            required
            className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11"
          >
            {tables.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-sm">{tableLabel}</p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">{t("tableHint")}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor="budget-bdi">{t("bdi")}</Label>
          <Input
            id="budget-bdi"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_BDI_MAX}
            value={values.bdi}
            onChange={(e) => set("bdi")(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor="budget-tax">{t("tax")}</Label>
          <Input
            id="budget-tax"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_TAX_MAX}
            value={values.tax}
            onChange={(e) => set("tax")(e.target.value)}
            required
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("limits")}</p>

      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {budgetId === undefined ? t("create") : t("save")}
        </Button>
        {budgetId === undefined ? (
          <Link href="/app/orcamentos" className={buttonVariants({ variant: "outline" })}>
            {t("cancel")}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
```

- [ ] **Step 4: `src/components/orcamentos/budget-defaults-form.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { useNotify } from "@/components/ui/toast";
import { useRouter } from "@/i18n/navigation";
import { saveBudgetDefaultsAction } from "@/app/actions/budgets";
import { BUDGET_BDI_MAX, BUDGET_TAX_MAX } from "@/lib/budget/rules";

/** The company defaults (OWNER/ADMIN; the page only renders it for them and the action checks again). */
export function BudgetDefaultsForm({ bdi, tax }: { bdi: string; tax: string }) {
  const t = useTranslations("orcamentos");
  const notify = useNotify();
  const router = useRouter();
  const [values, setValues] = useState({ bdi, tax });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await saveBudgetDefaultsAction({
        bdi: Number(values.bdi.replace(",", ".")),
        tax: Number(values.tax.replace(",", ".")),
      });
      if (r.ok) {
        notify("saved");
        router.refresh();
      } else setError(t(`defaults.error.${r.error === "unauthorized" ? "forbidden" : r.error}`));
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="font-semibold">{t("defaults.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("defaults.hint")}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="defaults-bdi">{t("form.bdi")}</Label>
          <Input
            id="defaults-bdi"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_BDI_MAX}
            value={values.bdi}
            onChange={(e) => setValues((p) => ({ ...p, bdi: e.target.value }))}
            className="w-32"
            required
          />
        </div>
        <div>
          <Label htmlFor="defaults-tax">{t("form.tax")}</Label>
          <Input
            id="defaults-tax"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_TAX_MAX}
            value={values.tax}
            onChange={(e) => setValues((p) => ({ ...p, tax: e.target.value }))}
            className="w-32"
            required
          />
        </div>
        <Button type="submit" variant="outline" disabled={pending}>
          {t("defaults.save")}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </form>
  );
}
```

- [ ] **Step 5: as páginas**

`src/app/[locale]/app/orcamentos/page.tsx` (substitui o arquivo, mantendo o fim de linha de hoje):

```tsx
import { getTranslations } from "next-intl/server";
import { hasRole, requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { budgetFormOptions, listBudgets, type BudgetClient } from "@/lib/queries/budgets";
import { BUDGET_LIST_MAX } from "@/lib/budget/rules";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { BudgetDefaultsForm } from "@/components/orcamentos/budget-defaults-form";

export const dynamic = "force-dynamic";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** The budget list (spec 2026-12-08 §3; plan 7c-1, D10) and, for OWNER/ADMIN, the company defaults. */
export default async function OrcamentosPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "orcamentos", locale);
  const t = await getTranslations("orcamentos");
  const ts = await getTranslations("sinapi");
  const admin = hasRole(ctx.role, "ADMIN");
  const crm = canUseScreen(ctx, "crm");
  // The ready tables and the defaults; `false`: the list needs no CRM options.
  const [rows, options] = await Promise.all([listBudgets(ctx.organizationId, crm), budgetFormOptions(ctx.organizationId, false)]);
  const hasTable = options.tables.length > 0;
  const defaults = admin ? options.defaults : null;
  const client = (c: BudgetClient) =>
    c === null ? "—" : c.kind === "name" ? c.text : c.kind === "crm" ? t("client.crm") : t(`client.removed.${c.what}`);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {hasTable ? (
          <Link href="/app/orcamentos/new" className={buttonVariants()}>
            {t("new")}
          </Link>
        ) : null}
      </div>

      {defaults ? <BudgetDefaultsForm bdi={defaults.bdi} tax={defaults.tax} /> : null}

      {!hasTable ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-6 text-center text-muted-foreground">
          <p>{t("noTables")}</p>
          {canUseScreen(ctx, "sinapi") ? (
            <Link href="/app/sinapi" className={buttonVariants({ variant: "outline" })}>
              {t("goSinapi")}
            </Link>
          ) : null}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">{t("col.code")}</th>
                <th className="px-5 py-3 font-medium">{t("col.title")}</th>
                <th className="px-5 py-3 font-medium">{t("col.client")}</th>
                <th className="px-5 py-3 font-medium">{t("col.table")}</th>
                <th className="px-5 py-3 font-medium">{t("col.version")}</th>
                <th className="px-5 py-3 text-right font-medium">{t("col.total")}</th>
                <th className="px-5 py-3 font-medium">{t("col.createdAt")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <td className="px-5 py-3 font-medium tabular-nums">
                    <Link href={`/app/orcamentos/${r.id}`} className="hover:underline">
                      {r.code}
                    </Link>
                  </td>
                  <td className="px-5 py-3">
                    <Link href={`/app/orcamentos/${r.id}`} className="hover:underline">
                      {r.title}
                    </Link>
                  </td>
                  <td className="px-5 py-3">{client(r.client)}</td>
                  <td className="px-5 py-3 whitespace-nowrap">
                    {r.table.uf} · <span className="tabular-nums">{formatSinapiMonth(r.table.month)}</span> ·{" "}
                    {ts(`regime.${r.table.regime}`)}
                  </td>
                  <td className="px-5 py-3 whitespace-nowrap">
                    {t("versionLabel", { number: r.latest.number, status: t(`status.${r.latest.status}`) })}
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums">{brl(r.latest.totalPrice)}</td>
                  <td className="px-5 py-3 tabular-nums">{day(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === BUDGET_LIST_MAX ? (
        <p className="text-xs text-muted-foreground">{t("truncated", { n: BUDGET_LIST_MAX })}</p>
      ) : null}
    </>
  );
}
```

`src/app/[locale]/app/orcamentos/new/page.tsx`:

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { resolveLocale } from "@/i18n/routing";
import { redirect } from "@/i18n/navigation";
import { budgetFormOptions } from "@/lib/queries/budgets";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { BudgetForm } from "@/components/orcamentos/budget-form";

export const dynamic = "force-dynamic";

/** New budget: anyone with the screen (spec §1). Without a ready SINAPI table there is nothing to price from, so the
 *  list is where the way to "Tabelas SINAPI" is shown (plan 7c-1, D8). */
export default async function NewBudgetPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "orcamentos", locale);
  const crm = canUseScreen(ctx, "crm");
  const options = await budgetFormOptions(ctx.organizationId, crm);
  if (options.tables.length === 0) redirect({ href: "/app/orcamentos", locale });
  const t = await getTranslations("orcamentos");
  const ts = await getTranslations("sinapi");
  const tables = options.tables.map((x) => ({
    id: x.id,
    name: `${x.uf} · ${formatSinapiMonth(x.month)} · ${ts(`regime.${x.regime}`)}`,
  }));
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{t("form.newTitle")}</h1>
      <BudgetForm
        crm={crm}
        tables={tables}
        opportunities={options.opportunities}
        companies={options.companies}
        contacts={options.contacts}
        defaults={{
          title: "",
          opportunityId: "",
          companyId: "",
          contactId: "",
          clientName: "",
          sinapiTableId: tables[0]?.id ?? "",
          bdi: options.defaults.bdi,
          tax: options.defaults.tax,
        }}
      />
    </>
  );
}
```

`src/app/[locale]/app/orcamentos/[id]/page.tsx`:

```tsx
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { resolveLocale } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { budgetFormOptions, getBudget, type BudgetTableRef, type CrmLink } from "@/lib/queries/budgets";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { BudgetForm } from "@/components/orcamentos/budget-form";

export const dynamic = "force-dynamic";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const kept = (l: CrmLink | null) => (l && !("removed" in l) ? l.id : "");

/** One budget: the header (editable while a draft is open, plan 7c-1, D6) and its versions. The building of the
 *  budget (stages, services, totals) arrives in 7c-2. */
export default async function BudgetPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: raw, id } = await params;
  const locale = resolveLocale(raw);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "orcamentos", locale);
  const crm = canUseScreen(ctx, "crm");
  const budget = await getBudget(ctx.organizationId, id, crm);
  if (!budget) notFound();
  const t = await getTranslations("orcamentos");
  const ts = await getTranslations("sinapi");
  const tableLabel = (x: BudgetTableRef) => `${x.uf} · ${formatSinapiMonth(x.month)} · ${ts(`regime.${x.regime}`)}`;
  const linkText = (l: CrmLink | null, what: "opportunity" | "company" | "contact") =>
    l === null ? null : "removed" in l ? t(`client.removed.${what}`) : l.name;
  const client = [
    linkText(budget.opportunity, "opportunity"),
    linkText(budget.company, "company"),
    linkText(budget.contact, "contact"),
    budget.clientName,
    budget.crmHidden ? t("detail.crmHidden") : null,
  ].filter((x): x is string => Boolean(x));
  const options = budget.draft && crm ? await budgetFormOptions(ctx.organizationId, true) : null;

  return (
    <>
      <div>
        <Link href="/app/orcamentos" className="text-sm text-muted-foreground hover:underline">
          ← {t("detail.back")}
        </Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">
          <span className="tabular-nums">{budget.code}</span> · {budget.title}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("detail.client")}: {client.length ? client.join(" · ") : "—"}
        </p>
      </div>

      {budget.draft ? <h2 className="font-semibold">{t("form.editTitle")}</h2> : null}
      {budget.draft ? (
        <BudgetForm
          budgetId={budget.id}
          version={budget.draft.version}
          crm={crm}
          tables={[]}
          tableLabel={tableLabel(budget.draft.table)}
          opportunities={options?.opportunities ?? []}
          companies={options?.companies ?? []}
          contacts={options?.contacts ?? []}
          defaults={{
            title: budget.title,
            opportunityId: kept(budget.opportunity),
            companyId: kept(budget.company),
            contactId: kept(budget.contact),
            clientName: budget.clientName ?? "",
            sinapiTableId: budget.draft.table.id,
            bdi: budget.draft.bdi,
            tax: budget.draft.tax,
          }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t("detail.noDraft")}</p>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">{t("detail.versions")}</h2>
        <ul className="flex flex-col gap-2">
          {budget.versions.map((v) => (
            <li key={v.id} className="rounded-xl border border-border bg-card p-4 text-sm">
              <p className="font-medium">{t("versionLabel", { number: v.number, status: t(`status.${v.status}`) })}</p>
              <p className="text-muted-foreground">
                {t("detail.table")}: {tableLabel(v.table)} · {t("detail.bdi")}: {v.bdi}% · {t("detail.tax")}: {v.tax}% ·{" "}
                {t("detail.cost")}: <span className="tabular-nums">{brl(v.totalCost)}</span> · {t("detail.price")}:{" "}
                <span className="tabular-nums">{brl(v.totalPrice)}</span>
              </p>
            </li>
          ))}
        </ul>
      </section>

      <p className="rounded-xl border border-dashed border-border p-6 text-center text-muted-foreground">
        {t("detail.building")}
      </p>
    </>
  );
}
```

Run: `npm run typecheck && npm run lint && npm run check:page-guards`
Esperado: limpos (o `check:page-guards` acha o `guardArea` nas duas páginas novas).

- [ ] **Step 6: os guias e o módulo**

- `docs/guia/04-modulos-e-permissoes.md`, no trecho do Orçamentos (o que hoje cita as telas `orcamentos` e `sinapi`):
  "Quem tem a tela `orcamentos` cria um orçamento e edita o cabeçalho do rascunho (`src/app/actions/budgets.ts`); o
  padrão de BDI e Impostos é OWNER/ADMIN (`saveBudgetDefaultsAction`). Os seletores de oportunidade, empresa e contato
  só aparecem com a tela `crm` (`canUseScreen(ctx, "crm")`, resolvido no server e passado como prop), e a action recusa
  qualquer elo do CRM sem ela (`invalid_client`)."
- `src/config/modules.ts`, em `features` do `orcamentos`, depois do item "Tabelas SINAPI":

  ```ts
      {
        title: "Orçamento",
        desc: "Código anual, o cliente do CRM ou digitado, a tabela SINAPI de um mês, estado e regime, e o BDI e os Impostos, com o padrão da empresa.",
      },
  ```

- `CLAUDE.md`: "(4470 hoje)" → o número que a contagem do Step 2 imprimiu (a Task 2 já somou 1).

- [ ] **Step 7: validar e commitar**

Run: as validações completas e a contagem das chaves. Esperado: verde; `N N 0 0`.

```bash
git add src/app/actions/budgets.ts "src/app/[locale]/app/orcamentos" src/components/orcamentos \
  src/messages/pt.json src/messages/en.json CLAUDE.md docs/guia/04-modulos-e-permissoes.md src/config/modules.ts
git commit -F - <<'EOF'
[Orçamentos] - Mostra a lista, o novo orçamento, o cabeçalho e o padrão da empresa

O que muda:
- Actions: criar (quem tem a tela), editar o cabeçalho do rascunho (conflict pelo
  version) e o padrão de BDI e Impostos (OWNER/ADMIN).
- Telas: a lista com cliente, tabela, versão e total; o novo orçamento; o
  cabeçalho com as versões. A montagem chega no 7c-2.
- O CRM só com a tela crm, resolvido no server.
- i18n nos dois idiomas, guia 04, CLAUDE.md e o texto do módulo.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

### Task 6: prova ponta a ponta na tela (dono e MEMBRO), as chamadas do membro e o PR em rascunho

Antes desta task: avisar o auditor e só então pedir ao Eduardo, pela caixa, o OK para:
1. a semente no Postgres local (com o usuário MEMBER sintético e o JWT dele);
2. o Chrome de automação clicando o que grava no banco LOCAL: o padrão, criar e editar orçamentos (dono e membro),
   tentar apagar a tabela em uso;
3. o push e o PR em rascunho.
Nada na produção. Tela de login: parar e pedir ao Eduardo; nunca digitar senha.

**Files (só no scratchpad, nada no repositório):**
- `$S/7c1/seed-7c1.js` (modos `info`, `up`, `drop-opp`, `down`)
- `$S/7c1/7c1_tela.py` (fases `dono`, `conflito`, `em-uso`, `removida`, `en`, `membro`, `ids`)
- `$S/7c1/member-cookie.txt` (o header `Cookie` do membro; criado pelo `up`, apagado pelo `down`, nunca impresso)
- `$S/7c1/action-ids.json` (os ids das actions lidos dos chunks; não são segredo)

- [ ] **Step 1: a semente**

`$S/7c1/seed-7c1.js`:

```js
// Prova na tela do Orçamentos 7c-1, só no Postgres local (localhost:5433), na "MétodoAI Demo".
// node seed-7c1.js info      → as contagens da Demo: orçamentos, sinapi_*, budget_settings, o CRM "TESTE-7C1" e o membro
// node seed-7c1.js up        → recusa se algo não for 0; instala o módulo orcamentos se faltar (ACTIVE); cria uma tabela
//                              pronta (SP · 10/2026 · Onerado), o CRM sintético (empresa, contato, funil, etapa e
//                              oportunidade "TESTE-7C1") e o usuário MEMBER "TESTE-7C1 Membro", sem senha; grava o JWT
//                              da sessão dele, válido por 2 h, em member-cookie.txt, SEM imprimir
// node seed-7c1.js drop-opp  → apaga só a oportunidade sintética (para a tela mostrar "oportunidade removida")
// node seed-7c1.js down      → apaga os orçamentos e o padrão da Demo, a tabela, o CRM sintético, o membro, o cookie e o
//                              módulo, se o up o instalou
// Rodar da raiz do repositório com NODE_PATH="$PWD/node_modules" (usa o .env de lá, sem imprimir nada dele).
// O JWT vale 2 h e é apagado no down: se o SESSION_SECRET local fosse igual ao de produção, ele passaria na assinatura
// lá (exigência B5 do auditor).
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { SignJWT } = require("jose");

const url = new URL(process.env.DATABASE_URL);
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "5433") {
  console.log("Recusado: o banco não é o Postgres local (localhost:5433).");
  process.exit(1);
}
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const MOD = "orcamentos";
const TAG = "TESTE-7C1";
const EMAIL = "membro-7c1@metodo.local";
const STATE = path.join(__dirname, "7c1-state.json");
const COOKIE = path.join(__dirname, "member-cookie.txt");
const load = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : null);

async function demo() {
  const org = await prisma.organization.findFirst({ where: { name: "MétodoAI Demo" }, select: { id: true } });
  if (!org) throw new Error("a MétodoAI Demo não existe no banco local");
  return org.id;
}

async function counts(organizationId) {
  const where = { organizationId };
  return {
    orcamentos: await prisma.budget.count({ where }),
    versoes: await prisma.budgetVersion.count({ where }),
    importacoes: await prisma.sinapiImport.count({ where }),
    tabelas: await prisma.sinapiTable.count({ where }),
    padrao: await prisma.budgetSettings.count({ where }),
    crm: await prisma.company.count({ where: { organizationId, name: { startsWith: TAG } } }),
    membro: await prisma.user.count({ where: { email: EMAIL } }),
    cookie: fs.existsSync(COOKIE),
  };
}

async function up(organizationId) {
  const c = await counts(organizationId);
  if (Object.values(c).some((v) => v !== 0 && v !== false)) {
    console.log("Recusado: a Demo não está vazia para o teste:", JSON.stringify(c));
    process.exit(1);
  }
  if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET não existe no .env local");
  const st = { organizationId, installed: false };
  const mod = await prisma.organizationModule.findFirst({ where: { organizationId, moduleId: MOD } });
  if (!mod) {
    await prisma.organizationModule.create({ data: { organizationId, moduleId: MOD, status: "ACTIVE" } });
    st.installed = true;
  } else if (mod.status !== "ACTIVE") {
    throw new Error("o módulo orcamentos está DORMANT na Demo: parar e avisar");
  }
  const month = new Date("2026-10-01T00:00:00Z");
  const imp = await prisma.sinapiImport.create({
    data: { organizationId, month, ufs: ["SP"], regimes: ["ONERADO"], status: "READY", createdById: "seed-7c1" },
  });
  const table = await prisma.sinapiTable.create({
    data: {
      organizationId,
      month,
      uf: "SP",
      regime: "ONERADO",
      importId: imp.id,
      ready: true,
      inputCount: 6,
      compositionCount: 4,
      noCostCount: 1,
      createdById: "seed-7c1",
    },
  });
  const company = await prisma.company.create({ data: { organizationId, name: `${TAG} Cliente` } });
  const contact = await prisma.contact.create({ data: { organizationId, name: `${TAG} Contato`, companyId: company.id } });
  const pipeline = await prisma.pipeline.create({ data: { organizationId, name: `${TAG} Funil`, order: 99, isDefault: false } });
  const stage = await prisma.stage.create({ data: { organizationId, pipelineId: pipeline.id, name: `${TAG} Etapa`, order: 0 } });
  const opp = await prisma.opportunity.create({
    data: {
      organizationId,
      pipelineId: pipeline.id,
      stageId: stage.id,
      title: `${TAG} Obra`,
      companyId: company.id,
      contactId: contact.id,
    },
  });
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} Membro` } });
  await prisma.membership.create({ data: { organizationId, userId: user.id, role: "MEMBER" } });
  const token = await new SignJWT({ userId: user.id, organizationId, role: "MEMBER", sv: user.sessionVersion ?? 0 })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(new TextEncoder().encode(process.env.SESSION_SECRET));
  fs.writeFileSync(COOKIE, `Cookie: session=${token}\n`, { mode: 0o600 });
  Object.assign(st, {
    importId: imp.id,
    tableId: table.id,
    companyId: company.id,
    contactId: contact.id,
    pipelineId: pipeline.id,
    stageId: stage.id,
    opportunityId: opp.id,
    userId: user.id,
  });
  fs.writeFileSync(STATE, JSON.stringify(st));
  console.log("up ok: tabela, CRM sintético e membro criados; o cookie do membro foi gravado (não impresso).");
}

async function down(organizationId) {
  const st = load();
  const where = { organizationId };
  await prisma.budget.deleteMany({ where });
  await prisma.budgetSettings.deleteMany({ where });
  await prisma.sinapiPrice.deleteMany({ where });
  await prisma.sinapiTable.deleteMany({ where });
  await prisma.sinapiItem.deleteMany({ where });
  await prisma.sinapiRecipeLine.deleteMany({ where });
  await prisma.sinapiImport.deleteMany({ where });
  if (st) {
    await prisma.opportunity.deleteMany({ where: { organizationId, id: st.opportunityId } });
    await prisma.stage.deleteMany({ where: { organizationId, id: st.stageId } });
    await prisma.pipeline.deleteMany({ where: { organizationId, id: st.pipelineId } });
    await prisma.contact.deleteMany({ where: { organizationId, id: st.contactId } });
    await prisma.company.deleteMany({ where: { organizationId, id: st.companyId } });
    await prisma.membership.deleteMany({ where: { organizationId, userId: st.userId } });
    await prisma.user.deleteMany({ where: { id: st.userId, email: EMAIL } });
    if (st.installed) await prisma.organizationModule.deleteMany({ where: { organizationId, moduleId: MOD } });
  }
  fs.rmSync(COOKIE, { force: true });
  fs.rmSync(STATE, { force: true });
}

(async () => {
  const mode = process.argv[2];
  const org = await demo();
  if (mode === "up") await up(org);
  else if (mode === "drop-opp") {
    const st = load();
    await prisma.opportunity.deleteMany({ where: { organizationId: org, id: st.opportunityId } });
  } else if (mode === "down") await down(org);
  else if (mode !== "info") throw new Error("modo: info | up | drop-opp | down");
  console.log(JSON.stringify({ modulo: (await prisma.organizationModule.findFirst({ where: { organizationId: org, moduleId: MOD } }))?.status ?? null, ...(await counts(org)) }, null, 1));
})()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
```

Campos conferidos no schema em 14/12: `Contact.companyId`, `User.sessionVersion` (default 0),
`OrganizationModule.status`, `Opportunity.companyId`/`contactId`, `Stage.order`, `Pipeline.isDefault`.

Run (da raiz, com `NODE_PATH="$PWD/node_modules"`): `node "$S/7c1/seed-7c1.js" info`, depois `up`.
Esperado: o `info` com tudo 0 e `cookie: false`; o `up` termina com "up ok", e o `info` dele mostra `tabelas: 1`,
`crm: 1`, `membro: 1`, `cookie: true`. Nenhum token na saída.

- [ ] **Step 2: o servidor e a rota sem sessão**

`npm run dev` em segundo plano (log em `$S/7c1/dev-server.log`). Se a página entrar em laço de recarga, é o cache do
Turbopack (11/12): parar a 3000 e apagar só `.next/dev`.

Run: `curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/sinapi/imports`
Esperado: `401`.

- [ ] **Step 3: a tela do dono**

`$S/7c1/7c1_tela.py` usa os mesmos ajudantes do `7b2_tela.py` (`front`, `shot`, `wait`, `open_path`, `table_rows`,
`click_text`, `alert_text`), mais:

```python
def type_into(selector, text):
    """Focuses the field and types like a person (SearchSelect only opens its list on real input)."""
    ok = js("(() => { const e = document.querySelector(%s); if (!e) return false; e.focus(); e.select && e.select(); return true; })()" % json.dumps(selector))
    assert ok, f"sem o campo {selector}"
    cdp("Input.insertText", text=text)
    time.sleep(0.4)

def press_enter():
    for t in ("keyDown", "keyUp"):
        cdp("Input.dispatchKeyEvent", type=t, key="Enter", code="Enter", windowsVirtualKeyCode=13)
    time.sleep(0.4)

def value_of(selector):
    return js("(document.querySelector(%s) || {}).value ?? null" % json.dumps(selector))
```

As fases e o que cada uma confere (`PHASE = "..."`, como no 7b-2):
- `dono`:
  - `/pt/app/orcamentos`: "Nenhum orçamento ainda.", o link "Novo orçamento" e o "Padrão da empresa";
  - o padrão BDI 22,5 e Impostos 6 + "Salvar padrão"; ao recarregar, os campos dizem `22.50` e `6.00`;
  - `/pt/app/orcamentos/new`: BDI `22.50`, Impostos `6.00`; a tabela "SP · 10/2026 · Onerado (sem desoneração)";
  - o título "TESTE-7C1 Casa térrea"; na oportunidade, digitar "TESTE-7C1 Obra" e Enter: a empresa e o contato se
    preenchem com "TESTE-7C1 Cliente" e "TESTE-7C1 Contato";
  - "Criar orçamento" leva a `/app/orcamentos/<id>`, com o título "0001/26 · TESTE-7C1 Casa térrea" e o cliente com
    a oportunidade, a empresa e o contato;
  - no cabeçalho, o título "TESTE-7C1 Casa térrea (rev)" e o BDI 30 + "Salvar cabeçalho": recarregada, a página mostra
    o título novo e "BDI: 30.00%" na v1;
  - a lista: `0001/26 | TESTE-7C1 Casa térrea (rev) | TESTE-7C1 Cliente | SP · 10/2026 · Onerado (sem desoneração) |
    v1 · Rascunho | R$ 0,00 | <hoje>`.
- `conflito`: o mesmo orçamento aberto em duas abas; salvar o título "A" na primeira; na segunda (versão velha),
  salvar o título "B" mostra "Outra pessoa salvou este orçamento antes. Recarregue a página para ver a versão nova.",
  e a página recarregada mostra "A".
- `em-uso`: em `/pt/app/sinapi`, apagar "SP · 10/2026 · Onerado (sem desoneração)" pede a confirmação e mostra "Esta
  tabela é usada por um orçamento e não pode ser apagada."; a lista continua com 1 linha.
- `removida`: depois de `node seed-7c1.js drop-opp`, a página do orçamento mostra "oportunidade removida" no cliente,
  sem quebrar, e o campo da oportunidade vem vazio no cabeçalho.
- `en`: `/en/app/orcamentos` mostra "Budgets", "New budget", "Company defaults" e "v1 · Draft"; no fim, volta ao pt.

- [ ] **Step 4: o membro, numa janela isolada**

A fase `membro` abre um contexto isolado do Chrome de automação, põe nele o cookie do membro (lido do arquivo, nunca
impresso) e só então navega; a sessão do dono, no contexto normal, não muda:

```python
if PHASE == "membro":
    raw = open(SD + "/member-cookie.txt", encoding="utf-8").read().strip()
    token = raw.split("session=", 1)[1]
    bc = cdp("Target.createBrowserContext")["browserContextId"]
    tid = cdp("Target.createTarget", url="about:blank", browserContextId=bc)["targetId"]
    cdp("Storage.setCookies", browserContextId=bc,
        cookies=[{"name": "session", "value": token, "domain": "localhost", "path": "/", "httpOnly": True}])
    del token, raw
    try:
        switch_tab(tid)
        open_path("/pt/app/sinapi")
        sin = {
            "linhas": len(table_rows()),
            "painel": js("!![...document.querySelectorAll('main h2')].find(h => h.innerText.trim() === 'Enviar o arquivo do mês')"),
            "apagar": js("document.querySelectorAll('main button[aria-label^=\"Apagar:\"]').length"),
        }
        shot("7c1-membro-sinapi")
        open_path("/pt/app/orcamentos")
        orc = {
            "linhas": len(table_rows()),
            "padrao": js("!![...document.querySelectorAll('main h2')].find(h => h.innerText.trim() === 'Padrão da empresa')"),
            "novo": js("!![...document.querySelectorAll('main a')].find(a => a.innerText.trim() === 'Novo orçamento')"),
        }
        shot("7c1-membro-orcamentos")
        open_path("/pt/app/orcamentos/new")
        type_into("#budget-title", "TESTE-7C1 Do membro")
        type_into("#budget-client-name", "Cliente digitado")
        click_text("main button", "Criar orçamento")
        wait("!location.pathname.endsWith('/new') && location.pathname.startsWith('/app/orcamentos/') && !!document.querySelector('main h1')", tries=40)
        h1 = js("document.querySelector('main h1').innerText.replace(/\\s+/g, ' ').trim()")
        shot("7c1-membro-criado")
        checks = {
            "SINAPI: a lista, sem o painel e sem o apagar": sin == {"linhas": 1, "painel": False, "apagar": 0},
            "Orçamentos: a lista, sem o padrão, com o novo": orc == {"linhas": 1, "padrao": False, "novo": True},
            "o membro cria o 0002/26": h1 == "0002/26 · TESTE-7C1 Do membro",
        }
        for k, v in checks.items():
            print("  ", v, k)
        print("RESULTADO membro:", all(checks.values()))
    finally:
        cdp("Target.closeTarget", targetId=tid)
        cdp("Target.disposeBrowserContext", browserContextId=bc)
```

O que ela confere:
- `/pt/app/sinapi`: a lista com a linha da tabela; **sem** o "Enviar o arquivo do mês"; **nenhum** botão
  `aria-label^="Apagar:"`;
- `/pt/app/orcamentos`: a lista com o orçamento do dono; **sem** o "Padrão da empresa"; com o "Novo orçamento";
- `/pt/app/orcamentos/new`: o título "TESTE-7C1 Do membro" e o cliente digitado "Cliente digitado"; "Criar
  orçamento" leva à página "0002/26 · TESTE-7C1 Do membro".

- [ ] **Step 5: as chamadas do membro (rota e actions)**

A fase `ids`, na aba do DONO, lê os ids das actions dos chunks que a página carregou e grava em
`$S/7c1/action-ids.json`:

```python
if PHASE == "ids":
    found = {}
    for path in ("/pt/app/sinapi", "/pt/app/orcamentos"):
        open_path(path)
        found.update(json.loads(js("""(async () => {
          const urls = [...new Set([...document.scripts].map(s => s.src).filter(Boolean)
            .concat(performance.getEntriesByType('resource').map(r => r.name).filter(n => n.endsWith('.js'))))];
          const out = {};
          for (const u of urls) {
            const txt = await (await fetch(u)).text();
            for (const m of txt.matchAll(/createServerReference\\)?\\(\\s*"([0-9a-f]{40,42})"[\\s\\S]{0,200}?"([A-Za-z_$][\\w$]*)"\\s*\\)/g)) out[m[2]] = m[1];
          }
          return JSON.stringify(out); })()""")))
    want = ["runSinapiSlice", "deleteSinapiTable", "saveBudgetDefaultsAction"]
    assert all(k in found for k in want), f"ids que faltam: {[k for k in want if k not in found]}"
    json.dump({k: found[k] for k in want}, open(SD + "/action-ids.json", "w"))
    print("ids:", {k: found[k][:8] + "…" for k in want})
```

Depois, por `curl`, com o header do arquivo (`-H @arquivo`, sem o token na linha de comando):

```bash
C="$S/7c1/member-cookie.txt"; I="$S/7c1/action-ids.json"
T=$(node -e 'console.log(require(process.argv[1]).tableId)' "$S/7c1/7c1-state.json")
id() { node -e 'console.log(require(process.argv[1])[process.argv[2]])' "$I" "$1"; }
act() { curl -s -X POST "http://localhost:3000$1" -H "Next-Action: $2" -H "Content-Type: text/plain;charset=UTF-8" "${@:4}" --data "$3"; }
curl -s -o /dev/null -w "rota sem sessão: %{http_code}\n" -X POST http://localhost:3000/api/sinapi/imports
curl -s -o /dev/null -w "rota como membro: %{http_code}\n" -X POST http://localhost:3000/api/sinapi/imports -H @"$C"
for name in runSinapiSlice deleteSinapiTable; do
  echo "$name sem sessão: $(act /app/sinapi "$(id $name)" "[\"$T\"]" | grep -o '"unauthorized"' | head -1)"
  echo "$name como membro: $(act /app/sinapi "$(id $name)" "[\"$T\"]" -H @"$C" | grep -o '"forbidden"' | head -1)"
done
echo "saveBudgetDefaultsAction como membro: $(act /app/orcamentos "$(id saveBudgetDefaultsAction)" '[{"bdi":1,"tax":1}]' -H @"$C" | grep -o '"forbidden"' | head -1)"
```

Esperado: `rota sem sessão: 401`; `rota como membro: 403`; as duas actions "unauthorized" sem sessão (o controle:
a chamada chega à action) e "forbidden" como membro; `saveBudgetDefaultsAction` "forbidden". Depois, o `info` mostra
a tabela ainda lá e o padrão ainda 22.50/6.00 (nada gravado pelo membro além do orçamento 0002/26).

Se o POST com `Next-Action` não for aceito sem o header de estado do roteador, copiar do POST do próprio dono na tela
(CDP `Network.requestWillBeSent` da action do "Salvar padrão") os headers `Next-Router-State-Tree` e `Origin`, e repetir;
anotar no PR.

- [ ] **Step 6: limpar, abrir o PR em rascunho e mandar ao auditor**

1. `node seed-7c1.js down` e `info` com tudo 0 e `cookie: false`; o `member-cookie.txt` e o `action-ids.json` apagados;
   o servidor da 3000 parado (netstat + taskkill, conferindo que é o `start-server.js` desta pasta).
2. Se a `main` andou, `git merge origin/main` e as validações de novo.
3. `git push -u origin feature/orcamentos-7c1` e `gh pr create --draft --base main`, com o corpo em
   `$S/7c1/pr-body-7c1.md`:
   - o que entra; a divisão do 7c (8 PRs); a regra do cabeçalho (B2); a tabela em uso;
   - a prova: os checks (orcamentos 20, orcamentos:db 27, isolation com o caso 29), as mutações das Tasks 2, 3 e 4, a
     tela do dono e a do membro, a rota 401/403 e as actions `forbidden`;
   - **"Migration em produção: SIM"**, com o bloco do README §8, o passo 0 e os três arquivos `.sql` (A6), que vão ao
     Eduardo pelo caminho completo na hora do merge;
   - a prova em produção depois do merge: a Empresa Teste, criar um orçamento com a tabela que ela tiver (ou subir
     uma), o padrão, e apagar a tabela em uso → "em uso";
   - sem id de empresa, nome de pessoa, segredo, nome do ERP de referência nem o arquivo real;
   - a linha de co-autoria no fim.
4. A pasta volta para a `main`.
5. O auditor revisa. `gh pr ready` só com o APROVADO dele e o validate verde; a migration é do Eduardo, antes do merge,
   com o label `migration-aplicada`.

---

## Autorrevisão

- **Cobertura da spec (§1 e §3, no que cabe ao 7c-1):** o módulo e quem faz o quê → Tasks 4 e 5 (D8); o padrão da
  empresa → Tasks 4 e 5 (D7); o código → Task 4 (D3) e a spec (B1); o cliente com e sem CRM, o órfão → Tasks 4 e 5 (D5),
  isolamento na Task 1; a tabela obrigatória entre as prontas → Task 4 (`table_not_ready`); BDI e Impostos com os
  limites → Task 3; a edição simultânea → Task 4 (D6); a estrutura, as contas, as versões e o aprovar → 7c-2 e 7c-3,
  com as colunas já na Task 1 (D1, D2).
- **§6:** os modelos, `TENANT_MODELS`, o `check:isolation` → Task 1; a FK `Restrict` da versão → Tasks 1 e 2; a trava
  do código → Task 4.
- **§7:** "apagar uma tabela em uso é recusado" → Task 2 (caso 18) e Task 6 (`em-uso`); "dois orçamentos criados ao
  mesmo tempo recebem códigos diferentes" → Task 4 (cinco ao mesmo tempo); "na edição simultânea, quem salva com a
  versão velha recebe conflict" → Task 4 e Task 6 (`conflito`); "com a oportunidade excluída, a tela mostra
  'oportunidade removida'" → Task 4 e Task 6 (`removida`); "os limites de BDI e impostos (100% de impostos é
  recusado)" → Task 3; isolamento → Task 1 (caso 29) e Task 4 (as consultas).
- **Ajustes do auditor:** A1 → D1 e Task 1; A2 → D3 e Task 4; A3 → D4 e Task 2; A4 → D5, Tasks 1 e 4; A5 → o commit do
  plano; A6 → Task 1, Step 5; B1 e B2 → o commit do plano, D6 e Task 4; B3 → D2; B4 → D5 e Task 4; B5 → D9 e Task 6;
  B6 → D4 e Task 2; a exigência do membro → D9 e Task 6.
- **Contagem do i18n:** +1 na Task 2 (4471), +58 na Task 5 (4529), iguais nos dois idiomas.
- **Nomes conferidos entre as tasks:** `budgetCode`, `budgetHeaderSchema`, `newBudgetSchema`, `budgetDefaultsSchema`,
  `hasCrmLink`, `BUDGET_LIST_MAX`, `BUDGET_BDI_MAX`, `BUDGET_TAX_MAX`, `BudgetActor`, `createBudget`,
  `updateBudgetHeader`, `getBudgetDefaults`, `saveBudgetDefaults`, `listBudgets`, `getBudget`, `budgetFormOptions`,
  `CrmLink`, `BudgetClient`, `BudgetTableRef`, `createBudgetAction`, `updateBudgetHeaderAction`,
  `saveBudgetDefaultsAction`, `removeSinapiTable` (`"in_use"`), `isForeignKeyViolation`, `table_in_use`.
- **Notas para o 7c-2 e o 7c-3:** mudar o BDI ou os Impostos no cabeçalho passa a recalcular as linhas dentro da mesma
  transação do `updateBudgetHeader` (D6); "um rascunho por orçamento" pela trava `budget_draft:<budgetId>` (D2); o
  publicado relido da `SinapiPrice` (D1); o que apontar para `BudgetVersion` no 7d e no 7e será `Restrict` ou
  `SetNull`.

