# Obras, etapa 3, PR 5b: solicitação de compra (plano de implementação)

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução inline nesta sessão, combinada
> com o Eduardo). Os passos usam caixas (`- [ ]`) para o acompanhamento.

**Objetivo:** o encarregado pede material pela ficha da obra, ligado (ou não) a uma atividade do cronograma, sem ver
preço. Quem tem Suprimentos transforma as linhas em compra, recusa ou encerra a solicitação. O vínculo entre a linha
pedida e a linha comprada vale até o fim: sobrevive à edição da compra e volta quando ela é cancelada ou apagada.

**Arquitetura:**
- **Tabelas próprias.** `PurchaseRequest` e `PurchaseRequestItem` (da obra, com FK para a obra e a atividade).
  `PurchaseOrderItem.requestItemId` é `@unique` e tem FK: uma linha pedida vai para uma compra só, e quem garante é o
  banco.
- **Situação calculada.** Gravados só `OPEN`, `REFUSED`, `CLOSED` e `CANCELED`. "Aberta", "Em compra" e "Atendida"
  saem, a cada leitura, de quantas linhas estão numa compra (função pura em `src/lib/supplies/purchase-request.ts`).
- **Duas travas, ordem fixa.** Toda mudança na solicitação toma `purchase_request:<org>:<id>` no começo da transação
  e só depois lê. Com atividade, a trava da obra (`lockObraSchedule`) vem antes, e a atividade é conferida no
  cronograma lido sob ela, como no RDO.
- **Status pelo `transition()`.** Cancelar, recusar e encerrar passam por ele, com a versão vista e o motivo na
  `StatusTransition`.
- **Código da compra corrigido** (pedido do auditor durante o plano): o maior número do ano de Brasília + 1, lido sob
  a trava do código da empresa (`purchase_code:<org>`; na solicitação, `purchase_request_code:<org>`). Essa trava
  vem sempre por último: obra, depois solicitação, depois código. `@@unique([organizationId, code])` e nova
  tentativa no P2002 ficam como segunda rede.
- **Compra com linha de solicitação não troca de obra:** a edição recusa (`invalid`) e o formulário trava o campo.

**Stack:** Next.js 16 (server actions), Prisma 6 com `@prisma/adapter-pg`, next-intl, Tailwind 4, zod 4, tsx nos
scripts.

**Spec:** [docs/superpowers/specs/2026-12-04-obras-etapa-3-design.md](../specs/2026-12-04-obras-etapa-3-design.md)
(commits `31acdb5` e `de38013`). Este plano cobre só o **PR 5b** da §6. O 5a está no ar desde 04/12 (#339). As
decisões que a spec não fixa estão no fim, em "Decisões fora da spec, para o auditor".

**Parecer do auditor (07/12, sobre `734c430`): APROVADO COM 4 AJUSTES, já incorporados aqui.** (1) Trava do código
por empresa, sempre a última, com o `createPurchaseOrder` numa transação; (2) compra com linha de solicitação não
troca de obra; (3) na renumeração, a compra já pedida ao fornecedor fica com o número, e a conferência tem 4
números; (4) a compra de cada linha lida à parte no `getPurchaseRequest`. Mais os nits: o `lpad` acima de 9999 e o
"SC 0001/26" no comentário do sino. As 18 decisões foram aceitas.

## Global Constraints

Regras que valem para todas as tarefas:

**Isolamento e dados**
- **Isolamento multi-tenant** (CLAUDE.md, regra 1):
  - toda leitura e escrita de tabela de negócio por `tenantDb(orgId)`;
  - por id, `findFirst` + `updateMany`/`deleteMany`; nunca `findUnique`/`update`/`delete`/`upsert`;
  - dentro de `$transaction`, o `organizationId` vai à mão no `where` e no `data`;
  - create aninhado (`items: { create }`) leva o `organizationId` à mão; leitura aninhada leva `where: { organizationId }`;
  - `Membership` não está em `TENANT_MODELS`: `prisma` cru com `organizationId` explícito.
- **Tabelas novas** (`PurchaseRequest`, `PurchaseRequestItem`): entram em `TENANT_MODELS`, com caso no
  `check:isolation`.
- **A solicitação nunca tem R$.** O total da compra na aba Compras só sai do servidor para quem tem `supplies` ou é
  OWNER/ADMIN; para os demais, a consulta tira o campo antes de devolver.
- **A obra e a atividade da solicitação**, no lado Suprimentos, só saem do servidor para quem também tem a tela
  `obras` (a regra do 3b).

**Permissões**
- Lado Obras (criar, editar, cancelar): `canUseScreen(ctx, "obras")` **e** `hasModule(ctx.modules, "supplies")`.
  Editar e cancelar: o autor ou `hasRole(ctx.role, "ADMIN")`, senão `forbidden`.
- Lado Suprimentos (gerar compra, recusar, encerrar): `canUseScreen(ctx, "supplies")`.
- Toda página nova chama `guardArea` logo depois do `requireOrgContext`, antes de ler dados
  (`npm run check:page-guards`). As do lado Obras também conferem o módulo Suprimentos.
- Gating cross-módulo: o servidor resolve `hasModule`/`canUseScreen` e passa por prop; nunca o cliente.

**Textos e nomes**
- **i18n:** `pt.json` e `en.json` com as mesmas chaves; a contagem nova vai para o `CLAUDE.md`.
- O nome do ERP de referência nunca aparece em código, i18n, commit, PR ou spec. O módulo se chama "Obras".
- `process.env` direto nunca: nada novo aqui precisa de variável.
- Comentários de código em inglês, como no resto do repositório.

**Banco e migration**
- Migration de produção só pelo Eduardo, no SQL Editor com `BEGIN/COMMIT`, **antes** do merge, depois o label
  `migration-aplicada`. Nunca `migrate dev/deploy/reset` contra produção.
- Antes da migration de produção, a conferência de códigos de compra repetidos (Task 1, passo 6), **só com
  contagens**.
- Local: `npm run db:migrate` só depois de conferir que `DATABASE_URL` e `DIRECT_URL` apontam para `localhost:5433`.
  A conferência é por contagem, sem ler os valores.

**Testes**
- Ponta a ponta só no servidor local, com dados no Postgres local, apagados no fim.
- Arquivos de teste ficam no scratchpad, nunca no repositório.

**Commits e PR**
- Antes de **qualquer** commit, as cinco checagens têm de passar (`bash <scratchpad>/cinco.sh`):
  - typecheck, lint, build, `check:isolation` e `check:node`;
  - mais o `check:obras` e o `check:page-guards`, que rodam no CI.
- Commits `[Obras] - Verbo + tarefa`, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- PR em **rascunho**. O merge é do Eduardo.
- Repositório público: nenhum id de empresa, telefone ou segredo no PR.

---

## Mapa de arquivos

**Novos**

| Arquivo | Responsabilidade |
|---|---|
| `prisma/migrations/<carimbo>_obras_purchase_requests/migration.sql` | Gerada pelo `prisma migrate dev` local. |
| `src/lib/supplies/purchase-request.ts` | Situação, o que cada ação permite, o vínculo na edição da compra, o texto da linha. Puro. |
| `src/lib/validations/purchase-request.ts` | Validação da solicitação, do "Gerar compra" e do motivo; os valores do formulário. |
| `src/lib/queries/purchase-requests.ts` | Trava, linhas compradas, listas, detalhe, atividades e compras da obra. |
| `src/app/actions/purchase-requests.ts` | Criar, editar, cancelar, recusar, encerrar e gerar a compra; avisos. |
| `src/app/[locale]/app/obras/[id]/requests/new/page.tsx` | Nova solicitação (lado Obras). |
| `src/app/[locale]/app/obras/[id]/requests/[requestId]/page.tsx` | A solicitação no lado Obras: edição ou leitura, e cancelar. |
| `src/app/[locale]/app/supplies/requests/page.tsx` | Lista de Suprimentos, com filtros e páginas de 50. |
| `src/app/[locale]/app/supplies/requests/[id]/page.tsx` | A solicitação no lado Suprimentos: gerar compra, recusar, encerrar. |
| `src/components/obras/obra-purchases.tsx` | A aba Compras da obra (servidor). |
| `src/components/obras/purchase-request-form.tsx` | Formulário de criar e editar (cliente, pensado para o celular). |
| `src/components/obras/cancel-request-button.tsx` | Botão de cancelar (cliente). |
| `src/components/supplies/request-summary.tsx` | Resumo e histórico da solicitação (servidor), usados pelos dois lados. |
| `src/components/supplies/request-supply-panel.tsx` | Linhas com marcação, fornecedor, "Gerar compra", recusar e encerrar (cliente). |
| `src/components/supplies/requests-list.tsx` | A lista de Suprimentos (servidor). |

**Alterados**

Banco e regras:
- `prisma/schema.prisma`: enum e 2 models novos; `requestItemId` e `@@unique([organizationId, code])` na compra;
  relações em `Obra` e `ObraActivity`.
- `src/lib/tenant-models.ts`: `PurchaseRequest` e `PurchaseRequestItem`.
- `src/lib/status/transition.ts`: `entity: "PurchaseRequest"` na união.
- `src/lib/obras/code.ts`: `nextYearCode` (a regra do código, para obra, solicitação e compra).

Compra:
- `src/lib/validations/purchase.ts`: `id` (opcional) na linha.
- `src/lib/queries/purchases.ts`: `nextPurchaseCode`; as solicitações ligadas no detalhe.
- `src/app/actions/purchases.ts`: código novo com nova tentativa; o vínculo na edição; o cancelamento devolve as
  linhas.
- `src/components/supplies/purchase-form.tsx`: manda o id de cada linha.
- `src/components/supplies/purchase-detail.tsx`: mostra as solicitações ligadas.

Obras e Suprimentos:
- `src/app/actions/obra-activities.ts`: `has_requests`.
- `src/lib/queries/purchase-approvals.ts`: `membersWithScreen` (o `supplyMembers` vira atalho dele).
- `src/app/[locale]/app/obras/[id]/page.tsx`: aba Compras.
- `src/components/obras/status-style.ts`: cores da situação.
- `src/app/[locale]/app/supplies/layout.tsx`: diz ao menu se a empresa tem o módulo Obras.
- `src/components/supplies/supplies-nav.tsx`: subaba Solicitações (só com o módulo Obras).
- `src/components/app/notification-bell.tsx`: 4 tipos novos.

i18n, checagens e docs:
- `src/messages/pt.json` e `src/messages/en.json`.
- `scripts/check-obras.ts` (casos novos) e `scripts/check-isolation.ts` (caso 27 e limpeza).
- `docs/guia/03-multi-tenancy.md`, `docs/guia/04-modulos-e-permissoes.md`, `docs/guia/06-antes-de-commitar.md`;
  `README.md` §2, §7 e §8; `src/config/modules.ts`; `CLAUDE.md`.

**Sem mudança:** `src/app/actions/rdo.ts`, `src/app/api/` (nenhuma rota nova, guia 05 fica como está).

---
### Task 1: Banco: migration, isolamento e `transition()`

**Arquivos:**
- Alterar: `prisma/schema.prisma` (enum e models novos; `PurchaseOrder` linha 2679; `PurchaseOrderItem` linha 2714;
  `Obra` linha 3027; `ObraActivity` linha 3117; `StatusTransition` linha 3291)
- Criar: `prisma/migrations/<carimbo>_obras_purchase_requests/migration.sql` (gerada)
- Alterar: `src/lib/tenant-models.ts` (depois de `"PurchaseApprovalPolicy"`, linha 87)
- Alterar: `src/lib/status/transition.ts` (arquivo inteiro)
- Alterar: `scripts/check-isolation.ts` (caso 27 depois do 26, linha 695; limpeza no `finally`)
- Criar (scratchpad): `codigos-repetidos.ts`

**Interfaces:**
- Produz: os models `PurchaseRequest` (`id, organizationId, obraId, activityId, code, title, neededBy, notes, status,
  version, createdById, createdAt, updatedAt`), `PurchaseRequestItem` (`id, organizationId, requestId, position,
  description, quantity, unit`), o enum `PurchaseRequestStatus` (`OPEN | REFUSED | CLOSED | CANCELED`),
  `PurchaseOrderItem.requestItemId: string | null` e as relações `PurchaseRequestItem.purchase` (to-one, opcional) e
  `PurchaseOrderItem.requestItem`.
- Produz: `transition(tx, { entity: "PurchaseRequest", from, to, … })`, com `tx` que tenha `purchaseRequest`.

- [ ] **Passo 1: conferir o banco local e os códigos repetidos**

```bash
grep -c "^DATABASE_URL=.*localhost:5433" .env   # esperado: 1
grep -c "^DIRECT_URL=.*localhost:5433" .env     # esperado: 1
```

Com os dois em 1, criar `<scratchpad>/codigos-repetidos.ts`:

```ts
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

// Counts only: never prints a code, an id or a company (the same query the Eduardo runs in production, Task 1 step 6).
const url = process.env.DATABASE_URL;
if (!url || !url.includes("localhost:5433")) throw new Error("local database only");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

// No top-level await: tsx may compile this file as CommonJS.
async function main() {
  const [dup] = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM (
      SELECT 1 FROM purchase_orders WHERE code IS NOT NULL GROUP BY "organizationId", code HAVING count(*) > 1
    ) d`;
  const [nulls] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM purchase_orders WHERE code IS NULL`;
  console.log(`códigos repetidos: ${dup.n}; sem código: ${nulls.n}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
```

Rodar: `npx --no-install tsx --env-file=.env <scratchpad>/codigos-repetidos.ts`.
Esperado: `códigos repetidos: 0`. Se der mais que 0 no banco local, rodar o SQL de renumeração do passo 6 no banco
local antes do passo 4 (o `CREATE UNIQUE INDEX` falharia).

- [ ] **Passo 2: o schema**

Depois do model `PurchaseApprovalPolicy`:

```prisma
enum PurchaseRequestStatus {
  OPEN
  REFUSED
  CLOSED
  CANCELED
}

/// A purchase request made from the obra (etapa 3 §1): free-text lines, never a price. For OPEN, the situation shown
/// (open, in purchase, fulfilled) is computed from the lines' links (src/lib/supplies/purchase-request.ts).
model PurchaseRequest {
  id             String                @id @default(cuid())
  organizationId String
  obraId         String
  /// An activity WITH dates of the same obra; it then cannot become a group nor be deleted (has_requests).
  activityId     String?
  /// "0001/26": per company and Brasília year (nextYearCode).
  code           String
  title          String
  /// UTC midnight of the Brasília day.
  neededBy       DateTime?             @db.Date
  notes          String?
  status         PurchaseRequestStatus @default(OPEN)
  /// +1 on every edit and status change; each one is conditioned on the version the person saw.
  version        Int                   @default(0)
  createdById    String?
  createdAt      DateTime              @default(now())
  updatedAt      DateTime              @updatedAt

  obra     Obra                  @relation(fields: [obraId], references: [id], onDelete: Restrict)
  activity ObraActivity?         @relation(fields: [activityId], references: [id], onDelete: Restrict)
  items    PurchaseRequestItem[]

  @@unique([organizationId, code])
  @@index([organizationId, obraId])
  @@index([organizationId, status])
  @@map("purchase_requests")
}

model PurchaseRequestItem {
  id             String  @id @default(cuid())
  organizationId String
  requestId      String
  position       Int
  description    String
  quantity       Decimal @db.Decimal(14, 3)
  /// Free text ("saco", "m³").
  unit           String?

  request  PurchaseRequest    @relation(fields: [requestId], references: [id], onDelete: Cascade)
  /// The purchase line this line went to ("Gerar compra"), if any.
  purchase PurchaseOrderItem?

  @@index([organizationId, requestId])
  @@map("purchase_request_items")
}
```

No `PurchaseOrder`, o comentário do `code` e o índice único:

```prisma
  /// Per company and Brasília year, e.g. "0001/26": the highest of the year + 1 (nextYearCode), unique per company.
  code           String?
```

```prisma
  @@unique([organizationId, code])
  @@index([organizationId, status])
```

No `PurchaseOrderItem`, depois de `order`:

```prisma
  /// The request line this purchase line came from ("Gerar compra", etapa 3 §2). Unique: a request line goes to one
  /// purchase only. A FK across modules on purpose (the rule depends on the database). Cleared when the purchase is
  /// canceled; an edit keeps it only on the line with the same id.
  requestItemId   String? @unique
```

e, depois da relação `purchaseOrder`:

```prisma
  requestItem   PurchaseRequestItem? @relation(fields: [requestItemId], references: [id], onDelete: Restrict)
```

No `Obra`, depois de `activities  ObraActivity[]`: `purchaseRequests PurchaseRequest[]`.
No `ObraActivity`, depois de `progress RdoProgress[]`: `purchaseRequests PurchaseRequest[]`.
No `StatusTransition`, o comentário de `entity` passa a `/// "Rdo", "PurchaseOrder" or "PurchaseRequest".`

- [ ] **Passo 3: TENANT_MODELS**

Em `src/lib/tenant-models.ts`, depois de `"PurchaseApprovalPolicy",`:

```ts
  "PurchaseRequest",
  "PurchaseRequestItem",
```

- [ ] **Passo 4: a migration local**

Run: `npx --no-install prisma migrate dev --name obras_purchase_requests`
Esperado: `prisma/migrations/<carimbo>_obras_purchase_requests/migration.sql` criado e aplicado no banco local, e o
client gerado. Conferir que o SQL tem **só**:
- `CREATE TYPE "PurchaseRequestStatus"`;
- `ALTER TABLE "purchase_order_items" ADD COLUMN "requestItemId" TEXT`;
- `CREATE TABLE "purchase_requests"` e `CREATE TABLE "purchase_request_items"`;
- os índices `purchase_requests_organizationId_code_key` (único), `purchase_requests_organizationId_obraId_idx`,
  `purchase_requests_organizationId_status_idx`, `purchase_request_items_organizationId_requestId_idx`,
  `purchase_order_items_requestItemId_key` (único) e `purchase_orders_organizationId_code_key` (único);
- as FKs `purchase_requests.obraId → obras` e `activityId → obra_activities` (RESTRICT),
  `purchase_request_items.requestId → purchase_requests` (CASCADE) e
  `purchase_order_items.requestItemId → purchase_request_items` (RESTRICT).

Nenhum `DROP`. Run: `grep -c "DROP" prisma/migrations/*_obras_purchase_requests/migration.sql` → `0`.

- [ ] **Passo 5: o `transition()`**

`src/lib/status/transition.ts` inteiro:

```ts
import "server-only";
import type { Prisma, PurchaseOrderStatus, PurchaseRequestStatus, RdoStatus } from "@prisma/client";
import type { tenantDb } from "@/lib/tenant-db";

export type TransitionEntity = "Rdo" | "PurchaseOrder" | "PurchaseRequest";

/** The transaction client of a tenantDb transaction (an extended client), reduced to what transition() touches. */
type TenantTx = Pick<ReturnType<typeof tenantDb>, "rdo" | "purchaseOrder" | "purchaseRequest" | "statusTransition">;

type Common = {
  organizationId: string;
  id: string;
  userId: string;
  note?: string | null;
  snapshot?: Prisma.InputJsonValue;
  version?: number;
};

export type TransitionInput =
  | (Common & { entity: "Rdo"; from: RdoStatus; to: RdoStatus; data?: Prisma.RdoUpdateManyMutationInput })
  | (Common & {
      entity: "PurchaseOrder";
      from: PurchaseOrderStatus;
      to: PurchaseOrderStatus;
      data?: Prisma.PurchaseOrderUpdateManyMutationInput;
    })
  | (Common & {
      entity: "PurchaseRequest";
      from: PurchaseRequestStatus;
      to: PurchaseRequestStatus;
      data?: Prisma.PurchaseRequestUpdateManyMutationInput;
    });

/**
 * The ONE way to change an entity's status with history (Obras: RDO, etapa 1 §5; purchase and purchase request,
 * etapa 3). In the caller's transaction (a tenantDb transaction, so the company filter applies too): a conditional
 * updateMany (status = from, and the version when given) that also adds 1 to `version`, then the StatusTransition row.
 * count 0 = someone moved or changed it first → false (`conflict`): never a double approval, and an editor holding the
 * old version gets `conflict` on the next save.
 */
export async function transition(tx: TenantTx, t: TransitionInput): Promise<boolean> {
  const scope = {
    id: t.id,
    organizationId: t.organizationId,
    ...(t.version != null ? { version: t.version } : {}),
  };
  const res =
    t.entity === "Rdo"
      ? await tx.rdo.updateMany({
          where: { ...scope, status: t.from },
          data: { ...t.data, status: t.to, version: { increment: 1 } },
        })
      : t.entity === "PurchaseOrder"
        ? await tx.purchaseOrder.updateMany({
            where: { ...scope, status: t.from },
            data: { ...t.data, status: t.to, version: { increment: 1 } },
          })
        : await tx.purchaseRequest.updateMany({
            where: { ...scope, status: t.from },
            data: { ...t.data, status: t.to, version: { increment: 1 } },
          });
  if (res.count === 0) return false;
  await tx.statusTransition.create({
    data: {
      organizationId: t.organizationId,
      entity: t.entity,
      entityId: t.id,
      from: t.from,
      to: t.to,
      userId: t.userId,
      note: t.note ?? null,
      ...(t.snapshot !== undefined ? { snapshot: t.snapshot } : {}),
    },
  });
  return true;
}
```

- [ ] **Passo 6: a conferência e a renumeração para produção (vão para o README §8 e o corpo do PR)**

Antes da migration, o Eduardo roda num editor separado **um SELECT só, com 4 números** (o auditor monta o SELECT
exato no passo a passo do SQL Editor, na revisão do PR):
- `a_renumerar`: as linhas que a renumeração abaixo mudaria (`rn > 1`);
- `a_renumerar_ja_pedidas`: dessas, as que já foram pedidas ao fornecedor (`ORDERED`, `PARTIAL` ou `RECEIVED`);
- `sem_codigo`: as compras com `code` nulo (não furam o índice único no Postgres; só para saber);
- `empresas_expostas`: as empresas em que o número de códigos do ano é menor que o maior número do ano (houve
  exclusão no ano). São as que podem ver erro ao criar compra na janela entre a migration e o deploy (ver o §8).

A regra:
- `a_renumerar` em **0**: a migration vai como está.
- `a_renumerar_ja_pedidas` **maior que 0**: **para tudo**. O Eduardo decide antes, porque o fornecedor tem o número
  no papel.
- `a_renumerar` maior que 0 e `a_renumerar_ja_pedidas` em 0: no mesmo `BEGIN`, **antes** do arquivo da migration,
  este `UPDATE`. Em cada código repetido, fica com o número a compra já pedida ao fornecedor; sem ela, a mais antiga.
  As outras recebem o próximo número livre do ano delas, na ordem do código e da criação. (O número repetido nasce
  quando um rascunho do meio é apagado, então a mais NOVA pode ser a que já foi pedida.)

```sql
WITH ranked AS (
  SELECT id, "organizationId", code, right(code, 2) AS yy,
         row_number() OVER (
           PARTITION BY "organizationId", code
           ORDER BY CASE WHEN status IN ('ORDERED', 'PARTIAL', 'RECEIVED') THEN 0 ELSE 1 END, "createdAt", id
         ) AS rn
  FROM purchase_orders
  WHERE code ~ '^[0-9]+/[0-9]{2}$'
),
tops AS (
  SELECT "organizationId", yy, max(split_part(code, '/', 1)::int) AS top
  FROM ranked
  GROUP BY "organizationId", yy
),
renumbered AS (
  SELECT r.id,
         t.top + row_number() OVER (PARTITION BY r."organizationId", r.yy ORDER BY r.code, r.rn) AS n,
         r.yy
  FROM ranked r
  JOIN tops t ON t."organizationId" = r."organizationId" AND t.yy = r.yy
  WHERE r.rn > 1
)
-- lpad CUTS above 9999 ('12345' would become '1234'): past that, the number as it is.
UPDATE purchase_orders p
SET code = (CASE WHEN n.n > 9999 THEN n.n::text ELSE lpad(n.n::text, 4, '0') END) || '/' || n.yy
FROM renumbered n
WHERE p.id = n.id;
```

O auditor testou a ordem nova do `row_number` no Postgres local, numa tabela temporária com `ROLLBACK`: com um DRAFT
antigo e um ORDERED novo no mesmo `0003/26`, o ORDERED ficou com `0003/26` e o DRAFT foi para o próximo livre; outro
ano e nulos ficaram intactos. Na execução, repetir esse teste com o `UPDATE` acima (o `CASE` do `lpad` incluso), no
banco local e com `ROLLBACK`, e anotar o resultado no PR.

Depois do `COMMIT`, `a_renumerar` tem de dar 0.

- [ ] **Passo 7: caso 27 do `check:isolation`**

Depois do caso 26 (antes do `console.log("\n✅ Tenant isolation…")`):

```ts
    // 27) Purchase requests (etapa 3 §1) and their lines are tenant-scoped.
    const requestA = await prisma.purchaseRequest.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        activityId: leafA.id,
        code: "0001/26",
        title: "Cimento",
        items: {
          create: [{ organizationId: orgA.id, position: 1, description: "Cimento CP-II", quantity: 10, unit: "saco" }],
        },
      },
      select: { id: true },
    });
    const requestsB = await prisma.purchaseRequest.count({ where: { organizationId: orgB.id } });
    assert(requestsB === 0, "purchase requests scoped to org B exclude org A's");
    const requestLinesB = await prisma.purchaseRequestItem.count({ where: { organizationId: orgB.id } });
    assert(requestLinesB === 0, "purchase request lines scoped to org B exclude org A's");
    const wrongRequest = await prisma.purchaseRequest.updateMany({
      where: { id: requestA.id, organizationId: orgB.id },
      data: { status: "CANCELED" },
    });
    assert(wrongRequest.count === 0, "changing org A's purchase request with org B filter affects 0 rows");
    const wrongRequestLine = await prisma.purchaseRequestItem.updateMany({
      where: { requestId: requestA.id, organizationId: orgB.id },
      data: { quantity: 1 },
    });
    assert(wrongRequestLine.count === 0, "changing org A's request lines with org B filter affects 0 rows");
```

Na limpeza do `finally`, logo depois do `purchaseOrder.deleteMany` (as compras saem antes: a linha de compra aponta
para a linha pedida com `RESTRICT`; as linhas pedidas saem em cascata com a solicitação, e a solicitação sai antes
da atividade e da obra):

```ts
    // Purchase requests (case 27): after the purchases (their lines point at request lines, RESTRICT) and before the
    // schedule and the obras (RESTRICT too). Their lines go with them (onDelete: Cascade).
    await prisma.purchaseRequest.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
```

Atualizar o comentário do topo do arquivo, se ele listar os casos, com o 27.

- [ ] **Passo 8: conferir**

Run: `npm run typecheck` → sem erros (o `transition()` compila com as três entidades; `rdo.ts` e `purchases.ts`
continuam válidos).
Run: `npm run check:isolation` → "✅ Tenant isolation: all checks passed." com o caso 27.

Sem commit aqui: o commit do código é no fim da Task 5.

---
### Task 2: Regras puras, validação e o código por ano, com casos no `check:obras`

**Arquivos:**
- Criar: `src/lib/supplies/purchase-request.ts`
- Criar: `src/lib/validations/purchase-request.ts`
- Alterar: `src/lib/obras/code.ts` (arquivo inteiro)
- Alterar: `src/lib/validations/purchase.ts:9-14` (`purchaseItemSchema`)
- Alterar: `scripts/check-obras.ts` (imports, comentário do topo e casos novos depois do caso dos status de compra,
  linha 1246)

**Interfaces:**
- Consome: `PurchaseRequestStatus` (Task 1).
- Produz (`src/lib/supplies/purchase-request.ts`):
  - `REQUEST_MAX_LINES = 50`; `REQUEST_STATUSES`; `REQUEST_FILTERS = ["PENDING","FULFILLED","REFUSED","CLOSED","CANCELED","ALL"]`;
  - `type RequestSituation = "OPEN" | "IN_PURCHASE" | "FULFILLED" | "REFUSED" | "CLOSED" | "CANCELED"`;
  - `type RequestFilter`; `type RequestCounts = { bought: number; total: number }`; `type RequestMove = "edit" | "cancel" | "refuse" | "close" | "generate"`;
  - `requestSituation(status, counts): RequestSituation`;
  - `requestAllows(move, status, counts): boolean`;
  - `carryRequestLinks(old: { id; requestItemId }[], incoming: { id?: string | null }[]): (string | null)[]`;
  - `purchaseLineText(description, unit): string`.
- Produz (`src/lib/validations/purchase-request.ts`): `purchaseRequestSchema`, `generatePurchaseSchema`,
  `requestReasonSchema`, `type RequestFormValues`, `type PurchaseRequestData`, `EMPTY_REQUEST`,
  `requestFormValues(detail)`.
- Produz (`src/lib/obras/code.ts`): `nextYearCode(existing, yy)`; `nextObraCode` continua (chama o novo).
- Produz (`purchaseItemSchema`): `id: string` ("" quando a linha é nova).

- [ ] **Passo 1: os casos no `check:obras` (falham antes do código)**

Imports, junto dos outros (o `PurchaseOrderStatus` já vem de `@prisma/client` na linha 100; acrescentar o
`PurchaseRequestStatus` ao mesmo import):

```ts
import { PurchaseOrderStatus, PurchaseRequestStatus } from "@prisma/client";
import { formatObraCode, nextObraCode, nextYearCode } from "../src/lib/obras/code";
import {
  REQUEST_FILTERS,
  REQUEST_MAX_LINES,
  REQUEST_STATUSES,
  carryRequestLinks,
  purchaseLineText,
  requestAllows,
  requestSituation,
} from "../src/lib/supplies/purchase-request";
import {
  EMPTY_REQUEST,
  generatePurchaseSchema,
  purchaseRequestSchema,
  requestFormValues,
  requestReasonSchema,
} from "../src/lib/validations/purchase-request";
import { purchaseItemSchema } from "../src/lib/validations/purchase";
```

(O import de `formatObraCode, nextObraCode` da linha 34 é substituído pelo de cima.)

No comentário do topo, depois de "…and that the status list matches the database enum.":

```ts
 * Of the purchase request (etapa 3, 5b): the situation computed from the lines, what each action allows, the request
 * link kept by a purchase edit (by the line's own id only), the validation, and the code per Brasília year shared by
 * the obra, the request and the purchase (the highest + 1: deleting one never repeats a number).
```

Casos, depois do caso "purchase statuses: …":

```ts
check("sequence code: obra, request and purchase take the highest of the year + 1; a deleted number never comes back", () => {
  assert.equal(nextYearCode([], "27"), "0001/27");
  // 0002 was deleted: a count would give 0003 again; the highest + 1 gives 0004.
  assert.equal(nextYearCode(["0001/26", "0003/26"], "26"), "0004/26");
  // Another year and odd codes never count.
  assert.equal(nextYearCode(["0001/26", "0009/25", "x/26", "0005/26a"], "26"), "0002/26");
  assert.equal(nextObraCode(["0001/26", "0003/26"], "26"), nextYearCode(["0001/26", "0003/26"], "26"));
});

check("purchase request: the situation — OPEN by its lines (none, part, all in a purchase); the final ones as stored", () => {
  assert.equal(requestSituation("OPEN", { bought: 0, total: 3 }), "OPEN");
  assert.equal(requestSituation("OPEN", { bought: 1, total: 3 }), "IN_PURCHASE");
  assert.equal(requestSituation("OPEN", { bought: 2, total: 3 }), "IN_PURCHASE");
  assert.equal(requestSituation("OPEN", { bought: 3, total: 3 }), "FULFILLED");
  assert.equal(requestSituation("REFUSED", { bought: 0, total: 2 }), "REFUSED");
  assert.equal(requestSituation("CLOSED", { bought: 1, total: 2 }), "CLOSED");
  assert.equal(requestSituation("CANCELED", { bought: 0, total: 1 }), "CANCELED");
  assert.deepEqual(sorted([...REQUEST_STATUSES]), sorted(Object.values(PurchaseRequestStatus)));
});

check("purchase request: edit, cancel and refuse only OPEN with nothing bought; close only partly bought; generate while a line is left; never from a final status", () => {
  const none = { bought: 0, total: 2 };
  const part = { bought: 1, total: 2 };
  const all = { bought: 2, total: 2 };
  for (const m of ["edit", "cancel", "refuse"] as const) {
    assert.ok(requestAllows(m, "OPEN", none), m);
    assert.ok(!requestAllows(m, "OPEN", part), m);
    assert.ok(!requestAllows(m, "OPEN", all), m);
  }
  assert.ok(!requestAllows("close", "OPEN", none));
  assert.ok(requestAllows("close", "OPEN", part));
  assert.ok(!requestAllows("close", "OPEN", all));
  assert.ok(requestAllows("generate", "OPEN", none));
  assert.ok(requestAllows("generate", "OPEN", part));
  assert.ok(!requestAllows("generate", "OPEN", all));
  for (const s of ["REFUSED", "CLOSED", "CANCELED"] as const) {
    for (const m of ["edit", "cancel", "refuse", "close", "generate"] as const) {
      assert.ok(!requestAllows(m, s, none) && !requestAllows(m, s, part), `${s} ${m}`);
    }
  }
});

check("purchase edit: a line keeps its request link only by its own id in this purchase; new, unknown or repeated ids get none", () => {
  const old = [
    { id: "a", requestItemId: "r1" },
    { id: "b", requestItemId: null },
    { id: "c", requestItemId: "r3" },
  ];
  // In the new order; "b" had no link; a line without id is new.
  assert.deepEqual(carryRequestLinks(old, [{ id: "c" }, { id: "a" }, { id: "b" }, {}]), ["r3", "r1", null, null]);
  // An id that is not among this purchase's old lines (another purchase's, or made up) counts as new; "" and null too.
  assert.deepEqual(carryRequestLinks(old, [{ id: "zz" }, { id: "" }, { id: null }]), [null, null, null]);
  // The same id twice: only the first keeps the link (the unique index would refuse the second).
  assert.deepEqual(carryRequestLinks(old, [{ id: "a" }, { id: "a" }]), ["r1", null]);
  // A line removed in the form just does not come back: its link goes with it.
  assert.deepEqual(carryRequestLinks(old, [{ id: "c" }]), ["r3"]);
  assert.equal(purchaseLineText("Cimento CP-II", "saco"), "Cimento CP-II (saco)");
  assert.equal(purchaseLineText("Areia", null), "Areia");
});

check("purchase request validation: title, 1 to 50 lines, quantity above 0 with up to 3 decimals (comma too), unit up to 20, a real day", () => {
  const line = { description: "Cimento", quantity: "2,5", unit: "saco" };
  const ok = purchaseRequestSchema.safeParse({ title: "  Concreto da laje ", items: [line] });
  assert.ok(ok.success);
  assert.equal(ok.data.title, "Concreto da laje");
  assert.equal(ok.data.items[0].quantity, 2.5);
  assert.equal(ok.data.neededBy, "");
  assert.equal(ok.data.activityId, "");
  const bad = (v: object) => !purchaseRequestSchema.safeParse({ title: "x", items: [line], ...v }).success;
  assert.ok(bad({ title: "   " }));
  assert.ok(bad({ title: "x".repeat(201) }));
  assert.ok(bad({ items: [] }));
  assert.ok(bad({ items: Array.from({ length: REQUEST_MAX_LINES + 1 }, () => line) }));
  assert.ok(!bad({ items: Array.from({ length: REQUEST_MAX_LINES }, () => line) }));
  assert.ok(bad({ items: [{ ...line, quantity: "0" }] }));
  assert.ok(bad({ items: [{ ...line, quantity: "-1" }] }));
  assert.ok(bad({ items: [{ ...line, quantity: "1.2345" }] }));
  assert.ok(!bad({ items: [{ ...line, quantity: "1.234" }] }));
  assert.ok(bad({ items: [{ ...line, quantity: "abc" }] }));
  assert.ok(bad({ items: [{ ...line, description: " " }] }));
  assert.ok(bad({ items: [{ ...line, description: "d".repeat(201) }] }));
  assert.ok(bad({ items: [{ ...line, unit: "u".repeat(21) }] }));
  assert.ok(bad({ neededBy: "2026-02-29" }));
  assert.ok(bad({ neededBy: "05/12/2026" }));
  assert.ok(!bad({ neededBy: "2026-12-05" }));
  assert.ok(bad({ notes: "n".repeat(1001) }));
  // The blank form is not a request: it needs a title and a line description.
  assert.ok(!purchaseRequestSchema.safeParse(EMPTY_REQUEST).success);
  // The edit form starts from what is stored, and that parses back the same.
  const values = requestFormValues({
    title: "Laje",
    activityId: null,
    neededBy: "2026-12-10",
    notes: null,
    items: [{ description: "Areia", quantity: 2.5, unit: null }],
  });
  assert.deepEqual(values, {
    title: "Laje",
    activityId: "",
    neededBy: "2026-12-10",
    notes: "",
    items: [{ description: "Areia", quantity: "2.5", unit: "" }],
  });
  assert.ok(purchaseRequestSchema.safeParse(values).success);
});

check("generate purchase and reasons: 1 to 50 distinct lines; a reason of 3 to 1000 characters; a purchase line takes its own id and never a link", () => {
  assert.ok(generatePurchaseSchema.safeParse({ lineIds: ["a", "b"] }).success);
  assert.ok(!generatePurchaseSchema.safeParse({ lineIds: [] }).success);
  assert.ok(!generatePurchaseSchema.safeParse({ lineIds: ["a", "a"] }).success);
  assert.ok(
    !generatePurchaseSchema.safeParse({ lineIds: Array.from({ length: REQUEST_MAX_LINES + 1 }, (_, i) => `l${i}`) }).success,
  );
  assert.ok(!requestReasonSchema.safeParse("  ab ").success);
  assert.ok(requestReasonSchema.safeParse("sem verba").success);
  assert.ok(!requestReasonSchema.safeParse("x".repeat(1001)).success);
  const line = purchaseItemSchema.safeParse({
    id: "line1",
    description: "Areia",
    quantity: "1",
    unitPrice: "0",
    requestItemId: "forged",
  });
  assert.ok(line.success);
  assert.equal(line.data.id, "line1");
  assert.ok(!("requestItemId" in line.data));
  assert.equal(purchaseItemSchema.parse({ description: "Brita", quantity: 1 }).id, "");
  assert.deepEqual([...REQUEST_FILTERS], ["PENDING", "FULFILLED", "REFUSED", "CLOSED", "CANCELED", "ALL"]);
});
```

Run: `npm run check:obras`
Esperado: FALHA na importação (`purchase-request` e `nextYearCode` ainda não existem).

- [ ] **Passo 2: `src/lib/obras/code.ts`**

```ts
/**
 * Codes "0001/26": sequential per company and Brasília year. The next number is the highest of the year + 1, never a
 * count: a deleted row (a purchase draft, say) must not make a number come back. The obra, the purchase request and
 * the purchase use it; each table has @@unique([organizationId, code]), and its action tries again on a race.
 * Pure: check:obras imports it.
 */
const CODE_RE = /^(\d+)\/(\d{2})$/;

export function formatObraCode(seq: number, yy: string): string {
  return `${String(seq).padStart(4, "0")}/${yy}`;
}

/** The next code of year `yy` among `existing`; other years and odd codes are ignored. */
export function nextYearCode(existing: readonly string[], yy: string): string {
  let max = 0;
  for (const code of existing) {
    const m = CODE_RE.exec(code);
    if (m && m[2] === yy) max = Math.max(max, Number(m[1]));
  }
  return formatObraCode(max + 1, yy);
}

/** The obra's code (the name its callers already use). */
export function nextObraCode(existing: readonly string[], yy: string): string {
  return nextYearCode(existing, yy);
}
```

- [ ] **Passo 3: `src/lib/supplies/purchase-request.ts`**

```ts
/**
 * The purchase request of an obra (etapa 3 §1–§2). Pure: check:obras imports it. Stored: OPEN, REFUSED, CLOSED or
 * CANCELED. For OPEN, what the screens show comes from how many lines are in a purchase, computed on each read:
 * canceling or deleting a purchase gives its lines back, and the request shows it by itself.
 */
import type { PurchaseRequestStatus } from "@prisma/client";

export const REQUEST_MAX_LINES = 50;

export const REQUEST_STATUSES = ["OPEN", "REFUSED", "CLOSED", "CANCELED"] as const satisfies readonly PurchaseRequestStatus[];

export type RequestSituation = "OPEN" | "IN_PURCHASE" | "FULFILLED" | "REFUSED" | "CLOSED" | "CANCELED";

/** The filters of the Suprimentos list (§2). PENDING = open with some line still out of a purchase (the default). */
export const REQUEST_FILTERS = ["PENDING", "FULFILLED", "REFUSED", "CLOSED", "CANCELED", "ALL"] as const;
export type RequestFilter = (typeof REQUEST_FILTERS)[number];

/** How many of the request's lines are in a purchase, out of all of them. */
export type RequestCounts = { bought: number; total: number };

/** What a request shows (§1): REFUSED, CLOSED and CANCELED as stored; OPEN by its lines. */
export function requestSituation(status: PurchaseRequestStatus, c: RequestCounts): RequestSituation {
  if (status !== "OPEN") return status;
  if (c.bought === 0) return "OPEN";
  return c.bought < c.total ? "IN_PURCHASE" : "FULFILLED";
}

export type RequestMove = "edit" | "cancel" | "refuse" | "close" | "generate";

/**
 * What may happen to a request now (§1–§2). The page uses it to show the buttons; the action decides again, under the
 * request's lock, with what it read after the lock.
 * - edit, cancel, refuse: OPEN with no line in a purchase;
 * - close: OPEN with part of the lines in a purchase (all of them is "Atendida": nothing to close);
 * - generate: OPEN with some line still out of a purchase.
 * REFUSED, CLOSED and CANCELED never reopen.
 */
export function requestAllows(m: RequestMove, status: PurchaseRequestStatus, c: RequestCounts): boolean {
  if (status !== "OPEN") return false;
  if (m === "close") return c.bought > 0 && c.bought < c.total;
  if (m === "generate") return c.bought < c.total;
  return c.bought === 0;
}

/**
 * Editing a purchase swaps its lines (§2). Each incoming line keeps the request link of the OLD line with the same id;
 * the caller passes only this purchase's old lines, so another purchase's line id counts as unknown. A line without
 * id, an unknown id, or an id repeated after its first use gets null. The link never comes from the client.
 */
export function carryRequestLinks(
  old: readonly { id: string; requestItemId: string | null }[],
  incoming: readonly { id?: string | null }[],
): (string | null)[] {
  const links = new Map(old.map((o) => [o.id, o.requestItemId]));
  const used = new Set<string>();
  return incoming.map(({ id }) => {
    if (!id || used.has(id)) return null;
    used.add(id);
    return links.get(id) ?? null;
  });
}

/** A request line as it goes to the purchase line, "Cimento CP-II (saco)": the purchase line has no unit of its own. */
export function purchaseLineText(description: string, unit: string | null): string {
  return unit ? `${description} (${unit})` : description;
}
```

- [ ] **Passo 4: `src/lib/validations/purchase-request.ts`**

```ts
import { z } from "zod";
import { isDay } from "@/lib/obras/dates";
import { REQUEST_MAX_LINES } from "@/lib/supplies/purchase-request";

/** Typed on a phone: "2,5" or "2.5"; above 0, at most 3 decimals (the column is Decimal(14,3)). */
const quantity = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(",", ".") : v),
  z.coerce
    .number()
    .finite()
    .positive()
    .max(1_000_000_000)
    .refine((n) => Math.round(n * 1000) / 1000 === n),
);

export const requestLineSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity,
  unit: z.string().trim().max(20).optional().default(""),
});

/** The request (§1). "From today on" for neededBy is the action's (it is checked only when the date changes). */
export const purchaseRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  /** "" = no activity. */
  activityId: z.string().trim().max(64).optional().default(""),
  /** "" or a real day "AAAA-MM-DD". */
  neededBy: z
    .string()
    .trim()
    .refine((s) => s === "" || isDay(s))
    .optional()
    .default(""),
  notes: z.string().trim().max(1000).optional().default(""),
  items: z.array(requestLineSchema).min(1).max(REQUEST_MAX_LINES),
});

export type PurchaseRequestData = z.output<typeof purchaseRequestSchema>;

/** What the form holds and sends (the quantity as typed). */
export type RequestFormValues = {
  title: string;
  activityId: string;
  neededBy: string;
  notes: string;
  items: { description: string; quantity: string; unit: string }[];
};

export const EMPTY_REQUEST: RequestFormValues = {
  title: "",
  activityId: "",
  neededBy: "",
  notes: "",
  items: [{ description: "", quantity: "1", unit: "" }],
};

/** The edit form from what is stored. */
export function requestFormValues(r: {
  title: string;
  activityId: string | null;
  neededBy: string | null;
  notes: string | null;
  items: { description: string; quantity: number; unit: string | null }[];
}): RequestFormValues {
  return {
    title: r.title,
    activityId: r.activityId ?? "",
    neededBy: r.neededBy ?? "",
    notes: r.notes ?? "",
    items: r.items.map((i) => ({ description: i.description, quantity: String(i.quantity), unit: i.unit ?? "" })),
  };
}

/** "Gerar compra" (§2): the marked lines, no repeats, and the supplier (optional, as today). */
export const generatePurchaseSchema = z.object({
  lineIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1)
    .max(REQUEST_MAX_LINES)
    .refine((ids) => new Set(ids).size === ids.length),
  supplierId: z.string().trim().max(64).optional().default(""),
});

/** The reason of a refusal or a closing (§1). */
export const requestReasonSchema = z.string().trim().min(3).max(1000);
```

- [ ] **Passo 5: o id na linha da compra**

Em `src/lib/validations/purchase.ts`, o `purchaseItemSchema`:

```ts
export const purchaseItemSchema = z.object({
  /** The existing line's id on an edit ("" for a new line): the request link is copied by it (etapa 3 §2). */
  id: optStr(40),
  itemId: optStr(40),
  description: z.string().trim().min(1).max(240),
  quantity: pos,
  unitPrice: nonNeg,
});
```

- [ ] **Passo 6: rodar**

Run: `npm run check:obras`
Esperado: todos passam, com os 6 casos novos.
Run: `npm run typecheck` → sem erros.

---
### Task 3: Consultas e actions da solicitação

**Arquivos:**
- Criar: `src/lib/queries/purchase-requests.ts`
- Criar: `src/app/actions/purchase-requests.ts`
- Alterar: `src/lib/queries/purchase-approvals.ts:15-28` (`supplyMembers` → `membersWithScreen`)
- Alterar: `src/lib/queries/purchases.ts` (`nextPurchaseCode`, novo, depois de `purchaseFormOptions`)

**Interfaces:**
- Consome: Task 1 (models, `transition`), Task 2 (`requestAllows`, `requestSituation`, `purchaseLineText`,
  `nextYearCode`, os schemas e `RequestFormValues`), `lockObraSchedule` e `readActivityRecords`
  (`src/lib/queries/obra-activities.ts:36,63`), `buildSchedule` (`src/lib/obras/schedule.ts:125`), `memberNames`
  (`src/lib/queries/obras.ts:26`).
- Produz (`src/lib/queries/purchase-requests.ts`):
  - `REQUESTS_PAGE_SIZE = 50`;
  - `lockPurchaseRequest(tx, organizationId, id): Promise<void>`;
  - `boughtLineIds(client, organizationId, lineIds): Promise<Set<string>>`;
  - `type RequestRow = { id; code; title; situation; bought; total; neededBy: Date | null; createdAt; createdByName; obra: { id; label } | null }`;
  - `listObraRequests(organizationId, obraId): Promise<RequestRow[]>`;
  - `type RequestPage = { rows: RequestRow[]; total: number; page: number; pages: number }`;
  - `listPurchaseRequests(organizationId, { filter, obraId, page, withObra }): Promise<RequestPage>`;
  - `requestObraOptions(organizationId): Promise<{ id; label }[]>`;
  - `type RequestLineDetail`, `type RequestHistoryRow`, `type PurchaseRequestDetail`;
  - `getPurchaseRequest(organizationId, id, { withObra }): Promise<PurchaseRequestDetail | null>`;
  - `requestActivityOptions(organizationId, obraId): Promise<{ id; label }[]>`;
  - `type ObraPurchaseRow`; `obraPurchases(organizationId, obraId, { withTotal }): Promise<ObraPurchaseRow[]>`;
  - `requestSupplierOptions(organizationId): Promise<{ id; name }[]>`.
- Produz (`src/app/actions/purchase-requests.ts`):
  - `type RequestError = "unauthorized" | "forbidden" | "invalid" | "not_found" | "closed" | "activity" | "state" | "conflict" | "unknown"`;
  - `type RequestResult = { ok: true; id: string } | { ok: false; error: RequestError }`;
  - `createPurchaseRequest(obraId: string, input: RequestFormValues)`;
  - `updatePurchaseRequest(id: string, input: RequestFormValues, version: number)`;
  - `cancelPurchaseRequest(id: string, version: number)`;
  - `refusePurchaseRequest(id: string, version: number, reason: string)`;
  - `closePurchaseRequest(id: string, version: number, reason: string)`;
  - `generatePurchaseOrder(requestId: string, input: { lineIds: string[]; supplierId: string })` → `id` da compra.
- Produz: `membersWithScreen(organizationId, screen: Screen): Promise<SupplyMember[]>`;
  `nextPurchaseCode(tx, organizationId): Promise<string>` (sempre dentro de uma transação: toma a trava do código da
  empresa, `purchase_code:<org>`, antes de ler).

- [ ] **Passo 1: `membersWithScreen`**

Em `src/lib/queries/purchase-approvals.ts`, acrescentar `import type { Screen } from "@/config/screens";` e trocar o
`supplyMembers` por:

```ts
/**
 * The company's members WITH `screen`: OWNER and ADMIN always; a MEMBER by the access template, the same rule as
 * canUseScreen. The module is the caller's to check (ctx.modules: the same for every member). Membership is not in
 * TENANT_MODELS: raw prisma with the company explicit.
 */
export async function membersWithScreen(organizationId: string, screen: Screen): Promise<SupplyMember[]> {
  const rows = await prisma.membership.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    select: {
      role: true,
      accessTemplate: { select: { screens: true } },
      user: { select: { id: true, name: true } },
    },
  });
  return rows
    .filter((r) => resolveAllowedScreens(r.role, r.accessTemplate?.screens ?? null).includes(screen))
    .map((r) => ({ userId: r.user.id, name: r.user.name, role: r.role }));
}

/**
 * The members with the supplies screen: only these approve, are offered on the approvals screen and are told (etapa 3
 * §3).
 */
export function supplyMembers(organizationId: string): Promise<SupplyMember[]> {
  return membersWithScreen(organizationId, "supplies");
}
```

- [ ] **Passo 2: `nextPurchaseCode`**

Em `src/lib/queries/purchases.ts`, usar `import { tenantDb, type TenantDb } from "@/lib/tenant-db";` (se o tipo ainda
não vier) e `import type { Prisma } from "@prisma/client";`, e acrescentar
`import { brasiliaYear2 } from "@/lib/obras/dates";` e `import { nextYearCode } from "@/lib/obras/code";`. No fim do
arquivo:

```ts
/**
 * The next purchase code, "0001/26" (etapa 3, 5b): the highest of the Brasília year + 1 (nextYearCode), never a count,
 * so deleting a draft no longer makes a number come back. The year is Brasília's (the server runs in UTC: from 21:00 on
 * 31/12 it was already the next year).
 *
 * Runs inside the caller's transaction and first takes the company's code lock, so two purchases at once read the
 * highest one after the other and never pick the same number. This lock always comes LAST (after the obra's and the
 * request's): never a crossed wait. @@unique([organizationId, code]) stays as the second net (the caller tries again
 * on a P2002).
 */
export async function nextPurchaseCode(
  tx: Pick<Prisma.TransactionClient, "$queryRaw"> & Pick<TenantDb, "purchaseOrder">,
  organizationId: string,
): Promise<string> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`purchase_code:${organizationId}`}))`;
  const yy = brasiliaYear2();
  const rows = await tx.purchaseOrder.findMany({
    where: { organizationId, code: { endsWith: `/${yy}` } },
    select: { code: true },
  });
  return nextYearCode(
    rows.map((r) => r.code ?? ""),
    yy,
  );
}
```

- [ ] **Passo 3: `src/lib/queries/purchase-requests.ts`**

```ts
import "server-only";
import type { Prisma, PurchaseOrderStatus, PurchaseRequestStatus } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { brasiliaDay, dateToDay } from "@/lib/obras/dates";
import { buildSchedule } from "@/lib/obras/schedule";
import { readActivityRecords } from "@/lib/queries/obra-activities";
import { memberNames } from "@/lib/queries/obras";
import { requestSituation, type RequestFilter, type RequestSituation } from "@/lib/supplies/purchase-request";

export const REQUESTS_PAGE_SIZE = 50;

/**
 * Serializes every change to one request (etapa 3 §1): edit, cancel, refuse, close and "Gerar compra" take it first in
 * their transaction, and only then read the request. With the obra's lock too (edit with an activity), the obra's comes
 * FIRST (lockObraSchedule, then this one): never a crossed wait.
 */
export async function lockPurchaseRequest(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
  id: string,
): Promise<void> {
  // `SELECT 1 FROM` avoids returning a void column (as lockObraSchedule).
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`purchase_request:${organizationId}:${id}`}))`;
}

/**
 * The request lines already in a purchase (§2), read from the purchase lines that point at them, with the company
 * filter (never through a nested include). A canceled purchase gave its lines back (its cancel clears the link), so a
 * line found here is always in a purchase that is not canceled.
 */
export async function boughtLineIds(
  client: Pick<TenantDb, "purchaseOrderItem">,
  organizationId: string,
  lineIds: readonly string[],
): Promise<Set<string>> {
  if (lineIds.length === 0) return new Set();
  const rows = await client.purchaseOrderItem.findMany({
    where: { organizationId, requestItemId: { in: [...lineIds] } },
    select: { requestItemId: true },
  });
  return new Set(rows.map((r) => r.requestItemId).filter((v): v is string => v !== null));
}

export type RequestRow = {
  id: string;
  code: string;
  title: string;
  situation: RequestSituation;
  bought: number;
  total: number;
  /** @db.Date: UTC midnight of the Brasília day (formatDay). */
  neededBy: Date | null;
  createdAt: Date;
  createdByName: string | null;
  /** Only for a viewer with the Obras screen; null otherwise (not even the id leaves the server). */
  obra: { id: string; label: string } | null;
};

type RowRecord = {
  id: string;
  code: string;
  title: string;
  status: PurchaseRequestStatus;
  obraId: string;
  neededBy: Date | null;
  createdAt: Date;
  createdById: string | null;
  items: { id: string }[];
};

function rowSelect(organizationId: string) {
  return {
    id: true,
    code: true,
    title: true,
    status: true,
    obraId: true,
    neededBy: true,
    createdAt: true,
    createdById: true,
    items: { where: { organizationId }, select: { id: true } },
  } satisfies Prisma.PurchaseRequestSelect;
}

async function obraLabels(db: TenantDb, ids: readonly string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map();
  const rows = await db.obra.findMany({ where: { id: { in: uniq } }, select: { id: true, code: true, name: true } });
  return new Map(rows.map((o) => [o.id, `${o.code} · ${o.name}`]));
}

async function toRows(db: TenantDb, organizationId: string, rows: RowRecord[], withObra: boolean): Promise<RequestRow[]> {
  const [bought, names, obras] = await Promise.all([
    boughtLineIds(
      db,
      organizationId,
      rows.flatMap((r) => r.items.map((i) => i.id)),
    ),
    memberNames(
      organizationId,
      rows.map((r) => r.createdById),
    ),
    withObra
      ? obraLabels(
          db,
          rows.map((r) => r.obraId),
        )
      : Promise.resolve(new Map<string, string>()),
  ]);
  return rows.map((r) => {
    const c = { bought: r.items.filter((i) => bought.has(i.id)).length, total: r.items.length };
    return {
      id: r.id,
      code: r.code,
      title: r.title,
      situation: requestSituation(r.status, c),
      ...c,
      neededBy: r.neededBy,
      createdAt: r.createdAt,
      createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
      obra: withObra ? { id: r.obraId, label: obras.get(r.obraId) ?? "—" } : null,
    };
  });
}

/**
 * The Compras tab of the obra (§2): its requests, newest first, at most 200 (no paging, like the other tabs). No value
 * anywhere: a request never has R$.
 */
export async function listObraRequests(organizationId: string, obraId: string): Promise<RequestRow[]> {
  const db = tenantDb(organizationId);
  const rows = await db.purchaseRequest.findMany({
    where: { obraId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: rowSelect(organizationId),
  });
  return toRows(db, organizationId, rows, false);
}

/** Where each filter of the Suprimentos list lands (§2). PENDING and FULFILLED look at the lines' links. */
function filterWhere(organizationId: string, f: RequestFilter): Prisma.PurchaseRequestWhereInput {
  const free: Prisma.PurchaseRequestItemWhereInput = { organizationId, purchase: { is: null } };
  switch (f) {
    case "PENDING":
      return { status: "OPEN", items: { some: free } };
    case "FULFILLED":
      return { status: "OPEN", items: { none: free } };
    case "ALL":
      return {};
    default:
      return { status: f };
  }
}

export type RequestPage = { rows: RequestRow[]; total: number; page: number; pages: number };

/**
 * The Suprimentos list (§2): newest first, 50 per page, by situation and, only for a viewer with the Obras screen, by
 * obra. The obra of each row only with `withObra` (the 3b rule).
 */
export async function listPurchaseRequests(
  organizationId: string,
  opts: { filter: RequestFilter; obraId: string | null; page: number; withObra: boolean },
): Promise<RequestPage> {
  const db = tenantDb(organizationId);
  const where: Prisma.PurchaseRequestWhereInput = {
    ...filterWhere(organizationId, opts.filter),
    ...(opts.withObra && opts.obraId ? { obraId: opts.obraId } : {}),
  };
  const total = await db.purchaseRequest.count({ where });
  const pages = Math.max(1, Math.ceil(total / REQUESTS_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(opts.page) || 1), pages);
  const rows = await db.purchaseRequest.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * REQUESTS_PAGE_SIZE,
    take: REQUESTS_PAGE_SIZE,
    select: rowSelect(organizationId),
  });
  return { rows: await toRows(db, organizationId, rows, opts.withObra), total, page, pages };
}

/** The obras that have requests, for the list's obra filter (only for a viewer with the Obras screen). */
export async function requestObraOptions(organizationId: string): Promise<{ id: string; label: string }[]> {
  const rows = await tenantDb(organizationId).obra.findMany({
    where: { purchaseRequests: { some: { organizationId } } },
    orderBy: { code: "desc" },
    select: { id: true, code: true, name: true },
    take: 500,
  });
  return rows.map((o) => ({ id: o.id, label: `${o.code} · ${o.name}` }));
}

export type RequestLineDetail = {
  id: string;
  position: number;
  description: string;
  quantity: number;
  unit: string | null;
  /** The purchase this line went to (§2), or null while it is free. */
  purchase: { id: string; code: string | null; status: PurchaseOrderStatus } | null;
};

export type RequestHistoryRow = {
  id: string;
  from: string | null;
  to: string;
  note: string | null;
  createdAt: Date;
  userName: string | null;
};

export type PurchaseRequestDetail = {
  id: string;
  code: string;
  title: string;
  status: PurchaseRequestStatus;
  situation: RequestSituation;
  bought: number;
  total: number;
  /** +1 on every change; every action sends back the version the page showed. */
  version: number;
  /** The obra and the activity only with `withObra`; null otherwise (not even the ids leave the server). */
  obraId: string | null;
  obraLabel: string | null;
  activityId: string | null;
  activityLabel: string | null;
  /** "AAAA-MM-DD". */
  neededBy: string | null;
  notes: string | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: Date;
  items: RequestLineDetail[];
  history: RequestHistoryRow[];
};

/**
 * One request with its lines (each with the purchase it went to), the history and, only with `withObra`, the obra and
 * the activity with today's code in the schedule.
 */
export async function getPurchaseRequest(
  organizationId: string,
  id: string,
  opts: { withObra: boolean },
): Promise<PurchaseRequestDetail | null> {
  const db = tenantDb(organizationId);
  const r = await db.purchaseRequest.findFirst({
    where: { id },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      version: true,
      obraId: true,
      activityId: true,
      neededBy: true,
      notes: true,
      createdById: true,
      createdAt: true,
      items: {
        where: { organizationId },
        orderBy: { position: "asc" },
        select: { id: true, position: true, description: true, quantity: true, unit: true },
      },
    },
  });
  if (!r) return null;
  const [links, history] = await Promise.all([
    db.purchaseOrderItem.findMany({
      where: { requestItemId: { in: r.items.map((i) => i.id) } },
      select: { requestItemId: true, purchaseOrderId: true },
    }),
    db.statusTransition.findMany({
      where: { entity: "PurchaseRequest", entityId: r.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, from: true, to: true, userId: true, note: true, createdAt: true },
    }),
  ]);
  // The purchases apart, through tenantDb: a nested to-one select takes no company filter (the getRdoView lesson).
  const orderIds = [...new Set(links.map((l) => l.purchaseOrderId))];
  const orders = orderIds.length
    ? await db.purchaseOrder.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, code: true, status: true },
      })
    : [];
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const byLine = new Map<string, { id: string; code: string | null; status: PurchaseOrderStatus }>();
  for (const l of links) {
    const o = orderById.get(l.purchaseOrderId);
    if (l.requestItemId && o) byLine.set(l.requestItemId, o);
  }
  const names = await memberNames(organizationId, [r.createdById, ...history.map((h) => h.userId)]);
  const c = { bought: r.items.filter((i) => byLine.has(i.id)).length, total: r.items.length };

  let obraLabel: string | null = null;
  let activityLabel: string | null = null;
  if (opts.withObra) {
    const [obra, records] = await Promise.all([
      db.obra.findFirst({ where: { id: r.obraId }, select: { code: true, name: true } }),
      r.activityId ? readActivityRecords(db, organizationId, r.obraId) : Promise.resolve([]),
    ]);
    obraLabel = obra ? `${obra.code} · ${obra.name}` : null;
    const row = r.activityId ? buildSchedule(records, brasiliaDay()).find((x) => x.id === r.activityId) : undefined;
    activityLabel = row ? `${row.code} ${row.name}` : null;
  }

  return {
    id: r.id,
    code: r.code,
    title: r.title,
    status: r.status,
    situation: requestSituation(r.status, c),
    ...c,
    version: r.version,
    obraId: opts.withObra ? r.obraId : null,
    obraLabel,
    activityId: opts.withObra ? r.activityId : null,
    activityLabel,
    neededBy: r.neededBy ? dateToDay(r.neededBy) : null,
    notes: r.notes,
    createdById: r.createdById,
    createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt,
    items: r.items.map((i) => {
      const p = byLine.get(i.id);
      return {
        id: i.id,
        position: i.position,
        description: i.description,
        quantity: Number(i.quantity),
        unit: i.unit,
        purchase: p ? { id: p.id, code: p.code, status: p.status } : null,
      };
    }),
    history: history.map((h) => ({
      id: h.id,
      from: h.from,
      to: h.to,
      note: h.note,
      createdAt: h.createdAt,
      userName: h.userId ? (names.get(h.userId) ?? null) : null,
    })),
  };
}

/** The activities a request may point at (§1): items WITH dates of the obra, never a group nor an undated item. */
export async function requestActivityOptions(
  organizationId: string,
  obraId: string,
): Promise<{ id: string; label: string }[]> {
  const records = await readActivityRecords(tenantDb(organizationId), organizationId, obraId);
  return buildSchedule(records, brasiliaDay())
    .filter((r) => r.kind === "activity")
    .map((r) => ({ id: r.id, label: `${r.code} ${r.name}` }));
}

export type ObraPurchaseRow = {
  id: string;
  code: string | null;
  status: PurchaseOrderStatus;
  supplierName: string | null;
  expectedAt: Date | null;
  /** Only when asked (supplies or OWNER/ADMIN, §2); absent otherwise, so it never leaves the server. */
  total?: number;
};

/** The obra's purchases (from a request or made directly with the obra), newest first, at most 200. */
export async function obraPurchases(
  organizationId: string,
  obraId: string,
  opts: { withTotal: boolean },
): Promise<ObraPurchaseRow[]> {
  const db = tenantDb(organizationId);
  const rows = await db.purchaseOrder.findMany({
    where: { obraId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: { id: true, code: true, status: true, supplierId: true, expectedAt: true, total: true },
  });
  const supplierIds = [...new Set(rows.map((r) => r.supplierId).filter((v): v is string => v !== null))];
  const suppliers = supplierIds.length
    ? await db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    status: r.status,
    supplierName: r.supplierId ? (names.get(r.supplierId) ?? null) : null,
    expectedAt: r.expectedAt,
    ...(opts.withTotal ? { total: Number(r.total) } : {}),
  }));
}

/** The active suppliers, for "Gerar compra". */
export async function requestSupplierOptions(organizationId: string): Promise<{ id: string; name: string }[]> {
  return tenantDb(organizationId).supplier.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
    take: 1000,
  });
}
```

- [ ] **Passo 4: `src/app/actions/purchase-requests.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import type { PurchaseRequestStatus } from "@prisma/client";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { hasModule } from "@/config/modules";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { transition } from "@/lib/status/transition";
import { brasiliaDay, brasiliaYear2, dateToDay, dayToDate } from "@/lib/obras/dates";
import { nextYearCode } from "@/lib/obras/code";
import { buildSchedule } from "@/lib/obras/schedule";
import { lockObraSchedule, readActivityRecords } from "@/lib/queries/obra-activities";
import { boughtLineIds, lockPurchaseRequest } from "@/lib/queries/purchase-requests";
import { nextPurchaseCode } from "@/lib/queries/purchases";
import { membersWithScreen } from "@/lib/queries/purchase-approvals";
import { purchaseLineText, requestAllows } from "@/lib/supplies/purchase-request";
import {
  generatePurchaseSchema,
  purchaseRequestSchema,
  requestReasonSchema,
  type PurchaseRequestData,
  type RequestFormValues,
} from "@/lib/validations/purchase-request";

export type RequestError =
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "closed"
  | "activity"
  | "state"
  | "conflict"
  | "unknown";
export type RequestResult = { ok: true; id: string } | { ok: false; error: RequestError };

const fail = (error: RequestError) => ({ ok: false as const, error });
const isId = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 64;
const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";

type Ctx = NonNullable<Awaited<ReturnType<typeof getOrgContext>>>;

/** The obra side (§1): the Obras screen, with the company having Suprimentos (decision 2 of the spec). */
async function obrasSide(): Promise<Ctx | null> {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "obras") && hasModule(ctx.modules, "supplies") ? ctx : null;
}

/** The Suprimentos side (§2): the supplies screen (canUseScreen checks the module too). */
async function suppliesSide(): Promise<Ctx | null> {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "supplies") ? ctx : null;
}

const mayChange = (ctx: Ctx, createdById: string | null) => createdById === ctx.userId || hasRole(ctx.role, "ADMIN");

function revalidateRequest(obraId: string, id: string) {
  revalidatePath(`/app/obras/${obraId}`);
  revalidatePath(`/app/obras/${obraId}/requests/${id}`);
  revalidatePath("/app/supplies/requests");
  revalidatePath(`/app/supplies/requests/${id}`);
}

type Tx = Pick<TenantDb, "purchaseRequest" | "purchaseOrderItem">;

/** The request as stored, read AFTER its lock (§1), with which of its lines are in a purchase. */
async function readUnderLock(tx: Tx, org: string, id: string) {
  const r = await tx.purchaseRequest.findFirst({
    where: { id, organizationId: org },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      version: true,
      obraId: true,
      createdById: true,
      items: {
        where: { organizationId: org },
        orderBy: { position: "asc" },
        select: { id: true, description: true, quantity: true, unit: true },
      },
    },
  });
  if (!r) return null;
  const bought = await boughtLineIds(
    tx,
    org,
    r.items.map((i) => i.id),
  );
  return { ...r, bought, counts: { bought: bought.size, total: r.items.length } };
}

/** An activity WITH dates of this obra (§1), from the schedule read under the obra's lock (as saveRdo). */
async function isRequestActivity(tx: Pick<TenantDb, "obraActivity">, org: string, obraId: string, activityId: string) {
  const rows = buildSchedule(await readActivityRecords(tx, org, obraId), brasiliaDay());
  return rows.some((r) => r.id === activityId && r.kind === "activity");
}

/** The lines as stored; organizationId by hand (nested create and createMany in a transaction, guide 03). */
function requestLines(org: string, d: PurchaseRequestData) {
  return d.items.map((it, i) => ({
    organizationId: org,
    position: i + 1,
    description: it.description,
    quantity: it.quantity,
    unit: it.unit || null,
  }));
}

type Notice =
  | "PURCHASE_REQUEST_NEW"
  | "PURCHASE_REQUEST_FULFILLED"
  | "PURCHASE_REQUEST_REFUSED"
  | "PURCHASE_REQUEST_CLOSED";

/**
 * Notices in the bell (§1): a new request → the members with the supplies screen; fulfilled, refused or closed → the
 * author, while they still have the Obras screen (the link opens the obra's page) and the company has Obras. Never the
 * person who acted. A failure here never undoes the change.
 */
async function notify(
  ctx: Ctx,
  type: Notice,
  r: { id: string; code: string; title: string; obraId: string; createdById: string | null },
  reason = "",
) {
  try {
    const org = ctx.organizationId;
    const toSupplies = type === "PURCHASE_REQUEST_NEW";
    if (!toSupplies && !hasModule(ctx.modules, "obras")) return;
    const members = await membersWithScreen(org, toSupplies ? "supplies" : "obras");
    const eligible = members.map((m) => m.userId);
    const users = (toSupplies ? eligible : eligible.filter((u) => u === r.createdById)).filter((u) => u !== ctx.userId);
    if (users.length === 0) return;
    await tenantDb(org).notification.createMany({
      data: users.map((userId) => ({
        organizationId: org,
        userId,
        type,
        data: { actor: ctx.user.name, title: `SC ${r.code} · ${r.title}`, ...(reason ? { name: reason } : {}) },
        link: toSupplies ? `/app/supplies/requests/${r.id}` : `/app/obras/${r.obraId}/requests/${r.id}`,
      })),
    });
  } catch (error) {
    console.error("[purchase-requests] notify failed", error);
  }
}

/**
 * A new request from the obra's page (§1), by anyone with the Obras screen while the obra is open. With an activity,
 * under the obra's lock (as saveRdo): the activity is checked in the schedule read after the lock, so it cannot become
 * a group or go away before the request is saved. The code is the highest of the Brasília year + 1, read under the
 * company's request-code lock (always the last lock); the @@unique and a new try outside the transaction (a P2002
 * aborts it) stay as the second net.
 */
export async function createPurchaseRequest(obraId: string, input: RequestFormValues): Promise<RequestResult> {
  const ctx = await obrasSide();
  if (!ctx) return fail("unauthorized");
  const parsed = purchaseRequestSchema.safeParse(input);
  if (!parsed.success || !isId(obraId)) return fail("invalid");
  const d = parsed.data;
  if (d.neededBy && d.neededBy < brasiliaDay()) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);
  try {
    const obra = await db.obra.findFirst({ where: { id: obraId }, select: { id: true, status: true } });
    if (!obra) return fail("not_found");
    if (obra.status === "DONE" || obra.status === "ARCHIVED") return fail("closed");
    const yy = brasiliaYear2();
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const out = await db.$transaction(async (tx) => {
          if (d.activityId) {
            await lockObraSchedule(tx, org, obra.id);
            if (!(await isRequestActivity(tx, org, obra.id, d.activityId))) return fail("activity");
          }
          // The company's request-code lock, always LAST (after the obra's): two requests at once read the highest code
          // one after the other. The @@unique and this loop stay as the second net.
          await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`purchase_request_code:${org}`}))`;
          const codes = await tx.purchaseRequest.findMany({
            where: { organizationId: org, code: { endsWith: `/${yy}` } },
            select: { code: true },
          });
          const created = await tx.purchaseRequest.create({
            data: {
              organizationId: org,
              obraId: obra.id,
              activityId: d.activityId || null,
              code: nextYearCode(
                codes.map((c) => c.code),
                yy,
              ),
              title: d.title,
              neededBy: d.neededBy ? dayToDate(d.neededBy) : null,
              notes: d.notes || null,
              createdById: ctx.userId,
              items: { create: requestLines(org, d) },
            },
            select: { id: true, code: true },
          });
          return { ok: true as const, ...created };
        });
        if (!out.ok) return out;
        await notify(ctx, "PURCHASE_REQUEST_NEW", {
          id: out.id,
          code: out.code,
          title: d.title,
          obraId: obra.id,
          createdById: ctx.userId,
        });
        revalidateRequest(obra.id, out.id);
        return { ok: true, id: out.id };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return fail("unknown");
  } catch (error) {
    console.error("[purchase-requests] create failed", error);
    return fail("unknown");
  }
}

/**
 * Edit (§1): the author or OWNER/ADMIN, while OPEN with no line in a purchase, and the obra open, with the version they
 * saw. The locks in the fixed order: the obra's (only with an activity) BEFORE the request's. "Preciso até" is checked
 * only when it changes: an old request still saves without touching its date. The lines are swapped whole (no line is
 * in a purchase, so no link is lost).
 */
export async function updatePurchaseRequest(
  id: string,
  input: RequestFormValues,
  version: number,
): Promise<RequestResult> {
  const ctx = await obrasSide();
  if (!ctx) return fail("unauthorized");
  const parsed = purchaseRequestSchema.safeParse(input);
  if (!parsed.success || !isId(id) || !Number.isInteger(version)) return fail("invalid");
  const d = parsed.data;
  const org = ctx.organizationId;
  const db = tenantDb(org);
  try {
    const found = await db.purchaseRequest.findFirst({
      where: { id },
      select: { obraId: true, createdById: true, neededBy: true },
    });
    if (!found) return fail("not_found");
    if (!mayChange(ctx, found.createdById)) return fail("forbidden");
    const obra = await db.obra.findFirst({ where: { id: found.obraId }, select: { status: true } });
    if (!obra || obra.status === "DONE" || obra.status === "ARCHIVED") return fail("closed");
    const before = found.neededBy ? dateToDay(found.neededBy) : "";
    if (d.neededBy && d.neededBy !== before && d.neededBy < brasiliaDay()) return fail("invalid");

    const out = await db.$transaction(async (tx) => {
      if (d.activityId) await lockObraSchedule(tx, org, found.obraId);
      await lockPurchaseRequest(tx, org, id);
      const cur = await readUnderLock(tx, org, id);
      if (!cur) return fail("not_found");
      if (!requestAllows("edit", cur.status, cur.counts)) return fail("state");
      if (cur.version !== version) return fail("conflict");
      if (d.activityId && !(await isRequestActivity(tx, org, found.obraId, d.activityId))) return fail("activity");
      const head = await tx.purchaseRequest.updateMany({
        where: { id, organizationId: org, status: "OPEN", version },
        data: {
          title: d.title,
          activityId: d.activityId || null,
          neededBy: d.neededBy ? dayToDate(d.neededBy) : null,
          notes: d.notes || null,
          version: { increment: 1 },
        },
      });
      if (head.count === 0) return fail("conflict");
      await tx.purchaseRequestItem.deleteMany({ where: { requestId: id, organizationId: org } });
      await tx.purchaseRequestItem.createMany({
        data: requestLines(org, d).map((l) => ({ ...l, requestId: id })),
      });
      return { ok: true as const, id };
    });
    if (out.ok) revalidateRequest(found.obraId, id);
    return out;
  } catch (error) {
    console.error("[purchase-requests] update failed", error);
    return fail("unknown");
  }
}

const MOVE_TO: Record<"cancel" | "refuse" | "close", PurchaseRequestStatus> = {
  cancel: "CANCELED",
  refuse: "REFUSED",
  close: "CLOSED",
};

/**
 * Cancel (the obra side: the author or OWNER/ADMIN), refuse and close (the supplies screen, with a reason): under the
 * request's lock, the state read after it, then transition() with the version the person saw (§1).
 */
async function moveRequest(
  ctx: Ctx,
  id: string,
  version: number,
  m: "cancel" | "refuse" | "close",
  reason: string | null,
): Promise<RequestResult> {
  const org = ctx.organizationId;
  const out = await tenantDb(org).$transaction(async (tx) => {
    await lockPurchaseRequest(tx, org, id);
    const cur = await readUnderLock(tx, org, id);
    if (!cur) return fail("not_found");
    if (m === "cancel" && !mayChange(ctx, cur.createdById)) return fail("forbidden");
    if (!requestAllows(m, cur.status, cur.counts)) return fail("state");
    const moved = await transition(tx, {
      organizationId: org,
      entity: "PurchaseRequest",
      id,
      from: "OPEN",
      to: MOVE_TO[m],
      userId: ctx.userId,
      note: reason,
      version,
    });
    return moved ? { ok: true as const, request: cur } : fail("conflict");
  });
  if (!out.ok) return out;
  revalidateRequest(out.request.obraId, id);
  if (m === "refuse") await notify(ctx, "PURCHASE_REQUEST_REFUSED", out.request, reason ?? "");
  if (m === "close") await notify(ctx, "PURCHASE_REQUEST_CLOSED", out.request, reason ?? "");
  return { ok: true, id };
}

/** Cancel (§1): the author or OWNER/ADMIN, while nothing was bought. Allowed with the obra closed (cleanup). */
export async function cancelPurchaseRequest(id: string, version: number): Promise<RequestResult> {
  const ctx = await obrasSide();
  if (!ctx) return fail("unauthorized");
  if (!isId(id) || !Number.isInteger(version)) return fail("invalid");
  try {
    return await moveRequest(ctx, id, version, "cancel", null);
  } catch (error) {
    console.error("[purchase-requests] cancel failed", error);
    return fail("unknown");
  }
}

/** Refuse (§1): the supplies screen, with a reason, while nothing was bought. The author is told. */
export async function refusePurchaseRequest(id: string, version: number, reason: string): Promise<RequestResult> {
  const ctx = await suppliesSide();
  if (!ctx) return fail("unauthorized");
  const note = requestReasonSchema.safeParse(reason);
  if (!note.success || !isId(id) || !Number.isInteger(version)) return fail("invalid");
  try {
    return await moveRequest(ctx, id, version, "refuse", note.data);
  } catch (error) {
    console.error("[purchase-requests] refuse failed", error);
    return fail("unknown");
  }
}

/** Close (§1, decision 8): the supplies screen, with a reason, when part of the lines was bought. The author is told. */
export async function closePurchaseRequest(id: string, version: number, reason: string): Promise<RequestResult> {
  const ctx = await suppliesSide();
  if (!ctx) return fail("unauthorized");
  const note = requestReasonSchema.safeParse(reason);
  if (!note.success || !isId(id) || !Number.isInteger(version)) return fail("invalid");
  try {
    return await moveRequest(ctx, id, version, "close", note.data);
  } catch (error) {
    console.error("[purchase-requests] close failed", error);
    return fail("unknown");
  }
}

/**
 * "Gerar compra" (§2): the marked lines of an OPEN request become a DRAFT purchase of the request's obra (copied here,
 * never from the client), price 0, each line pointing at its request line. Under the request's lock, the lines are
 * checked free AFTER it: two people at once → one wins, the other gets `conflict`; the @unique on requestItemId is the
 * second net. Returns the purchase's id (the screen opens its edit form, for the prices).
 */
export async function generatePurchaseOrder(
  requestId: string,
  input: { lineIds: string[]; supplierId: string },
): Promise<RequestResult> {
  const ctx = await suppliesSide();
  if (!ctx) return fail("unauthorized");
  const parsed = generatePurchaseSchema.safeParse(input);
  if (!parsed.success || !isId(requestId)) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);
  try {
    let supplierId: string | null = null;
    if (parsed.data.supplierId) {
      const supplier = await db.supplier.findFirst({ where: { id: parsed.data.supplierId }, select: { id: true } });
      if (!supplier) return fail("invalid");
      supplierId = supplier.id;
    }
    const wanted = new Set(parsed.data.lineIds);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const out = await db.$transaction(async (tx) => {
          await lockPurchaseRequest(tx, org, requestId);
          const cur = await readUnderLock(tx, org, requestId);
          if (!cur) return fail("not_found");
          if (!requestAllows("generate", cur.status, cur.counts)) return fail("state");
          const lines = cur.items.filter((i) => wanted.has(i.id));
          // A line that went away (an edit swapped the lines) or that is already in a purchase: someone acted first.
          if (lines.length !== wanted.size || lines.some((l) => cur.bought.has(l.id))) return fail("conflict");
          const po = await tx.purchaseOrder.create({
            data: {
              organizationId: org,
              code: await nextPurchaseCode(tx, org),
              supplierId,
              status: "DRAFT",
              obraId: cur.obraId,
              total: 0,
              createdById: ctx.userId,
            },
            select: { id: true },
          });
          await tx.purchaseOrderItem.createMany({
            data: lines.map((l, idx) => ({
              organizationId: org,
              purchaseOrderId: po.id,
              description: purchaseLineText(l.description, l.unit),
              quantity: l.quantity,
              unitPrice: 0,
              total: 0,
              order: idx,
              requestItemId: l.id,
            })),
          });
          return {
            ok: true as const,
            id: po.id,
            request: cur,
            fulfilled: cur.counts.bought + lines.length === cur.counts.total,
          };
        });
        if (!out.ok) return out;
        revalidateRequest(out.request.obraId, requestId);
        revalidatePath("/app/supplies/purchases");
        if (out.fulfilled) await notify(ctx, "PURCHASE_REQUEST_FULFILLED", out.request);
        return { ok: true, id: out.id };
      } catch (error) {
        // Second net only: the code lock (nextPurchaseCode) keeps two purchases from picking the same number, and the
        // request's lock keeps two generations apart. A P2002 here means one of them failed: the next try reads again.
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return fail("conflict");
  } catch (error) {
    console.error("[purchase-requests] generate failed", error);
    return fail("unknown");
  }
}
```

- [ ] **Passo 5: conferir**

Run: `npm run typecheck` → sem erros.
Run: `npm run lint` → sem erros (o arquivo `"use server"` só exporta funções `async` e tipos).

---
### Task 4: A compra: código por ano, o vínculo na edição, a devolução no cancelamento

**Arquivos:**
- Alterar: `src/app/actions/purchases.ts` (imports; `nextCode` linhas 83-87 sai; `createPurchaseOrder` 89-130;
  `updatePurchaseOrder` 160-178; `move` 309-322)
- Alterar: `src/lib/queries/purchases.ts` (`PurchaseOrderDetail` e `getPurchaseOrder`, linhas 88-170)
- Alterar: `src/components/supplies/purchase-form.tsx` (linhas 14, 52-64, 68-70, 93-99; o campo da obra, 164-175)
- Alterar: `src/components/supplies/purchase-detail.tsx` (bloco "Meta", linha 333)
- Alterar: `src/messages/pt.json` e `src/messages/en.json` (`supplies.purchases.fromRequests`)

**Interfaces:**
- Consome: `nextPurchaseCode` (Task 3), `carryRequestLinks` (Task 2), `purchaseItemSchema.id` (Task 2).
- Produz: `PurchaseOrderDetail.requests: { id: string; code: string }[]` (as solicitações de onde vieram linhas).

- [ ] **Passo 1: o código e a nova tentativa na criação**

Em `src/app/actions/purchases.ts`:
- apagar a função `nextCode` (linhas 83-87);
- acrescentar os imports `import { nextPurchaseCode } from "@/lib/queries/purchases";` e
  `import { carryRequestLinks } from "@/lib/supplies/purchase-request";`;
- depois de `const s = …` (linha 33), acrescentar:

```ts
const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";
```

No `createPurchaseOrder`, de `const code = await nextCode(db);` até o `return { ok: true, id: po.id };`:

```ts
    const rows = lineRows(ctx.organizationId, d, validItems);
    // The obra only with the Obras screen: without it, an obraId sent by hand counts as absent.
    const obraId = canUseScreen(ctx, "obras") ? await ownRef(ctx.organizationId, "obra", d.obraId) : null;

    // Etapa 3 (5b): the code is the highest of the Brasília year + 1, read under the company's code lock
    // (nextPurchaseCode, in this transaction), so two creations at once never pick the same number. The @@unique and
    // this loop stay as the second net; the retry is outside the transaction (a P2002 aborts it).
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const po = await db.$transaction(async (tx) =>
          tx.purchaseOrder.create({
            data: {
              organizationId: ctx.organizationId,
              code: await nextPurchaseCode(tx, ctx.organizationId),
              supplierId,
              warehouseId,
              status: "DRAFT",
              expectedAt: d.expectedAt ?? null,
              notes: s(d.notes),
              obraId,
              total: orderTotal(rows),
              createdById: ctx.userId,
              // lineRows already carries the organizationId (a nested create gets no injection).
              items: { create: rows },
            },
            select: { id: true },
          }),
        );
        revalidatePath("/app/supplies/purchases");
        return { ok: true, id: po.id };
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
      }
    }
    return fail("unknown");
```

- [ ] **Passo 2: o vínculo sobrevive à edição, e a compra com vínculo não troca de obra**

No `updatePurchaseOrder`, logo depois de `const obraId = await editedValue(…);`:

```ts
    // Etapa 3 (5b): a purchase with lines from a request keeps the request's obra (the obra's Compras tab and the cost
    // per obra read it). Read before the transaction: outside "Gerar compra", which creates a new purchase, the links
    // only ever go away, so a purchase without them now never gains one meanwhile.
    if (obraId !== po.obraId) {
      const linked = await db.purchaseOrderItem.count({
        where: { purchaseOrderId: id, organizationId: org, requestItemId: { not: null } },
      });
      if (linked > 0) return fail("invalid");
    }
```

Ainda no `updatePurchaseOrder`, dentro da transação, depois de `if (head.count === 0) return false;`, no lugar do
`deleteMany` + `createMany`:

```ts
      // Etapa 3 §2: the request links survive the edit. The old lines of THIS purchase, read here (after the
      // conditional update, so no other edit runs in between); each incoming line keeps the link of the old line with
      // its own id. A new line, or an id of another purchase, gets none: never a link from the client.
      const old = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: id, organizationId: org },
        select: { id: true, requestItemId: true },
      });
      const links = carryRequestLinks(old, d.items);
      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id, organizationId: org } });
      await tx.purchaseOrderItem.createMany({
        data: rows.map((r, i) => ({ ...r, purchaseOrderId: id, requestItemId: links[i] })),
      });
      return true;
```

Atualizar o comentário da função com uma frase: "Each line keeps its request link by its own id (etapa 3 §2)."

- [ ] **Passo 3: o cancelamento devolve as linhas**

No `move`, o `db.$transaction((tx) => transition(tx, {…}))` vira:

```ts
    const done = await db.$transaction(async (tx) => {
      const moved = await transition(tx, {
        organizationId: org,
        entity: "PurchaseOrder",
        id,
        from,
        to,
        userId: ctx.userId,
        note: m === "return" ? reason : null,
        snapshot,
        version,
        data,
      });
      // Etapa 3 §2: a canceled purchase gives its request lines back, in the same transaction (the request is
      // computed: it shows "Aberta" or "Em compra" again by itself).
      if (moved && to === "CANCELED") {
        await tx.purchaseOrderItem.updateMany({
          where: { purchaseOrderId: id, organizationId: org, requestItemId: { not: null } },
          data: { requestItemId: null },
        });
      }
      return moved;
    });
```

O `deletePurchaseOrder` não muda: apagar (rascunho ou cancelada) leva as linhas em cascata, e o vínculo vai junto.

- [ ] **Passo 4: as solicitações no detalhe da compra**

Em `src/lib/queries/purchases.ts`, no `PurchaseOrderDetail`, depois de `obraId`:

```ts
  /** The requests some of its lines came from ("Gerar compra", etapa 3 §2). */
  requests: { id: string; code: string }[];
```

No `getPurchaseOrder`, antes do `return`:

```ts
  const requestLineIds = o.items.map((i) => i.requestItemId).filter((v): v is string => v !== null);
  const requests = requestLineIds.length
    ? await db.purchaseRequest.findMany({
        where: { items: { some: { organizationId, id: { in: requestLineIds } } } },
        orderBy: { code: "asc" },
        select: { id: true, code: true },
      })
    : [];
```

e `requests,` no objeto devolvido, depois de `obraId: o.obraId,`.

- [ ] **Passo 5: o formulário manda o id de cada linha**

Em `src/components/supplies/purchase-form.tsx`:

```ts
/** `id`: the existing line's id ("" for a new one). The server copies the request link by it (etapa 3 §2). */
type Row = { key: number; id: string; itemId: string; description: string; quantity: string; unitPrice: string };
```

No estado inicial, `id: i.id,` antes de `itemId`; nas linhas novas (o padrão vazio e o `addRow`), `id: "",`. No
`onSubmit`:

```ts
      .map((r) => ({
        id: r.id,
        itemId: r.itemId,
        description: r.description.trim(),
        quantity: r.quantity,
        unitPrice: r.unitPrice || "0",
      }));
```

A obra fica travada quando a compra tem linha de solicitação (a action recusa com `invalid`; o campo travado manda a
obra atual, que passa). Depois dos `useState` do cabeçalho:

```ts
  // Etapa 3 (5b): a purchase with lines from a request keeps the request's obra.
  const obraLocked = (initial?.requests.length ?? 0) > 0;
```

No `<select id="obraId" …>`, acrescentar `disabled={obraLocked}`, e logo depois do `</select>`:

```tsx
            {obraLocked ? <p className="mt-1 text-xs text-muted-foreground">{t("obraFromRequest")}</p> : null}
```

- [ ] **Passo 6: o detalhe mostra as solicitações**

Em `src/components/supplies/purchase-detail.tsx`, no `<dl>` do bloco "Meta", logo depois do bloco da obra:

```tsx
        {order.requests.length > 0 ? (
          <div className="flex justify-between gap-3 border-b border-border/60 py-1" data-section="requests">
            <dt className="text-muted-foreground">{t("fromRequests")}</dt>
            <dd className="flex min-w-0 flex-wrap justify-end gap-x-2">
              {order.requests.map((r) => (
                <Link
                  key={r.id}
                  href={`/app/supplies/requests/${r.id}`}
                  className="text-brand hover:underline max-md:inline-block max-md:py-3"
                >
                  {`SC ${r.code}`}
                </Link>
              ))}
            </dd>
          </div>
        ) : null}
```

A página do detalhe passa `order` inteiro: nada muda nela (o código da solicitação não traz a obra).

Duas chaves i18n, com o `add-i18n-obj.js` do scratchpad (o mesmo do 5a). `<scratchpad>/i18n-5b-t4-pt.json`:

```json
[
  [["supplies", "purchases"], "fromRequests", "Solicitações"],
  [["supplies", "purchases"], "obraFromRequest", "A obra vem da solicitação e não muda aqui."]
]
```

`<scratchpad>/i18n-5b-t4-en.json`:

```json
[
  [["supplies", "purchases"], "fromRequests", "Requests"],
  [["supplies", "purchases"], "obraFromRequest", "The obra comes from the request and cannot change here."]
]
```

```bash
node <scratchpad>/add-i18n-obj.js src/messages/pt.json <scratchpad>/i18n-5b-t4-pt.json
node <scratchpad>/add-i18n-obj.js src/messages/en.json <scratchpad>/i18n-5b-t4-en.json
```

- [ ] **Passo 7: conferir**

Run: `npm run typecheck` → sem erros.

---

### Task 5: Cronograma: `has_requests`; e o commit do código

**Arquivos:**
- Alterar: `src/app/actions/obra-activities.ts` (tipo `ActivityError` linha 14; `Tx` linha 33; `hasProgress` linha 86;
  `createActivity` 117-121; `moveActivity` 190-193; `deleteActivity` 260-263; `importSchedule` 312-320)
- Alterar: `src/messages/pt.json` e `src/messages/en.json` (`obras.schedule.errors.has_requests`)

**Interfaces:**
- Produz: `ActivityError` com `"has_requests"`. As telas do cronograma já traduzem `errors.${error}` com
  `useTranslations("obras.schedule")` (`schedule-view.tsx`, `schedule-item-form.tsx`, `schedule-import.tsx`):
  conferir que os três usam esse namespace e só precisam da chave nova.

- [ ] **Passo 1: o código**

```ts
export type ActivityError =
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "closed"
  | "limit"
  | "needs_confirm"
  | "has_children"
  | "has_progress"
  | "has_requests"
  | "unknown";
```

```ts
type Tx = Pick<TenantDb, "obraActivity" | "rdoProgress" | "purchaseRequest">;
```

Depois de `hasProgress`:

```ts
/**
 * Some purchase request points at this activity, in any status, a canceled one too (etapa 3 §5): like an activity with
 * progress, it is never deleted nor turned into a group, so the link holds for the cost by activity of etapa 4. Its own
 * code: an admin is never told of RDO progress that does not exist. Checked after has_progress (the first cause wins).
 */
async function hasRequests(tx: Tx, org: string, activityId: string): Promise<boolean> {
  return (await tx.purchaseRequest.count({ where: { organizationId: org, activityId } })) > 0;
}
```

No `createActivity`, depois de `if (await hasProgress(tx, org, parent.id)) return fail("has_progress");`:

```ts
        if (await hasRequests(tx, org, parent.id)) return fail("has_requests");
```

No `moveActivity`, depois de `if (await hasProgress(tx, org, parentId)) return fail("has_progress");`:

```ts
        if (await hasRequests(tx, org, parentId)) return fail("has_requests");
```

No `deleteActivity`, depois de `if (await hasProgress(tx, org, id)) return fail("has_progress");`:

```ts
      // Etapa 3 §5: nor one a purchase request points at (purchase_requests.activityId is RESTRICT too).
      if (await hasRequests(tx, org, id)) return fail("has_requests");
```

No `importSchedule`, depois de `if (reported > 0) return fail("has_progress");`:

```ts
      // Etapa 3 §5: nor while a purchase request of this obra points at an activity (any status).
      const requested = await tx.purchaseRequest.count({
        where: { organizationId: org, obraId: obra.id, activityId: { not: null } },
      });
      if (requested > 0) return fail("has_requests");
```

Acrescentar ao comentário do `importSchedule`: "…or with has_requests once a purchase request points at an activity
of it."

- [ ] **Passo 2: a mensagem**

`<scratchpad>/i18n-5b-t5-pt.json`:

```json
[[["obras","schedule","errors"], "has_requests", "Há solicitação de compra ligada: a atividade não pode ser apagada nem virar grupo, e o cronograma não pode ser trocado pela planilha."]]
```

`<scratchpad>/i18n-5b-t5-en.json`:

```json
[[["obras","schedule","errors"], "has_requests", "A purchase request points at it: the activity cannot be deleted or become a group, and the schedule cannot be replaced by a spreadsheet."]]
```

Rodar o `add-i18n-obj.js` nos dois arquivos, como na Task 4.

- [ ] **Passo 3: as checagens e o commit do código (Tasks 1 a 5)**

Run: `bash <scratchpad>/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: as cinco "ok", o `check:obras` com os casos novos e o `check:page-guards` sem página nova faltando (as
páginas novas vêm na Task 6).

```bash
git add prisma/schema.prisma prisma/migrations/*_obras_purchase_requests src/lib/tenant-models.ts \
  src/lib/status/transition.ts src/lib/obras/code.ts src/lib/supplies/purchase-request.ts \
  src/lib/validations/purchase-request.ts src/lib/validations/purchase.ts src/lib/queries/purchase-requests.ts \
  src/lib/queries/purchase-approvals.ts src/lib/queries/purchases.ts src/app/actions/purchase-requests.ts \
  src/app/actions/purchases.ts src/app/actions/obra-activities.ts src/components/supplies/purchase-form.tsx \
  src/components/supplies/purchase-detail.tsx src/messages/pt.json src/messages/en.json scripts/check-obras.ts \
  scripts/check-isolation.ts
git commit -F <scratchpad>/commit-5b-codigo.txt
```

`commit-5b-codigo.txt`:

```
[Obras] - Cria a solicitação de compra: banco, regras e actions

- Tabelas purchase_requests e purchase_request_items (da obra, FK para a obra e a
  atividade) e purchase_order_items.requestItemId (FK e único: uma linha pedida
  numa compra só).
- Situação calculada das linhas; criar, editar, cancelar, recusar, encerrar e
  gerar compra, sob a trava da solicitação (e a da obra antes, com atividade).
- O vínculo sobrevive à edição da compra (pelo id da linha) e volta quando ela é
  cancelada ou apagada.
- Código da compra pelo maior número do ano de Brasília + 1, com índice único e
  nova tentativa (apagar um rascunho repetia o número).
- Atividade com solicitação não é apagada nem vira grupo (has_requests).
- check:obras e check:isolation (caso 27) cobrem as partes novas.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---
### Task 6: Telas do lado Obras: aba Compras, nova solicitação, editar e cancelar

**Arquivos:**
- Alterar: `src/app/[locale]/app/obras/[id]/page.tsx` (imports, `TABS` linha 37, `tabs` linha 59, dados depois de
  `isAdmin` linha 64, render depois de `ocorrencias` linha 237)
- Alterar: `src/components/obras/status-style.ts` (cores da situação, no fim)
- Criar: `src/components/obras/obra-purchases.tsx`
- Criar: `src/components/obras/purchase-request-form.tsx`
- Criar: `src/components/obras/cancel-request-button.tsx`
- Criar: `src/app/[locale]/app/obras/[id]/requests/new/page.tsx`
- Criar: `src/app/[locale]/app/obras/[id]/requests/[requestId]/page.tsx`

**Interfaces:**
- Consome: `listObraRequests`, `obraPurchases`, `getPurchaseRequest`, `requestActivityOptions` (Task 3);
  `createPurchaseRequest`, `updatePurchaseRequest`, `cancelPurchaseRequest` (Task 3); `requestAllows`,
  `REQUEST_MAX_LINES` (Task 2); `EMPTY_REQUEST`, `requestFormValues`, `RequestFormValues` (Task 2);
  `RequestSummary` e `RequestHistory` (Task 7, `src/components/supplies/request-summary.tsx`).
- Produz: `REQUEST_SITUATION_STYLE: Record<RequestSituation, string>`; os componentes
  `ObraPurchases({ obraId, requests, purchases, canCreate, canOpenPurchases })`,
  `PurchaseRequestForm({ obraId, id?, version?, defaults, activities, today })`,
  `CancelRequestButton({ id, version, obraId })`.
- Textos: namespace `supplies.requests` (todas as chaves na Task 7, passo 7).

- [ ] **Passo 1: as cores da situação**

No fim de `src/components/obras/status-style.ts` (e `import type { RequestSituation } from
"@/lib/supplies/purchase-request";` no topo):

```ts
/** Pill colors of a purchase request's situation (etapa 3 §1): waiting in amber, done in green, refused in red. */
export const REQUEST_SITUATION_STYLE: Record<RequestSituation, string> = {
  OPEN: "bg-amber-500/10 text-amber-600",
  IN_PURCHASE: "bg-sky-500/10 text-sky-600",
  FULFILLED: "bg-green-500/10 text-green-600",
  REFUSED: "bg-red-500/10 text-red-600",
  CLOSED: "bg-brand/10 text-brand",
  CANCELED: "bg-muted text-muted-foreground",
};
```

- [ ] **Passo 2: a aba na ficha da obra**

Imports novos:

```ts
import { hasModule } from "@/config/modules";
import { listObraRequests, obraPurchases } from "@/lib/queries/purchase-requests";
import { ObraPurchases } from "@/components/obras/obra-purchases";
```

```ts
const TABS = ["geral", "planejamento", "rdo", "ocorrencias", "compras", "tarefas", "documentos", "linha"] as const;
```

No lugar de `const tabs = TABS.filter((k) => k !== "tarefas" || canTasks);`:

```ts
  // The Compras tab only when the company has Suprimentos (etapa 3 §1): resolved here, never in the client.
  const hasSupplies = hasModule(ctx.modules, "supplies");
  const tabs = TABS.filter((k) => (k !== "tarefas" || canTasks) && (k !== "compras" || hasSupplies));
```

Depois de `const open = …`:

```ts
  // A purchase's total only for supplies or OWNER/ADMIN (etapa 3 §2): for the others the query drops the field.
  const [requests, purchases] =
    tab === "compras"
      ? await Promise.all([
          listObraRequests(ctx.organizationId, id),
          obraPurchases(ctx.organizationId, id, { withTotal: canSupplies || isAdmin }),
        ])
      : [[], []];
```

No render, depois do ramo `tab === "ocorrencias"`:

```tsx
      ) : tab === "compras" ? (
        <ObraPurchases
          obraId={obra.id}
          requests={requests}
          purchases={purchases}
          canCreate={open}
          canOpenPurchases={canSupplies}
        />
```

- [ ] **Passo 3: `src/components/obras/obra-purchases.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { REQUEST_SITUATION_STYLE } from "@/components/obras/status-style";
import { statusBadgeCls } from "@/components/supplies/purchase-status";
import type { ObraPurchaseRow, RequestRow } from "@/lib/queries/purchase-requests";

const createdOn = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * The Compras tab of the obra (etapa 3 §1–§2): its requests with their situation, then its purchases (from a request or
 * made directly with the obra). A purchase's total shows only when the query brought it (supplies or OWNER/ADMIN); its
 * code links only with the supplies screen (`canOpenPurchases`): the others could not open it.
 */
export async function ObraPurchases({
  obraId,
  requests,
  purchases,
  canCreate,
  canOpenPurchases,
}: {
  obraId: string;
  requests: RequestRow[];
  purchases: ObraPurchaseRow[];
  canCreate: boolean;
  canOpenPurchases: boolean;
}) {
  const t = await getTranslations("supplies.requests");
  const tp = await getTranslations("supplies.purchases");
  const card = "flex flex-col gap-1 rounded-xl border border-border bg-card p-4";
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" data-section="requests">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t("requestsTitle")}</h2>
          {canCreate ? (
            <Link href={`/app/obras/${obraId}/requests/new`} className={cn(buttonVariants(), "w-fit")}>
              <Plus className="size-4" />
              {t("new")}
            </Link>
          ) : null}
        </div>
        {canCreate ? null : <p className="text-xs text-muted-foreground">{t("closedHint")}</p>}
        {requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {requests.map((r) => (
              <li key={r.id}>
                <Link href={`/app/obras/${obraId}/requests/${r.id}`} className={cn(card, "hover:bg-muted/40")}>
                  <span className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="tabular-nums text-muted-foreground">{`SC ${r.code}`}</span>
                    <span
                      className={cn("rounded-full px-2 py-0.5 font-medium", REQUEST_SITUATION_STYLE[r.situation])}
                      data-situation={r.situation}
                    >
                      {t(`situation.${r.situation}`)}
                    </span>
                    {r.situation === "IN_PURCHASE" || r.situation === "CLOSED" ? (
                      <span className="text-muted-foreground">{t("boughtOf", { bought: r.bought, total: r.total })}</span>
                    ) : null}
                    {r.neededBy ? (
                      <span className="text-muted-foreground">{t("neededByShort", { day: formatDay(r.neededBy) })}</span>
                    ) : null}
                  </span>
                  <span className="line-clamp-2 text-sm font-medium">{r.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {t("by", { name: r.createdByName ?? "—", day: createdOn(r.createdAt) })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" data-section="purchases">
        <h2 className="text-base font-semibold">{t("purchasesTitle")}</h2>
        {purchases.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("purchasesEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {purchases.map((p) => {
              const body = (
                <>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">{p.code ? `OC ${p.code}` : tp("noCode")}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", statusBadgeCls[p.status])}>
                      {tp(`status.${p.status}`)}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>{p.supplierName ?? tp("noSupplier")}</span>
                    {p.expectedAt ? <span>{t("expected", { day: formatDay(p.expectedAt) })}</span> : null}
                    {p.total !== undefined ? (
                      <span className="font-semibold tabular-nums text-foreground" data-purchase-total>
                        {formatBRL(p.total)}
                      </span>
                    ) : null}
                  </span>
                </>
              );
              return (
                <li key={p.id}>
                  {canOpenPurchases ? (
                    <Link href={`/app/supplies/purchases/${p.id}`} className={cn(card, "hover:bg-muted/40")}>
                      {body}
                    </Link>
                  ) : (
                    <div className={card}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
```

- [ ] **Passo 4: `src/components/obras/purchase-request-form.tsx`**

```tsx
"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { Link, useRouter } from "@/i18n/navigation";
import { useNotify } from "@/components/ui/toast";
import { createPurchaseRequest, updatePurchaseRequest } from "@/app/actions/purchase-requests";
import { REQUEST_MAX_LINES } from "@/lib/supplies/purchase-request";
import type { RequestFormValues } from "@/lib/validations/purchase-request";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

type Line = RequestFormValues["items"][number] & { key: number };

/**
 * Create or edit a purchase request (etapa 3 §1), made for the phone: free-text lines, never a price nor the catalog
 * (whoever buys does that). A new one opens its page; an edit sends the version it showed (`conflict` when someone
 * saved first) and stays, with the page refreshed.
 */
export function PurchaseRequestForm({
  obraId,
  id,
  version,
  defaults,
  activities,
  today,
}: {
  obraId: string;
  id?: string;
  version?: number;
  defaults: RequestFormValues;
  activities: { id: string; label: string }[];
  today: string;
}) {
  const t = useTranslations("supplies.requests");
  const router = useRouter();
  const notify = useNotify();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(defaults.title);
  const [activityId, setActivityId] = useState(defaults.activityId);
  const [neededBy, setNeededBy] = useState(defaults.neededBy);
  const [notes, setNotes] = useState(defaults.notes);
  const keyRef = useRef(defaults.items.length);
  const [lines, setLines] = useState<Line[]>(() => defaults.items.map((l, key) => ({ ...l, key })));

  const patch = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const add = () => setLines((ls) => [...ls, { key: keyRef.current++, description: "", quantity: "1", unit: "" }]);
  const remove = (key: number) => setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.key !== key) : ls));

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const items = lines
      .filter((l) => l.description.trim())
      .map(({ description, quantity, unit }) => ({ description, quantity, unit }));
    if (!title.trim()) {
      setError(t("errors.titleRequired"));
      return;
    }
    if (items.length === 0) {
      setError(t("errors.noLines"));
      return;
    }
    const values: RequestFormValues = { title, activityId, neededBy, notes, items };
    start(async () => {
      const res =
        id && version !== undefined
          ? await updatePurchaseRequest(id, values, version)
          : await createPurchaseRequest(obraId, values);
      if (!res.ok) {
        setError(t(`errors.${res.error}`));
        return;
      }
      if (id) {
        notify("saved");
        router.refresh();
      } else {
        router.push(`/app/obras/${obraId}/requests/${res.id}`);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="req-title">{t("title")}</Label>
          <Input id="req-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="req-activity">{t("activity")}</Label>
          <select
            id="req-activity"
            className={selectClass}
            value={activityId}
            onChange={(e) => setActivityId(e.target.value)}
          >
            <option value="">{t("noActivity")}</option>
            {activities.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="req-needed">{t("neededBy")}</Label>
          <Input
            id="req-needed"
            type="date"
            min={today}
            value={neededBy}
            onChange={(e) => setNeededBy(e.target.value)}
          />
        </div>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">{t("lines")}</legend>
        {lines.map((l, i) => (
          <div
            key={l.key}
            className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_7rem_6rem_auto]"
          >
            <div className="col-span-2 sm:col-span-1">
              <Label htmlFor={`req-line-${l.key}`}>{t("lineDescription", { n: i + 1 })}</Label>
              <Input
                id={`req-line-${l.key}`}
                value={l.description}
                maxLength={200}
                onChange={(e) => patch(l.key, { description: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor={`req-qty-${l.key}`}>{t("quantity")}</Label>
              <Input
                id={`req-qty-${l.key}`}
                inputMode="decimal"
                value={l.quantity}
                onChange={(e) => patch(l.key, { quantity: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor={`req-unit-${l.key}`}>{t("unit")}</Label>
              <Input
                id={`req-unit-${l.key}`}
                value={l.unit}
                maxLength={20}
                placeholder={t("unitHint")}
                onChange={(e) => patch(l.key, { unit: e.target.value })}
              />
            </div>
            <div className="col-span-2 flex justify-end sm:col-span-1 sm:items-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => remove(l.key)}
                disabled={lines.length === 1}
                aria-label={t("removeLine", { n: i + 1 })}
                className="max-md:min-h-11"
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
        ))}
        {lines.length < REQUEST_MAX_LINES ? (
          <Button type="button" variant="outline" size="sm" onClick={add} className="w-fit max-md:min-h-11">
            <Plus className="size-4" />
            {t("addLine")}
          </Button>
        ) : null}
      </fieldset>

      <div>
        <Label htmlFor="req-notes">{t("notes")}</Label>
        <Textarea id="req-notes" rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">{t("noPriceHint")}</p>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {id ? t("save") : t("create")}
        </Button>
        <Link href={`/app/obras/${obraId}?tab=compras`} className={buttonVariants({ variant: "ghost" })}>
          {t("back")}
        </Link>
      </div>
    </form>
  );
}
```

- [ ] **Passo 5: `src/components/obras/cancel-request-button.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useNotify } from "@/components/ui/toast";
import { useRouter } from "@/i18n/navigation";
import { cancelPurchaseRequest } from "@/app/actions/purchase-requests";

/** Cancel a request (etapa 3 §1): the author or OWNER/ADMIN, while nothing was bought (the page decides; so does the action). */
export function CancelRequestButton({ id, version, obraId }: { id: string; version: number; obraId: string }) {
  const t = useTranslations("supplies.requests");
  const confirm = useConfirm();
  const notify = useNotify();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function onCancel() {
    if (!(await confirm({ description: t("cancelConfirm"), confirmLabel: t("cancel"), variant: "danger" }))) return;
    setError(null);
    start(async () => {
      const res = await cancelPurchaseRequest(id, version);
      if (res.ok) {
        notify("canceled");
        router.push(`/app/obras/${obraId}?tab=compras`);
        router.refresh();
      } else setError(t(`errors.${res.error}`));
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant="outline" onClick={onCancel} disabled={pending} className="w-fit">
        <Ban className="size-4" />
        {t("cancel")}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </div>
  );
}
```

- [ ] **Passo 6: `src/app/[locale]/app/obras/[id]/requests/new/page.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { hasModule } from "@/config/modules";
import { getObra } from "@/lib/queries/obras";
import { requestActivityOptions } from "@/lib/queries/purchase-requests";
import { brasiliaDay } from "@/lib/obras/dates";
import { EMPTY_REQUEST } from "@/lib/validations/purchase-request";
import { PurchaseRequestForm } from "@/components/obras/purchase-request-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * New purchase request (etapa 3 §1): the Obras screen, the company with Suprimentos, the obra open. The action checks
 * all of it again.
 */
export default async function NewPurchaseRequestPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  if (!hasModule(ctx.modules, "supplies")) notFound();
  const obra = await getObra(ctx.organizationId, id);
  if (!obra) notFound();
  if (obra.status === "DONE" || obra.status === "ARCHIVED") {
    redirect({ href: `/app/obras/${id}?tab=compras`, locale });
  }
  const t = await getTranslations("supplies.requests");
  const activities = await requestActivityOptions(ctx.organizationId, obra.id);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {obra.code} · {obra.name}
      </p>
      <h1 className="text-2xl font-bold tracking-tight">{t("newTitle")}</h1>
      <PurchaseRequestForm obraId={obra.id} defaults={EMPTY_REQUEST} activities={activities} today={brasiliaDay()} />
    </>
  );
}
```

- [ ] **Passo 7: `src/app/[locale]/app/obras/[id]/requests/[requestId]/page.tsx`**

```tsx
import { notFound } from "next/navigation";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { hasModule } from "@/config/modules";
import { getObra } from "@/lib/queries/obras";
import { getPurchaseRequest, requestActivityOptions } from "@/lib/queries/purchase-requests";
import { requestAllows } from "@/lib/supplies/purchase-request";
import { requestFormValues } from "@/lib/validations/purchase-request";
import { brasiliaDay } from "@/lib/obras/dates";
import { PurchaseRequestForm } from "@/components/obras/purchase-request-form";
import { CancelRequestButton } from "@/components/obras/cancel-request-button";
import { RequestHistory, RequestSummary } from "@/components/supplies/request-summary";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * A purchase request on the obra's side (etapa 3 §1): the edit form for the author or OWNER/ADMIN while it can still
 * change (OPEN, nothing bought, the obra open); read-only otherwise, with each line's purchase. Cancel for the same
 * people while nothing was bought (a closed obra too).
 */
export default async function ObraPurchaseRequestPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; requestId: string }>;
}) {
  const { locale: rawLocale, id, requestId } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  if (!hasModule(ctx.modules, "supplies")) notFound();
  const [obra, request] = await Promise.all([
    getObra(ctx.organizationId, id),
    getPurchaseRequest(ctx.organizationId, requestId, { withObra: true }),
  ]);
  // The request must be of the obra in the URL: another obra's id is a 404, never a mixed page.
  if (!obra || !request || request.obraId !== obra.id) notFound();
  const open = obra.status !== "DONE" && obra.status !== "ARCHIVED";
  const mine = request.createdById === ctx.userId || hasRole(ctx.role, "ADMIN");
  const counts = { bought: request.bought, total: request.total };
  const canEdit = mine && open && requestAllows("edit", request.status, counts);
  const canCancel = mine && requestAllows("cancel", request.status, counts);
  const activities = canEdit ? await requestActivityOptions(ctx.organizationId, obra.id) : [];
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {obra.code} · {obra.name}
      </p>
      <h1 className="text-2xl font-bold tracking-tight">{`SC ${request.code}`}</h1>
      {canEdit ? (
        <PurchaseRequestForm
          obraId={obra.id}
          id={request.id}
          version={request.version}
          defaults={requestFormValues(request)}
          activities={activities}
          today={brasiliaDay()}
        />
      ) : (
        <RequestSummary request={request} showLines purchaseLinks={canUseScreen(ctx, "supplies")} />
      )}
      {canCancel ? <CancelRequestButton id={request.id} version={request.version} obraId={obra.id} /> : null}
      <RequestHistory history={request.history} />
    </>
  );
}
```

- [ ] **Passo 8: conferir**

Run: `npm run typecheck` (depois da Task 7, que cria o `request-summary.tsx`) → sem erros.
Run: `npm run check:page-guards` → as duas páginas novas aparecem com `guardArea`.

---
### Task 7: Telas do lado Suprimentos, menu, sino e textos

**Arquivos:**
- Criar: `src/components/supplies/request-summary.tsx`
- Criar: `src/components/supplies/request-supply-panel.tsx`
- Criar: `src/components/supplies/requests-list.tsx`
- Criar: `src/app/[locale]/app/supplies/requests/page.tsx`
- Criar: `src/app/[locale]/app/supplies/requests/[id]/page.tsx`
- Alterar: `src/app/[locale]/app/supplies/layout.tsx` (a prop da subaba)
- Alterar: `src/components/supplies/supplies-nav.tsx` (rotas e subaba)
- Alterar: `src/components/app/notification-bell.tsx` (ícones e tipos)
- Alterar: `src/messages/pt.json`, `src/messages/en.json`

**Interfaces:**
- Consome: `getPurchaseRequest`, `listPurchaseRequests`, `requestObraOptions`, `requestSupplierOptions`, os tipos
  `PurchaseRequestDetail`, `RequestHistoryRow`, `RequestLineDetail`, `RequestPage` (Task 3); `generatePurchaseOrder`,
  `refusePurchaseRequest`, `closePurchaseRequest` (Task 3); `requestAllows`, `REQUEST_FILTERS`, `RequestFilter`
  (Task 2); `REQUEST_SITUATION_STYLE` (Task 6).
- Produz: `RequestSummary({ request, showLines, purchaseLinks })` e `RequestHistory({ history })` (a Task 6 usa os
  dois); `RequestSupplyPanel`; `RequestsList`; `SuppliesNav({ showRequests })`; todas as chaves de
  `supplies.requests`, mais `supplies.nav.requests`, `obras.tabs.compras` e os 4 `notifications.kind.PURCHASE_REQUEST_*`.

- [ ] **Passo 1: `src/components/supplies/request-summary.tsx`**

```tsx
import { getLocale, getTranslations } from "next-intl/server";
import type { PurchaseRequestStatus } from "@prisma/client";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { OBRA_TZ, formatDay } from "@/lib/obras/dates";
import { REQUEST_SITUATION_STYLE } from "@/components/obras/status-style";
import type { PurchaseRequestDetail, RequestHistoryRow } from "@/lib/queries/purchase-requests";

/**
 * A request, read-only (etapa 3 §1–§2): its situation, who asked and when, the obra and the activity (only when the
 * page brought them: the Obras screen), the date it is needed by and, with `showLines`, each line with the purchase it
 * went to. A purchase links only with `purchaseLinks` (the Suprimentos screen): the others could not open it.
 */
export async function RequestSummary({
  request,
  showLines,
  purchaseLinks,
}: {
  request: PurchaseRequestDetail;
  showLines: boolean;
  purchaseLinks: boolean;
}) {
  const t = await getTranslations("supplies.requests");
  const locale = await getLocale();
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const df = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: OBRA_TZ });
  const showBought = request.situation === "IN_PURCHASE" || request.situation === "CLOSED";
  const fact = "flex flex-col gap-0.5";
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" data-section="request">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={cn("rounded-full px-2 py-0.5 font-medium", REQUEST_SITUATION_STYLE[request.situation])}
          data-situation={request.situation}
        >
          {t(`situation.${request.situation}`)}
        </span>
        {showBought ? (
          <span className="text-muted-foreground">
            {t("boughtOf", { bought: request.bought, total: request.total })}
          </span>
        ) : null}
      </div>
      <h2 className="text-lg font-semibold">{request.title}</h2>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div className={fact}>
          <dt className="text-xs text-muted-foreground">{t("author")}</dt>
          <dd>
            {request.createdByName ?? "—"} · {df.format(request.createdAt)}
          </dd>
        </div>
        {request.obraLabel ? (
          <div className={fact} data-fact="obra">
            <dt className="text-xs text-muted-foreground">{t("obra")}</dt>
            <dd>{request.obraLabel}</dd>
          </div>
        ) : null}
        {request.activityLabel ? (
          <div className={fact} data-fact="activity">
            <dt className="text-xs text-muted-foreground">{t("activity")}</dt>
            <dd>{request.activityLabel}</dd>
          </div>
        ) : null}
        {request.neededBy ? (
          <div className={fact}>
            <dt className="text-xs text-muted-foreground">{t("neededBy")}</dt>
            <dd>{formatDay(request.neededBy)}</dd>
          </div>
        ) : null}
      </dl>
      {request.notes ? (
        <div className={fact}>
          <p className="text-xs text-muted-foreground">{t("notes")}</p>
          <p className="whitespace-pre-wrap text-sm">{request.notes}</p>
        </div>
      ) : null}
      {showLines ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">{t("lines")}</p>
          <ul className="flex flex-col gap-1">
            {request.items.map((l) => (
              <li
                key={l.id}
                className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                data-bought={l.purchase ? "true" : "false"}
              >
                <span>
                  {l.description}{" "}
                  <span className="tabular-nums text-muted-foreground">
                    {nf.format(l.quantity)}
                    {l.unit ? ` ${l.unit}` : ""}
                  </span>
                </span>
                {l.purchase ? (
                  purchaseLinks ? (
                    <Link href={`/app/supplies/purchases/${l.purchase.id}`} className="text-xs text-brand hover:underline">
                      {t("inPurchase", { code: l.purchase.code ?? "—" })}
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t("inPurchase", { code: l.purchase.code ?? "—" })}
                    </span>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Who moved the request and why (refused and closed carry the reason). Nothing when there is no line yet. */
export async function RequestHistory({ history }: { history: RequestHistoryRow[] }) {
  if (history.length === 0) return null;
  const t = await getTranslations("supplies.requests");
  const locale = await getLocale();
  const df = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: OBRA_TZ });
  const status = (s: string | null) => (s ? t(`status.${s as PurchaseRequestStatus}`) : "—");
  return (
    <section className="flex flex-col gap-2" data-section="history">
      <h2 className="text-base font-semibold">{t("history.title")}</h2>
      <ul className="flex flex-col gap-2 text-sm">
        {history.map((h) => (
          <li key={h.id} className="flex flex-col">
            <span>
              {t("history.line", {
                when: df.format(h.createdAt),
                from: status(h.from),
                to: status(h.to),
                name: h.userName ?? "—",
              })}
            </span>
            {h.note ? <span className="text-xs text-muted-foreground">{t("history.reason", { note: h.note })}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
```

- [ ] **Passo 2: `src/components/supplies/request-supply-panel.tsx`**

```tsx
"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Archive, Ban, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { Link, useRouter } from "@/i18n/navigation";
import { useNotify } from "@/components/ui/toast";
import { usePrompt } from "@/components/ui/prompt";
import { closePurchaseRequest, generatePurchaseOrder, refusePurchaseRequest } from "@/app/actions/purchase-requests";
import type { RequestLineDetail } from "@/lib/queries/purchase-requests";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

/**
 * What Suprimentos does with a request (etapa 3 §2): mark free lines and generate a purchase (a DRAFT at price 0: its
 * edit form opens next, for the prices), refuse it (nothing bought yet) or close it (part bought), both with a reason.
 * The page passes only what `requestAllows` lets through; the action decides again under the request's lock.
 */
export function RequestSupplyPanel({
  requestId,
  version,
  items,
  suppliers,
  canGenerate,
  canRefuse,
  canClose,
}: {
  requestId: string;
  version: number;
  items: RequestLineDetail[];
  suppliers: { id: string; name: string }[];
  canGenerate: boolean;
  canRefuse: boolean;
  canClose: boolean;
}) {
  const t = useTranslations("supplies.requests");
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotify();
  const prompt = usePrompt();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const free = items.filter((l) => !l.purchase);
  const [marked, setMarked] = useState<Set<string>>(() => new Set(canGenerate ? free.map((l) => l.id) : []));
  const [supplierId, setSupplierId] = useState("");
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const chosen = free.filter((l) => marked.has(l.id)).map((l) => l.id);

  const toggle = (id: string) =>
    setMarked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  function onGenerate() {
    setError(null);
    if (chosen.length === 0) {
      setError(t("errors.generateInvalid"));
      return;
    }
    start(async () => {
      const res = await generatePurchaseOrder(requestId, { lineIds: chosen, supplierId });
      if (res.ok) router.push(`/app/supplies/purchases/${res.id}/edit`);
      else setError(res.error === "invalid" ? t("errors.generateInvalid") : t(`errors.${res.error}`));
    });
  }

  async function onReason(kind: "refuse" | "close") {
    const note = await prompt({ title: t(kind), label: t("reason"), confirmLabel: t(kind) });
    if (note === null) return;
    const reason = note.trim();
    if (reason.length < 3 || reason.length > 1000) {
      setError(t("errors.reasonInvalid"));
      return;
    }
    setError(null);
    start(async () => {
      const res =
        kind === "refuse"
          ? await refusePurchaseRequest(requestId, version, reason)
          : await closePurchaseRequest(requestId, version, reason);
      if (res.ok) {
        notify("statusChanged");
        router.refresh();
      } else setError(res.error === "invalid" ? t("errors.reasonInvalid") : t(`errors.${res.error}`));
    });
  }

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" data-section="supply">
      <p className="text-xs text-muted-foreground">{t("lines")}</p>
      <ul className="flex flex-col gap-1">
        {items.map((l) => {
          const canMark = canGenerate && !l.purchase;
          return (
            <li
              key={l.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
              data-bought={l.purchase ? "true" : "false"}
            >
              <label className="flex items-center gap-2 max-md:min-h-11">
                {canMark ? (
                  <input
                    type="checkbox"
                    checked={marked.has(l.id)}
                    onChange={() => toggle(l.id)}
                    className="size-4 accent-brand"
                  />
                ) : null}
                <span>
                  {l.description}{" "}
                  <span className="tabular-nums text-muted-foreground">
                    {nf.format(l.quantity)}
                    {l.unit ? ` ${l.unit}` : ""}
                  </span>
                </span>
              </label>
              {l.purchase ? (
                <Link href={`/app/supplies/purchases/${l.purchase.id}`} className="text-xs text-brand hover:underline">
                  {t("inPurchase", { code: l.purchase.code ?? "—" })}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>

      {canGenerate ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56">
            <Label htmlFor="req-supplier">{t("supplier")}</Label>
            <select
              id="req-supplier"
              className={selectClass}
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">{t("noSupplier")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" onClick={onGenerate} disabled={pending || chosen.length === 0} data-move="generate">
            <ShoppingCart className="size-4" />
            {t("generate", { count: chosen.length })}
          </Button>
        </div>
      ) : null}

      {canRefuse || canClose ? (
        <div className="flex flex-wrap gap-2">
          {canRefuse ? (
            <Button type="button" variant="outline" onClick={() => onReason("refuse")} disabled={pending} data-move="refuse">
              <Ban className="size-4" />
              {t("refuse")}
            </Button>
          ) : null}
          {canClose ? (
            <Button type="button" variant="outline" onClick={() => onReason("close")} disabled={pending} data-move="close">
              <Archive className="size-4" />
              {t("close")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </section>
  );
}
```

- [ ] **Passo 3: `src/components/supplies/requests-list.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { formatDay } from "@/lib/obras/dates";
import { REQUEST_SITUATION_STYLE } from "@/components/obras/status-style";
import { REQUEST_FILTERS, type RequestFilter } from "@/lib/supplies/purchase-request";
import type { RequestPage } from "@/lib/queries/purchase-requests";

const selectClass =
  "h-10 rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";
const createdOn = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * The Suprimentos list of requests (etapa 3 §2). Filters and pages are links, so the URL keeps them
 * (`?filtro=&obra=&pagina=`); changing the filter goes back to page 1. The obra filter and each row's obra only when the
 * page brought them (`obraOptions` and `row.obra`: the Obras screen).
 */
export async function RequestsList({
  data,
  filter,
  obraId,
  obraOptions,
}: {
  data: RequestPage;
  filter: RequestFilter;
  obraId: string | null;
  obraOptions: { id: string; label: string }[] | null;
}) {
  const t = await getTranslations("supplies.requests");
  const href = (q: { filtro?: RequestFilter; pagina?: number }) => ({
    pathname: "/app/supplies/requests",
    query: {
      filtro: q.filtro ?? filter,
      ...(obraId ? { obra: obraId } : {}),
      ...(q.pagina && q.pagina > 1 ? { pagina: String(q.pagina) } : {}),
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <nav className="flex flex-wrap gap-1" aria-label={t("listTitle")}>
          {REQUEST_FILTERS.map((f) => (
            <Link
              key={f}
              href={href({ filtro: f })}
              aria-current={f === filter ? "page" : undefined}
              data-filter={f}
              className={cn(
                "rounded-full border px-3 py-1 text-sm max-md:inline-flex max-md:min-h-11 max-md:items-center",
                f === filter
                  ? "border-brand bg-brand/10 font-medium text-brand"
                  : "border-border text-muted-foreground hover:bg-muted",
              )}
            >
              {t(`filter.${f}`)}
            </Link>
          ))}
        </nav>
        {obraOptions ? (
          <form method="get" className="flex items-end gap-2">
            <input type="hidden" name="filtro" value={filter} />
            <div className="flex flex-col gap-1">
              <label htmlFor="req-obra" className="text-xs text-muted-foreground">
                {t("obraFilter")}
              </label>
              <select id="req-obra" name="obra" defaultValue={obraId ?? ""} className={selectClass}>
                <option value="">{t("allObras")}</option>
                {obraOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className={buttonVariants({ variant: "outline" })}>
              {t("apply")}
            </button>
          </form>
        ) : null}
      </div>

      {data.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("listEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.rows.map((r) => (
            <li key={r.id}>
              <Link
                href={`/app/supplies/requests/${r.id}`}
                className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 hover:bg-muted/40"
                data-request={r.code}
              >
                <span className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="tabular-nums text-muted-foreground">{`SC ${r.code}`}</span>
                  <span
                    className={cn("rounded-full px-2 py-0.5 font-medium", REQUEST_SITUATION_STYLE[r.situation])}
                    data-situation={r.situation}
                  >
                    {t(`situation.${r.situation}`)}
                  </span>
                  {r.situation === "IN_PURCHASE" || r.situation === "CLOSED" ? (
                    <span className="text-muted-foreground">{t("boughtOf", { bought: r.bought, total: r.total })}</span>
                  ) : null}
                  {r.neededBy ? (
                    <span className="text-muted-foreground">{t("neededByShort", { day: formatDay(r.neededBy) })}</span>
                  ) : null}
                </span>
                <span className="line-clamp-2 text-sm font-medium">{r.title}</span>
                <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  {r.obra ? <span data-obra={r.obra.id}>{r.obra.label}</span> : null}
                  <span>{t("by", { name: r.createdByName ?? "—", day: createdOn(r.createdAt) })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {data.pages > 1 ? (
        <nav aria-label={t("pagesLabel")} className="flex items-center justify-between gap-2 text-sm">
          {data.page > 1 ? (
            <Link href={href({ pagina: data.page - 1 })} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("prev")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground" data-page={data.page}>
            {t("pageOf", { page: data.page, pages: data.pages })}
          </span>
          {data.page < data.pages ? (
            <Link href={href({ pagina: data.page + 1 })} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
```

- [ ] **Passo 4: `src/app/[locale]/app/supplies/requests/page.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { listPurchaseRequests, requestObraOptions } from "@/lib/queries/purchase-requests";
import { REQUEST_FILTERS, type RequestFilter } from "@/lib/supplies/purchase-request";
import { RequestsList } from "@/components/supplies/requests-list";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * The requests of every obra, for Suprimentos (etapa 3 §2). Opens on "A comprar" (PENDING). The obra (filter and
 * column) only for a member with the Obras screen (the 3b rule): without it, not even its id goes to the page.
 */
export default async function PurchaseRequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ filtro?: string; obra?: string; pagina?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.requests");
  const sp = await searchParams;
  const filter: RequestFilter = (REQUEST_FILTERS as readonly string[]).includes(sp.filtro ?? "")
    ? (sp.filtro as RequestFilter)
    : "PENDING";
  const withObra = canUseScreen(ctx, "obras");
  const obraId = withObra && sp.obra && sp.obra.length <= 40 ? sp.obra : null;
  const [data, obraOptions] = await Promise.all([
    listPurchaseRequests(ctx.organizationId, { filter, obraId, page: Number(sp.pagina ?? "1"), withObra }),
    withObra ? requestObraOptions(ctx.organizationId) : Promise.resolve(null),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("listTitle")}</h1>
        <p className="mt-1 text-muted-foreground">{t("listSubtitle")}</p>
      </div>
      <RequestsList data={data} filter={filter} obraId={obraId} obraOptions={obraOptions} />
    </div>
  );
}
```

- [ ] **Passo 5: `src/app/[locale]/app/supplies/requests/[id]/page.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { getPurchaseRequest, requestSupplierOptions } from "@/lib/queries/purchase-requests";
import { requestAllows } from "@/lib/supplies/purchase-request";
import { RequestHistory, RequestSummary } from "@/components/supplies/request-summary";
import { RequestSupplyPanel } from "@/components/supplies/request-supply-panel";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * A request on the Suprimentos side (etapa 3 §2): generate a purchase from free lines, refuse or close. The obra's
 * situation does not matter here (a closed obra may still receive what was asked). The obra and the activity only for
 * a member with the Obras screen.
 */
export default async function SupplyRequestPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.requests");
  const request = await getPurchaseRequest(ctx.organizationId, id, { withObra: canUseScreen(ctx, "obras") });
  if (!request) notFound();
  const counts = { bought: request.bought, total: request.total };
  const canGenerate = requestAllows("generate", request.status, counts);
  const suppliers = canGenerate ? await requestSupplierOptions(ctx.organizationId) : [];

  return (
    <div className="flex flex-col gap-6">
      <Link href="/app/supplies/requests" className="w-fit text-sm text-muted-foreground hover:text-foreground">
        ← {t("backToList")}
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">{`SC ${request.code}`}</h1>
      <RequestSummary request={request} showLines={false} purchaseLinks />
      <RequestSupplyPanel
        requestId={request.id}
        version={request.version}
        items={request.items}
        suppliers={suppliers}
        canGenerate={canGenerate}
        canRefuse={requestAllows("refuse", request.status, counts)}
        canClose={requestAllows("close", request.status, counts)}
      />
      <RequestHistory history={request.history} />
    </div>
  );
}
```

- [ ] **Passo 6: a subaba e o sino**

`src/app/[locale]/app/supplies/layout.tsx`: importar `hasModule` de `@/config/modules` e trocar `<SuppliesNav />` por:

```tsx
        {/* A request is always of an obra: the tab only with the Obras module (resolved here, never in the client). */}
        <SuppliesNav showRequests={hasModule(ctx.modules, "obras")} />
```

`src/components/supplies/supplies-nav.tsx`:
- `"/app/supplies/requests"` entra no `SECTION_ROOTS` e no `PURCHASE_PATHS`;
- a assinatura vira `export function SuppliesNav({ showRequests }: { showRequests: boolean })`;
- no ramo `inPurchases`, a subaba entre "Ordens de compra" e "Aprovação":

```tsx
    subs = [
      { href: "/app/supplies/purchases", label: t("nav.orders"), active: pathname.startsWith("/app/supplies/purchases") },
      ...(showRequests
        ? [{ href: "/app/supplies/requests" as Href, label: t("nav.requests"), active: pathname.startsWith("/app/supplies/requests") }]
        : []),
      { href: "/app/supplies/approvals", label: t("nav.approvals"), active: pathname.startsWith("/app/supplies/approvals") },
    ];
```

As páginas de `/app/supplies/requests` não exigem o módulo Obras: sem ele não nasce solicitação, e as que já
existem (de antes de desligar o módulo) continuam tratáveis por Suprimentos.

`src/components/app/notification-bell.tsx`:
- `ClipboardList`, `Ban` e `Archive` entram no import do `lucide-react`;
- no `ICONS`, depois de `PURCHASE_RETURNED: Undo2,`:

```ts
  PURCHASE_REQUEST_NEW: ClipboardList,
  PURCHASE_REQUEST_FULFILLED: CheckCircle2,
  PURCHASE_REQUEST_REFUSED: Ban,
  PURCHASE_REQUEST_CLOSED: Archive,
```

- no `ASSIGN_TYPES`, depois de `"PURCHASE_RETURNED",`, os mesmos quatro tipos (é o que mostra o `data.title`,
  "SC 0001/26 · título", na segunda linha do aviso).

- [ ] **Passo 7: os textos**

Duas rodadas do `add-i18n-obj.js` por idioma: a primeira cria `supplies.requests` com as chaves planas (e as quatro
de fora do namespace); a segunda acrescenta os objetos dentro de `supplies.requests` (o script só aceita objetos
planos, e a segunda rodada precisa achar o `supplies.requests` criado pela primeira).

`<scratchpad>/i18n-5b-t7a-pt.json`:

```json
[
  [["supplies"], "requests", {
    "requestsTitle": "Solicitações de compra",
    "new": "Nova solicitação",
    "newTitle": "Nova solicitação de compra",
    "closedHint": "Obra encerrada ou arquivada: não recebe solicitação nova.",
    "empty": "Nenhuma solicitação de compra nesta obra.",
    "purchasesTitle": "Compras da obra",
    "purchasesEmpty": "Nenhuma compra ligada a esta obra.",
    "expected": "Prevista para {day}",
    "boughtOf": "{bought} de {total} itens comprados",
    "neededByShort": "Para {day}",
    "by": "Por {name} em {day}",
    "title": "Título",
    "activity": "Atividade do cronograma",
    "noActivity": "Sem atividade",
    "neededBy": "Precisa até",
    "notes": "Observações",
    "lines": "Itens",
    "lineDescription": "Item {n}",
    "quantity": "Quantidade",
    "unit": "Unidade",
    "unitHint": "ex.: sc, m³, un",
    "removeLine": "Tirar o item {n}",
    "addLine": "Adicionar item",
    "noPriceHint": "Sem preço: quem compra escolhe o fornecedor e o valor.",
    "save": "Salvar",
    "create": "Enviar solicitação",
    "back": "Voltar",
    "cancel": "Cancelar solicitação",
    "cancelConfirm": "Cancelar esta solicitação? Ela sai da fila de compras.",
    "author": "Pedido por",
    "obra": "Obra",
    "inPurchase": "Na OC {code}",
    "supplier": "Fornecedor",
    "noSupplier": "Escolher depois",
    "generate": "{count, plural, one {Gerar compra com # item} other {Gerar compra com # itens}}",
    "refuse": "Recusar",
    "close": "Encerrar",
    "reason": "Motivo",
    "listTitle": "Solicitações",
    "listSubtitle": "Pedidos de material das obras, para virar compra.",
    "obraFilter": "Obra",
    "allObras": "Todas as obras",
    "apply": "Filtrar",
    "listEmpty": "Nenhuma solicitação neste filtro.",
    "pagesLabel": "Páginas",
    "prev": "Anterior",
    "next": "Próxima",
    "pageOf": "Página {page} de {pages}",
    "backToList": "Voltar às solicitações"
  }],
  [["supplies", "nav"], "requests", "Solicitações"],
  [["obras", "tabs"], "compras", "Compras"],
  [["notifications", "kind"], "PURCHASE_REQUEST_NEW", "{actor} fez uma solicitação de compra"],
  [["notifications", "kind"], "PURCHASE_REQUEST_FULFILLED", "{actor} gerou a compra da sua solicitação"],
  [["notifications", "kind"], "PURCHASE_REQUEST_REFUSED", "{actor} recusou sua solicitação de compra: {name}"],
  [["notifications", "kind"], "PURCHASE_REQUEST_CLOSED", "{actor} encerrou sua solicitação de compra: {name}"]
]
```

`<scratchpad>/i18n-5b-t7b-pt.json`:

```json
[
  [["supplies", "requests"], "situation", {
    "OPEN": "Aberta",
    "IN_PURCHASE": "Em compra",
    "FULFILLED": "Atendida",
    "REFUSED": "Recusada",
    "CLOSED": "Encerrada",
    "CANCELED": "Cancelada"
  }],
  [["supplies", "requests"], "status", {
    "OPEN": "Aberta",
    "REFUSED": "Recusada",
    "CLOSED": "Encerrada",
    "CANCELED": "Cancelada"
  }],
  [["supplies", "requests"], "filter", {
    "PENDING": "A comprar",
    "FULFILLED": "Atendidas",
    "REFUSED": "Recusadas",
    "CLOSED": "Encerradas",
    "CANCELED": "Canceladas",
    "ALL": "Todas"
  }],
  [["supplies", "requests"], "history", {
    "title": "Histórico",
    "line": "{when} · {from} → {to} · {name}",
    "reason": "Motivo: {note}"
  }],
  [["supplies", "requests"], "errors", {
    "unauthorized": "Sua sessão expirou. Entre de novo.",
    "forbidden": "Você não tem permissão para isso.",
    "invalid": "Confira os campos.",
    "not_found": "Solicitação não encontrada.",
    "closed": "A obra está encerrada ou arquivada.",
    "activity": "Escolha uma atividade com datas desta obra.",
    "state": "A solicitação mudou de situação. Recarregue a página.",
    "conflict": "Alguém mudou esta solicitação agora há pouco. Recarregue a página.",
    "unknown": "Não deu certo. Tente de novo.",
    "titleRequired": "Dê um título à solicitação.",
    "noLines": "Inclua pelo menos um item.",
    "reasonInvalid": "O motivo precisa ter de 3 a 1000 caracteres.",
    "generateInvalid": "Marque de 1 a 50 itens livres e confira o fornecedor."
  }]
]
```

`<scratchpad>/i18n-5b-t7a-en.json`:

```json
[
  [["supplies"], "requests", {
    "requestsTitle": "Purchase requests",
    "new": "New request",
    "newTitle": "New purchase request",
    "closedHint": "Obra done or archived: it takes no new request.",
    "empty": "No purchase request for this obra.",
    "purchasesTitle": "Obra purchases",
    "purchasesEmpty": "No purchase linked to this obra.",
    "expected": "Expected on {day}",
    "boughtOf": "{bought} of {total} items bought",
    "neededByShort": "By {day}",
    "by": "By {name} on {day}",
    "title": "Title",
    "activity": "Schedule activity",
    "noActivity": "No activity",
    "neededBy": "Needed by",
    "notes": "Notes",
    "lines": "Items",
    "lineDescription": "Item {n}",
    "quantity": "Quantity",
    "unit": "Unit",
    "unitHint": "e.g. bag, m³, pc",
    "removeLine": "Remove item {n}",
    "addLine": "Add item",
    "noPriceHint": "No price: whoever buys picks the supplier and the amount.",
    "save": "Save",
    "create": "Send request",
    "back": "Back",
    "cancel": "Cancel request",
    "cancelConfirm": "Cancel this request? It leaves the purchasing queue.",
    "author": "Requested by",
    "obra": "Obra",
    "inPurchase": "In PO {code}",
    "supplier": "Supplier",
    "noSupplier": "Choose later",
    "generate": "{count, plural, one {Create purchase with # item} other {Create purchase with # items}}",
    "refuse": "Refuse",
    "close": "Close",
    "reason": "Reason",
    "listTitle": "Requests",
    "listSubtitle": "Material requests from the obras, to become purchases.",
    "obraFilter": "Obra",
    "allObras": "All obras",
    "apply": "Filter",
    "listEmpty": "No request in this filter.",
    "pagesLabel": "Pages",
    "prev": "Previous",
    "next": "Next",
    "pageOf": "Page {page} of {pages}",
    "backToList": "Back to requests"
  }],
  [["supplies", "nav"], "requests", "Requests"],
  [["obras", "tabs"], "compras", "Purchases"],
  [["notifications", "kind"], "PURCHASE_REQUEST_NEW", "{actor} made a purchase request"],
  [["notifications", "kind"], "PURCHASE_REQUEST_FULFILLED", "{actor} created the purchase for your request"],
  [["notifications", "kind"], "PURCHASE_REQUEST_REFUSED", "{actor} refused your purchase request: {name}"],
  [["notifications", "kind"], "PURCHASE_REQUEST_CLOSED", "{actor} closed your purchase request: {name}"]
]
```

`<scratchpad>/i18n-5b-t7b-en.json`:

```json
[
  [["supplies", "requests"], "situation", {
    "OPEN": "Open",
    "IN_PURCHASE": "Being bought",
    "FULFILLED": "Fulfilled",
    "REFUSED": "Refused",
    "CLOSED": "Closed",
    "CANCELED": "Canceled"
  }],
  [["supplies", "requests"], "status", {
    "OPEN": "Open",
    "REFUSED": "Refused",
    "CLOSED": "Closed",
    "CANCELED": "Canceled"
  }],
  [["supplies", "requests"], "filter", {
    "PENDING": "To buy",
    "FULFILLED": "Fulfilled",
    "REFUSED": "Refused",
    "CLOSED": "Closed",
    "CANCELED": "Canceled",
    "ALL": "All"
  }],
  [["supplies", "requests"], "history", {
    "title": "History",
    "line": "{when} · {from} → {to} · {name}",
    "reason": "Reason: {note}"
  }],
  [["supplies", "requests"], "errors", {
    "unauthorized": "Your session expired. Sign in again.",
    "forbidden": "You are not allowed to do this.",
    "invalid": "Check the fields.",
    "not_found": "Request not found.",
    "closed": "The obra is done or archived.",
    "activity": "Pick an activity with dates from this obra.",
    "state": "The request changed. Reload the page.",
    "conflict": "Someone changed this request a moment ago. Reload the page.",
    "unknown": "That did not work. Try again.",
    "titleRequired": "Give the request a title.",
    "noLines": "Add at least one item.",
    "reasonInvalid": "The reason must have 3 to 1000 characters.",
    "generateInvalid": "Mark 1 to 50 free items and check the supplier."
  }]
]
```

Rodar, nesta ordem:

```bash
node <scratchpad>/add-i18n-obj.js src/messages/pt.json <scratchpad>/i18n-5b-t7a-pt.json
node <scratchpad>/add-i18n-obj.js src/messages/pt.json <scratchpad>/i18n-5b-t7b-pt.json
node <scratchpad>/add-i18n-obj.js src/messages/en.json <scratchpad>/i18n-5b-t7a-en.json
node <scratchpad>/add-i18n-obj.js src/messages/en.json <scratchpad>/i18n-5b-t7b-en.json
```

Conferir a paridade e a contagem (a Task 8 grava o número no `CLAUDE.md`):

```bash
node -e 'const c=o=>Object.values(o).reduce((n,v)=>n+(typeof v==="object"?c(v):1),0);console.log("pt",c(require("./src/messages/pt.json")),"en",c(require("./src/messages/en.json")))'
```

Esperado: os dois números iguais. Somando as Tasks 4 (2), 5 (1) e 7 (49 + 1 + 1 + 4 + 6 + 4 + 6 + 3 + 13 = 87), dá
4199 + 90 = **4289**. Se der outro número, recontar as entradas antes de seguir.

- [ ] **Passo 8: conferir e fazer o commit das telas**

```bash
bash <scratchpad>/cinco.sh && npm run check:obras && npm run check:page-guards
```

Esperado: tudo verde. O `check:page-guards` passa a listar as 4 páginas novas (2 de Obras e 2 de Suprimentos), cada
uma com a guarda da área.

```bash
git add "src/app/[locale]/app/obras/[id]/page.tsx" "src/app/[locale]/app/obras/[id]/requests" \
  "src/app/[locale]/app/supplies/requests" "src/app/[locale]/app/supplies/layout.tsx" \
  src/components/obras/status-style.ts src/components/obras/obra-purchases.tsx \
  src/components/obras/purchase-request-form.tsx src/components/obras/cancel-request-button.tsx \
  src/components/supplies/request-summary.tsx src/components/supplies/request-supply-panel.tsx \
  src/components/supplies/requests-list.tsx src/components/supplies/supplies-nav.tsx \
  src/components/app/notification-bell.tsx src/messages/pt.json src/messages/en.json
git commit -F <scratchpad>/commit-5b-telas.txt
```

`<scratchpad>/commit-5b-telas.txt`:

```text
[Obras] - Telas da solicitação de compra

- Ficha da obra: aba Compras (só com Suprimentos), com as solicitações e
  as compras da obra; o total da compra só para Suprimentos e OWNER/ADMIN.
- Obras: nova solicitação, edição pelo autor ou OWNER/ADMIN enquanto nada
  foi comprado, cancelar.
- Suprimentos: lista com filtros e páginas (abre em "A comprar"), detalhe
  com gerar compra, recusar e encerrar com motivo.
- Subaba Solicitações só com o módulo Obras; quatro avisos novos no sino.
- Textos em pt e en.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

---
### Task 8: Ponta a ponta, mutações, documentação e PR

**Arquivos:**
- Criar (scratchpad, fora do repositório): `obras-5b-e2e.ts`, `mut-5b.js`, `mut-5b.sh`, `pr-5b-body.md`
- Alterar:
  - `docs/guia/03-multi-tenancy.md` (depois do item das mudanças da compra, linha 262);
  - `docs/guia/04-modulos-e-permissoes.md` (parágrafo novo depois de "Aprovação de compra", antes do "Gating
    cross-módulo", por volta da linha 394);
  - `docs/guia/06-antes-de-commitar.md` (parágrafo do `check:obras`: a frase da aprovação, linha 381, e a lista do
    "Rode sempre", linha 384);
  - `README.md` (linhas 29 e 35 da tabela de módulos; §7, depois do item da aprovação de compra, linha 245; §8, o
    bloco da migration depois do bloco do PR 5a);
  - `src/config/modules.ts` (os `tagline` de Suprimentos e de Obras, linhas 109 e 121);
  - `CLAUDE.md` (a contagem de chaves: 4199 → a da Task 7);
  - este plano (o resultado da execução, no fim desta Task).

- [ ] **Passo 1: o ponta a ponta**

`obras-5b-e2e.ts`, na mesma estrutura do `obras-5a-e2e.ts`:
- modos `criar` / `testar` / `limpar`, com os ids num `<scratchpad>/obras-5b-ids.json`;
- grava só no Postgres local: o script para logo no começo se `DATABASE_URL` ou `DIRECT_URL` não tiver
  `localhost:5433`;
- actions chamadas pelo id do `.next/dev/server/server-reference-manifest.json`, com cookie de `sealSession`,
  **postadas na página cujo bundle tem a action** (lição do 5a): as de Obras em
  `/app/obras/[id]/requests/new`, as de Suprimentos em `/app/supplies/requests/[id]`, as da compra em
  `/app/supplies/purchases/[id]/edit`, as do cronograma em `/app/obras/[id]?tab=planejamento`;
- `html()` para ler páginas e `caso(n, nome, fn)`; no fim, "casos que caíram:" e "de N casos";
- o ano esperado dos códigos vem de `brasiliaYear2()`, nunca escrito à mão.

Dados no Postgres local (todos sintéticos):
- **Empresa A** com `obras`, `supplies` e `finance`. Pessoas: dono (OWNER), admin (ADMIN), enc e enc2 (MEMBER com o
  modelo "Obra" = `["obras"]`), comp e comp2 (MEMBER com o modelo "Compras" = `["supplies"]`).
- **Obras da A:** A1 (aberta) com o grupo G e a atividade X dentro dele, as atividades Y e W (W com avanço num RDO
  aprovado) e o item U sem datas; A2 (aberta) com a atividade Z; A3 (DONE).
- Fornecedor S1 ativo na A.
- **Empresa B** com `obras` e `supplies` (dono, uma obra B1 com uma atividade).
- **Empresa C** só com `obras` (dono, uma obra C1).
- **Empresa D** só com `supplies` (dono).

| # | Caso | Esperado |
|---|---|---|
| 1 | O enc cria duas solicitações na A1 (a segunda ligada a X); o admin cria uma na A2; depois, o enc e o enc2 criam 5 ao mesmo tempo na A1. | Códigos `0001/<aa>`, `0002/<aa>` e `0003/<aa>`, por ordem. O aviso `PURCHASE_REQUEST_NEW` da primeira vai para dono, admin, comp e comp2 (4 pessoas), nunca para o enc nem o enc2. O da terceira vai para dono, comp e comp2, nunca para o admin, que agiu. As 5 simultâneas dão `ok`, com 5 códigos diferentes. |
| 2 | Criar ligada a G (grupo), a U (sem datas), a Z (de outra obra), à atividade da B1 e a um id inventado; criar com `neededBy` de ontem, com 51 linhas e na A3. | `activity` nas cinco primeiras; `invalid` nas duas seguintes; `closed` na A3. Nenhuma solicitação nova. |
| 3 | A ficha da A1 na aba Compras, depois que existe uma compra de R$ 1.234,56 ligada a ela: pelo enc e pelo admin. | O enc vê a compra sem `data-purchase-total`, sem "1.234,56" no HTML e sem link para `/app/supplies/purchases/`. O admin vê o total. |
| 4 | O enc2 edita e cancela a solicitação do enc; o admin edita a mesma; o comp tenta criar e cancelar; o enc tenta gerar compra, recusar e encerrar. | enc2: `forbidden` nas duas. Admin: `ok`. comp: `unauthorized` nas duas (não tem a tela `obras`). enc: `unauthorized` nas três (não tem `supplies`). |
| 5 | Editar com a versão velha; editar mantendo um `neededBy` que já passou (gravado direto no banco); editar trocando para uma data que já passou. | `conflict`; `ok` (a data não mudou); `invalid`. |
| 6 | O comp gera uma compra com 2 das 3 linhas, com S1; tenta de novo com uma linha já comprada; gera a terceira; gera uma solicitação REFUSED. | Compra DRAFT com o `obraId` da solicitação, preço 0, `requestItemId` nas linhas e a descrição "desc (unid)". Situação `IN_PURCHASE` e depois `FULFILLED`. A segunda tentativa dá `conflict`; a REFUSED dá `state`. Aviso `PURCHASE_REQUEST_FULFILLED` só na terceira, só para o enc. |
| 7 | comp e comp2 geram a mesma linha ao mesmo tempo (5 rodadas, solicitação nova a cada uma). | Por rodada, exatamente um `ok` e um `conflict`, e a linha numa compra só. |
| 8 | O comp edita a compra do caso 6: mantém as linhas (com o `id`), tira uma linha, manda o `id` de uma linha de outra compra e manda um `requestItemId` forjado no corpo. Depois, o admin (que tem `obras` e `supplies`) tenta trocar a obra dessa compra para a A2 e tenta limpar a obra; e abre o formulário de edição dela. | A linha mantida continua ligada; a tirada volta a ficar livre; o id de outra compra e o `requestItemId` forjado não criam vínculo nenhum. Trocar e limpar a obra dão `invalid`, e a compra continua na A1. O formulário tem o `<select id="obraId">` com `disabled`. |
| 9 | Cancelar uma compra gerada; apagar uma compra DRAFT gerada. | Nos dois casos as linhas voltam a ficar livres (`requestItemId` nulo ou a linha apagada) e a solicitação volta a `OPEN`. |
| 10 | O enc cancela a solicitação enquanto o comp gera compra dela (5 rodadas); depois, cancelar uma solicitação com linha comprada. | Por rodada, um dos dois `ok`; nunca uma solicitação CANCELED com linha comprada. Com linha comprada: `state`. |
| 11 | O comp recusa sem nada comprado (motivo "fora do orçamento"); recusa com motivo de 2 letras; recusa uma solicitação com linha comprada. | REFUSED, com o motivo no histórico e o aviso `PURCHASE_REQUEST_REFUSED` para o autor, com o motivo em `data.name`. Motivo curto: `invalid`. Com linha comprada: `state`. |
| 12 | Encerrar com parte comprada; com nada comprado; com tudo comprado. | CLOSED com o motivo e o aviso `PURCHASE_REQUEST_CLOSED`; `state`; `state`. |
| 13 | Cronograma da A1: apagar X, criar um filho de X, mover Y para dentro de X; importar planilha na A2; apagar W (com avanço e com solicitação); cancelar a solicitação de X e apagar X de novo. | `has_requests` nas três primeiras e no import; `has_progress` em W (o avanço é conferido antes); `has_requests` com a solicitação cancelada. |
| 14 | 55 solicitações na A2; a lista pelo comp e pelo admin, em cada filtro, `?pagina=2`, `?pagina=99` e `?obra=<A2>`. | "A comprar" abre por padrão; página 1 com 50 linhas e página 2 com 5; `pagina=99` mostra a última. O admin filtra pela A2. O comp não tem `data-obra` nem o seletor de obra, e o `?obra=` dele é ignorado. |
| 15 | O comp abre o detalhe de uma solicitação ligada a X. | Sem `data-fact="obra"`, sem `data-fact="activity"` e sem o código ou o nome da obra no HTML. |
| 16 | O dono da B tenta gerar, recusar e editar uma solicitação da A e abre o detalhe dela; a lista da B. | `not_found` nas actions; 404 na página; a lista da B sem nada da A. |
| 17 | Empresa C (só Obras): a ficha da C1, `/app/obras/<C1>/requests/new` e `createPurchaseRequest`. | A ficha sem a aba Compras; a página dá 404; a action dá `unauthorized`. |
| 18 | O detalhe de uma compra gerada. | `data-section="requests"` com "SC 0001/<aa>" e o link para `/app/supplies/requests/<id>`. |
| 19 | Código da compra: o comp cria três compras, apaga a do meio (DRAFT) e cria outra; depois 5 criações ao mesmo tempo. | A nova pega o maior do ano + 1, nunca o número apagado. As 5 dão `ok`, com 5 códigos diferentes. |
| 20 | Empresa D (só Suprimentos): `/app/supplies/purchases` e `/app/supplies/requests`. | A primeira sem o link da subaba Solicitações; a segunda abre (lista vazia). |

O `limpar` apaga, nesta ordem e só nas empresas de teste:
- `notifications` e `status_transitions`;
- as compras (as linhas vão em cascata) e depois as solicitações (as linhas vão em cascata);
- `rdo_progress`, os RDOs, as atividades e as obras;
- fornecedores, modelos e membros;
- as empresas e os usuários.

Rodar (servidor local já de pé com `npm run dev`):
`npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env <scratchpad>/obras-5b-e2e.ts criar
<scratchpad>/obras-5b-ids.json`, depois `… testar …` e `… limpar …`.
Esperado: "20 de 20 casos", nenhum caído.

- [ ] **Passo 2: as mutações**

`mut-5b.js` (list / apply n / restore) e `mut-5b.sh` (como o `mut-5a.sh`, com rodada inválida quando o e2e não
termina, e `ONLY=` para rodar uma só):

| # | Arquivo | Mutação | Deve cair |
|---|---|---|---|
| 1 | `purchase-request.ts` | `requestSituation`: qualquer linha comprada vira `FULFILLED` | `check:obras`, e2e 6 |
| 2 | `purchase-request.ts` | `close` aceita nada comprado | `check:obras`, e2e 12 |
| 3 | `purchase-request.ts` | `edit`, `cancel` e `refuse` ignoram o comprado | `check:obras`, e2e 10 e 11 |
| 4 | `purchase-request.ts` | `carryRequestLinks` sem o `used` | `check:obras` |
| 5 | `purchase-request.ts` | `carryRequestLinks` pela posição, não pelo `id` | `check:obras`, e2e 8 |
| 6 | `validations/purchase-request.ts` | quantidade com 4 casas aceita | `check:obras` |
| 7 | `code.ts` | `nextYearCode` vira contagem + 1 | `check:obras`, e2e 19 |
| 8 | `actions/purchases.ts` | `createPurchaseOrder` sem o laço de 3 tentativas | — (a trava do código segura sozinha: esperado NÃO CAIR; com a 28 junto, cai no e2e 19) |
| 9 | `actions/purchase-requests.ts` | gerar com `obraId: null` | e2e 6 |
| 10 | `actions/purchase-requests.ts` | gerar sem o filtro das linhas livres | — (o `@unique` de `requestItemId` segura e o laço devolve `conflict`: esperado NÃO CAIR, prova da segunda rede) |
| 11 | `actions/purchase-requests.ts` | gerar sem o `requestAllows` | e2e 6 (a REFUSED) |
| 12 | `actions/purchase-requests.ts` | gerar sem a trava da solicitação | e2e 7 ou 10 (janela estreita: registrar como saiu) |
| 13 | `actions/purchase-requests.ts` | editar sem a conferência do autor | e2e 4 |
| 14 | `actions/purchase-requests.ts` | cancelar sem a conferência do autor | e2e 4 |
| 15 | `actions/purchase-requests.ts` | a atividade aceita grupo | e2e 2 |
| 16 | `actions/purchase-requests.ts` | sem a conferência da atividade | e2e 2 |
| 17 | `actions/purchase-requests.ts` | o aviso sem tirar quem agiu | e2e 1 |
| 18 | `actions/purchases.ts` | cancelar a compra sem zerar o `requestItemId` | e2e 9 |
| 19 | `actions/purchases.ts` | editar a compra sem o `carryRequestLinks` | e2e 8 |
| 20 | `actions/obra-activities.ts` | apagar sem o `hasRequests` | e2e 13 (a FK segura, mas a resposta vira `unknown`) |
| 21 | `actions/obra-activities.ts` | importar sem a contagem de solicitações | e2e 13 |
| 22 | `actions/obra-activities.ts` | `hasRequests` antes do `has_progress` | e2e 13 (W) |
| 23 | `queries/purchase-requests.ts` | `obraPurchases` ignora o `withTotal` | e2e 3 |
| 24 | `queries/purchase-requests.ts` | `getPurchaseRequest` ignora o `withObra` | e2e 15 |
| 25 | `queries/purchase-requests.ts` | PENDING com `none` no lugar de `some` | e2e 14 |
| 26 | `queries/purchase-requests.ts` | o filtro de obra sem o `withObra` | e2e 14 |
| 27 | `obras/[id]/page.tsx` | a aba Compras sem o `hasModule` | e2e 17 |
| 28 | `queries/purchases.ts` | `nextPurchaseCode` sem a trava do código | e2e 19 |
| 29 | `actions/purchase-requests.ts` | criar a solicitação sem a trava do código | e2e 1 (as 5 simultâneas) |
| 30 | `actions/purchases.ts` | editar a compra sem a conferência da obra com vínculo | e2e 8 |

Esperado: todas caem onde a tabela diz, menos a 8 e a 10, que não devem cair (cada uma é uma camada que a outra
cobre). A 12 fica registrada como sair. A 28 cai pela instabilidade do laço sem a trava (5 concorrentes leem o mesmo
maior número; sobram `unknown`); se cair só às vezes, rodar o caso 19 várias vezes, como no 5a.

**Resultado (07/12, depois da execução).** O e2e fechou 20 de 20. As 30 mutações e uma 31ª extra caíram onde
devem, e a 8, a 10 e a 26 não caíram. Cada rodada rodou o `check:obras` e o e2e inteiro, e no fim o diff de `src`,
`scripts` e `prisma` ficou vazio. O que ficou registrado:
- **Caso 7.** Com uma linha só, quem perde a corrida encontra a solicitação já atendida e recebe `state`, não
  `conflict`: o código está certo, e a expectativa era a errada. As 5 rodadas passaram a usar solicitação de 2
  linhas, com os dois marcando a 1ª (quem perde ainda pode gerar e esbarra na linha comprada: `conflict`). Uma
  rodada a mais, com 1 linha, confere o `state`.
- **M26 não cai, e a 31 foi acrescentada.** A página da lista já zera o filtro de obra sem a tela `obras`, antes da
  consulta. São duas camadas, e cada uma basta. A M31 tira as duas juntas e cai no caso 14.
- **M12 cai no caso 10** (cancelar enquanto outro gera), não no 7: na corrida de duas gerações, o `@unique` de
  `requestItemId` segura sozinho, mas entre cancelar e gerar só a trava da solicitação garante um vencedor.
  Repetida 3 vezes, caiu no 10 nas 3.
- **M28 cai no caso 19, mas não em toda rodada completa** (2 de 3): sem a trava, o laço de 3 tentativas às vezes
  resolve as 5 compras simultâneas sozinho. Como o plano manda, o caso 19 rodou 10 vezes seguidas (`E2E_ONLY=19
  E2E_REPEAT=10`): com a M28, caiu nas 10, sempre com `unknown`; sem mutação, passou nas 10.

A M14 também derruba os casos 5 e 16, em cascata: com ela, o enc2 cancela a solicitação do caso 4, que os dois
usam depois. Nenhum dos dois testa cancelamento pela empresa B.

**Teste da renumeração** (Task 1, passo 6), feito no Postgres local numa tabela temporária com o mesmo nome, com
`ROLLBACK`:
- a compra já pedida (`ORDERED`) ficou com o `0003/26`, e o rascunho antigo foi para o próximo livre;
- de dois rascunhos repetidos, o mais antigo ficou com o número;
- o outro ano foi renumerado dentro do próprio ano;
- `9999/26` repetido virou `10000/26`, sem o corte do `lpad`;
- nulos, outra empresa e outro formato ficaram intactos, e não sobrou nenhum repetido;
- a tabela real não foi tocada.

O teste mostrou um furo: um código repetido **fora** do formato `0001/26` não é renumerado e barraria o índice. A
transação desfaz tudo, mas é melhor saber antes. Por isso a conferência ganhou um quinto número,
`repetidos_fora_do_formato` (no corpo do PR e no README §8), que também manda parar. O SELECT dos 5 números foi
testado com dados sintéticos e bateu em todos.

- [ ] **Passo 3: documentação**

**Guia 03**, depois do item "As mudanças da compra rodam numa transação…" (linha 262):

> - A solicitação de compra (`PurchaseRequest`, com as linhas em `PurchaseRequestItem`) tem FK para a obra e para a
>   atividade (RESTRICT): a atividade com solicitação não se apaga, nem cancelada. Toda mudança toma a trava da
>   solicitação (`lockPurchaseRequest`, `pg_advisory_xact_lock`) antes de ler; quem também mexe na atividade toma
>   antes a trava da obra (`lockObraSchedule`), sempre nessa ordem.
> - O vínculo entre a linha pedida e a linha comprada fica em `PurchaseOrderItem.requestItemId` (`@unique`, FK
>   RESTRICT): uma linha pedida vai para uma compra só, e o banco segura mesmo se a conferência falhar. A linha
>   comprada é lida por `purchaseOrderItem.findMany` com `requestItemId in` (`boughtLineIds`), pelo `tenantDb`. A
>   compra de cada linha também é lida à parte (`purchaseOrder.findMany` com `id in`, no `getPurchaseRequest`): um
>   `select` aninhado to-one não aceita o filtro da empresa (a mesma lição do `getRdoView`).
> - A compra com linha de solicitação não troca de obra: a edição recusa com `invalid`.
> - O código da compra (`purchase_orders.code`) e o da solicitação são `@@unique([organizationId, code])`, com o
>   maior número do ano de Brasília + 1 (`nextYearCode`), lido sob a trava do código da empresa
>   (`purchase_code:<org>`, dentro do `nextPurchaseCode`; na solicitação, `purchase_request_code:<org>`). Essa trava
>   vem sempre por **último** (obra, depois solicitação, depois código), para nunca haver espera cruzada. O índice e
>   o laço de 3 tentativas no P2002, **fora** da transação (o P2002 aborta a transação inteira), ficam como segunda
>   rede.

**Guia 04**, parágrafo novo depois de "Aprovação de compra" (antes do "Gating cross-módulo"):

> **Solicitação de compra** ([src/app/actions/purchase-requests.ts](../../src/app/actions/purchase-requests.ts)). O
> pedido de material nasce na ficha da obra (aba Compras, que só aparece com o módulo `supplies`), por quem tem a
> tela `obras`, com a obra aberta. Não tem preço.
>
> - **Ligada a uma atividade** com datas, da mesma obra, ou a nenhuma (`activity` no resto).
> - **Editar e cancelar** são do autor ou de OWNER/ADMIN, enquanto nada foi comprado. Editar troca as linhas inteiras.
> - **Suprimentos** (tela `supplies`) vê a lista em `/app/supplies/requests` (abre em "A comprar"), gera compra das
>   linhas livres (DRAFT com preço 0 e o `obraId` da solicitação), recusa (nada comprado) ou encerra (parte
>   comprada), os dois com motivo. A subaba aparece só com o módulo `obras`.
> - **Situação** é calculada na leitura (`requestSituation`): aberta, em compra, atendida, recusada, encerrada ou
>   cancelada. Só as quatro de `PurchaseRequestStatus` são gravadas.
> - **O vínculo** da linha pedida com a comprada sobrevive à edição da compra (`carryRequestLinks`, pelo `id` da
>   linha) e volta a ficar livre quando a compra é cancelada ou apagada.
> - **A obra e a atividade** só aparecem para quem tem a tela `obras`; **o total da compra** na ficha, só para
>   `supplies` ou OWNER/ADMIN. A consulta tira o campo antes de devolver.
> - **Avisos:** nova → quem tem `supplies`; atendida, recusada ou encerrada → o autor, se ele tem a tela `obras`.
>   Nunca para quem agiu.
> - **Cronograma:** atividade com solicitação não se apaga, não vira grupo, e a obra com solicitação ligada a
>   atividade não importa planilha (`has_requests`).

**Guia 06**, no parágrafo do `check:obras`, trocar "e que a lista de status bate com o enum do banco." por:

> e que a lista de status bate com o enum do banco. Da solicitação de compra
> ([src/lib/supplies/purchase-request.ts](../../src/lib/supplies/purchase-request.ts)): a situação pelas linhas
> compradas, o que cada situação permite (editar, cancelar, recusar, encerrar, gerar), o vínculo que a compra editada
> carrega (pelo `id` da linha, nunca pela posição, e uma linha pedida numa compra só), o texto da linha de compra com a
> unidade, a validação (quantidade com vírgula e até 3 casas, de 1 a 50 linhas, o motivo de 3 a 1000) e o código pelo
> maior do ano + 1 (o número apagado não volta), que vale para obra, solicitação e compra.

E na lista do "Rode sempre que mexer em", acrescentar `src/lib/supplies/purchase-request.ts` e
`src/lib/validations/purchase-request.ts`.

**README**:
- linha 29: "Estoque, solicitações e compras com aprovação, patrimônio, manutenção, equip. de clientes";
- linha 35: depois de "ocorrências", acrescentar ", solicitações de compra";
- §7, depois do item da aprovação de compra:

> - **Solicitação de compra (Obras → Suprimentos, etapa 3):** plano
>   `docs/superpowers/plans/2026-12-04-obras-pr5b-solicitacao.md`.
>   - A obra pede material (aba Compras, sem preço); Suprimentos gera compra das linhas, recusa ou encerra.
>   - Tabelas `purchase_requests` e `purchase_request_items`; o vínculo em `purchase_order_items.requestItemId`.
>   - Códigos "SC 0001/26" e, desde este PR, o código da compra é único por empresa (o maior do ano de Brasília + 1).

- §8, depois do bloco do PR 5a:

> **Antes do merge da branch `feature/obras-etapa-3-pr5b` (módulo Obras, PR 5b: solicitação de compra):**
> - **Primeiro**, num editor separado, a conferência de 4 números (o SELECT está no corpo do PR): compras a
>   renumerar, dessas as já pedidas ao fornecedor, compras sem código e empresas expostas (houve exclusão no ano).
>   Com compra a renumerar, a migration falharia no índice único: rodar antes a renumeração do plano (Task 1, passo
>   6), no mesmo `BEGIN`. Com compra **já pedida** a renumerar, **parar**: o Eduardo decide antes.
> - Aplicar `prisma/migrations/<data>_obras_purchase_requests/migration.sql` num editor vazio: `BEGIN;`, o arquivo
>   inteiro e `COMMIT;` (guia 07).
> - Ela **cria** o enum `PurchaseRequestStatus`, as tabelas `purchase_requests` e `purchase_request_items`, a coluna
>   `requestItemId` em `purchase_order_items` (com índice único e FK) e o índice único
>   `purchase_orders_organizationId_code_key`. Não apaga nada. Conferir num editor separado:
>   `SELECT count(*) FROM purchase_requests;` (0) e
>   `SELECT indexname FROM pg_indexes WHERE indexname IN ('purchase_orders_organizationId_code_key', 'purchase_order_items_requestItemId_key');`
>   (2 linhas). Depois, o label `migration-aplicada` no PR.
> - **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
> - **Sem ela, Suprimentos inteiro quebra** para todas as empresas: a lista, o detalhe e a edição de compra leem a
>   coluna nova. A migration vai **antes** do merge, e o merge logo depois dela. Com ela aplicada e o código antigo
>   ainda no ar, só uma coisa muda: o código antigo conta as compras do ano + 1, então, depois de alguém apagar um
>   rascunho do ano, a próxima compra repetiria um número e agora falha no índice (a pessoa vê erro e tenta de novo,
>   com o mesmo resultado, até o deploy). A coluna nova é opcional e não afeta o resto.

O nome do índice e o `<data>` saem do `migration.sql` gerado na Task 1: conferir e trocar antes do commit.

**`src/config/modules.ts`**:
- Suprimentos (linha 109): `"Estoque, solicitações e compras com aprovação por valor, patrimônio, manutenção e equipamentos de clientes."`;
- Obras (linha 121): `"Obras com cronograma, documentos, diário de obra (RDO), ocorrências, solicitações de compra e ligação com tarefas, financeiro e compras."`.

**`CLAUDE.md`**: "(4199 hoje)" vira o número conferido no passo 7 da Task 7.

- [ ] **Passo 4: conferir, fazer o commit e abrir o PR em rascunho**

```bash
bash <scratchpad>/cinco.sh && npm run check:obras && npm run check:page-guards
git add docs/guia/03-multi-tenancy.md docs/guia/04-modulos-e-permissoes.md docs/guia/06-antes-de-commitar.md \
  README.md src/config/modules.ts CLAUDE.md docs/superpowers/plans/2026-12-04-obras-pr5b-solicitacao.md
git commit -F <scratchpad>/commit-5b-docs.txt
git push
gh pr create --draft --base main --title "[Obras] - Solicitação de compra (etapa 3, PR 5b)" --body-file <scratchpad>/pr-5b-body.md
```

`<scratchpad>/commit-5b-docs.txt`:

```text
[Obras] - Documenta a solicitação de compra

- Guias 03, 04 e 06, README (§7 e o bloco da migration no §8, com a
  conferência de códigos repetidos antes do índice único) e as
  descrições dos módulos.
- Resultado do ponta a ponta e das mutações no plano.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

O `pr-5b-body.md` segue o do 5a: o que muda, a migration (com a conferência de repetidos e o "sem ela, Suprimentos
quebra"), o resultado do e2e e das mutações, as decisões fora da spec. Sem id de empresa, telefone ou nome de terceiro.

Depois, mandar o PR ao auditor `metodo-ai-new-1c`. O `gh pr ready` só com o APROVADO, nada pendente, o validate
verde, o print da migration do Eduardo e o label `migration-aplicada`. O merge é do Eduardo.

---
## Decisões fora da spec, para o auditor

1. **Rotas em inglês:** `/app/obras/[id]/requests/new` e `/app/obras/[id]/requests/[requestId]`, no lugar do
   `solicitacoes/nova` da spec, como as outras rotas do app (`/app/supplies/purchases`, `/app/obras/[id]/rdo`).
2. **Obra fechada:** criar e editar só com a obra aberta; cancelar pode com a obra fechada (para limpar a fila). O
   lado Suprimentos não olha a situação da obra: o que foi pedido ainda pode ser comprado, recusado ou encerrado.
3. **Cancelar só pelo lado Obras** (o autor ou OWNER/ADMIN). Suprimentos recusa, com motivo.
4. **Erro próprio `activity`** para atividade de grupo, sem datas, de outra obra ou inexistente, para a tela dizer o
   que corrigir.
5. **A unidade vai para a descrição da linha de compra** ("Cimento (sc)"): a compra não tem coluna de unidade, e
   sem ela a quantidade perde o sentido.
6. **"Gerar compra" não muda a versão da solicitação.** A geração não muda nada que a tela de edição mostre, e a
   trava da solicitação mais o `@unique` seguram a corrida. Assim, quem está editando do lado Obras não recebe
   `conflict` por causa de uma compra; se a compra sair primeiro, a edição dá `state` (não pode mais editar).
7. **Código da compra, como o auditor pediu:**
   - `nextYearCode`: o maior número do ano + 1, no padrão do `nextObraCode`, com o ano de Brasília
     (`brasiliaYear2`). Antes era contagem + 1, que repetia o número depois de apagar um rascunho, e o ano era o do
     UTC.
   - Trava do código por empresa (`purchase_code:<org>` e `purchase_request_code:<org>`), sempre a última;
     `@@unique([organizationId, code])` e laço de 3 tentativas no P2002 como segunda rede, ao criar e ao gerar a
     compra. O `createPurchaseOrder` passa a rodar numa transação. (Ajuste 1 do parecer de 07/12.)
   - Em produção, antes do índice, a conferência de 4 números; renumeração no mesmo `BEGIN` só se houver repetido, e
     a compra já pedida ao fornecedor fica com o número. Com já pedida a renumerar, para tudo (Task 1, passo 6;
     ajuste 3 do parecer).
   - Caso no `check:obras` (Task 2: o número apagado não volta, outro ano não conta) e no e2e (caso 19).
8. **O `locked` do cronograma não muda.** Ele esconde o "subitem" e a lixeira da linha com avanço; a linha com
   solicitação não ganha essa marca. Os botões continuam, e a action recusa com `has_requests`, que diz o motivo.
   Marcar também pela solicitação obrigaria a ler as solicitações a cada abertura do cronograma.
9. **`FULFILLED` é avisado só na geração** que fecha a última linha. Cancelar uma compra depois não "desavisa".
10. **Aviso ao autor só se ele tem a tela `obras` e a empresa tem o módulo**: sem isso, o link do aviso daria 404.
11. **A lista abre em "A comprar"** (PENDING: aberta e com linha livre), que é a fila de trabalho de Suprimentos.
12. **Prefixo "SC"** para a solicitação, ao lado do "OC" da compra.
13. **`membersWithScreen(org, screen)`** generaliza o `supplyMembers` do 5a (que vira atalho), para os avisos de
    Obras usarem a mesma regra do modelo de acesso.
14. **As linhas da solicitação são trocadas inteiras na edição.** Só se edita com nada comprado, então não há
    vínculo a preservar.
15. **A aba Compras da ficha mostra até 200** solicitações e 200 compras, sem paginação, como as outras abas. A
    lista de Suprimentos tem páginas de 50.
16. **A quantidade aceita vírgula** ("2,5"), com até 3 casas, como o resto do app em pt.
17. **A subaba Solicitações só aparece com o módulo Obras** (o layout de Suprimentos resolve `hasModule` e passa ao
    menu). As páginas de `/app/supplies/requests` não exigem o módulo: sem ele não nasce solicitação, e as que já
    existiam antes de desligar o módulo continuam tratáveis.
18. **O fornecedor é opcional ao gerar a compra** ("Escolher depois"): a compra nasce DRAFT, e a tela de edição, que
    abre em seguida para os preços, também tem o fornecedor.
