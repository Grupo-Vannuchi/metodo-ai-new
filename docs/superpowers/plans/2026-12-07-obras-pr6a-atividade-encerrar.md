# Obras, etapa 4, PR 6a: a atividade na compra e no lançamento, e encerrar com o recebido (plano de implementação)

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução inline nesta sessão, combinada
> com o Eduardo). Os passos usam caixas (`- [ ]`) para o acompanhamento.

**Objetivo:** a compra e o lançamento do Financeiro ganham a atividade da obra (opcional), conferida contra o
cronograma; o cronograma segura a atividade que tem compra ou lançamento; apagar a despesa de uma compra devolve a
compra a "não lançada"; e a compra recebida em parte deixa de ser cancelada e passa a ser **encerrada com o
recebido**. É a base do comparativo do PR 6b.

**Arquitetura:**
- **Duas colunas, sem FK:** `purchase_orders.activityId` e `finance_entries.activityId`, com o índice
  `(organizationId, activityId)` em cada uma. A migration preenche a atividade das compras geradas de solicitação com
  atividade e das despesas lançadas delas.
- **Uma regra pura decide o que a gravação faz com a atividade** (`activityStep`, em `src/lib/obras/cost-activity.ts`):
  sem atividade, nada; a gravada, com a mesma obra, passa sem conferência; a gravada com outra obra (ou sem obra) é
  limpa; uma nova é conferida, e sem obra é recusada.
- **A conferência é feita no banco, sob a trava da obra** (`resolveCostActivity`, em
  `src/lib/queries/obra-activities.ts`): dentro da transação que grava, a trava da obra primeiro, depois a leitura do
  cronograma (atividade sem filhos, com datas, da mesma obra). Na compra nova, a trava da obra vem antes da do código.
- **O cronograma segura a atividade:** `has_costs` (compra em qualquer status ou lançamento) depois de `has_progress` e
  `has_requests`, ao apagar, ao virar grupo e na importação (por `activityId in`).
- **Encerrar com o recebido** (`closePartialPurchase`): a conta pura fica em `src/lib/supplies/close-partial.ts`; a
  action faz tudo numa transação pelo `transition()` e corrige a despesa a pagar só se ela ainda tem o valor lançado.

**Stack:** Next.js 16 (server actions), Prisma 6 com `@prisma/adapter-pg`, next-intl, Tailwind 4, tsx nos scripts.

**Spec:** [docs/superpowers/specs/2026-12-07-obras-etapa-4-custo-design.md](../specs/2026-12-07-obras-etapa-4-custo-design.md),
§1, §5, §6 e §7 (PR 6a). Aprovada pelo auditor com 1 ajuste (`5cae918`), incorporado em `972f1c0`. A etapa 3 está
no ar desde 07/12 (#341, merge `422a731`). As decisões que a spec não fixa estão no fim, em "Decisões fora da spec,
para o auditor".

## Global Constraints

Regras que valem para todas as tarefas:

**Isolamento e dados**
- **Isolamento multi-tenant** (CLAUDE.md, regra 1):
  - toda leitura e escrita de tabela de negócio pelo `tenantDb(orgId)`;
  - dentro de transação, o `organizationId` vai à mão em todo `where` e em todo `data` de criação;
  - nada de `select` aninhado to-one entre compra, despesa, obra e atividade: leitura à parte com `id in`.
- **A atividade só aparece e só é gravada com a tela `obras`** (a regra do campo Obra): sem ela, o campo não aparece,
  o id não vai para a página, e a edição mantém a atividade gravada.
- **Ordem das travas:** obra → solicitação → código; nas linhas, a compra antes da despesa.
- **Nenhuma tabela nova** (nada em `TENANT_MODELS`) e nenhuma rota nova em `src/app/api/` (o guia 05 não muda).

**Permissões**
- Página nova ou mudada chama `guardArea` logo depois do `requireOrgContext`, antes de ler dados
  (`npm run check:page-guards`).
- Gating cross-módulo: o servidor resolve `canUseScreen`/`hasModule` e passa por prop; nunca o cliente.

**Textos e nomes**
- **i18n:** `pt.json` e `en.json` com as mesmas chaves; 15 chaves novas (4320 → 4335), a contagem vai para o
  `CLAUDE.md`.
- O nome do ERP de referência nunca aparece em código, i18n, commit, PR ou spec. O módulo se chama "Obras".
- `process.env` direto nunca: nada novo aqui precisa de variável.
- Comentários de código em inglês, como no resto do repositório.

**Banco e migration**
- Migration de produção só pelo Eduardo, no SQL Editor com `BEGIN/COMMIT`, **antes** do merge, depois o label
  `migration-aplicada`. Nunca `migrate dev/deploy/reset` contra produção.
- Local: sem `migrate dev`. O método do 5b e do 5c: `migrate diff` → `db execute` (com `BEGIN/COMMIT`) →
  `migrate resolve --applied` → `prisma generate`, só depois de conferir que `DATABASE_URL` e `DIRECT_URL` apontam
  para `localhost:5433` (por contagem, sem ler os valores). Nunca `prisma format`.

**Testes**
- Ponta a ponta só no servidor local, com dados sintéticos no Postgres local, apagados no fim.
- Arquivos de teste ficam no scratchpad, nunca no repositório.

**Commits e PR**
- Antes de **qualquer** commit:
  `bash <scratchpad>/cinco.sh && npm run check:obras && npm run check:page-guards`.
  - O `cinco.sh` roda typecheck, lint, build, `check:isolation` e `check:node`.
  - O `check:obras` e o `check:page-guards` rodam no CI.
- Commits `[Obras] - Verbo + tarefa`, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- PR em **rascunho**. O merge é do Eduardo.
- Repositório público: nenhum id de empresa, telefone ou segredo no PR.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `prisma/schema.prisma` | `activityId` e o índice em `PurchaseOrder` e em `FinanceEntry`. |
| `prisma/migrations/<carimbo>_obras_cost_activity/migration.sql` | As colunas, os índices e o preenchimento. |
| `src/lib/supplies/purchase-status.ts` | `PURCHASE_CANCELABLE_STATUSES` vira lista própria, sem `PARTIAL`. |
| `src/lib/supplies/close-partial.ts` (novo, puro) | `closePartialPlan` e os tipos `CloseLine`, `ClosePlan`. |
| `src/lib/obras/cost-activity.ts` (novo, puro) | `activityStep` e o tipo `ActivityStep`. |
| `src/lib/queries/obra-activities.ts` | `isDatedActivity`, `resolveCostActivity`, `costActivityOptions` e o tipo `ActivityOption`. |
| `src/lib/queries/purchase-requests.ts` | `requestActivityOptions` passa a usar `costActivityOptions`. |
| `src/app/actions/purchase-requests.ts` | `isDatedActivity` no lugar de `isRequestActivity`; o "Gerar compra" herda a atividade. |
| `src/app/actions/purchases.ts` | A atividade na criação, na edição e no lançar; o aviso do cancelar; `closePartialPurchase`. |
| `src/app/actions/finance.ts` | A atividade na criação e na edição; apagar a despesa limpa a compra. |
| `src/app/actions/obra-activities.ts` | `has_costs` ao apagar, ao virar grupo e na importação. |
| `src/app/actions/obra-activity-options.ts` (novo) | `obraActivityOptions(obraId)`, para os formulários. |
| `src/lib/validations/purchase.ts`, `src/lib/validations/finance.ts` | `activityId` nos dois schemas. |
| `src/lib/queries/purchases.ts`, `src/lib/queries/finance.ts` | `activityId` no detalhe da compra e no lançamento. |
| `src/components/obras/activity-field.tsx` (novo, cliente) | `useObraActivities` e `ActivityField`. |
| `src/components/supplies/purchase-form.tsx` | O campo Atividade depois de Obra. |
| `src/components/supplies/purchase-detail.tsx` | A atividade, "Encerrar com o recebido", os avisos e o confirm do cancelar. |
| `src/components/finance/entry-form.tsx` | Obra controlada e o campo Atividade. |
| Páginas: compra (detalhe e edição), lançamento (novo e edição) | As opções e o rótulo da atividade, só com a tela `obras`. |
| `src/messages/pt.json`, `src/messages/en.json` | 15 chaves novas (4320 → 4335) e um texto mudado. |
| `scripts/check-obras.ts` | 4 casos novos (91 → 95). |
| Guias 03, 04 e 06, `README.md`, `src/config/modules.ts`, `CLAUDE.md` | Documentação (Task 5). |

---

### Task 1: As colunas, o preenchimento e as regras puras

**Arquivos:**
- Alterar: `prisma/schema.prisma` (models `FinanceEntry`, linha 1515, e `PurchaseOrder`, linha 2679)
- Criar: `prisma/migrations/<carimbo>_obras_cost_activity/migration.sql` (gerada, e o preenchimento à mão)
- Alterar: `src/lib/supplies/purchase-status.ts` (`PURCHASE_CANCELABLE_STATUSES`, linha 34)
- Criar: `src/lib/supplies/close-partial.ts`
- Criar: `src/lib/obras/cost-activity.ts`
- Alterar: `scripts/check-obras.ts` (cabeçalho, imports e 4 casos antes do `checkAsync`, linha 1473)

**Interfaces:**
- Produz, em `close-partial.ts`:
  - `type CloseLine = { id: string; quantity: number; receivedQty: number; unitPrice: number; total: number }`;
  - `type ClosePlan = { drop: string[]; shrink: { id: string; quantity: number; total: number }[]; total: number }`;
  - `closePartialPlan(lines: CloseLine[]): ClosePlan | null`.
- Produz, em `cost-activity.ts`:
  - `type ActivityStep = "none" | "keep" | "clear" | "refuse" | "check"`;
  - `activityStep(next: { obraId: string | null; activityId: string | null }, current: { obraId: string | null; activityId: string | null } | null): ActivityStep`.
- Produz: `PURCHASE_CANCELABLE_STATUSES` = `DRAFT`, `PENDING_MANAGER`, `PENDING_DIRECTOR`, `APPROVED`, `ORDERED`.
- Produz: as colunas `activityId` (`String?`) em `PurchaseOrder` e `FinanceEntry` no Prisma Client.

- [ ] **Passo 1: os casos do `check:obras` (vão falhar)**

No cabeçalho de `scripts/check-obras.ts`, depois da frase do histórico de preços (ou, se não houver, depois da da
solicitação), acrescentar: "Of the obra's cost (etapa 4): the purchases that may be canceled (the open ones minus
PARTIAL), closing a partial purchase with what arrived (the lines that leave, the ones that shrink, the totals in
cents) and what a save does with the activity of a purchase or an entry."

Nos imports:

```ts
import { closePartialPlan } from "../src/lib/supplies/close-partial";
import { activityStep } from "../src/lib/obras/cost-activity";
```

Antes de `async function checkAsync(` (depois do caso "price summary: …"):

```ts
// Written here, never imported from the code under test (the mutations change it).
const CANCELABLE = ["DRAFT", "PENDING_MANAGER", "PENDING_DIRECTOR", "APPROVED", "ORDERED"];

check("purchase cancel: the open purchases that received nothing; PARTIAL is open but closes with what arrived instead", () => {
  assert.deepEqual(sorted([...PURCHASE_CANCELABLE_STATUSES]), sorted(CANCELABLE));
  assert.ok(PURCHASE_OPEN_STATUSES.includes("PARTIAL"));
  assert.ok(!PURCHASE_CANCELABLE_STATUSES.includes("PARTIAL"));
});

check("close with what arrived: a line with nothing received leaves (never kept at 0); one received in part keeps the quantity received; one received in full stays; the total is the sum; nothing received at all is not closable", () => {
  const plan = closePartialPlan([
    { id: "a", quantity: 10, receivedQty: 4, unitPrice: 2.5, total: 25 },
    { id: "b", quantity: 5, receivedQty: 0, unitPrice: 3, total: 15 },
    { id: "c", quantity: 2, receivedQty: 2, unitPrice: 1.99, total: 3.98 },
  ]);
  assert.deepEqual(plan, { drop: ["b"], shrink: [{ id: "a", quantity: 4, total: 10 }], total: 13.98 });
  assert.equal(closePartialPlan([{ id: "b", quantity: 5, receivedQty: 0, unitPrice: 3, total: 15 }]), null);
  assert.equal(closePartialPlan([]), null);
});

check("close with what arrived: received × price rounded half up to cents, in integers; a full line keeps its stored total; the sum in cents", () => {
  const one = (receivedQty: number, unitPrice: number) =>
    closePartialPlan([{ id: "x", quantity: 1000, receivedQty, unitPrice, total: 0 }])!.shrink[0].total;
  assert.equal(one(0.333, 10.01), 3.33); // 3.33333
  assert.equal(one(0.005, 1), 0.01); // half up
  assert.equal(one(1.5, 0.03), 0.05); // 0.045
  assert.equal(one(1.005, 1), 1.01); // 1.005 * 100 in floats is 100.4999…: integers avoid it
  assert.equal(one(4.35, 0.5), 2.18); // 4.35 * 0.5 * 100 in floats is 217.4999…
  assert.equal(one(3, 0), 0); // a line at 0 stays at 0
  const sum = closePartialPlan([
    { id: "p", quantity: 3, receivedQty: 3, unitPrice: 0.1, total: 0.3 },
    { id: "q", quantity: 3, receivedQty: 3, unitPrice: 0.2, total: 0.6 },
    { id: "r", quantity: 3, receivedQty: 0, unitPrice: 9, total: 27 },
  ]);
  assert.deepEqual(sum, { drop: ["r"], shrink: [], total: 0.9 }); // 0.3 + 0.6 in floats is 0.8999…
});

check("cost activity: none without one; a new one is checked with an obra and refused without; the stored one stays with its obra and is cleared when the obra changes or goes", () => {
  const cur = { obraId: "o1", activityId: "a1" };
  assert.equal(activityStep({ obraId: "o1", activityId: null }, cur), "none");
  assert.equal(activityStep({ obraId: null, activityId: null }, null), "none");
  assert.equal(activityStep({ obraId: "o1", activityId: "a2" }, null), "check");
  assert.equal(activityStep({ obraId: null, activityId: "a2" }, null), "refuse");
  assert.equal(activityStep({ obraId: "o1", activityId: "a1" }, cur), "keep");
  assert.equal(activityStep({ obraId: "o2", activityId: "a1" }, cur), "clear");
  assert.equal(activityStep({ obraId: null, activityId: "a1" }, cur), "clear");
  assert.equal(activityStep({ obraId: "o1", activityId: "a2" }, cur), "check");
  assert.equal(activityStep({ obraId: "o2", activityId: "a2" }, cur), "check");
  assert.equal(activityStep({ obraId: null, activityId: "a2" }, cur), "refuse");
  // Nothing stored yet (a new purchase or entry): the same id is a new activity, checked.
  assert.equal(activityStep({ obraId: "o1", activityId: "a1" }, null), "check");
});
```

Run: `npm run check:obras`
Esperado: FALHA no import (`close-partial` e `cost-activity` não existem).

- [ ] **Passo 2: `PURCHASE_CANCELABLE_STATUSES`**

Em `src/lib/supplies/purchase-status.ts`, trocar a constante e o comentário dela:

```ts
/**
 * Canceling (etapa 4 §5): an open purchase that received nothing, a pending one too. PARTIAL is out: part of it
 * arrived, so it is closed with what arrived ("Encerrar com o recebido") instead of being canceled. Its own list on
 * purpose, apart from the open ones.
 */
export const PURCHASE_CANCELABLE_STATUSES: PurchaseStatusKey[] = [
  "DRAFT",
  "PENDING_MANAGER",
  "PENDING_DIRECTOR",
  "APPROVED",
  "ORDERED",
];
```

- [ ] **Passo 3: `src/lib/supplies/close-partial.ts`**

```ts
/**
 * "Encerrar com o recebido" (Obras, etapa 4 §5), pure: what happens to each line of a PARTIAL purchase. Without
 * "server-only": the action and check:obras import it.
 * - nothing received: the line leaves the purchase (deleted, never kept at quantity 0: a RECEIVED line priced above 0
 *   at quantity 0 would enter the price history as a price paid);
 * - received in part: it keeps the quantity received, and its total is received × price, half up, in cents;
 * - received in full: it stays as it is (its stored total, never recomputed).
 * The purchase's total is the sum, in cents. Null when no line received anything: not a partial purchase.
 */
export type CloseLine = { id: string; quantity: number; receivedQty: number; unitPrice: number; total: number };
export type ClosePlan = { drop: string[]; shrink: { id: string; quantity: number; total: number }[]; total: number };

/** Quantities have 3 decimals: below half a thousandth is nothing. */
const EPS = 0.0005;

/** receivedQty (3 decimals) × unitPrice (2 decimals) in cents, half up, in integers (1.005 × 1 → 101, never 100). */
function lineCents(qty: number, price: number): number {
  return Math.round((Math.round(qty * 1000) * Math.round(price * 100)) / 1000);
}

export function closePartialPlan(lines: CloseLine[]): ClosePlan | null {
  const drop: string[] = [];
  const shrink: ClosePlan["shrink"] = [];
  let cents = 0;
  for (const l of lines) {
    if (l.receivedQty <= EPS) {
      drop.push(l.id);
      continue;
    }
    if (l.receivedQty >= l.quantity - EPS) {
      cents += Math.round(l.total * 100);
      continue;
    }
    const total = lineCents(l.receivedQty, l.unitPrice);
    shrink.push({ id: l.id, quantity: l.receivedQty, total: total / 100 });
    cents += total;
  }
  if (drop.length === lines.length) return null;
  return { drop, shrink, total: cents / 100 };
}
```

- [ ] **Passo 4: `src/lib/obras/cost-activity.ts`**

```ts
/**
 * What saving a purchase or a finance entry does with its obra activity (Obras, etapa 4 §1), pure. Without
 * "server-only": the actions and check:obras import it. `next` is what will be stored (the obra already resolved
 * against the company; the activity as sent, or the stored one when the field is absent); `current` is the stored
 * row on an edit, null on a creation.
 * - "none": no activity (stored null);
 * - "keep": the stored activity with the stored obra: kept without a check (it was checked when saved; one that lost
 *   its dates since then stays);
 * - "clear": the stored activity, but the obra changed or went away: the old obra's activity does not follow;
 * - "refuse": a new activity without an obra (`activity`);
 * - "check": a new activity: checked under the obra's lock in the saving transaction (resolveCostActivity).
 */
export type ActivityStep = "none" | "keep" | "clear" | "refuse" | "check";

type Link = { obraId: string | null; activityId: string | null };

export function activityStep(next: Link, current: Link | null): ActivityStep {
  if (!next.activityId) return "none";
  if (current && next.activityId === current.activityId) {
    return next.obraId && next.obraId === current.obraId ? "keep" : "clear";
  }
  return next.obraId ? "check" : "refuse";
}
```

- [ ] **Passo 5: rodar o `check:obras`**

Run: `npm run check:obras`
Esperado: os 95 casos passam (os 91 de antes e os 4 novos). O caso "purchase statuses: … open and cancelable
include both pending" continua passando sem mudança.

- [ ] **Passo 6: conferir o banco local**

```bash
grep -c "^DATABASE_URL=.*localhost:5433" .env   # esperado: 1
grep -c "^DIRECT_URL=.*localhost:5433" .env     # esperado: 1
printenv DATABASE_URL DIRECT_URL | wc -l        # esperado: 0 (uma variável do shell venceria o .env no Prisma CLI)
```

- [ ] **Passo 7: o schema e a migration local**

Em `prisma/schema.prisma`, no model `FinanceEntry`, depois de `obraId String?` (e o comentário dele):

```prisma
  /// The obra's activity this row belongs to (etapa 4 §1): an activity with dates of the obra, checked under the
  /// obra's lock when saved. Only the id, no FK between modules (like obraId); the schedule keeps it (has_costs).
  activityId         String?
```

e, depois de `@@index([organizationId, obraId])`:

```prisma
  @@index([organizationId, activityId])
```

No model `PurchaseOrder`, depois de `obraId String?`:

```prisma
  /// The obra's activity this purchase belongs to (etapa 4 §1): an activity with dates of the obra, checked under the
  /// obra's lock when saved, or the request's when generated from one. Only the id, no FK (like obraId).
  activityId     String?
```

e, depois de `@@index([organizationId, obraId])`:

```prisma
  @@index([organizationId, activityId])
```

Gerar (sem `migrate dev`; `S` é o scratchpad):

```bash
D=prisma/migrations/$(date -u +%Y%m%d%H%M%S)_obras_cost_activity
mkdir -p "$D"
npx --no-install prisma migrate diff --from-schema-datasource prisma/schema.prisma \
  --to-schema-datamodel prisma/schema.prisma --script > "$D/migration.sql"
cat "$D/migration.sql"
```

Esperado no `migration.sql`, e só isto (a ordem pode variar):

```sql
-- AlterTable
ALTER TABLE "finance_entries" ADD COLUMN     "activityId" TEXT;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "activityId" TEXT;

-- CreateIndex
CREATE INDEX "finance_entries_organizationId_activityId_idx" ON "finance_entries"("organizationId", "activityId");

-- CreateIndex
CREATE INDEX "purchase_orders_organizationId_activityId_idx" ON "purchase_orders"("organizationId", "activityId");
```

Acrescentar no fim do `migration.sql`, à mão (o e2e lê tudo depois da linha `-- Backfill` e roda os dois comandos):

```sql
-- Backfill (etapa 4 §6): a purchase generated from a request with an activity gets that activity (one request per
-- purchase: "Gerar compra" always creates a new one; lines from requests of two activities, which never happens, stay
-- without), while the purchase is still of the request's obra; then the expense posted from it, while the expense is
-- still of the purchase's obra. A canceled purchase lost its request links when canceled and stays without.
WITH src AS (
  SELECT poi."purchaseOrderId" AS id, poi."organizationId" AS org,
         min(pr."activityId") AS act, count(DISTINCT pr."activityId") AS n, min(pr."obraId") AS obra
  FROM "purchase_order_items" poi
  JOIN "purchase_request_items" pri ON pri."id" = poi."requestItemId" AND pri."organizationId" = poi."organizationId"
  JOIN "purchase_requests" pr ON pr."id" = pri."requestId" AND pr."organizationId" = pri."organizationId"
  WHERE pr."activityId" IS NOT NULL
  GROUP BY poi."purchaseOrderId", poi."organizationId"
)
UPDATE "purchase_orders" po
SET "activityId" = src.act
FROM src
WHERE po."id" = src.id AND po."organizationId" = src.org AND src.n = 1 AND po."obraId" = src.obra
  AND po."activityId" IS NULL;

UPDATE "finance_entries" fe
SET "activityId" = po."activityId"
FROM "purchase_orders" po
WHERE fe."purchaseOrderId" = po."id" AND fe."organizationId" = po."organizationId"
  AND po."activityId" IS NOT NULL AND fe."activityId" IS NULL AND fe."obraId" = po."obraId";
```

Aplicar no banco local:

```bash
{ echo "BEGIN;"; cat "$D/migration.sql"; echo "COMMIT;"; } > "$S/mig-6a.sql"
npx --no-install prisma db execute --file "$S/mig-6a.sql" --schema prisma/schema.prisma
npx --no-install prisma migrate resolve --applied "$(basename "$D")"
npx --no-install prisma generate
U=$(docker exec metodoai-db printenv POSTGRES_USER); B=$(docker exec metodoai-db printenv POSTGRES_DB)
docker exec -i metodoai-db psql -U "$U" -d "$B" -tAc \
  "SELECT indexname FROM pg_indexes WHERE indexname IN ('finance_entries_organizationId_activityId_idx',
   'purchase_orders_organizationId_activityId_idx') ORDER BY 1"
```

Esperado: as duas linhas, `finance_entries_organizationId_activityId_idx` e
`purchase_orders_organizationId_activityId_idx`.

- [ ] **Passo 8: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde (nada lê as colunas ainda; a lista do cancelar só é lida pelo cancelar e pelo detalhe).

```bash
git add prisma/schema.prisma prisma/migrations/*_obras_cost_activity src/lib/supplies/purchase-status.ts \
  src/lib/supplies/close-partial.ts src/lib/obras/cost-activity.ts scripts/check-obras.ts
git commit -F $S/commit-6a-regras.txt
```

Mensagem: `[Obras] - Cria a atividade na compra e no lançamento e as regras do encerrar`, com o corpo listando as
colunas, os índices, o preenchimento, a lista do cancelar, as duas regras puras e os 4 casos do `check:obras`.

---

### Task 2: A atividade no servidor e o cronograma que a segura

**Arquivos:**
- Alterar: `src/lib/queries/obra-activities.ts` (imports; funções novas depois de `lockObraSchedule`, linha ~74)
- Alterar: `src/lib/queries/purchase-requests.ts` (`requestActivityOptions`, linha 361; imports)
- Alterar: `src/app/actions/purchase-requests.ts` (imports; `readUnderLock`, linha 69; `isRequestActivity`, linha
  96; as duas chamadas, linhas 178 e 264; `generatePurchaseOrder`, linha 408)
- Alterar: `src/lib/validations/purchase.ts`, `src/lib/validations/finance.ts`
- Alterar: `src/app/actions/purchases.ts` (tipos, `sentObra`, `createPurchaseOrder`, `updatePurchaseOrder`,
  `postPurchaseToFinance`)
- Alterar: `src/app/actions/finance.ts` (tipo, `parse`, `createEntry`, `updateEntry`, `deleteEntry`)
- Alterar: `src/app/actions/obra-activities.ts` (`ActivityError`, `Tx`, `hasCosts`, as 4 checagens)
- Criar: `src/app/actions/obra-activity-options.ts`
- Alterar: `src/lib/queries/purchases.ts` (`PurchaseOrderDetail` e `getPurchaseOrder`),
  `src/lib/queries/finance.ts` (`getFinanceEntry`)
- Alterar: `src/messages/pt.json`, `src/messages/en.json` (2 chaves)

**Interfaces:**
- Consome: `activityStep` e `ActivityStep` (Task 1).
- Produz, em `src/lib/queries/obra-activities.ts`:
  - `isDatedActivity(tx: Pick<TenantDb, "obraActivity">, organizationId: string, obraId: string, activityId: string): Promise<boolean>`;
  - `resolveCostActivity(tx, organizationId: string, step: ActivityStep, obraId: string | null, activityId: string | null): Promise<string | null | false>` (false = recusada);
  - `type ActivityOption = { id: string; label: string }`;
  - `costActivityOptions(organizationId: string, obraId: string, currentId?: string | null, missingLabel?: string): Promise<ActivityOption[]>`.
- Produz: `obraActivityOptions(obraId: unknown): Promise<ActivityOptionsResult>`, com
  `ActivityOptionsResult = { ok: true; options: ActivityOption[] } | { ok: false; error: "unauthorized" | "invalid" | "unknown" }`.
- Produz: `PurchaseError` e `FinanceResult` com o código `activity`; `ActivityError` com `has_costs`;
  `PurchaseOrderDetail.activityId: string | null`; `getFinanceEntry(...).activityId`.

- [ ] **Passo 1: as funções da atividade em `src/lib/queries/obra-activities.ts`**

Nos imports: `import { withCurrentOption } from "@/lib/forms/with-current-option";` e
`import type { ActivityStep } from "@/lib/obras/cost-activity";`. O `ScheduleRow` já vem de `@/lib/obras/schedule`.

Depois de `lockObraSchedule`:

```ts
/**
 * An activity WITH dates (a schedule item without children) of this obra: the rule of the purchase request (etapa 3
 * §1) and of the purchase and the finance entry (etapa 4 §1). Read after the obra's lock the caller took in this
 * transaction, so the activity cannot become a group or go away before the save.
 */
export async function isDatedActivity(
  tx: Pick<TenantDb, "obraActivity">,
  organizationId: string,
  obraId: string,
  activityId: string,
): Promise<boolean> {
  const rows = buildSchedule(await readActivityRecords(tx, organizationId, obraId), brasiliaDay());
  return rows.some((r) => r.id === activityId && r.kind === "activity");
}

/**
 * The activity a purchase or a finance entry stores (etapa 4 §1), inside the transaction that saves it, from the
 * `activityStep` decided before. "check" takes the obra's lock FIRST (before the code's or the row's: the order obra →
 * request → code of guide 03) and reads the schedule after it; has_costs holds the activity once saved. `obraId` is
 * the one read from the database (ownRef/editedValue), never the client's string. false = refused (`activity`).
 */
export async function resolveCostActivity(
  tx: Parameters<typeof lockObraSchedule>[0] & Pick<TenantDb, "obraActivity">,
  organizationId: string,
  step: ActivityStep,
  obraId: string | null,
  activityId: string | null,
): Promise<string | null | false> {
  if (step === "none" || step === "clear") return null;
  if (step === "keep") return activityId;
  if (step === "refuse" || !obraId || !activityId) return false;
  await lockObraSchedule(tx, organizationId, obraId);
  return (await isDatedActivity(tx, organizationId, obraId, activityId)) ? activityId : false;
}

export type ActivityOption = { id: string; label: string };

/**
 * The "Atividade" options of a request (etapa 3), a purchase and a finance entry (etapa 4 §1): the activities with
 * dates of this obra, in schedule order, as "1.2 Alvenaria". Another company's obra gives []. `currentId` (the stored
 * one, on an edit) is always listed: one that lost its dates keeps its label, one gone from the schedule shows
 * `missingLabel` (a select without its value would clear it on save).
 */
export async function costActivityOptions(
  organizationId: string,
  obraId: string,
  currentId: string | null = null,
  missingLabel = "",
): Promise<ActivityOption[]> {
  const records = await readActivityRecords(tenantDb(organizationId), organizationId, obraId);
  const rows = buildSchedule(records, brasiliaDay());
  const label = (r: ScheduleRow) => `${r.code} ${r.name}`;
  const options = rows.filter((r) => r.kind === "activity").map((r) => ({ id: r.id, label: label(r) }));
  if (!currentId) return options;
  const current = rows.find((r) => r.id === currentId);
  return withCurrentOption(options, { id: currentId, label: current ? label(current) : missingLabel });
}
```

- [ ] **Passo 2: a solicitação usa as funções novas e o "Gerar compra" herda a atividade**

Em `src/lib/queries/purchase-requests.ts`, o corpo de `requestActivityOptions` vira
`return costActivityOptions(organizationId, obraId);` (import de `costActivityOptions` de
`@/lib/queries/obra-activities`; o tipo de retorno continua `{ id: string; label: string }[]`). O `buildSchedule`,
o `readActivityRecords` e o `brasiliaDay` continuam importados (a linha 314 usa os três).

Em `src/app/actions/purchase-requests.ts`:
- apagar `isRequestActivity` (linhas 96 a 100) e trocar as duas chamadas (linhas 178 e 264) por
  `isDatedActivity(tx, org, obra.id, d.activityId)` e `isDatedActivity(tx, org, found.obraId, d.activityId)`;
- imports: `import { isDatedActivity, lockObraSchedule } from "@/lib/queries/obra-activities";`; tirar o
  `buildSchedule` (só a função apagada usava). O `brasiliaDay` continua (linhas 165 e 255).
- no `select` de `readUnderLock`, depois de `obraId: true`: `activityId: true,`;
- no `tx.purchaseOrder.create` do `generatePurchaseOrder`, depois de `obraId: cur.obraId,`:

```ts
              // Etapa 4 §1: the request's activity, without the obra's lock: the request holds it (has_requests: it
              // never becomes a group nor goes away), and this runs under the request's lock.
              activityId: cur.activityId,
```

e, no comentário da função, depois de "of the request's obra (copied here, never from the client)": ", with its
activity (etapa 4)".

- [ ] **Passo 3: os schemas**

`src/lib/validations/purchase.ts`, em `purchaseOrderSchema`, depois de `obraId: optStr(40),`:

```ts
  /** Etapa 4 §1: the obra's activity ("" = none). Sent only with the obra (the Obras screen). */
  activityId: optStr(40),
```

`src/lib/validations/finance.ts`, em `entrySchema`, depois de `obraId: optionalId,`: `activityId: optionalId,`.

- [ ] **Passo 4: a compra (`src/app/actions/purchases.ts`)**

Imports:

```ts
import { resolveCostActivity } from "@/lib/queries/obra-activities";
import { activityStep } from "@/lib/obras/cost-activity";
```

Tipos (linhas 26 e 27):

```ts
type PurchaseError =
  | "unauthorized"
  | "invalid"
  | "unknown"
  | "state"
  | "nothing"
  | "conflict"
  | "forbidden"
  | "activity";
/** What the person must know after a move that worked (etapa 4 §5): the expense in Finance was left as it is. */
export type PurchaseWarning = "entry_kept" | "entry_not_adjusted";
export type PurchaseResult = { ok: true; id: string; warning?: PurchaseWarning } | { ok: false; error: PurchaseError };
```

`sentObra` (linhas 75 a 81) vira:

```ts
/**
 * Whether the purchase form sent a field. The form sends `obraId` and `activityId` (always strings) only when it
 * shows them (the Obras screen); a screen without them does not send the keys, and editing then keeps the stored
 * values (src/lib/queries/org-refs.ts).
 */
function sent(input: unknown, key: "obraId" | "activityId"): boolean {
  return typeof input === "object" && input !== null && Object.hasOwn(input, key);
}
```

`createPurchaseOrder`: a linha 102-103 e o laço viram:

```ts
    // The obra and its activity only with the Obras screen: without it, ids sent by hand count as absent.
    const canObras = canUseScreen(ctx, "obras");
    const obraId = canObras ? await ownRef(ctx.organizationId, "obra", d.obraId) : null;
    const wanted = canObras ? s(d.activityId) : null;
    const step = activityStep({ obraId, activityId: wanted }, null);
    if (step === "refuse") return fail("activity");

    // Etapa 3 (5b): the code is the highest of the Brasília year + 1, read under the company's code lock
    // (nextPurchaseCode, in this transaction), so two creations at once never pick the same number. The @@unique and
    // this loop stay as the second net; the retry is outside the transaction (a P2002 aborts it).
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const po = await db.$transaction(async (tx) => {
          // Etapa 4 §1: a new activity is checked under the obra's lock, taken BEFORE the code's (nextPurchaseCode).
          const activityId = await resolveCostActivity(tx, ctx.organizationId, step, obraId, wanted);
          if (activityId === false) return null;
          return tx.purchaseOrder.create({
            data: {
              organizationId: ctx.organizationId,
              code: await nextPurchaseCode(tx, ctx.organizationId),
              supplierId,
              warehouseId,
              status: "DRAFT",
              expectedAt: d.expectedAt ?? null,
              notes: s(d.notes),
              obraId,
              activityId,
              total: orderTotal(rows),
              createdById: ctx.userId,
              // lineRows already carries the organizationId (a nested create gets no injection).
              items: { create: rows },
            },
            select: { id: true },
          });
        });
        if (!po) return fail("activity");
        revalidatePath("/app/supplies/purchases");
        return { ok: true, id: po.id };
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
      }
    }
```

`updatePurchaseOrder`:
- o `findFirst` (linha 158) passa a selecionar `activityId: true`;
- as linhas 162 a 172 viram:

```ts
    // Absent (or no Obras screen) keeps the obra; "" clears it; another id is checked against the company.
    const canObras = canUseScreen(ctx, "obras");
    const obraId = await editedValue(org, "obra", canObras && sent(input, "obraId"), d.obraId, po.obraId);
    // Etapa 4 §1: absent (or no Obras screen) keeps the activity; "" clears it.
    const wanted = canObras && sent(input, "activityId") ? s(d.activityId) : po.activityId;
    // Etapa 3 (5b) and etapa 4 §1: a purchase with lines from a request keeps the request's obra and activity (the
    // obra's Compras tab and the cost read them). Read before the transaction: outside "Gerar compra", which creates a
    // new purchase, the links only ever go away, so a purchase without them now never gains one meanwhile.
    if (obraId !== po.obraId || wanted !== po.activityId) {
      const linked = await db.purchaseOrderItem.count({
        where: { purchaseOrderId: id, organizationId: org, requestItemId: { not: null } },
      });
      if (linked > 0) return fail("invalid");
    }
    const step = activityStep({ obraId, activityId: wanted }, po);
    if (step === "refuse") return fail("activity");
```

- a transação (linhas 181 a 209) passa a devolver o motivo:

```ts
    const done = await db.$transaction(async (tx): Promise<"ok" | "conflict" | "activity"> => {
      // Etapa 4 §1: the obra's lock (only for a new activity) before the purchase's row (the update below).
      const activityId = await resolveCostActivity(tx, org, step, obraId, wanted);
      if (activityId === false) return "activity";
      const head = await tx.purchaseOrder.updateMany({
        where: { id, organizationId: org, status: "DRAFT", version },
        data: {
          supplierId,
          warehouseId,
          expectedAt: d.expectedAt ?? null,
          notes: s(d.notes),
          obraId,
          activityId,
          total: orderTotal(rows),
          version: { increment: 1 },
        },
      });
      if (head.count === 0) return "conflict";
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
      return "ok";
    });
    if (done !== "ok") return fail(done);
```

`postPurchaseToFinance`: no `select` (linha 533), depois de `obraId: true,`: `activityId: true,`; no
`tx.financeEntry.create`, depois de `obraId: po.obraId,`:

```ts
          // And its activity (etapa 4 §1): checked when the purchase was saved, or the request's.
          activityId: po.activityId,
```

- [ ] **Passo 5: o lançamento (`src/app/actions/finance.ts`)**

Imports: `import { resolveCostActivity } from "@/lib/queries/obra-activities";` e
`import { activityStep } from "@/lib/obras/cost-activity";`.

`FinanceResult`: o erro passa a ser `"unauthorized" | "forbidden" | "invalid" | "unknown" | "activity"`.

`parse`: depois de `obraId: …`, `activityId: formData.get("activityId") ?? undefined,`.

`createEntry`, do `const n = …` ao fim do `try`:

```ts
  const n = parsed.data.installments ?? 1;
  const org = ctx.organizationId;

  try {
    const canObras = canUseScreen(ctx, "obras");
    const base = { ...entryData(parsed.data), ...(await newEntryLinks(org, parsed.data, canObras)) };
    // Etapa 4 §1: the activity only with the Obras screen, and only of the entry's obra.
    const wanted = canObras ? parsed.data.activityId || null : null;
    const step = activityStep({ obraId: base.obraId, activityId: wanted }, null);

    const created = await tenantDb(org).$transaction(async (tx) => {
      // A new activity is checked under the obra's lock, in the transaction that saves.
      const activityId = await resolveCostActivity(tx, org, step, base.obraId, wanted);
      if (activityId === false) return null;
      // Installments: split the total into N monthly pending entries, each with the obra and the activity.
      if (n > 1) {
        const cents = Math.round(parsed.data.amount * 100);
        const per = Math.floor(cents / n);
        const remainder = cents - per * n;
        const groupId = crypto.randomUUID();
        const due = new Date(parsed.data.dueDate);
        const rows = Array.from({ length: n }, (_, i) => ({
          organizationId: org,
          createdById: ctx.userId,
          type: base.type,
          description: `${base.description} (${i + 1}/${n})`,
          amount: (per + (i === n - 1 ? remainder : 0)) / 100,
          status: "PENDING" as const,
          dueDate: new Date(due.getFullYear(), due.getMonth() + i, due.getDate()),
          settledAt: null,
          method: base.method,
          categoryId: base.categoryId,
          contactId: base.contactId,
          companyId: base.companyId,
          opportunityId: base.opportunityId,
          obraId: base.obraId,
          activityId,
          notes: base.notes,
          installmentGroupId: groupId,
          installmentNo: i + 1,
          installmentTotal: n,
        }));
        await tx.financeEntry.createMany({ data: rows });
        return { id: undefined };
      }
      const e = await tx.financeEntry.create({
        data: { organizationId: org, createdById: ctx.userId, ...base, activityId },
        select: { id: true },
      });
      return { id: e.id };
    });
    if (!created) return { ok: false, error: "activity" };

    await audit(ctx, {
      action: "finance.entry.created",
      entity: "FinanceEntry",
      ...(created.id ? { entityId: created.id } : {}),
      meta:
        n > 1
          ? { type: parsed.data.type, amount: parsed.data.amount, installments: n }
          : { type: parsed.data.type, amount: parsed.data.amount, status: parsed.data.status },
    });
    revalidatePath("/app/finance");
    return created.id ? { ok: true, id: created.id } : { ok: true };
  } catch (error) {
    console.error("Failed to create entry", error);
    return { ok: false, error: "unknown" };
  }
```

`updateEntry`, do `const db = …` ao `return { ok: true, id };`:

```ts
    const org = ctx.organizationId;
    const db = tenantDb(org);
    const current = await db.financeEntry.findFirst({
      where: { id },
      select: {
        categoryId: true,
        contactId: true,
        companyId: true,
        opportunityId: true,
        obraId: true,
        activityId: true,
      },
    });
    if (!current) return { ok: false, error: "invalid" };
    // A link the form does not carry stays (the screen did not show it); see src/lib/queries/org-refs.ts.
    const canObras = canUseScreen(ctx, "obras");
    const links = await editedEntryLinks(org, formData, current, canObras);
    // Etapa 4 §1: absent (or no Obras screen) keeps the activity; "" clears it; a new obra clears the old one's.
    const wanted = canObras && formData.has("activityId") ? parsed.data.activityId || null : current.activityId;
    const step = activityStep({ obraId: links.obraId, activityId: wanted }, current);
    const saved = await db.$transaction(async (tx) => {
      const activityId = await resolveCostActivity(tx, org, step, links.obraId, wanted);
      if (activityId === false) return false;
      await tx.financeEntry.updateMany({
        where: { id, organizationId: org },
        data: { ...entryData(parsed.data), ...links, activityId },
      });
      return true;
    });
    if (!saved) return { ok: false, error: "activity" };
    await audit(ctx, { action: "finance.entry.updated", entity: "FinanceEntry", entityId: id });
    revalidatePath("/app/finance");
    return { ok: true, id };
```

`deleteEntry`, o `try`:

```ts
  try {
    const org = ctx.organizationId;
    await tenantDb(org).$transaction(async (tx) => {
      // Etapa 4 §1: the purchase posted as this entry goes back to "not posted" (it counts as committed again and may
      // be posted again). The purchase first: the order of every path that touches both (guide 03). Its version
      // moves, as on every change of a purchase.
      await tx.purchaseOrder.updateMany({
        where: { organizationId: org, financeEntryId: id },
        data: { financeEntryId: null, version: { increment: 1 } },
      });
      await tx.financeEntry.deleteMany({ where: { id, organizationId: org } });
    });
    await audit(ctx, { action: "finance.entry.deleted", entity: "FinanceEntry", entityId: id });
    revalidatePath("/app/finance");
    revalidatePath("/app/supplies/purchases");
    return { ok: true };
  } catch (error) {
```

Conferir que só existe este caminho que apaga lançamento e que a folha, o assistente e as automações não gravam
obra nem atividade:

```bash
grep -rn "financeEntry\.\(delete\|deleteMany\)" src --include=*.ts --include=*.tsx   # esperado: só finance.ts
sed -n 262,280p src/app/actions/payroll.ts; sed -n 434,444p src/lib/assistant/writes.ts
sed -n 268,280p src/lib/automation/engine.ts
# esperado: os três `financeEntry.create` sem `obraId` e sem `activityId` no `data` (conferido em 07/12 no plano)
```

- [ ] **Passo 6: o cronograma segura a atividade (`src/app/actions/obra-activities.ts`)**

`ActivityError`: depois de `| "has_requests"`, `| "has_costs"`.

`type Tx = Pick<TenantDb, "obraActivity" | "rdoProgress" | "purchaseRequest" | "purchaseOrder" | "financeEntry">;`

Depois de `hasRequests`:

```ts
/**
 * Some purchase (any status, a canceled one too) or finance entry points at this activity (etapa 4 §1): like one with a
 * request, it is never deleted nor turned into a group, so the cost by activity holds. Checked after has_requests (the
 * first cause wins). One read after the other: one connection in the transaction.
 */
async function hasCosts(tx: Tx, org: string, activityId: string): Promise<boolean> {
  if ((await tx.purchaseOrder.count({ where: { organizationId: org, activityId } })) > 0) return true;
  return (await tx.financeEntry.count({ where: { organizationId: org, activityId } })) > 0;
}
```

Depois de cada `if (await hasRequests(tx, org, X)) return fail("has_requests");` (createActivity, moveActivity e
deleteActivity), a mesma linha com `hasCosts` e `has_costs`, com o mesmo `X`. No `deleteActivity`, o comentário:
`// Etapa 4 §1: nor one a purchase or a finance entry points at (no FK: this check is the guard).`

No `importSchedule`, depois do bloco do `requested`:

```ts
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
```

No comentário do `importSchedule`, depois de "…or with has_requests once a purchase request points at an activity of
it": ", or with has_costs once a purchase or a finance entry does".

- [ ] **Passo 7: a action das opções (`src/app/actions/obra-activity-options.ts`)**

```ts
"use server";

import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { costActivityOptions, type ActivityOption } from "@/lib/queries/obra-activities";

export type ActivityOptionsResult =
  | { ok: true; options: ActivityOption[] }
  | { ok: false; error: "unauthorized" | "invalid" | "unknown" };

/**
 * The "Atividade" list of a purchase or a finance entry when the obra changes (etapa 4 §1): the activities with dates of
 * that obra. Only with the Obras screen (the field's rule). Another company's obra gives [] (tenantDb).
 */
export async function obraActivityOptions(obraId: unknown): Promise<ActivityOptionsResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { ok: false, error: "unauthorized" };
  if (typeof obraId !== "string" || !obraId || obraId.length > 64) return { ok: false, error: "invalid" };
  try {
    return { ok: true, options: await costActivityOptions(ctx.organizationId, obraId) };
  } catch (error) {
    console.error("[obras] activity options failed", error);
    return { ok: false, error: "unknown" };
  }
}
```

- [ ] **Passo 8: as leituras**

`src/lib/queries/purchases.ts`: em `PurchaseOrderDetail`, depois de `obraId`:

```ts
  /** The obra's activity (etapa 4 §1); the pages pass it only with the Obras screen. */
  activityId: string | null;
```

e, no retorno de `getPurchaseOrder`, depois de `obraId: o.obraId,`: `activityId: o.activityId,`.

`src/lib/queries/finance.ts`: no `select` de `getFinanceEntry`, depois de `obraId: true,`: `activityId: true,`.

- [ ] **Passo 9: as duas páginas da compra tiram a atividade sem a tela `obras`**

O detalhe e a edição da compra hoje tiram só a obra de quem não tem a tela `obras`; com o `activityId` no
`PurchaseOrderDetail`, ele iria para a página. Em `src/app/[locale]/app/supplies/purchases/[id]/page.tsx` e em
`src/app/[locale]/app/supplies/purchases/[id]/edit/page.tsx`, o `{ ...order, obraId: null }` vira
`{ ...order, obraId: null, activityId: null }`.

- [ ] **Passo 10: o i18n**

| Chave | pt | en |
|---|---|---|
| `obras.schedule.errors.has_costs` | Há compra ou lançamento ligado: a atividade não pode ser apagada nem virar grupo, e o cronograma não pode ser trocado pela planilha. | A purchase or a finance entry points at it: the activity cannot be deleted or become a group, and the schedule cannot be replaced by a spreadsheet. |
| `finance.error.activity` | Escolha uma atividade com datas da obra (ou nenhuma). | Pick an activity with dates of the obra (or none). |

Pelo `add-i18n-obj.js` do scratchpad (o mesmo do 5c), e a contagem das duas línguas:

```bash
node -e 'const c=o=>Object.values(o).reduce((n,v)=>n+(typeof v==="object"?c(v):1),0);console.log(c(require("./src/messages/pt.json")),c(require("./src/messages/en.json")))'
```

Esperado: `4322 4322`.

- [ ] **Passo 11: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

```bash
git add src/lib/queries/obra-activities.ts src/lib/queries/purchase-requests.ts src/app/actions/purchase-requests.ts \
  src/lib/validations/purchase.ts src/lib/validations/finance.ts src/app/actions/purchases.ts src/app/actions/finance.ts \
  src/app/actions/obra-activities.ts src/app/actions/obra-activity-options.ts src/lib/queries/purchases.ts \
  src/lib/queries/finance.ts "src/app/[locale]/app/supplies/purchases/[id]/page.tsx" \
  "src/app/[locale]/app/supplies/purchases/[id]/edit/page.tsx" src/messages/pt.json src/messages/en.json
git commit -F $S/commit-6a-servidor.txt
```

Mensagem: `[Obras] - Grava e confere a atividade da compra e do lançamento`, com o corpo listando a conferência sob
a trava da obra, a herança do "Gerar compra", a cópia ao lançar, o `has_costs`, o apagar a despesa e a action das
opções.

---

### Task 3: Encerrar com o recebido e o aviso do cancelar

**Arquivos:**
- Alterar: `src/app/actions/purchases.ts` (import; `move`, linhas 290 a 374; `closePartialPurchase` novo, depois de
  `receivePurchaseOrder`)
- Alterar: `src/components/supplies/purchase-detail.tsx`
- Alterar: `src/messages/pt.json`, `src/messages/en.json` (7 chaves)

**Interfaces:**
- Consome: `closePartialPlan` (Task 1), `PurchaseResult`/`PurchaseWarning` (Task 2), `transition()`.
- Produz: `closePartialPurchase(id: string, version: number, reason: unknown): Promise<PurchaseResult>`; o cancelar
  devolve `warning: "entry_kept"` quando a compra estava lançada.

- [ ] **Passo 1: o aviso do cancelar**

Em `move()`, no `select` do `findFirst` (linha 292), depois de `code: true,`: `financeEntryId: true,`. O retorno de
sucesso (linha 374) vira:

```ts
    revalidatePurchase(id);
    // Etapa 4 §5: a posted purchase canceled leaves its expense in Finance, where it still counts: the person is told.
    return m === "cancel" && po.financeEntryId ? { ok: true, id, warning: "entry_kept" } : { ok: true, id };
```

O `PURCHASE_CANCELABLE_STATUSES` (linha 334) já não tem `PARTIAL` (Task 1): o cancelar de uma `PARTIAL` responde
`state`.

- [ ] **Passo 2: `closePartialPurchase`**

Import: `import { closePartialPlan } from "@/lib/supplies/close-partial";`. Depois de `receivePurchaseOrder`:

```ts
/**
 * "Encerrar com o recebido" (etapa 4 §5): a PARTIAL purchase becomes RECEIVED with what arrived, by the supplies
 * screen, with a reason (3 to 1000) and the version the person saw. One transaction:
 * - the total and the lines are read first. Every change to them (receive, close) moves the version before it
 *   commits, so when the transition below takes the version given, they are still the ones of that version;
 * - transition() PARTIAL → RECEIVED, with the reason and, in the snapshot, the lines as they were;
 * - closePartialPlan: the lines with nothing received are deleted (their request lines are free again: the link lives
 *   on the purchase line), the ones received in part keep the quantity received, and the total is the sum;
 * - posted: the entry, read after the transition (the purchase's row is held), is corrected only while it is PENDING
 *   with the amount the purchase posted (the old total). Paid, or changed in Finance, it stays, with a warning: what is
 *   in Finance rules (§2). The purchase's row before the entry's, as posting and deleting the entry (guide 03).
 * Stock does not change: what arrived came in when received. No notice, as canceling.
 */
export async function closePartialPurchase(id: string, version: number, reason: unknown): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  const note = typeof reason === "string" ? reason.trim() : "";
  if (!Number.isInteger(version) || note.length < 3 || note.length > 1000) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);

  try {
    const po = await db.purchaseOrder.findFirst({ where: { id }, select: { status: true, version: true } });
    if (!po) return fail("unknown");
    if (po.status !== "PARTIAL") return fail("state");
    if (po.version !== version) return fail("conflict");

    const out = await db.$transaction(async (tx): Promise<PurchaseResult> => {
      const head = await tx.purchaseOrder.findFirst({ where: { id, organizationId: org }, select: { total: true } });
      if (!head) return fail("conflict");
      const lines = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: id, organizationId: org },
        orderBy: { order: "asc" },
        select: { id: true, quantity: true, receivedQty: true, unitPrice: true, total: true },
      });
      const before = lines.map((l) => ({
        id: l.id,
        quantity: Number(l.quantity),
        receivedQty: Number(l.receivedQty),
        unitPrice: Number(l.unitPrice),
        total: Number(l.total),
      }));
      const plan = closePartialPlan(before);
      if (!plan) return fail("state");
      const moved = await transition(tx, {
        organizationId: org,
        entity: "PurchaseOrder",
        id,
        from: "PARTIAL",
        to: "RECEIVED",
        userId: ctx.userId,
        note,
        version,
        snapshot: {
          lines: before.map((l) => ({ id: l.id, quantity: l.quantity, receivedQty: l.receivedQty, unitPrice: l.unitPrice })),
        },
        data: { total: plan.total, receivedAt: new Date() },
      });
      if (!moved) return fail("conflict");
      if (plan.drop.length > 0) {
        await tx.purchaseOrderItem.deleteMany({
          where: { id: { in: plan.drop }, purchaseOrderId: id, organizationId: org },
        });
      }
      for (const l of plan.shrink) {
        await tx.purchaseOrderItem.updateMany({
          where: { id: l.id, purchaseOrderId: id, organizationId: org },
          data: { quantity: l.quantity, total: l.total },
        });
      }
      const posted = await tx.purchaseOrder.findFirst({
        where: { id, organizationId: org },
        select: { financeEntryId: true },
      });
      if (!posted?.financeEntryId) return { ok: true, id };
      // A new total of 0 (only lines at 0 arrived) never turns the expense into 0: it stays, with the warning.
      const fixed =
        plan.total > 0
          ? await tx.financeEntry.updateMany({
              where: { id: posted.financeEntryId, organizationId: org, status: "PENDING", amount: head.total },
              data: { amount: plan.total },
            })
          : { count: 0 };
      return fixed.count > 0 ? { ok: true, id } : { ok: true, id, warning: "entry_not_adjusted" };
    });
    if (!out.ok) return out;
    revalidatePurchase(id);
    revalidatePath("/app/finance/entries");
    return out;
  } catch (e) {
    console.error("closePartialPurchase failed", e);
    return fail("unknown");
  }
}
```

- [ ] **Passo 3: o detalhe da compra (`src/components/supplies/purchase-detail.tsx`)**

- import: `closePartialPurchase` e `type PurchaseResult` de `@/app/actions/purchases`; o ícone `ClipboardCheck` do
  `lucide-react`;
- estado: `const [notice, setNotice] = useState<string | null>(null);`
- `const canClose = st === "PARTIAL";` depois de `canCancel`;
- o `run` passa a mostrar o aviso:

```ts
  /** Every action sends the version this page showed (etapa 3 §3); a warning stays on the page (etapa 4 §5). */
  function run(call: () => Promise<PurchaseResult>, done: "statusChanged" | "posted" = "statusChanged") {
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await call();
      if (res.ok) {
        notify(done);
        if (res.warning) setNotice(t(`warn.${res.warning}`));
        router.refresh();
      } else setError(errorText(res.error));
    });
  }
```

- o confirm do cancelar avisa quando a compra está lançada:

```ts
  async function onCancel() {
    const description = posted ? t("cancelConfirmPosted") : t("cancelConfirm");
    if (!(await confirm({ description, confirmLabel: t("cancelOrder"), variant: "danger" }))) return;
    run(() => cancelPurchaseOrder(order.id, order.version));
  }

  /** Etapa 4 §5: what it does first, then the reason (3 to 1000, checked again by the action). */
  async function onClose() {
    if (!(await confirm({ title: t("closePartial"), description: t("closeHint"), confirmLabel: t("closePartial") }))) {
      return;
    }
    const note = await prompt({ title: t("closePartial"), label: t("closeReason"), confirmLabel: t("closePartial") });
    if (!note) return;
    if (note.length < 3 || note.length > 1000) {
      setError(t("closeReasonLength"));
      return;
    }
    run(() => closePartialPurchase(order.id, order.version, note));
  }
```

- o botão, logo antes do botão de cancelar:

```tsx
          {canClose ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={onClose} data-move="close">
              <ClipboardCheck className="size-4" />
              {t("closePartial")}
            </Button>
          ) : null}
```

- o aviso, logo depois da linha do `error` (linha 242):

```tsx
      {notice ? (
        <p role="status" data-notice className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          {notice}
        </p>
      ) : null}
```

- [ ] **Passo 4: o i18n**

Em `supplies.purchases`:

| Chave | pt | en |
|---|---|---|
| `closePartial` | Encerrar com o recebido | Close with what arrived |
| `closeHint` | A compra fica fechada pelo que chegou: as linhas sem recebimento saem dela e voltam para a solicitação, e as outras ficam com a quantidade recebida. O estoque não muda. | The purchase is closed with what arrived: the lines with nothing received leave it and go back to the request, and the others keep the quantity received. Stock does not change. |
| `closeReason` | Motivo do encerramento | Reason for closing |
| `closeReasonLength` | Escreva o motivo, de 3 a 1000 caracteres. | Write the reason, 3 to 1000 characters. |
| `cancelConfirmPosted` | Cancelar esta ordem de compra? A despesa lançada continua no Financeiro. | Cancel this purchase order? The posted expense stays in Finance. |
| `warn.entry_kept` | Compra cancelada. A despesa continua no Financeiro: apague ou ajuste lá, se for o caso. | Purchase canceled. The expense stays in Finance: delete or adjust it there if needed. |
| `warn.entry_not_adjusted` | Compra encerrada. A despesa foi paga ou alterada no Financeiro: acerte a diferença lá. | Purchase closed. The expense was paid or changed in Finance: settle the difference there. |

Pelo `add-i18n-obj.js`, e a contagem:

```bash
node -e 'const c=o=>Object.values(o).reduce((n,v)=>n+(typeof v==="object"?c(v):1),0);console.log(c(require("./src/messages/pt.json")),c(require("./src/messages/en.json")))'
```

Esperado: `4329 4329`.

- [ ] **Passo 5: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

```bash
git add src/app/actions/purchases.ts src/components/supplies/purchase-detail.tsx src/messages/pt.json src/messages/en.json
git commit -F $S/commit-6a-encerrar.txt
```

Mensagem: `[Obras] - Encerra a compra recebida em parte com o recebido`, com o corpo listando a transição, as linhas
que saem e as que ficam, a despesa corrigida só com o valor lançado, o aviso e o cancelar sem `PARTIAL`.

---

### Task 4: O campo Atividade na compra e no lançamento

**Arquivos:**
- Criar: `src/components/obras/activity-field.tsx`
- Alterar: `src/components/supplies/purchase-form.tsx`
- Alterar: `src/app/[locale]/app/supplies/purchases/[id]/edit/page.tsx`
- Alterar: `src/app/[locale]/app/supplies/purchases/[id]/page.tsx` e `src/components/supplies/purchase-detail.tsx`
  (o rótulo da atividade)
- Alterar: `src/components/finance/entry-form.tsx`
- Alterar: `src/app/[locale]/app/finance/entries/new/page.tsx` e `…/entries/[id]/page.tsx`
- Alterar: `src/messages/pt.json`, `src/messages/en.json` (6 chaves e o texto de `obraFromRequest`)

**Interfaces:**
- Consome: `obraActivityOptions`, `costActivityOptions`, `ActivityOption` (Task 2).
- Produz: `useObraActivities(initialObraId: string, initial: ActivityOption[])` →
  `{ of(obraId: string): ActivityState | undefined; load(obraId: string): void }`, e
  `ActivityField({ id, label, obraId, value, state, disabled?, className, onChange })`.
- Produz: `EntryDefaults.activityId: string`; a prop `activities?: ActivityOption[]` no `PurchaseForm` e no
  `EntryForm`; a prop `activity?: string | null` no `PurchaseDetail`.

- [ ] **Passo 1: `src/components/obras/activity-field.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Label } from "@/components/ui/field";
import { obraActivityOptions } from "@/app/actions/obra-activity-options";
import type { ActivityOption } from "@/lib/queries/obra-activities";

type ActivityState = ActivityOption[] | "loading" | "error";

/**
 * The activities of each obra a form showed (etapa 4 §1): the initial obra's come from the page (the stored activity
 * among them); another obra's are asked once, when it is picked (again only after an error). No setState inside an
 * effect: the obra's onChange calls `load`.
 */
export function useObraActivities(initialObraId: string, initial: ActivityOption[]) {
  const [byObra, setByObra] = useState<Record<string, ActivityState>>(() =>
    initialObraId ? { [initialObraId]: initial } : {},
  );
  function load(obraId: string) {
    if (!obraId) return;
    const known = byObra[obraId];
    if (known !== undefined && known !== "error") return;
    setByObra((m) => ({ ...m, [obraId]: "loading" }));
    obraActivityOptions(obraId).then(
      (res) => setByObra((m) => ({ ...m, [obraId]: res.ok ? res.options : "error" })),
      () => setByObra((m) => ({ ...m, [obraId]: "error" })),
    );
  }
  return { of: (obraId: string): ActivityState | undefined => (obraId ? byObra[obraId] : undefined), load };
}

/** The "Atividade" select, right after "Obra": only with an obra; "—" = none. The caller sends the value. */
export function ActivityField({
  id,
  label,
  obraId,
  value,
  state,
  disabled = false,
  className,
  onChange,
}: {
  id: string;
  label: string;
  obraId: string;
  value: string;
  state: ActivityState | undefined;
  disabled?: boolean;
  className: string;
  onChange: (activityId: string) => void;
}) {
  const t = useTranslations("obras.activityField");
  const options = Array.isArray(state) ? state : [];
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={className}
        value={value}
        disabled={disabled || !obraId || state === "loading"}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">—</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {obraId && state === "loading" ? <p className="mt-1 text-xs text-muted-foreground">{t("loading")}</p> : null}
      {obraId && state === "error" ? <p className="mt-1 text-xs text-red-600">{t("error")}</p> : null}
      {obraId && Array.isArray(state) && state.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("empty")}</p>
      ) : null}
    </div>
  );
}
```

- [ ] **Passo 2: a compra (`purchase-form.tsx` e a página de edição)**

No `PurchaseForm`:
- imports: `{ ActivityField, useObraActivities }` de `@/components/obras/activity-field` e
  `type { ActivityOption }` de `@/lib/queries/obra-activities`;
- prop nova, depois de `obras`:

```ts
  /** The activities with dates of the purchase's obra, the stored one included (with the Obras screen only). */
  activities?: ActivityOption[];
```

- estado, depois do `obraLocked`:

```ts
  const [activityId, setActivityId] = useState(initial?.activityId ?? "");
  const acts = useObraActivities(initial?.obraId ?? "", activities ?? []);
  function pickObra(next: string) {
    // Etapa 4 §1: another obra, another schedule: the activity is cleared and the new obra's list asked.
    setObraId(next);
    setActivityId("");
    acts.load(next);
  }
```

- o bloco da obra (linhas 203 a 222) vira, com o campo novo logo depois:

```tsx
        {obras ? (
          <>
            <div>
              <Label htmlFor="obraId">{t("obra")}</Label>
              <select
                id="obraId"
                className={selectCls}
                value={obraId}
                disabled={obraLocked}
                onChange={(e) => pickObra(e.target.value)}
              >
                <option value="">—</option>
                {obras.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              {obraLocked ? <p className="mt-1 text-xs text-muted-foreground">{t("obraFromRequest")}</p> : null}
            </div>
            <ActivityField
              id="activityId"
              label={t("activity")}
              obraId={obraId}
              value={activityId}
              state={acts.of(obraId)}
              disabled={obraLocked}
              className={selectCls}
              onChange={setActivityId}
            />
          </>
        ) : null}
```

- o envio: `const input = obras ? { ...base, obraId: String(obraId), activityId: String(activityId) } : base;` e o
  comentário de cima passa a falar de "the obra and its activity";
- o erro: `res.error === "conflict" || res.error === "state" ? t("conflictError") : res.error === "activity" ?
  t("activityError") : t("saveError")`.

Na página de edição (`purchases/[id]/edit/page.tsx`), depois do `obras`:

```ts
  // Etapa 4 §1: the activities of the purchase's obra, the stored one always among them.
  const activities =
    canObras && order.obraId
      ? await costActivityOptions(ctx.organizationId, order.obraId, order.activityId, tc("removedRecord"))
      : [];
```

e `<PurchaseForm … activities={activities} />` (o `initial` já tira obra e atividade sem a tela, Task 2). A página
nova não muda: compra nova começa sem obra.

- [ ] **Passo 3: o rótulo da atividade no detalhe**

Na página `purchases/[id]/page.tsx` (imports de `getTranslations` de `next-intl/server` e de `costActivityOptions`
de `@/lib/queries/obra-activities`; `const tc = await getTranslations("common");` depois do `guardArea`):

```ts
  // Etapa 4 §1: the activity's "1.2 Alvenaria", only with the Obras screen (as the obra).
  const activity =
    canObras && order.obraId && order.activityId
      ? ((await costActivityOptions(ctx.organizationId, order.obraId, order.activityId, tc("removedRecord"))).find(
          (o) => o.id === order.activityId,
        )?.label ?? null)
      : null;
```

e `<PurchaseDetail … activity={activity} />`. No `PurchaseDetail`, a prop
`activity?: string | null` (doc: "The purchase's activity label, only with the Obras screen (resolved by the
page).") e, no `<dl>`, depois do item da obra:

```tsx
        {activity ? (
          <div className="flex justify-between gap-3 border-b border-border/60 py-1" data-activity>
            <dt className="text-muted-foreground">{t("activity")}</dt>
            <dd className="min-w-0 truncate">{activity}</dd>
          </div>
        ) : null}
```

- [ ] **Passo 4: o lançamento (`entry-form.tsx` e as duas páginas)**

No `EntryForm`:
- `EntryDefaults` ganha `activityId: string;` depois de `obraId`;
- imports como no passo 2; prop `activities?: ActivityOption[]` (doc: "The activities with dates of the entry's
  obra, the stored one included (with the Obras screen only).");
- estado:

```ts
  // The obra is controlled now: changing it clears the activity and asks the new obra's (etapa 4 §1).
  const [obraId, setObraId] = useState(defaults.obraId);
  const [activityId, setActivityId] = useState(defaults.activityId);
  const acts = useObraActivities(defaults.obraId, activities ?? []);
  function pickObra(next: string) {
    setObraId(next);
    setActivityId("");
    acts.load(next);
  }
```

- o bloco da obra (linhas 269 a 280) vira:

```tsx
      {/* The obra and its activity — only with the Obras screen; without them the fields are absent and editing keeps both. */}
      {obras ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="obraId">{t("field.obra")}</Label>
            <select
              id="obraId"
              name="obraId"
              value={obraId}
              onChange={(e) => pickObra(e.target.value)}
              className={selectCls}
            >
              <option value="">—</option>
              {obras.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>
          {/* Spec §1: the activity field shows when there is an obra. */}
          {obraId ? (
            <ActivityField
              id="activityId"
              label={t("field.activity")}
              obraId={obraId}
              value={activityId}
              state={acts.of(obraId)}
              className={selectCls}
              onChange={setActivityId}
            />
          ) : null}
          {/* Always sent with the obra field: the select may be absent or disabled (loading), and a disabled field is
              not in the form. "" with no obra clears it. */}
          <input type="hidden" name="activityId" value={activityId} />
        </div>
      ) : null}
```

Na página nova (`entries/new/page.tsx`), depois do `defaults`: `activityId: ""` no objeto, e

```ts
  // From the obra's page: its activities (another company's obra gives none).
  const activities = obras && defaults.obraId ? await costActivityOptions(ctx.organizationId, defaults.obraId) : [];
```

com `<EntryForm … activities={activities} />`.

Na página de edição (`entries/[id]/page.tsx`): `activityId: obras ? (entry.activityId ?? "") : "",` no `defaults`
(comentário: "as the obra: without the Obras screen, not even the id goes to the page"), e

```ts
  const activities =
    obras && entry.obraId
      ? await costActivityOptions(ctx.organizationId, entry.obraId, entry.activityId, tc("removedRecord"))
      : [];
```

com `<EntryForm … activities={activities} />`.

- [ ] **Passo 5: o i18n**

| Chave | pt | en |
|---|---|---|
| `obras.activityField.loading` | Carregando as atividades da obra… | Loading the obra's activities… |
| `obras.activityField.error` | Não foi possível carregar as atividades. Recarregue a página para tentar de novo. | Could not load the activities. Reload the page to try again. |
| `obras.activityField.empty` | Esta obra não tem atividade com datas no cronograma. | This obra has no activity with dates in its schedule. |
| `supplies.purchases.activity` | Atividade | Activity |
| `supplies.purchases.activityError` | Escolha uma atividade com datas desta obra (ou nenhuma). | Pick an activity with dates of this obra (or none). |
| `finance.field.activity` | Atividade | Activity |

E o texto de `supplies.purchases.obraFromRequest` muda: "A obra e a atividade vêm da solicitação e não mudam aqui." /
"The obra and the activity come from the request and cannot change here."

Pelo `add-i18n-obj.js` (a troca do `obraFromRequest` à mão, nas duas línguas), e a contagem:

```bash
node -e 'const c=o=>Object.values(o).reduce((n,v)=>n+(typeof v==="object"?c(v):1),0);console.log(c(require("./src/messages/pt.json")),c(require("./src/messages/en.json")))'
```

Esperado: `4335 4335`.

- [ ] **Passo 6: olhar a tela**

Com o `npm run dev` no ar e o dono de uma empresa local de teste: a compra nova (obra → lista de atividades →
trocar a obra limpa), a edição de uma compra com atividade, o lançamento novo e a edição, o detalhe com a atividade e
o botão "Encerrar com o recebido" numa compra `PARTIAL`. Print só do local, sem dado real.

- [ ] **Passo 7: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

```bash
git add src/components/obras/activity-field.tsx src/components/supplies/purchase-form.tsx \
  src/components/supplies/purchase-detail.tsx src/components/finance/entry-form.tsx \
  "src/app/[locale]/app/supplies/purchases/[id]/page.tsx" "src/app/[locale]/app/supplies/purchases/[id]/edit/page.tsx" \
  "src/app/[locale]/app/finance/entries/new/page.tsx" "src/app/[locale]/app/finance/entries/[id]/page.tsx" \
  src/messages/pt.json src/messages/en.json
git commit -F $S/commit-6a-telas.txt
```

Mensagem: `[Obras] - Mostra o campo Atividade na compra e no lançamento`.

---

### Task 5: Ponta a ponta, mutações, documentação e PR

**Arquivos:**
- Criar (scratchpad, fora do repositório): `obras-6a-e2e.ts`, `mut-6a.js`, `mut-6a.sh`, `pr-6a-body.md`
- Alterar:
  - `docs/guia/03-multi-tenancy.md` (o item "A compra com linha de solicitação não troca de obra", e dois itens novos
    depois do item do histórico de preços);
  - `docs/guia/04-modulos-e-permissoes.md` (o parágrafo "A obra em tarefas, lançamentos e compras", a frase da
    herança, e três parágrafos novos antes do "Gating cross-módulo");
  - `docs/guia/06-antes-de-commitar.md` (parágrafo do `check:obras` e a lista do "Rode sempre");
  - `README.md` (§7, item novo depois do histórico de preços; §8, bloco depois do do PR 5c);
  - `src/config/modules.ts` (os `tagline` de Suprimentos, linha 109, e de Obras, linha 121);
  - `CLAUDE.md` (4320 → 4335);
  - este plano (o resultado da execução, no fim desta Task).

- [ ] **Passo 1: o ponta a ponta**

`obras-6a-e2e.ts`, na mesma estrutura do `obras-5c-e2e.ts`:
- modos `criar` / `testar` / `limpar`, com os ids num `<scratchpad>/obras-6a-ids.json`;
- grava só no Postgres local: para logo no começo se `DATABASE_URL` ou `DIRECT_URL` não for `localhost:5433`;
- páginas lidas com cookie de `sealSession`; as actions chamadas pelo id do `server-reference-manifest.json`,
  postadas na página cujo bundle tem a action (lição do 5a): as da compra e `obraActivityOptions` em
  `/app/supplies/purchases/new`; `closePartialPurchase`, `cancelPurchaseOrder`, `postPurchaseToFinance` e
  `receivePurchaseOrder` em `/app/supplies/purchases/<id>`; `generatePurchaseOrder` em
  `/app/supplies/requests/<id>`; as do cronograma em `/app/obras/<id>`; `createEntry` e `updateEntry` em
  `/app/finance/entries/new` e `deleteEntry` em `/app/finance/entries`;
- `createEntry`/`updateEntry` recebem `FormData`: o corpo sai do `encodeReply` do React, como no `identidade-e2e.ts`;
- os valores esperados escritos no próprio teste, nunca importados do código testado;
- os casos dependem dos anteriores (rodam em ordem numa rodada); os casos 10 a 12 criam as próprias compras e
  aceitam `E2E_ONLY`/`E2E_REPEAT`.

Dados no Postgres local (todos sintéticos):
- **Empresa A** com `supplies`, `obras` e `finance`. Pessoas: dono (OWNER), comp (MEMBER com `["supplies"]`), fin
  (MEMBER com `["finance"]`) e enc (MEMBER com `["obras"]`). Fornecedor S1, almoxarifado W1, item I1 (controla
  estoque).
- **Obra A1**, cronograma: `1` grupo G com `1.1` T11, `1.2` T12 (com datas) e `1.3` U13 (sem datas); `2` T2, `3` T3,
  `4` T4, `5` T5 e `6` T6, todas com datas. **Obra A2**: `1` T21 e `2` T22. **Obra A3**: `1` T31.
- **Solicitações da A1:** R1 (T11, duas linhas, `OPEN`); R2 (T2), R3 (T3), R5 (T2) e R6 (T3), uma linha cada; R4
  (sem atividade, uma linha).
- **Para o preenchimento** (gravadas direto, com `activityId` nulo): PB (`APPROVED`, A1, linha ligada à de R2) e a
  despesa EB dela (A1, `PENDING`); PB2 (`APPROVED`, A1, linha de R3) e a despesa EB2 dela, com a obra **A2**; PB3
  (`APPROVED`, A1, linhas de R5 e de R6).
- **Para o encerrar** (gravadas direto, `PARTIAL`, A1, T6, aprovadas): PC1 a PC4, cada uma com L1 (I1, pedida 10,
  recebida 4, 2,50, total 25,00), L2 (pedida 5, recebida 0, 3,00, total 15,00) e L3 (pedida 2, recebida 2, 1,99,
  total 3,98), total 43,98. A L2 da PC1 é ligada à linha de R4. PC2 lançada com a despesa `PENDING` de 43,98; PC3
  lançada com a despesa `PENDING` de **50,00**; PC4 lançada com a despesa **`SETTLED`** de 43,98. PC7 `ORDERED`
  lançada (despesa `PENDING`). PC8 `PARTIAL` como a PC1, sem lançar.
- **Forjada:** uma despesa da A com `obraId` nulo e `activityId` T31.
- **Empresa B** com os três módulos: dono B, obra B1 com `1` TB.

| # | Caso | Esperado |
|---|---|---|
| 1 | O preenchimento: os dois comandos depois de `-- Backfill` no `migration.sql`, rodados no banco local. | PB e EB com T2; PB2 com T3 e EB2 sem atividade (outra obra); PB3 sem atividade (duas atividades). |
| 2 | Compra nova pelo dono: A1 com T21, com TB, com G, com U13; sem obra com T11; A1 com T11. | As cinco primeiras: `activity`, e nenhuma compra a mais. A última: ok, `activityId` T11 (a PD). |
| 3 | Sem a tela `obras` (comp): cria com A1 e T11; edita a PD sem as chaves `obraId` e `activityId`. | Criada sem obra e sem atividade. A PD segue com A1 e T11. |
| 4 | Edição pelo dono: a PD com T12; com A2 e `activityId` T12; com A2 e T21. A PE (A1, T4) criada; as datas da T4 apagadas no banco; a página de edição da PE; salvar a PE com T4. | T12; atividade nula (a obra mudou); T21. A página tem a opção "4 …" selecionada. Salvar: ok, T4 mantida. |
| 5 | Gerar compra (comp) das duas linhas de R1 → PG. O dono edita a PG com T12, depois com T11. Preço e `APPROVED` gravados direto; o dono lança a PG. | PG com A1 e T11. T12: `invalid`; T11: ok. A despesa da PG com A1 e T11. |
| 6 | Lançamento pelo dono: A1 com T21, com G, com U13; sem obra com T11; A1 com T12 em 3 parcelas. Edita a 1ª parcela com A2 e `activityId` T12; com A2 e T22. O fin edita a mesma sem as chaves. | `activity` nas quatro primeiras. Três despesas com T12. Depois: atividade nula; T22; A2 e T22 mantidas. |
| 7 | `obraActivityOptions`: o dono com A1 e com B1; o comp com A1; o dono B com A1. | A1: "1.1", "1.2", "2", "3", "5" e "6", nessa ordem (sem G, U13 e a T4 sem datas). B1: `[]`. Comp: `unauthorized`. Dono B: `[]`. |
| 8 | Cronograma pelo dono: apagar a T12; criar filho na T12 (convert); mover a T5 para dentro da T12 (convert); apagar a T11; importar na A2 e na A3; apagar a T5. | `has_costs`, `has_costs`, `has_costs`; `has_requests` (R1 vence a PG); `has_costs` nas duas (a A3 só pela despesa forjada); a T5 apagada. |
| 9 | O dono apaga a despesa da PG e lança de novo. | A PG fica com `financeEntryId` nulo e versão + 1; o segundo lançamento cria despesa nova com A1 e T11. |
| 10 | Encerrar pelo dono: PC1, PC2, PC3 e PC4 com o motivo "faltou material"; a PC8 com "ab", com 1001 caracteres e com a versão errada; a PC7 (`ORDERED`); o enc na PC8. | As quatro `RECEIVED`, total 13,98, L2 apagada, L1 com 4 e 10,00, L3 igual; uma `StatusTransition` `PARTIAL → RECEIVED` com a nota e as 3 linhas no snapshot; estoque sem movimento novo; a linha de R4 livre de novo. PC1 e PC2 sem aviso, e a despesa da PC2 vai a 13,98; PC3 (50,00) e PC4 (`SETTLED`) com `entry_not_adjusted`, despesas iguais. PC8: `invalid`, `invalid`, `conflict`; PC7: `state`; enc: `unauthorized`. |
| 11 | Cancelar pelo dono: a PC8 (`PARTIAL`); a PC7 (`ORDERED`, lançada). | PC8: `state`, segue `PARTIAL`. PC7: ok com `warning: "entry_kept"`, a despesa segue `PENDING`. |
| 12 | Corrida (compras novas a cada rodada): dois encerrando a mesma `PARTIAL` ao mesmo tempo; encerrar e receber outra ao mesmo tempo. | Um ok e um `conflict` nos dois pares; uma `StatusTransition` `PARTIAL → RECEIVED` no máximo; se o encerrar venceu, nenhum movimento de estoque novo. |
| 13 | O detalhe: o dono e o comp abrem a PG; o dono abre a PC8 e a PC1. | Dono: "1.1 …" com `data-activity`. Comp: sem `data-activity` e sem o id da T11 no HTML. PC8: `data-move="close"` e sem `data-move="cancel"`. PC1: sem `data-move="close"`. |
| 14 | Isolamento pelo dono B: compra com A1 e T11; lançamento com A1 e T11; encerrar a PC8. | `activity`, `activity` (a obra de outra empresa conta como ausente) e `unknown`; a PC8 segue `PARTIAL`. |

Cada caso que falha aparece com ✗. No fim, "casos que caíram:" e "de 14 casos". O modo `limpar` apaga tudo o que o
`criar` e os casos gravaram (as compras antes das solicitações, por causa do `requestItemId`; as atividades com o pai
cortado antes) e as pessoas pelo e-mail.

Run (com o servidor local no ar, `npm run dev`):

```bash
npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env $S/obras-6a-e2e.ts criar $S/obras-6a-ids.json
npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env $S/obras-6a-e2e.ts testar $S/obras-6a-ids.json
npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env $S/obras-6a-e2e.ts limpar $S/obras-6a-ids.json
```

Esperado: `14 de 14 casos`, o caso 12 também com `E2E_ONLY=12 E2E_REPEAT=10`, e depois do `limpar` nenhuma empresa
`ob6a-e2e-*` no banco local.

- [ ] **Passo 2: as mutações**

`mut-6a.js` aplica uma mutação (troca de texto conferida: exatamente uma ocorrência por troca), `mut-6a.sh` roda,
para cada uma, o `check:obras`, o `check:page-guards` e uma rodada inteira do e2e (`criar`, `testar`, `limpar`), e
volta o arquivo. As mutações 23 e 24 mexem no `migration.sql` (o caso 1 lê dele). No fim, o diff de `src`, `scripts`
e `prisma` tem de ficar vazio.

| # | Mutação | Tem de cair em |
|---|---|---|
| 1 | `activityStep` sem o "clear" (a gravada fica quando a obra muda) | check:obras; casos 4 e 6 |
| 2 | `activityStep` com "none" no lugar de "refuse" | check:obras; casos 2 e 6 |
| 3 | `isDatedActivity` com `r.kind !== "undated"` (aceita grupo) | casos 2 e 6 |
| 4 | `resolveCostActivity` sem a conferência (o "check" devolve o id) | casos 2, 6 e 14 |
| 5 | `createPurchaseOrder` sem o `canObras` na atividade | caso 3 |
| 6 | `updatePurchaseOrder` sem `\|\| wanted !== po.activityId` na recusa | caso 5 |
| 7 | `generatePurchaseOrder` sem `activityId: cur.activityId` | caso 5 |
| 8 | `postPurchaseToFinance` sem copiar a atividade | casos 5 e 9 |
| 9 | `updateEntry` sem o `canObras && formData.has("activityId")` (lê sempre o campo, ausente = limpa) | caso 6 |
| 10 | `deleteActivity` sem o `hasCosts` | caso 8 |
| 11 | `hasCosts` só com as compras | caso 8 |
| 12 | a importação contando pelo `obraId` da despesa e da compra | caso 8 |
| 13 | `has_costs` antes de `has_requests` no `deleteActivity` | caso 8 |
| 14 | `deleteEntry` sem limpar o `financeEntryId` | caso 9 |
| 15 | o encerrar sem o `amount: head.total` | caso 10 |
| 16 | o encerrar sem o `status: "PENDING"` | caso 10 |
| 17 | `closePartialPlan` com a linha sem recebimento em `shrink`, quantidade 0 | check:obras; caso 10 |
| 18 | `lineCents` sem os inteiros (`Math.round(qty * price * 100)`) | check:obras |
| 19 | `PURCHASE_CANCELABLE_STATUSES = PURCHASE_OPEN_STATUSES` | check:obras; casos 11 e 13 |
| 20 | o cancelar sem o `warning` | caso 11 |
| 21 | `obraActivityOptions` sem o `canUseScreen` | caso 7 |
| 22 | a página do detalhe com a atividade sem o `canObras` | caso 13 |
| 23 | o preenchimento das compras sem o `src.n = 1` | caso 1 |
| 24 | o preenchimento das despesas sem o `fe."obraId" = po."obraId"` | caso 1 |

Se uma cair só às vezes, rodar o caso dela 10 vezes seguidas (`E2E_ONLY=<n> E2E_REPEAT=10`), como no 5b.

- [ ] **Passo 3: a documentação**

**Guia 03:**
- o item "A compra com linha de solicitação não troca de obra: a edição recusa com `invalid`." vira "A compra com
  linha de solicitação não troca de obra nem de atividade: a edição recusa com `invalid`.";
- dois itens novos depois do item do histórico de preços:

```markdown
- A atividade da compra e do lançamento (`purchase_orders.activityId` e `finance_entries.activityId`, etapa 4) é só
  o id, sem FK, como o `obraId` desses dois modelos. A guarda é a gravação: uma atividade nova é conferida dentro da
  transação que grava, **depois** da trava da obra (`resolveCostActivity`, em
  [src/lib/queries/obra-activities.ts](../../src/lib/queries/obra-activities.ts)), e a trava da obra vem antes da do
  código. A atividade já gravada passa sem conferência e é limpa quando a obra muda (`activityStep`, em
  [src/lib/obras/cost-activity.ts](../../src/lib/obras/cost-activity.ts)). O cronograma não apaga nem vira grupo a
  atividade com compra ou lançamento (`has_costs`), e a importação conta por `activityId in` (os ids das atividades
  da obra), nunca pelo `obraId` da compra ou da despesa. Índice `(organizationId, activityId)` nas duas tabelas.
- Compra e despesa na mesma transação travam sempre a linha da compra antes da da despesa: lançar no Financeiro,
  encerrar com o recebido e apagar a despesa de uma compra. Apagar a despesa limpa primeiro o `financeEntryId` da
  compra (`updateMany` pela empresa e pelo `financeEntryId`, com a versão + 1) e só depois apaga.
```

**Guia 04:**
- no parágrafo "A obra em tarefas, lançamentos e compras", a frase "Herança: a compra lançada no Financeiro leva a
  obra para o lançamento" vira "…leva a obra e a atividade para o lançamento", e "O assistente, as automações e o
  agente de WhatsApp não conhecem obra." ganha "nem atividade";
- três parágrafos novos antes do "Gating cross-módulo":

```markdown
**A atividade na compra e no lançamento** (etapa 4). O campo "Atividade" vem logo depois de "Obra", com a mesma
regra: só com a tela `obras`; sem ela, o campo não aparece e a edição mantém a atividade.

- **A lista** é a das atividades com datas da obra escolhida (action `obraActivityOptions`). Trocar a obra limpa a
  atividade, e o servidor também limpa a atividade antiga quando a obra muda.
- **A compra gerada de uma solicitação** herda a atividade dela e não troca. Lançar no Financeiro copia a obra e a
  atividade. A folha, o assistente e as automações não gravam atividade.
- **Cronograma:** atividade com compra (em qualquer status) ou lançamento não se apaga, não vira grupo, e a obra com
  compra ou lançamento ligado a uma atividade não importa planilha (`has_costs`).

**Encerrar com o recebido** (`closePartialPurchase`, tela `supplies`). Só na compra `PARTIAL`, que não se cancela
mais (`PURCHASE_CANCELABLE_STATUSES` não tem `PARTIAL`). Com confirmação e motivo (3 a 1000), vira `RECEIVED` pelo
que chegou:

- a linha sem recebimento sai da compra, e a linha da solicitação fica livre de novo;
- a recebida em parte fica com a quantidade recebida e o total recalculado; o total da compra é a soma;
- o estoque não muda;
- lançada no Financeiro, a despesa a pagar com o valor lançado é corrigida. Paga ou alterada lá, fica como está, com
  aviso.

Cancelar uma compra lançada avisa que a despesa continua no Financeiro.

**A compra no Financeiro.** Apagar a despesa de uma compra devolve a compra a "não lançada" (o `deleteEntry` limpa o
`financeEntryId` na mesma transação), e ela pode ser lançada de novo. **Todo caminho novo que apagar lançamento tem
de limpar esse vínculo também.** Uma despesa feita à mão para uma compra ainda não lançada conta duas vezes no custo
da obra (a compra e a despesa): a compra se lança pelo botão "Lançar no Financeiro".
```

**Guia 06**, no parágrafo do `check:obras`, depois de "…o período da tela e o resumo.": "Do custo da obra (etapa 4):
as compras que se cancelam (as abertas menos `PARTIAL`), o encerrar com o recebido
([src/lib/supplies/close-partial.ts](../../src/lib/supplies/close-partial.ts)): as linhas que saem, as que ficam e o
total em centavos, e o que a gravação faz com a atividade da compra e do lançamento (`activityStep`, em
[src/lib/obras/cost-activity.ts](../../src/lib/obras/cost-activity.ts))." Na lista do "Rode sempre", depois de
`src/lib/supplies/price-history.ts`: `src/lib/supplies/close-partial.ts`.

**README:**
- §7, item novo depois do do histórico de preços:

```markdown
- **Atividade na compra e no lançamento, e encerrar com o recebido (Obras, etapa 4, parte 1):** plano
  `docs/superpowers/plans/2026-12-07-obras-pr6a-atividade-encerrar.md`.
  - `purchase_orders.activityId` e `finance_entries.activityId` (só o id): a atividade com datas da obra,
    conferida sob a trava da obra. O cronograma segura a atividade com compra ou lançamento (`has_costs`).
  - A compra `PARTIAL` não se cancela: encerra com o recebido (`RECEIVED`; as linhas sem recebimento saem).
  - Apagar a despesa de uma compra devolve a compra a "não lançada".
```

- §8, depois do bloco do PR 5c:

```markdown
**Antes do merge da branch `feature/obras-etapa-4` (módulo Obras, PR 6a: atividade na compra e no lançamento):**
- Só para saber, num editor separado, antes (anote os três números):

      WITH src AS (
        SELECT poi."purchaseOrderId" AS id, poi."organizationId" AS org,
               min(pr."activityId") AS act, count(DISTINCT pr."activityId") AS n, min(pr."obraId") AS obra
        FROM purchase_order_items poi
        JOIN purchase_request_items pri ON pri.id = poi."requestItemId" AND pri."organizationId" = poi."organizationId"
        JOIN purchase_requests pr ON pr.id = pri."requestId" AND pr."organizationId" = pri."organizationId"
        WHERE pr."activityId" IS NOT NULL
        GROUP BY poi."purchaseOrderId", poi."organizationId"
      ), ok AS (
        SELECT po.id, po."organizationId", po."obraId" FROM src
        JOIN purchase_orders po ON po.id = src.id AND po."organizationId" = src.org
        WHERE src.n = 1 AND po."obraId" = src.obra
      )
      SELECT (SELECT count(*) FROM ok) AS compras,
             (SELECT count(*) FROM src WHERE src.n > 1) AS compras_com_duas_atividades,
             (SELECT count(*) FROM finance_entries fe JOIN ok ON fe."purchaseOrderId" = ok.id
                AND fe."organizationId" = ok."organizationId" AND fe."obraId" = ok."obraId") AS despesas;

  `compras_com_duas_atividades` deve dar 0 (o "Gerar compra" nunca faz isso).
- Aplicar `prisma/migrations/<carimbo>_obras_cost_activity/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07). Ela **cria** as colunas `activityId` em `purchase_orders` e `finance_entries`, os
  dois índices, e preenche a atividade das compras geradas de solicitação com atividade e das despesas lançadas
  delas. Não apaga nada. Enquanto os índices são criados, gravar compra ou lançamento espera por um instante.
- Conferir num editor separado: `SELECT (SELECT count(*) FROM purchase_orders WHERE "activityId" IS NOT NULL) AS
  compras, (SELECT count(*) FROM finance_entries WHERE "activityId" IS NOT NULL) AS despesas;` (os mesmos números de
  antes). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, quebra:** o código novo lê e grava as duas colunas, e a compra e o lançamento dariam erro. A migration
  vai antes do merge.
```

O `<carimbo>` sai do nome da pasta criada na Task 1: trocar antes do commit.

**`src/config/modules.ts`:**
- Suprimentos (linha 109): `"Estoque, solicitações e compras com aprovação por valor, atividade da obra e histórico
  de preços, patrimônio, manutenção e equipamentos de clientes."`;
- Obras (linha 121): `"Obras com cronograma, documentos, diário de obra (RDO), ocorrências, solicitações de compra e
  ligação com tarefas, financeiro e compras por atividade."`.

**`CLAUDE.md`**: "(4320 hoje)" vira "(4335 hoje)", conferido com a contagem das duas línguas.

**Este plano:** no fim desta Task, o parágrafo "Resultado" com o e2e, as mutações e o que mudou durante a execução.

- [ ] **Passo 4: conferir, fazer o commit e abrir o PR em rascunho**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

Mensagem: `[Obras] - Documenta a atividade e o encerrar com o recebido`.

```bash
git push
gh pr create --draft --base main \
  --title "[Obras] - Atividade na compra e no lançamento, e encerrar com o recebido (etapa 4, PR 6a)" \
  --body-file $S/pr-6a-body.md
```

O corpo segue o do 5c: resumo, a migration (a conferência de antes, o `BEGIN/COMMIT`, a conferência depois e o
impacto sem ela), a validação (as checagens, os 14 casos e a tabela das mutações) e o que mudou em relação ao plano.

- [ ] **Passo 5: o auditor e o ready**

Mandar o PR ao auditor. O `gh pr ready` só com as quatro condições: o APROVADO do auditor, nada pendente, o validate
verde e, como há migration, o print do Eduardo com as colunas aplicadas em produção (os números da conferência) e o
label `migration-aplicada`. O merge é do Eduardo.

**Resultado (07/12, depois da execução).** O e2e fechou 14 de 14, e o caso 12 também com `E2E_ONLY=12
E2E_REPEAT=10` (10 de 10; quem perdeu deu sempre `conflict`, e o encerrar venceu o receber 8 vezes). As 24 mutações
rodaram, cada uma com o `check:obras`, o `check:page-guards` e o e2e inteiro, e no fim o diff de `src`, `scripts` e
`prisma` ficou vazio. Nenhuma oscilou. Depois das correções abaixo, o e2e rodou de novo com o código final: 14 de 14.

| # | Mutação | Caiu em |
|---|---|---|
| 1 | `activityStep` sem o "clear" | check:obras; casos 4, 6, 7 e 8 |
| 2 | `activityStep` com "none" no lugar de "refuse" | check:obras; casos 2, 3, 4, 6, 7, 8 e 14 |
| 3 | `isDatedActivity` aceita grupo | casos 2, 3, 4, 6, 7 e 8 |
| 4 | `resolveCostActivity` sem a conferência | casos 2, 3, 4, 6, 7 e 8 (não no 14, ver abaixo) |
| 5 | `createPurchaseOrder` sem o `canObras` na atividade | caso 3 |
| 6 | `updatePurchaseOrder` sem a troca de atividade na recusa | casos 5, 9 e 13 |
| 7 | `generatePurchaseOrder` sem herdar a atividade | casos 5, 9 e 13 |
| 8 | `postPurchaseToFinance` sem copiar a atividade | casos 5 e 9 |
| 9 | `updateEntry` lê sempre o campo | caso 6 |
| 10 | `deleteActivity` sem o `hasCosts` | caso 8 |
| 11 | `hasCosts` só com as compras | caso 8 |
| 12 | a importação pelo `obraId` | caso 8 |
| 13 | `has_costs` antes de `has_requests` | caso 8 |
| 14 | `deleteEntry` sem limpar o `financeEntryId` | caso 9 |
| 15 | o encerrar sem o `amount: head.total` | caso 10 |
| 16 | o encerrar sem o `status: "PENDING"` | caso 10 |
| 17 | `closePartialPlan` com a linha sem recebimento em `shrink` | check:obras; caso 10 |
| 18 | `lineCents` sem os inteiros | check:obras (depois da correção do caso, ver abaixo) |
| 19 | `PURCHASE_CANCELABLE_STATUSES = PURCHASE_OPEN_STATUSES` | check:obras; casos 11, 13 e 14 |
| 20 | o cancelar sem o aviso | caso 11 |
| 21 | `obraActivityOptions` sem o `canUseScreen` | caso 7 |
| 22 | o detalhe com a atividade sem o `canObras` | caso 13 |
| 23 | o preenchimento das compras sem o `src.n = 1` | caso 1 |
| 24 | o preenchimento das despesas sem a obra da compra | caso 1 |

Os casos a mais, fora do alvo, vêm de os casos dependerem dos anteriores numa rodada (a PD, a PG e as atividades da
A1 passam de um caso para o outro). O que ficou registrado:
- **M18 não caiu na primeira rodada: o caso do `check:obras` não provava o que dizia.** Em ponto flutuante,
  `2.675 * 100` dá exatamente `267.5` (o 2,675 clássico aparece no `toFixed`, não na multiplicação), então a conta
  sem inteiros também chegava a 2,68. O caso passou a usar `1,005 × 1 → 1,01` (100,4999… em ponto flutuante) e
  `4,35 × 0,50 → 2,18` (217,4999…), e o comentário de `lineCents` cita o 1,005. Com isso, a M18 cai no
  `check:obras`. Os trechos da Task 1 e a decisão 11 deste plano foram corrigidos para o mesmo exemplo.
- **M4 não cai no caso 14, e não tem como cair.** No caso 14, a obra da A vista pela B conta como ausente (`ownRef`
  devolve nulo), e o `activityStep` já decide "refuse" antes do `resolveCostActivity`: a linha que a mutação tira
  nem roda. O alvo do plano estava errado. Quem guarda o caso 14 é o "refuse" (a M2 cai nele).
- **M19 cai também no caso 14:** com a `PARTIAL` cancelável, o caso 11 cancela a PC8, e o 14 espera achá-la
  `PARTIAL`.
- **O passo 6 da Task 4 (olhar a tela no navegador) não foi feito:** o navegador de automação só abre com a
  autorização do Eduardo. O caso 13 confere o HTML do detalhe (a atividade e os botões).
- **O caso 12 aceita `conflict` ou `state` para quem perde** (nas rodadas, deu sempre `conflict`), e o `testar`
  apaga os dados no fim mesmo quando um caso cai.

---

## Decisões fora da spec, para o auditor

1. **Código de erro `activity`** na compra e no lançamento, como na solicitação (a spec diz "`invalid` (código
   `activity`)"). O formulário mostra "Escolha uma atividade com datas desta obra (ou nenhuma)".
2. **Uma regra para a gravação** (`activityStep`), igual na compra e no lançamento:
   - a atividade gravada passa sem conferência enquanto a obra é a mesma (uma que perdeu as datas fica);
   - a gravada é **limpa** quando a obra muda ou sai (o servidor limpa, como a spec pede para o lançamento; na compra
     também, pela mesma regra);
   - atividade nova sem obra é recusada (`activity`); a de outra empresa cai aqui, porque a obra de outra empresa
     conta como ausente.
3. **`isRequestActivity` virou `isDatedActivity`** em `src/lib/queries/obra-activities.ts`, a mesma regra para a
   solicitação, a compra e o lançamento. `requestActivityOptions` passou a usar `costActivityOptions`.
4. **A atividade que perdeu as datas** continua na lista da edição, com o rótulo dela (`withCurrentOption`), e
   salvar sem trocar a mantém. A que sumiu do cronograma (não deve acontecer: o `has_costs` segura) aparece como
   "Registro removido".
5. **Sem a trava da obra no "Gerar compra"** (a spec deixou escolher): a solicitação já segura a atividade
   (`has_requests`), e a geração roda sob a trava da solicitação.
6. **O lançamento grava numa transação** (antes, `create`/`createMany` soltos), para a conferência sob a trava; as
   parcelas levam a mesma atividade. A folha, o assistente e as automações não gravam obra nem atividade (conferido
   no passo 5 da Task 2).
7. **Apagar a despesa de uma compra** limpa o vínculo **antes** de apagar a despesa e soma 1 à versão da compra. A
   ordem compra → despesa é a do lançar e a do encerrar: com a ordem contrária, apagar a despesa enquanto alguém
   encerra a compra poderia travar as duas transações (deadlock).
8. **O encerrar lê as linhas e o total antigo dentro da transação, antes do `transition()`** (o snapshot vai na
   mesma chamada). É seguro pela versão: receber e encerrar mudam a versão antes de mexer nas linhas, então, se o
   `transition()` pega a versão dada, as linhas lidas são as dessa versão. O `financeEntryId` é lido **depois** do
   `transition()`, como a spec pede.
9. **O encerrar roda na transação do `tenantDb`** (o `transition()` pede ela), com a empresa à mão no `where` da
   despesa, em vez do Prisma cru da spec. O efeito é o mesmo: o filtro da empresa vai duas vezes.
10. **A linha sem recebimento é só apagada:** o vínculo com a solicitação mora na linha da compra, então apagar já
    devolve a linha pedida (sem o `updateMany` do `requestItemId` antes).
11. **A linha recebida por inteiro fica intacta** (o total gravado, não recalculado). A recebida em parte tem o total
    recalculado em inteiros, meio para cima (1,005 × 1 → 1,01; o exemplo era 2,675 × 1, trocado na execução: ver o
    Resultado da Task 5).
12. **Total novo 0** (só chegaram linhas a 0): a despesa não muda, e a resposta avisa, para nunca virar despesa de 0.
13. **Sem aviso no sino:** a spec diz "o mesmo do cancelar", e o cancelar não avisa ninguém hoje
    (`notifyPurchaseMove` não tem ramo para `cancel`).
14. **Os avisos vêm na resposta da action** (`warning: "entry_kept"` no cancelar de compra lançada,
    `"entry_not_adjusted"` no encerrar) e ficam na página do detalhe. O confirm do cancelar também avisa, antes,
    quando a compra está lançada.
15. **Confirmação, depois o motivo:** o confirm explica o efeito, e o prompt pede o motivo (o prompt não tem texto
    de explicação). O tamanho do motivo é conferido no cliente e de novo na action.
16. **O detalhe da compra mostra a atividade** (tela `obras`), além do formulário.
17. **A action das opções** devolve `{ ok, options }` e responde `unauthorized` sem a tela `obras` (o e2e distingue
    "sem acesso" de "sem atividades").
18. **O preenchimento** só toca compras cuja obra é a da solicitação; as canceladas (o cancelar limpou o vínculo)
    ficam sem atividade; a despesa só se ainda é da obra da compra.
19. **Onde o campo aparece:** na compra, sempre logo depois de Obra (desabilitado sem obra); no lançamento, só quando
    há obra, como a spec diz para cada um. Nos dois, o valor vai sempre junto com a obra (no lançamento, por um campo
    escondido), e "" sem obra limpa.

**Achado fora do escopo, só registro:** apagar uma compra cancelada que tinha sido lançada deixa a despesa com o
`purchaseOrderId` de uma compra que não existe. O dinheiro continua no Financeiro (e no custo), então não muda as
contas do 6b; fica anotado, como a folha (§8 da spec).
