# Módulo Obras — PR 3b (vínculos com tarefas, financeiro e compras) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a obra passa a ser um vínculo de tarefa, lançamento e compra; a ficha ganha a aba Tarefas e os números de
Financeiro, Suprimentos e Tarefas no Geral; uma oportunidade ganha vira obra com um clique.

**Architecture:** spec em [docs/superpowers/specs/2026-12-01-obras-etapa-1-design.md](../specs/2026-12-01-obras-etapa-1-design.md)
(§1 "Ligações", §2 colunas novas, §4, §8). Coluna `obraId String?` sem FK (o padrão do `FinanceEntry`) em `Task`,
`FinanceEntry` e `PurchaseOrder`, com índice `(organizationId, obraId)`. Todo `obraId` recebido passa pelo `ownRef`
(PR #333) com o model novo `"obra"`; na edição, pela regra do `editedLink` (ausente mantém, vazio limpa, igual ao
atual passa). O campo "Obra" só aparece com `canUseScreen(ctx, "obras")` (módulo + tela), resolvido no servidor e
passado por prop.

**Tech Stack:** Next.js 16, Prisma 6, zod 4, react-hook-form, next-intl, tsx.

## Global Constraints

- Tudo que já vale: `tenantDb`, `findFirst` + `updateMany`/`deleteMany`; i18n pt/en com as mesmas chaves; nome "Obras".
- **Páginas:** `guardArea` antes de qualquer leitura (`check:page-guards`).
- **Gating cross-módulo:** o servidor resolve `canUseScreen(ctx, "obras")` (e `"tasks"`, `"finance"`, `"supplies"` no
  painel da obra) e passa por prop; nunca o cliente.
- **Desinstalar = DORMANT:** sem o módulo Obras, o campo some das telas e a coluna fica; editar sem o campo mantém a obra
  (regra do `editedLink`).
- Migration só no Postgres local; em produção, o Eduardo aplica pelo SQL Editor com BEGIN/COMMIT antes do merge e põe o
  label `migration-aplicada`.
- Commits `[Obras] - …`; PR em rascunho; auditor.

## Decisões deste plano, para o auditor

1. **Sem FK** em `obraId` (spec §2: "só id, sem FK entre módulos, o padrão do FinanceEntry"); índice
   `(organizationId, obraId)` nas três tabelas.
2. **Opções do seletor:** obras não arquivadas, `"<código> · <nome>"`, até 500; a obra atual de um registro em edição
   entra pelo `withCurrentOption` (obra arquivada depois do vínculo).
3. **Onde o campo aparece:** formulário de tarefa em modo livre (/app/tasks e o hub), lançamento (novo e edição) e
   compra (nova e edição). Não aparece na tarefa da página do contato nem da oportunidade (vínculo fixo de outra
   coisa): ali, editar mantém a obra (PR #333). Na aba Tarefas da obra, a obra é o vínculo fixo (hidden).
4. **Compras recebem JSON, não FormData:** a regra da edição vale pela **presença da chave** `obraId` no objeto. O núcleo
   do `editedLink` vira `editedValue(org, model, present, raw, current)`, e o `editedLink` passa a chamá-lo.
5. **Herança:** a compra lançada no Financeiro (`postPurchaseToFinance`) leva o `obraId` da compra; a próxima ocorrência
   de uma tarefa recorrente (`spawnNextOccurrence`) copia o `obraId`. As escritas do assistente, das automações e do
   agente de WhatsApp não conhecem obra e continuam gravando sem ela.
6. **Painel Geral** (spec §4):
   - com a tela `finance`: receitas e despesas da obra, realizadas e a realizar (quatro `aggregate`, no molde do
     `getEntityFinance`);
   - com a tela `supplies`: compras da obra em aberto (`DRAFT`, `APPROVED`, `ORDERED`, `PARTIAL`), quantidade e total;
   - com a tela `tasks`: tarefas abertas da obra.
   O cartão de Suprimentos conta só as compras em aberto **ainda fora do Financeiro** (`financeEntryId: null`): a
   compra lançada entra só em "a pagar". Assim os cartões se somam sem contar nada duas vezes (a pagar + compras fora
   do Financeiro = o comprometido) — ajuste 2 do auditor.
7. **Aba Tarefas** só com `canUseScreen(ctx, "tasks")`; o `TasksManager` com `fixed={{ obraId }}` e a lista de
   `listTasks({ obraId })`.
8. **"Criar obra" na oportunidade ganha:** só `status === "WON"`, OWNER/ADMIN e `canUseScreen(ctx, "obras")`. Leva a
   `/app/obras/new?opp=<id>`, que pré-preenche nome (título), cliente, contato e valor do contrato (o `value` da
   oportunidade) e manda o `opportunityId` (o `createObra` já confere que é da empresa). Oportunidade de outra empresa ou
   inexistente: o formulário abre vazio, sem erro.
9. **A aba ativa visível no celular** (nota do auditor no 3a): um componente cliente mínimo rola a aba atual para a
   área visível (`scrollIntoView({ inline: "nearest", block: "nearest" })`) ao montar.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `prisma/schema.prisma` + migration `<data>_obras_links` | `obraId` + índice em Task, FinanceEntry, PurchaseOrder |
| `src/lib/queries/org-refs.ts` | `"obra"` no `OrgRefModel`; `editedValue` (núcleo do `editedLink`) |
| `src/lib/queries/obras.ts` | `obraOptions`, `obraLinkNumbers` (números do Geral) |
| `src/lib/validations/{task,finance,purchase}.ts` | `obraId` opcional |
| `src/app/actions/tasks.ts`, `finance.ts`, `purchases.ts` | o `obraId` conferido; herança na recorrência e no lançamento da compra |
| `src/lib/queries/tasks.ts` | filtro `obraId`, `obraId`/`obraLabel` no `TaskRow` |
| `src/lib/queries/finance.ts`, `purchases.ts` | `obraId` nas leituras; a obra atual nas opções de edição |
| `src/components/tasks/tasks-manager.tsx`, `finance/entry-form.tsx`, `supplies/purchase-form.tsx` | o seletor "Obra" |
| páginas de tarefas, hub, lançamento (novo/edição), compra (nova/edição/detalhe), tarefa (detalhe) | passam `obras` com a tela |
| `src/app/[locale]/app/obras/[id]/page.tsx`, `src/components/obras/obra-tabs.tsx` (novo) | aba Tarefas, números do Geral, aba visível |
| `src/app/[locale]/app/crm/[id]/page.tsx`, `src/app/[locale]/app/obras/new/page.tsx`, `obra-form.tsx`, `validations/obra.ts` | "Criar obra" |
| `src/messages/*.json`, guias 03/04/05, README §7/§8, `CLAUDE.md` | i18n e documentação |

---

### Task 1: colunas, migration, `ownRef` com obra

**Files:** `prisma/schema.prisma`, migration nova, `src/lib/queries/org-refs.ts`, `scripts/check-isolation.ts`.

- [ ] **Step 1:** em `Task`, `FinanceEntry` e `PurchaseOrder`, depois dos outros vínculos:

```prisma
  /// The obra this row belongs to (Obras module). Only the id, no FK between modules (like the other links).
  obraId         String?
```

e o índice `@@index([organizationId, obraId])` em cada um. Sem `prisma format`.

- [ ] **Step 2:** `npx --no-install prisma migrate dev --create-only --name obras_links` (host local conferido). O SQL
deve ter só 3 `ALTER TABLE … ADD COLUMN "obraId" TEXT` e 3 `CREATE INDEX`. `npm run db:migrate`.

- [ ] **Step 3:** `org-refs.ts`:
  - `OrgRefModel` ganha `"obra"`, e o `ownRef` ganha o ramo `db.obra.findFirst({ where, select })`;
  - o núcleo da edição sai para uma função que não depende de `FormData`:

```ts
/**
 * The edit rule without a FormData (an action that receives JSON uses it with `key in input`): absent → keep
 * `current`; present and empty → null; equal to the current → kept without a lookup; another id → ownRef.
 */
export async function editedValue(
  organizationId: string,
  model: OrgRefModel,
  present: boolean,
  raw: unknown,
  current: string | null,
): Promise<string | null> {
  if (!present) return current;
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  if (value === current) return current;
  return ownRef(organizationId, model, value);
}

export async function editedLink(organizationId: string, model: OrgRefModel, formData: FormData, key: string, current: string | null) {
  return editedValue(organizationId, model, formData.has(key), formData.get(key), current);
}
```

- [ ] **Step 4:** `check:isolation`, caso 23: uma tarefa, um lançamento e uma compra da empresa A com `obraId` da obra
de A; a contagem por `obraId` com o filtro de B dá 0 nos três. typecheck; commit
`[Obras] - Acrescenta a obra como vínculo de tarefa, lançamento e compra`.

### Task 2: as três actions

**Files:** `src/lib/validations/{task,finance,purchase}.ts`, `src/app/actions/{tasks,finance,purchases}.ts`.

- [ ] **Step 1:** o `obraId` nos schemas: `optionalId` na tarefa e no lançamento; `optStr(40)` na compra.
- [ ] **Step 2: tarefas.** `parse` lê `obraId: str("obraId")`; `Links` ganha `obraId`; `newLinks` com
`ownRef(org, "obra", input.obraId)`; `editedLinks` com `editedLink(org, "obra", formData, "obraId", current.obraId)`;
`SPAWN_SELECT` ganha `obraId: true` (a recorrência copia, porque o `spawnNextOccurrence` grava os vínculos do
`current`).
- [ ] **Step 3: lançamento.** `parse` com `obraId: formData.get("obraId") ?? undefined`; `EntryLinks` ganha `obraId`;
`newEntryLinks` e `editedEntryLinks` com `"obra"`; o `findFirst` do atual no update seleciona `obraId`. As parcelas
herdam do `base`.
- [ ] **Step 4: compras.** No `createPurchaseOrder`: `obraId: await ownRef(org, "obra", d.obraId)`. No
`updatePurchaseOrder`: o `findFirst` do atual seleciona `obraId`, e
`obraId: await editedValue(org, "obra", typeof input === "object" && input !== null && Object.hasOwn(input, "obraId"), d.obraId, po.obraId)`.
No `postPurchaseToFinance`, o lançamento criado ganha `obraId: po.obraId` (o `findFirst` da compra passa a
selecioná-lo).
- [ ] **Step 4b: a obra só com a tela, no servidor** (ajuste 1 do auditor). Nas três actions,
`const canObras = canUseScreen(ctx, "obras")`. Sem ele, o `obraId` recebido conta como **ausente**:
  - criação: `obraId: canObras ? await ownRef(org, "obra", raw) : null`;
  - edição: `editedValue(org, "obra", canObras && <presente>, raw, current.obraId)`, ou seja, mantém.
  Na tarefa e no lançamento, a presença é `formData.has("obraId")`; na compra, `Object.hasOwn(input, "obraId")`. Assim,
  um membro sem a tela, ou uma empresa com Obras `DORMANT`, não liga nem solta obra mandando o campo à mão. O
  `finance.ts` passa a importar `canUseScreen`.
- [ ] **Step 5:** typecheck, lint; commit `[Obras] - Confere a obra nas actions de tarefa, lançamento e compra`.

### Task 3: consultas e opções

**Files:** `src/lib/queries/obras.ts`, `tasks.ts`, `finance.ts`, `purchases.ts`.

- [ ] **Step 1:** `obraOptions(organizationId)`:

```ts
/** Obras to link a task, entry or purchase to: the ones not archived, "code · name", at most 500. */
export async function obraOptions(organizationId: string): Promise<{ id: string; name: string }[]> {
  const rows = await tenantDb(organizationId).obra.findMany({
    where: { status: { not: "ARCHIVED" } },
    // By creation, not by code: as text, "0005/25" sorts after "0001/26" (ajuste 5 do auditor).
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, code: true, name: true },
  });
  return rows.map((o) => ({ id: o.id, name: `${o.code} · ${o.name}` }));
}

/** The label of one obra for a select that must show the current value (archived ones included). */
export async function obraLabel(organizationId: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const o = await tenantDb(organizationId).obra.findFirst({ where: { id }, select: { code: true, name: true } });
  return o ? `${o.code} · ${o.name}` : null;
}
```

- [ ] **Step 2:** `listTasks`: `opts.obraId` filtra; o `select` traz `obraId`; o `TaskRow` ganha `obraId` e
`obraLabel`. **Os rótulos só com `opts.withObra`** (ajuste 3 do auditor): a página passa
`withObra: canUseScreen(ctx, "obras")`; sem ele, nenhuma busca de obra e `obraLabel` null, para a lista de /app/tasks
não mostrar o código e o nome da obra a quem não tem a tela.
- [ ] **Step 3:** `getFinanceEntry` e `getPurchaseOrder` (e o tipo `PurchaseOrderDetail`) trazem `obraId`.
- [ ] **Step 4: `obraLinkNumbers(organizationId, obraId, show: { finance; supplies; tasks })`**, os números do Geral,
cada bloco só quando `show` permite:

```ts
export async function obraLinkNumbers(
  organizationId: string,
  obraId: string,
  show: { finance: boolean; supplies: boolean; tasks: boolean },
) {
  const db = tenantDb(organizationId);
  const sum = (type: "INCOME" | "EXPENSE", status: "SETTLED" | "PENDING") =>
    db.financeEntry.aggregate({ where: { obraId, type, status }, _sum: { amount: true } }).then((r) => Number(r._sum.amount ?? 0));
  const [finance, purchases, openTasks] = await Promise.all([
    show.finance
      ? Promise.all([sum("INCOME", "SETTLED"), sum("INCOME", "PENDING"), sum("EXPENSE", "SETTLED"), sum("EXPENSE", "PENDING")]).then(
          ([received, receivable, paid, payable]) => ({ received, receivable, paid, payable }),
        )
      : null,
    show.supplies
      ? db.purchaseOrder
          .aggregate({
            // Open purchases NOT yet posted to Finance (financeEntryId is set once posted): a posted one is counted in
            // "a pagar" only, so the cards add up without counting anything twice (ajuste 2 do auditor).
            where: { obraId, status: { in: ["DRAFT", "APPROVED", "ORDERED", "PARTIAL"] }, financeEntryId: null },
            _count: true,
            _sum: { total: true },
          })
          .then((r) => ({ count: r._count, total: Number(r._sum.total ?? 0) }))
      : null,
    show.tasks ? db.task.count({ where: { obraId, doneAt: null } }) : null,
  ]);
  return { finance, purchases, openTasks };
}
```

- [ ] **Step 5:** typecheck; commit `[Obras] - Lê a obra nas consultas de tarefa, lançamento e compra`.

### Task 4: telas

**Files:** `tasks-manager.tsx`, `entry-form.tsx`, `purchase-form.tsx`, as páginas, `obras/[id]/page.tsx`,
`obra-tabs.tsx`, `crm/[id]/page.tsx`, `obras/new/page.tsx`, `obra-form.tsx`, `validations/obra.ts`, `messages`.

- [ ] **Step 1: TasksManager.** Props novas `obras?: Option[]` (ausente = sem o campo) e `fixed.obraId`. Com
`fixed.obraId`, um hidden `obraId`. Sem `fixed` e com `obras`, um select "Obra" com
`withCurrentOption(obras, editing?.obraId ? { id: editing.obraId, name: editing.obraLabel ?? tc("removedRecord") } : null)`.
A lista mostra o link da obra **só com `obras`** (a pessoa tem a tela), quando a tarefa tem uma e a página não é a da
própria obra.
- [ ] **Step 2: páginas de tarefa.** /app/tasks e o hub passam `obras={canUseScreen(ctx, "obras") ? await obraOptions(org) : undefined}`;
a página da tarefa mostra o link "Obra" (`obraLabel`) quando a tarefa tem uma e a pessoa tem a tela `obras`.
- [ ] **Step 3: lançamento.** `EntryForm` ganha `obras?: Opt[]` e, com ele, um select "Obra" (fora do bloco do CRM, que
depende do módulo CRM). A página nova passa as opções com a tela `obras` e aceita `?obraId=` no pré-preenchimento; a
de edição põe a obra atual nas opções (`withCurrentOption` com `obraLabel`).
- [ ] **Step 4: compra.** `PurchaseForm` ganha `obras?: Opt[]`; com ele, um select "Obra" e o `obraId` no `input`
**sempre como string** ("" ou o id; nunca `undefined`, que a serialização da action pode tirar ou manter — ajuste 7
do auditor). Sem `obras`, a chave **não** vai no objeto, e a edição mantém a obra. Páginas nova e de edição passam as opções com a
tela `obras` (a de edição com a obra atual pelo `withCurrentOption`); o detalhe mostra a obra.
- [ ] **Step 5: ficha da obra.**
  - `TABS` ganha `tarefas` (entre `ocorrencias` e `documentos`), mostrada só com `canUseScreen(ctx, "tasks")`; a aba
    lista `listTasks(org, { obraId })` num `TasksManager` com `fixed={{ obraId }}` e os membros da empresa;
  - o Geral ganha os cartões de `obraLinkNumbers` (finance: recebido, a receber, pago, a pagar; supplies: compras em
    aberto "N · R$ X"; tasks: tarefas abertas), cada bloco só com a tela;
  - `src/components/obras/obra-tabs.tsx` (cliente): o `nav` das abas, que ao montar faz
    `document.querySelector('[aria-current="page"]')?.scrollIntoView({ inline: "nearest", block: "nearest" })` no
    próprio nav.
- [ ] **Step 6: "Criar obra" / "Abrir obra".** Na oportunidade, junto do bloco "gerar lançamento" de
`status === "WON"`, com `hasRole(ctx.role, "ADMIN") && canUseScreen(ctx, "obras")`:
  - se já existe obra com esse `opportunityId` (`obraOfOpportunity(org, oppId)` na DAL de obras, `findFirst` pelo
    `tenantDb`), o link é **"Abrir obra <código>"** para a ficha dela (recomendação do auditor: evita a obra duplicada
    por clique repetido ou por voltar a página);
  - senão, **"Criar obra"** para `/app/obras/new?opp=<id>`.
  A página nova lê `searchParams.opp` **só com `canUseScreen(ctx, "crm")`** (ajuste 6 do auditor; sem a tela, ignora e
  abre vazio), busca a oportunidade pelo `tenantDb` (`getOpportunity`) e monta os `defaults`: `name` (título),
  `companyId`, `contactId`, `contractValue` (`value`) e `opportunityId`. `ObraFormValues` e `EMPTY_OBRA_FORM` ganham
  `opportunityId: ""`, e o `ObraForm` o manda no `payload` só na criação.
- [ ] **Step 7: i18n** (pt/en, paridade): `tasks.field.obra`, `finance.field.obra`, `supplies.purchases.field.obra`,
`obras.tabs.tarefas`, `obras.general.{received, receivable, paid, payable, purchasesOpen, purchasesOpenValue, tasksOpen}`
(`purchasesOpen` = "Compras em aberto fora do financeiro" / "Open purchases not yet in finance"), `crm.createObra`,
`crm.openObra` ("Abrir obra {code}"), `tasks.detail.obra`. Contagem conferida pelo script.
- [ ] **Step 8:** as cinco checagens + `check:page-guards`; commit `[Obras] - Adiciona o campo Obra, a aba Tarefas, os números do Geral e a obra a partir da oportunidade`.

### Task 5: ponta a ponta, mutações, documentação, PR

- [ ] **Step 1: `scratchpad/obras-vinculos-e2e.ts`** (servidor local, dados só no Postgres local, apagados no fim;
actions com `FormData` no formato do React e a compra com JSON). Empresa A (obras, tasks, finance, supplies, crm), empresa
B, dono e membro sem a tela `obras`. Casos:
  1. tarefa criada em /app/tasks com a obra de A → gravada; com a obra de B → `null`;
  2. tarefa com obra editada pelo formulário do contato (sem campo de obra) → mantém; pelo de /app/tasks com
     `obraId=""` → limpa;
  3. tarefa recorrente concluída → a próxima ocorrência tem a mesma obra;
  4. lançamento novo com obra; edição sem o campo (membro sem a tela) mantém; a página de edição de um lançamento com
     obra arquivada tem a obra entre as opções;
  5. compra nova com obra; edição sem a chave `obraId` mantém; com `""` limpa; obra de B → `null`; a compra lançada no
     Financeiro gera o lançamento com a mesma obra;
  6. aba Tarefas da obra: só as tarefas da obra; sem a tela `tasks`, a aba não aparece;
  7. Geral: as somas de receitas e despesas, compras em aberto e tarefas abertas batem com o que foi criado; uma compra
     lançada no Financeiro aparece só em "a pagar", não em "compras em aberto fora do financeiro"; sem a tela `finance`,
     os cartões de dinheiro não vêm no HTML;
  8. "Criar obra": o botão aparece para o dono numa oportunidade ganha, não aparece numa aberta nem para o membro; a
     página `?opp=` vem com o nome pré-preenchido; o `createObra` com o `opportunityId` grava a origem; depois disso, a
     oportunidade mostra "Abrir obra <código>" no lugar de "Criar obra"; `?opp=` de outra empresa abre vazio;
  9. as páginas novas e as alteradas continuam com a guarda (membro sem a tela → `NEXT_REDIRECT`, sem dados);
  10. **membro sem a tela `obras`** (ajuste 1): manda a obra de A no create da tarefa, do lançamento e da compra → `null`;
      manda `obraId=""` na edição de um registro com obra → mantém; e a lista de /app/tasks dele não traz o rótulo da
      obra (ajuste 3).
- [ ] **Step 2: mutações:** `ownRef` sem o ramo da obra (devolve o id) → falham 1 e 5; a compra sem a regra da presença
da chave (`present: true`) → falha 5; `postPurchaseToFinance` sem o `obraId` → falha 5; `obraLinkNumbers` sem o filtro
`obraId` → falha 7; o cartão de compras sem `financeEntryId: null` → falha 7; o botão sem `status === "WON"` → falha 8;
o `SPAWN_SELECT` sem o `obraId` → falha 3; as actions sem o `canObras` (o `obraId` vale sem a tela) → falha 10.
- [ ] **Step 3: documentação.**
  - guia 03: `"obra"` no `ownRef` e o `editedValue` para action com JSON;
  - guia 04: o campo "Obra" (com a tela `obras`), a aba Tarefas (tela `tasks`), os números do Geral (cada um com a sua
    tela) e o "Criar obra" (ADMIN + tela `obras`, oportunidade ganha);
  - README §7 (vínculos) e §8 (a migration: 3 colunas e 3 índices; conferência depois com
    `SELECT table_name FROM information_schema.columns WHERE column_name = 'obraId' AND table_name IN ('tasks', 'finance_entries', 'purchase_orders');`
    (3 linhas: `obra_files`, `rdos` e `obra_occurrences` já têm `obraId`, por isso o filtro — ajuste 4 do auditor) e
    `SELECT indexname FROM pg_indexes WHERE indexname IN (<os 3 nomes gerados>);` (3 linhas); o label);
  - `CLAUDE.md`: a contagem de chaves.
- [ ] **Step 4:** as cinco checagens; push; PR em rascunho; auditor. Tela a 360 px só com a autorização do Eduardo.

---

## Ajustes do auditor (aprovação de b5309fc)

As 9 decisões foram aceitas. Ajustes, já incorporados nas tasks acima:

1. **A obra só com a tela, no servidor** (Task 2, Step 4b): sem `canUseScreen(ctx, "obras")`, o `obraId` recebido conta
   como ausente nas três actions (criação → `null`; edição → mantém). Caso 10 e uma mutação.
2. **Sem conta dupla** (Task 3, Step 4; decisão 6): o cartão de compras conta só as em aberto ainda fora do Financeiro
   (`financeEntryId: null`); o rótulo diz isso.
3. **Rótulo e link da obra na lista de tarefas só com a tela** (Task 3, Step 2; Task 4, Step 1): `listTasks` com
   `withObra`, e o link só com `obras`.
4. **README §8:** a conferência filtra as 3 tabelas e os 3 índices novos.
5. **`obraOptions` por `createdAt`**, não pelo código.
6. **`?opp=` só com a tela `crm`.**
7. **Compra: `obraId` sempre string** quando o campo aparece.
- Recomendado e feito: **"Abrir obra <código>"** no lugar de "Criar obra" quando a oportunidade já tem obra.
