# Obras, etapa 3, PR 5c: histórico de preços (plano de implementação)

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução inline nesta sessão, combinada
> com o Eduardo). Os passos usam caixas (`- [ ]`) para o acompanhamento.

**Objetivo:** quem compra vê quanto já pagou por um item do catálogo: uma tela com os preços pagos (o último, o menor
e o maior do período) e, no formulário da compra, os 3 últimos preços ao escolher o item. A ficha da obra ganha, no
Geral, o número de solicitações de compra abertas. É o último PR da etapa 3.

**Arquitetura:**
- **Sem tabela nova.** O histórico sai das linhas de compra ligadas a um item (`purchase_order_items.itemId`), com
  preço acima de 0, só de compras `APPROVED`, `ORDERED`, `PARTIAL` ou `RECEIVED` (`PURCHASE_PRICED_STATUSES`). A
  migration só cria o índice `purchase_order_items(organizationId, itemId)`.
- **Uma regra pura, dois leitores.** `priceLinesWhere` (em `src/lib/supplies/price-history.ts`, pura) monta o filtro:
  o item, o preço acima de 0, a empresa na linha **e** na compra, os status, o período em dias de Brasília e o
  fornecedor. A tela e as dicas do formulário usam o mesmo filtro, e o `check:obras` o testa.
- **O resumo é do período inteiro.** A tela mostra até 200 linhas, da aprovação mais recente à mais velha. O menor,
  o maior e a contagem saem de um `aggregate` com o mesmo filtro, sobre todas as linhas; o último é a primeira linha.
- **Leituras à parte.** A compra, o fornecedor, a obra e o item são lidos por `findMany`/`findFirst` com `id in`,
  nunca por `select` aninhado (guia 03). A obra só é lida para quem tem a tela `obras`.
- **O número da obra** reaproveita o filtro "A comprar" da lista de solicitações: gravada `OPEN`, com alguma linha
  ainda sem compra.

**Stack:** Next.js 16 (server actions), Prisma 6 com `@prisma/adapter-pg`, next-intl, Tailwind 4, tsx nos scripts.

**Spec:** [docs/superpowers/specs/2026-12-04-obras-etapa-3-design.md](../specs/2026-12-04-obras-etapa-3-design.md),
§4 e §6 (PR 5c). O 5a está no ar desde 04/12 (#339) e o 5b desde 07/12 (#340, merge `1a234ac`). As decisões que a
spec não fixa estão no fim, em "Decisões fora da spec, para o auditor".

**Parecer do auditor (07/12, sobre `091bc2d`): APROVADO COM 1 AJUSTE, já incorporado aqui.** Linha com preço 0
não entra no histórico (`unitPrice: { gt: 0 }` no `priceLinesWhere` e no `pricedItemOptions`). O 5b cria compras com
as linhas a R$ 0; uma linha esquecida sem preço numa compra aprovada viraria "o menor" do item para sempre. As 14
decisões foram aceitas. Também entraram aqui:
- a sugestão opcional da decisão 7 (as dicas dos itens que já vêm na edição, uma consulta por item);
- os nits: o `printenv` antes da migration local e "por um instante" no README §8.

A sugestão do link do card (decisão 9) ficou de fora (ver a decisão).

## Global Constraints

Regras que valem para todas as tarefas:

**Isolamento e dados**
- **Isolamento multi-tenant** (CLAUDE.md, regra 1):
  - toda leitura de tabela de negócio por `tenantDb(orgId)`;
  - filtro de relação leva o `organizationId` à mão (`purchaseOrder: { is: { organizationId, … } }`);
  - nada de `select` aninhado to-one para a compra, o fornecedor, a obra ou o item: leitura à parte com `id in`.
- **Preço só para quem tem a tela `supplies`:** a página (`guardArea(ctx, "supplies")`) e a action
  (`canUseScreen(ctx, "supplies")`).
- **A obra da compra** só sai do servidor para quem também tem a tela `obras` (a regra do 3b): sem ela, a consulta
  nem lê a obra.
- **Nenhum R$ no Geral da obra** por este PR: o número novo é uma contagem.

**Permissões**
- A página nova chama `guardArea` logo depois do `requireOrgContext`, antes de ler dados
  (`npm run check:page-guards`).
- Gating cross-módulo: o servidor resolve `hasModule`/`canUseScreen` e passa por prop; nunca o cliente.

**Textos e nomes**
- **i18n:** `pt.json` e `en.json` com as mesmas chaves; a contagem nova vai para o `CLAUDE.md`.
- O nome do ERP de referência nunca aparece em código, i18n, commit, PR ou spec. O módulo se chama "Obras".
- `process.env` direto nunca: nada novo aqui precisa de variável.
- Comentários de código em inglês, como no resto do repositório.

**Banco e migration**
- Migration de produção só pelo Eduardo, no SQL Editor com `BEGIN/COMMIT`, **antes** do merge, depois o label
  `migration-aplicada`. Nunca `migrate dev/deploy/reset` contra produção.
- Local: sem `migrate dev`. O método do 5b: `migrate diff` → `db execute` (com `BEGIN/COMMIT`) →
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
| `prisma/schema.prisma` | `@@index([organizationId, itemId])` em `PurchaseOrderItem`. |
| `prisma/migrations/<carimbo>_obras_purchase_price_index/migration.sql` | Só o `CREATE INDEX`. |
| `src/lib/supplies/purchase-status.ts` | `PURCHASE_PRICED_STATUSES`. |
| `src/lib/obras/dates.ts` | `brasiliaDayStart(day)`: o instante em que o dia de Brasília começa. |
| `src/lib/supplies/price-history.ts` (novo, puro) | Constantes, `PRICE_ORDER`, `pricePeriod`, `priceLinesWhere`, `priceSummary` e os tipos `PriceFilter`, `PriceSummary`, `PriceHint`. |
| `src/lib/queries/purchase-prices.ts` (novo) | `priceHistory`, `recentItemPrices`, `pricedItemOptions`, `priceSupplierOptions`. |
| `src/app/actions/purchase-prices.ts` (novo) | `itemRecentPrices(itemId)`, para o formulário. |
| `src/app/[locale]/app/supplies/prices/page.tsx` (novo) | A tela, com `guardArea(ctx, "supplies")`. |
| `src/components/supplies/prices-view.tsx` (novo, servidor) | Filtros (form GET), o resumo e a tabela. |
| `src/components/supplies/supplies-nav.tsx` | A subaba "Preços" em Compras. |
| `src/components/supplies/purchase-form.tsx` | Os 3 últimos preços embaixo da linha, ao escolher o item. |
| `src/lib/queries/purchase-requests.ts` | `countOpenObraRequests(org, obraId)`. |
| `src/app/[locale]/app/obras/[id]/page.tsx` | O card "Solicitações de compra abertas" no Geral. |
| `src/messages/pt.json`, `src/messages/en.json` | 31 chaves novas (4289 → 4320). |
| `scripts/check-obras.ts` | 4 casos novos (87 → 91). |
| Guias 03, 04 e 06, `README.md`, `src/config/modules.ts`, `CLAUDE.md` | Documentação (Task 4). |

---

### Task 1: O índice, os status do histórico e as regras puras

**Arquivos:**
- Alterar: `prisma/schema.prisma` (model `PurchaseOrderItem`, linha 2738)
- Criar: `prisma/migrations/<carimbo>_obras_purchase_price_index/migration.sql` (gerada)
- Alterar: `src/lib/supplies/purchase-status.ts` (fim do arquivo)
- Alterar: `src/lib/obras/dates.ts` (depois de `brasiliaMonthStart`)
- Criar: `src/lib/supplies/price-history.ts`
- Alterar: `scripts/check-obras.ts` (imports e 4 casos antes do `checkAsync`, linha ~1398)

**Interfaces:**
- Produz: `PURCHASE_PRICED_STATUSES: PurchaseStatusKey[]` e `brasiliaDayStart(day: string): Date`.
- Produz, em `price-history.ts`:
  - `PRICE_ROWS_SHOWN = 200` e `PRICE_HINTS = 3`;
  - `PRICE_ORDER: Prisma.PurchaseOrderItemOrderByWithRelationInput[]`;
  - `type PriceFilter = { itemId: string; from: string | null; to: string | null; supplierId: string | null }`;
  - `type PricePeriod = { from: string | null; to: string | null }`;
  - `type PriceSummary = { last: number; min: number; max: number; count: number }`;
  - `type PriceHint = { day: string | null; supplier: string | null; unitPrice: number }`;
  - `pricePeriod(de: unknown, ate: unknown): PricePeriod`;
  - `priceLinesWhere(organizationId: string, f: PriceFilter): Prisma.PurchaseOrderItemWhereInput`;
  - `priceSummary(last: number | undefined, agg: { count: number; min: number | null; max: number | null }): PriceSummary | null`.

- [ ] **Passo 1: os casos do `check:obras` (vão falhar)**

Nos imports de `scripts/check-obras.ts`:
- no import de `../src/lib/supplies/purchase-status`, acrescentar `PURCHASE_PRICED_STATUSES`;
- no import de `../src/lib/obras/dates` (o que fecha na linha 33), acrescentar `brasiliaDayStart`;
- novo import:

```ts
import {
  PRICE_HINTS,
  PRICE_ORDER,
  PRICE_ROWS_SHOWN,
  priceLinesWhere,
  pricePeriod,
  priceSummary,
} from "../src/lib/supplies/price-history";
```

Antes de `async function checkAsync(` (depois do caso "generate purchase and reasons"):

```ts
// Written here, never imported from the code under test (the mutations change it).
const PRICED = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];

check("price history: only APPROVED, ORDERED, PARTIAL and RECEIVED count; draft, both pending and canceled never", () => {
  assert.deepEqual(sorted([...PURCHASE_PRICED_STATUSES]), sorted(PRICED));
  for (const s of PURCHASE_PRICED_STATUSES) assert.ok((PURCHASE_STATUSES as readonly string[]).includes(s));
  for (const s of ["DRAFT", ...PURCHASE_PENDING_STATUSES, "CANCELED"] as const) {
    assert.ok(!PURCHASE_PRICED_STATUSES.includes(s));
  }
});

check("price history: the item's lines with a price above 0, the company on the line and on the purchase, the period in Brasília days with the last day included, the supplier when given; newest approval first", () => {
  const status = { in: PRICED };
  // A line at 0 (a gift, or a price forgotten on a purchase generated from a request) is not a price paid.
  assert.deepEqual(priceLinesWhere("org1", { itemId: "it1", from: null, to: null, supplierId: null }), {
    organizationId: "org1",
    itemId: "it1",
    unitPrice: { gt: 0 },
    purchaseOrder: { is: { organizationId: "org1", status } },
  });
  assert.deepEqual(
    priceLinesWhere("org1", { itemId: "it1", from: "2026-12-01", to: "2026-12-03", supplierId: "s1" }).purchaseOrder,
    {
      is: {
        organizationId: "org1",
        status,
        approvedAt: { gte: new Date("2026-12-01T03:00:00.000Z"), lt: new Date("2026-12-04T03:00:00.000Z") },
        supplierId: "s1",
      },
    },
  );
  // 23:30 of 01/12 in Brasília is 02:30Z of 02/12: a period starting on 02/12 starts after it.
  assert.deepEqual(
    priceLinesWhere("org1", { itemId: "it1", from: "2026-12-02", to: null, supplierId: null }).purchaseOrder,
    { is: { organizationId: "org1", status, approvedAt: { gte: new Date("2026-12-02T03:00:00.000Z") } } },
  );
  // The last day of the year runs until 03:00Z of the next year's first day.
  assert.deepEqual(
    priceLinesWhere("org1", { itemId: "it1", from: null, to: "2026-12-31", supplierId: null }).purchaseOrder,
    { is: { organizationId: "org1", status, approvedAt: { lt: new Date("2027-01-01T03:00:00.000Z") } } },
  );
  assert.deepEqual(PRICE_ORDER, [{ purchaseOrder: { approvedAt: { sort: "desc", nulls: "last" } } }, { id: "desc" }]);
  assert.equal(PRICE_ROWS_SHOWN, 200);
  assert.equal(PRICE_HINTS, 3);
});

check("price period: only a real day counts; reversed days swap; a Brasília day starts at 03:00 UTC", () => {
  assert.deepEqual(pricePeriod(undefined, undefined), { from: null, to: null });
  assert.deepEqual(pricePeriod("2026-12-01", "2026-12-07"), { from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(pricePeriod("2026-12-07", "2026-12-01"), { from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(pricePeriod("2026-02-30", "x"), { from: null, to: null });
  assert.deepEqual(pricePeriod("", "2026-12-07"), { from: null, to: "2026-12-07" });
  assert.deepEqual(pricePeriod(["2026-12-01", "2026-12-02"], 7), { from: null, to: null });
  assert.equal(brasiliaDayStart("2026-12-07").toISOString(), "2026-12-07T03:00:00.000Z");
  assert.throws(() => brasiliaDayStart("2026-13-01"));
});

check("price summary: the last is the newest line; the lowest, the highest and the count come from the whole period; nothing without prices", () => {
  assert.equal(priceSummary(undefined, { count: 0, min: null, max: null }), null);
  assert.deepEqual(priceSummary(11, { count: 4, min: 9, max: 12.5 }), { last: 11, min: 9, max: 12.5, count: 4 });
  // The lowest and the highest may be outside the 200 lines shown: they come from the aggregate, never from the rows.
  assert.deepEqual(priceSummary(100, { count: 205, min: 1, max: 500 }), { last: 100, min: 1, max: 500, count: 205 });
  assert.equal(priceSummary(11, { count: 0, min: null, max: null }), null);
});
```

Run: `npm run check:obras`
Esperado: FALHA na compilação ou no import (`price-history` não existe; `PURCHASE_PRICED_STATUSES` e
`brasiliaDayStart` não exportados).

- [ ] **Passo 2: `PURCHASE_PRICED_STATUSES`**

No fim de `src/lib/supplies/purchase-status.ts`:

```ts
/**
 * Prices paid (etapa 3 §4): approved onward, received included. A draft, a pending or a canceled purchase never
 * counts: a price that was not approved is not a price paid. The same list as posting, kept apart on purpose (each
 * rule may change alone).
 */
export const PURCHASE_PRICED_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
```

- [ ] **Passo 3: `brasiliaDayStart`**

Em `src/lib/obras/dates.ts`, logo depois de `brasiliaMonthStart`:

```ts
/** The instant Brasília day "AAAA-MM-DD" begins: 00:00 in Brasília = 03:00 UTC (no DST since 2019). */
export function brasiliaDayStart(day: string): Date {
  if (!isDay(day)) throw new Error(`invalid day: ${day}`);
  return new Date(`${day}T03:00:00Z`);
}
```

- [ ] **Passo 4: `src/lib/supplies/price-history.ts`**

```ts
/**
 * The price history of a catalog item (etapa 3 §4), without a table: the purchase lines linked to the item
 * (`itemId`) in a purchase approved onward. Pure, without "server-only": check:obras imports it, and the purchase
 * form takes its types.
 */
import type { Prisma } from "@prisma/client";
import { brasiliaDayStart, isDay } from "@/lib/obras/dates";
import { PURCHASE_PRICED_STATUSES } from "@/lib/supplies/purchase-status";

/** Lines shown on the prices screen; the summary covers the whole period. */
export const PRICE_ROWS_SHOWN = 200;
/** Prices shown under a line of the purchase form. */
export const PRICE_HINTS = 3;

const DAY_MS = 86_400_000;

/** Newest approval first; within one purchase, the newest line. The first line is "the last price". */
export const PRICE_ORDER: Prisma.PurchaseOrderItemOrderByWithRelationInput[] = [
  { purchaseOrder: { approvedAt: { sort: "desc", nulls: "last" } } },
  { id: "desc" },
];

export type PriceFilter = { itemId: string; from: string | null; to: string | null; supplierId: string | null };
export type PricePeriod = { from: string | null; to: string | null };
export type PriceSummary = { last: number; min: number; max: number; count: number };
/** One price under a line of the purchase form: the Brasília day of the approval, the supplier and the price. */
export type PriceHint = { day: string | null; supplier: string | null; unitPrice: number };

const dayOrNull = (v: unknown): string | null => (typeof v === "string" && isDay(v) ? v : null);

/** The period from `?de=&ate=`: a real day or nothing (anything else is ignored); reversed days are swapped. */
export function pricePeriod(de: unknown, ate: unknown): PricePeriod {
  const from = dayOrNull(de);
  const to = dayOrNull(ate);
  return from && to && from > to ? { from: to, to: from } : { from, to };
}

/**
 * The purchase lines that are prices paid: this item, priced above 0, in a purchase APPROVED onward, approved inside
 * the period (Brasília days, both included) and from the supplier when given. A line at 0 never counts: a gift, or a
 * price forgotten on a purchase generated from a request (5b), would be "the lowest" forever. The company goes on the
 * line and on the purchase (guia 03: a relation filter carries `organizationId` too).
 */
export function priceLinesWhere(organizationId: string, f: PriceFilter): Prisma.PurchaseOrderItemWhereInput {
  const approvedAt: Prisma.DateTimeNullableFilter = {
    ...(f.from ? { gte: brasiliaDayStart(f.from) } : {}),
    ...(f.to ? { lt: new Date(brasiliaDayStart(f.to).getTime() + DAY_MS) } : {}),
  };
  return {
    organizationId,
    itemId: f.itemId,
    unitPrice: { gt: 0 },
    purchaseOrder: {
      is: {
        organizationId,
        status: { in: PURCHASE_PRICED_STATUSES },
        ...(f.from || f.to ? { approvedAt } : {}),
        ...(f.supplierId ? { supplierId: f.supplierId } : {}),
      },
    },
  };
}

/**
 * The summary of the screen: the last price (the first line in PRICE_ORDER) and the lowest, the highest and the
 * count of the whole period (an aggregate with the same filter, so lines beyond the 200 shown count too).
 */
export function priceSummary(
  last: number | undefined,
  agg: { count: number; min: number | null; max: number | null },
): PriceSummary | null {
  if (last === undefined || agg.count === 0 || agg.min == null || agg.max == null) return null;
  return { last, min: agg.min, max: agg.max, count: agg.count };
}
```

- [ ] **Passo 5: rodar o `check:obras`**

Run: `npm run check:obras`
Esperado: `91 verificações do módulo Obras passaram.` (87 + 4).

- [ ] **Passo 6: conferir o banco local**

```bash
grep -c "^DATABASE_URL=.*localhost:5433" .env   # esperado: 1
grep -c "^DIRECT_URL=.*localhost:5433" .env     # esperado: 1
printenv DATABASE_URL DIRECT_URL | wc -l        # esperado: 0 (uma variável do shell venceria o .env no Prisma CLI)
```

- [ ] **Passo 7: o schema e a migration local**

Em `prisma/schema.prisma`, no model `PurchaseOrderItem`, depois de `@@index([organizationId, purchaseOrderId])`:

```prisma
  /// The price history of an item (etapa 3 §4) reads the lines by item.
  @@index([organizationId, itemId])
```

Gerar e aplicar no banco local (sem `migrate dev`; `S` é o scratchpad):

```bash
D=prisma/migrations/$(date -u +%Y%m%d%H%M%S)_obras_purchase_price_index
mkdir -p "$D"
npx --no-install prisma migrate diff --from-schema-datasource prisma/schema.prisma \
  --to-schema-datamodel prisma/schema.prisma --script > "$D/migration.sql"
cat "$D/migration.sql"
```

Esperado no `migration.sql`, e só isto:

```sql
-- CreateIndex
CREATE INDEX "purchase_order_items_organizationId_itemId_idx" ON "purchase_order_items"("organizationId", "itemId");
```

Depois:

```bash
{ echo "BEGIN;"; cat "$D/migration.sql"; echo "COMMIT;"; } > "$S/mig-5c.sql"
npx --no-install prisma db execute --file "$S/mig-5c.sql" --schema prisma/schema.prisma
npx --no-install prisma migrate resolve --applied "$(basename "$D")"
npx --no-install prisma generate
docker exec -i metodoai-db psql -U metodoai -d metodoai -tAc \
  "SELECT indexname FROM pg_indexes WHERE indexname = 'purchase_order_items_organizationId_itemId_idx'"
```

Esperado: a última linha imprime `purchase_order_items_organizationId_itemId_idx`.

- [ ] **Passo 8: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

```bash
git add prisma/schema.prisma prisma/migrations/*_obras_purchase_price_index src/lib/supplies/purchase-status.ts \
  src/lib/obras/dates.ts src/lib/supplies/price-history.ts scripts/check-obras.ts
git commit -F $S/commit-5c-regras.txt
```

Mensagem: `[Obras] - Cria o índice e as regras do histórico de preços`, com o corpo listando o índice, os status, o
filtro, o período e os 4 casos do `check:obras`.

---

### Task 2: A tela do histórico de preços

**Arquivos:**
- Criar: `src/lib/queries/purchase-prices.ts`
- Criar: `src/app/[locale]/app/supplies/prices/page.tsx`
- Criar: `src/components/supplies/prices-view.tsx`
- Alterar: `src/components/supplies/supplies-nav.tsx`
- Alterar: `src/messages/pt.json` e `src/messages/en.json` (`supplies.nav.prices` e o grupo `supplies.prices`)

**Interfaces:**
- Consome (Task 1): `PRICE_ORDER`, `PRICE_ROWS_SHOWN`, `PRICE_HINTS`, `priceLinesWhere`, `priceSummary`, `pricePeriod`
  e os tipos `PriceFilter`, `PricePeriod`, `PriceSummary` e `PriceHint`.
- Produz, em `purchase-prices.ts`:
  - `type PriceRow = { id: string; purchaseId: string; code: string | null; approvedAt: Date | null; supplier: string | null; quantity: number; unitPrice: number; obra: { id: string; label: string } | null }`;
  - `type PriceHistory = { item: { id: string; label: string; unit: string | null }; rows: PriceRow[]; total: number; summary: PriceSummary | null }`;
  - `priceHistory(organizationId: string, f: PriceFilter, opts: { withObra: boolean }): Promise<PriceHistory | null>`;
  - `recentItemPrices(organizationId: string, itemId: string): Promise<PriceHint[]>` (usada na Task 3);
  - `pricedItemOptions(organizationId: string): Promise<{ id: string; label: string }[]>`;
  - `priceSupplierOptions(organizationId: string): Promise<{ id: string; name: string }[]>`.

- [ ] **Passo 1: `src/lib/queries/purchase-prices.ts`**

```ts
import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { brasiliaDay } from "@/lib/obras/dates";
import { PURCHASE_PRICED_STATUSES } from "@/lib/supplies/purchase-status";
import {
  PRICE_HINTS,
  PRICE_ORDER,
  PRICE_ROWS_SHOWN,
  priceLinesWhere,
  priceSummary,
  type PriceFilter,
  type PriceHint,
  type PriceSummary,
} from "@/lib/supplies/price-history";

export type PriceRow = {
  /** The purchase line. */
  id: string;
  purchaseId: string;
  code: string | null;
  approvedAt: Date | null;
  supplier: string | null;
  quantity: number;
  unitPrice: number;
  /** Only with `withObra` (the Obras screen); otherwise not even read. */
  obra: { id: string; label: string } | null;
};

export type PriceHistory = {
  item: { id: string; label: string; unit: string | null };
  rows: PriceRow[];
  /** Every line of the period, the ones beyond the rows shown included. */
  total: number;
  summary: PriceSummary | null;
};

const itemLabel = (i: { code: string | null; description: string }) =>
  i.code ? `${i.code} · ${i.description}` : i.description;

/**
 * The newest `take` price lines. The purchase, the supplier and the obra are read apart with `id in` (a nested
 * to-one select takes no company filter, guia 03); the obra only with `withObra`.
 */
async function readPriceRows(
  db: TenantDb,
  where: Prisma.PurchaseOrderItemWhereInput,
  take: number,
  withObra: boolean,
): Promise<PriceRow[]> {
  const lines = await db.purchaseOrderItem.findMany({
    where,
    orderBy: PRICE_ORDER,
    take,
    select: { id: true, purchaseOrderId: true, quantity: true, unitPrice: true },
  });
  if (lines.length === 0) return [];
  const purchases = await db.purchaseOrder.findMany({
    where: { id: { in: [...new Set(lines.map((l) => l.purchaseOrderId))] } },
    select: { id: true, code: true, approvedAt: true, supplierId: true, obraId: true },
  });
  const supplierIds = [...new Set(purchases.flatMap((p) => (p.supplierId ? [p.supplierId] : [])))];
  const obraIds = withObra ? [...new Set(purchases.flatMap((p) => (p.obraId ? [p.obraId] : [])))] : [];
  const [suppliers, obras] = await Promise.all([
    supplierIds.length
      ? db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    obraIds.length
      ? db.obra.findMany({ where: { id: { in: obraIds } }, select: { id: true, code: true, name: true } })
      : Promise.resolve([]),
  ]);
  const purchaseById = new Map(purchases.map((p) => [p.id, p]));
  const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
  const obraLabel = new Map(obras.map((o) => [o.id, `${o.code} · ${o.name}`]));
  return lines.map((l) => {
    const p = purchaseById.get(l.purchaseOrderId);
    const label = p?.obraId ? obraLabel.get(p.obraId) : undefined;
    return {
      id: l.id,
      purchaseId: l.purchaseOrderId,
      code: p?.code ?? null,
      approvedAt: p?.approvedAt ?? null,
      supplier: p?.supplierId ? (supplierName.get(p.supplierId) ?? null) : null,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      obra: label && p?.obraId ? { id: p.obraId, label } : null,
    };
  });
}

/**
 * The prices screen (etapa 3 §4): null when the item is not this company's. Up to 200 lines, newest approval first;
 * the lowest, the highest and the count come from an aggregate with the same filter, over the whole period. The rows
 * and the aggregate are two statements: under READ COMMITTED a transaction would not make them one snapshot either,
 * and a purchase approved in between only shows on the next load.
 */
export async function priceHistory(
  organizationId: string,
  f: PriceFilter,
  opts: { withObra: boolean },
): Promise<PriceHistory | null> {
  const db = tenantDb(organizationId);
  const item = await db.supplyItem.findFirst({
    where: { id: f.itemId },
    select: { id: true, code: true, description: true, unit: true },
  });
  if (!item) return null;
  const where = priceLinesWhere(organizationId, f);
  const [rows, agg] = await Promise.all([
    readPriceRows(db, where, PRICE_ROWS_SHOWN, opts.withObra),
    db.purchaseOrderItem.aggregate({
      where,
      _count: { _all: true },
      _min: { unitPrice: true },
      _max: { unitPrice: true },
    }),
  ]);
  const total = agg._count._all;
  return {
    item: { id: item.id, label: itemLabel(item), unit: item.unit },
    rows,
    total,
    summary: priceSummary(rows[0]?.unitPrice, {
      count: total,
      min: agg._min.unitPrice == null ? null : Number(agg._min.unitPrice),
      max: agg._max.unitPrice == null ? null : Number(agg._max.unitPrice),
    }),
  };
}

/** The last 3 prices paid for an item, for the purchase form (etapa 3 §4): never the obra. */
export async function recentItemPrices(organizationId: string, itemId: string): Promise<PriceHint[]> {
  const where = priceLinesWhere(organizationId, { itemId, from: null, to: null, supplierId: null });
  const rows = await readPriceRows(tenantDb(organizationId), where, PRICE_HINTS, false);
  return rows.map((r) => ({
    day: r.approvedAt ? brasiliaDay(r.approvedAt) : null,
    supplier: r.supplier,
    unitPrice: r.unitPrice,
  }));
}

/** The items with at least one price paid (active or not; above 0, as priceLinesWhere), for the screen's select. */
export async function pricedItemOptions(organizationId: string): Promise<{ id: string; label: string }[]> {
  const db = tenantDb(organizationId);
  const groups = await db.purchaseOrderItem.groupBy({
    by: ["itemId"],
    where: {
      organizationId,
      itemId: { not: null },
      unitPrice: { gt: 0 },
      purchaseOrder: { is: { organizationId, status: { in: PURCHASE_PRICED_STATUSES } } },
    },
  });
  const ids = groups.flatMap((g) => (g.itemId ? [g.itemId] : []));
  if (ids.length === 0) return [];
  const items = await db.supplyItem.findMany({
    where: { id: { in: ids } },
    orderBy: { description: "asc" },
    select: { id: true, code: true, description: true },
    take: 2000,
  });
  return items.map((i) => ({ id: i.id, label: itemLabel(i) }));
}

/** Every supplier of the company (inactive too: an old price may be theirs), for the screen's filter. */
export async function priceSupplierOptions(organizationId: string): Promise<{ id: string; name: string }[]> {
  return tenantDb(organizationId).supplier.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
    take: 1000,
  });
}
```

- [ ] **Passo 2: `src/components/supplies/prices-view.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import type { PricePeriod } from "@/lib/supplies/price-history";
import type { PriceHistory } from "@/lib/queries/purchase-prices";

const fieldClass =
  "h-10 rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";
const approvedOn = (d: Date | null) => (d ? d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—");
const qty = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

/**
 * The prices paid for a catalog item (etapa 3 §4). The filters are a GET form, so the URL keeps them
 * (`?item=&de=&ate=&fornecedor=`). The obra column only when the page asked for it (`withObra`: the Obras screen).
 */
export async function PricesView({
  items,
  suppliers,
  itemId,
  period,
  supplierId,
  history,
  withObra,
}: {
  items: { id: string; label: string }[];
  suppliers: { id: string; name: string }[];
  itemId: string | null;
  period: PricePeriod;
  supplierId: string | null;
  history: PriceHistory | null;
  withObra: boolean;
}) {
  const t = await getTranslations("supplies.prices");
  const filtered = Boolean(period.from || period.to || supplierId);

  return (
    <div className="flex flex-col gap-4">
      {items.length === 0 && !itemId ? (
        <p className="text-sm text-muted-foreground" data-price-state="no-items">
          {t("noItems")}
        </p>
      ) : (
        <form method="get" className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
            <label htmlFor="price-item" className="text-xs text-muted-foreground">
              {t("item")}
            </label>
            <select id="price-item" name="item" required defaultValue={itemId ?? ""} className={fieldClass}>
              <option value="" disabled>
                {t("pickItem")}
              </option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="price-from" className="text-xs text-muted-foreground">
              {t("from")}
            </label>
            <input id="price-from" type="date" name="de" defaultValue={period.from ?? ""} className={fieldClass} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="price-to" className="text-xs text-muted-foreground">
              {t("to")}
            </label>
            <input id="price-to" type="date" name="ate" defaultValue={period.to ?? ""} className={fieldClass} />
          </div>
          <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
            <label htmlFor="price-supplier" className="text-xs text-muted-foreground">
              {t("supplier")}
            </label>
            <select id="price-supplier" name="fornecedor" defaultValue={supplierId ?? ""} className={fieldClass}>
              <option value="">{t("allSuppliers")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonVariants()}>
            {t("apply")}
          </button>
          {itemId && filtered ? (
            <Link
              href={{ pathname: "/app/supplies/prices", query: { item: itemId } }}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("clear")}
            </Link>
          ) : null}
        </form>
      )}

      {!itemId ? (
        items.length > 0 ? <p className="text-sm text-muted-foreground">{t("pickItem")}</p> : null
      ) : !history ? (
        <p className="text-sm text-muted-foreground" data-price-state="not-found">
          {t("itemNotFound")}
        </p>
      ) : (
        <section className="flex flex-col gap-3" data-price-item={history.item.id}>
          <h2 className="text-lg font-semibold">{history.item.label}</h2>
          {history.summary ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ["last", history.summary.last],
                  ["min", history.summary.min],
                  ["max", history.summary.max],
                ] as const
              ).map(([key, value]) => (
                <div
                  key={key}
                  className="rounded-xl border border-border bg-card p-4"
                  data-summary={key}
                  data-value={value.toFixed(2)}
                >
                  <p className="text-xs text-muted-foreground">{t(key)}</p>
                  <p className="text-xl font-semibold tabular-nums">{formatBRL(value)}</p>
                </div>
              ))}
              <div className="rounded-xl border border-border bg-card p-4" data-summary="count" data-value={history.total}>
                <p className="text-xs text-muted-foreground">{t("count")}</p>
                <p className="text-xl font-semibold tabular-nums">{history.total}</p>
              </div>
            </div>
          ) : null}
          {history.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-price-state="empty">
              {t("empty")}
            </p>
          ) : (
            <>
              {history.total > history.rows.length ? (
                <p className="text-sm text-muted-foreground" data-price-truncated={history.total}>
                  {t("truncated", { shown: history.rows.length, total: history.total })}
                </p>
              ) : null}
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t("colDate")}</th>
                      <th className="px-3 py-2 font-medium">{t("colPurchase")}</th>
                      <th className="px-3 py-2 font-medium">{t("colSupplier")}</th>
                      {withObra ? <th className="px-3 py-2 font-medium">{t("colObra")}</th> : null}
                      <th className="px-3 py-2 text-right font-medium">{t("colQty")}</th>
                      <th className="px-3 py-2 text-right font-medium">{t("colPrice")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.rows.map((r) => (
                      <tr
                        key={r.id}
                        className="border-t border-border"
                        data-price-row={r.id}
                        data-price={r.unitPrice.toFixed(2)}
                      >
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums">{approvedOn(r.approvedAt)}</td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <Link href={`/app/supplies/purchases/${r.purchaseId}`} className="text-brand hover:underline">
                            {`OC ${r.code ?? "—"}`}
                          </Link>
                        </td>
                        <td className="px-3 py-2">{r.supplier ?? t("noSupplier")}</td>
                        {withObra ? (
                          <td className="px-3 py-2" data-obra={r.obra?.id}>
                            {r.obra?.label ?? "—"}
                          </td>
                        ) : null}
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          {qty.format(r.quantity)}
                          {history.item.unit ? ` ${history.item.unit}` : ""}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatBRL(r.unitPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
```

- [ ] **Passo 3: `src/app/[locale]/app/supplies/prices/page.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { priceHistory, pricedItemOptions, priceSupplierOptions } from "@/lib/queries/purchase-prices";
import { pricePeriod } from "@/lib/supplies/price-history";
import { PricesView } from "@/components/supplies/prices-view";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** One id from the query string: a repeated parameter arrives as an array and counts as absent. */
const oneId = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 64 ? v : null);

/**
 * The price history (etapa 3 §4): the prices paid for a catalog item, for Suprimentos. The obra of each price only
 * for a member with the Obras screen (the 3b rule): without it, the query does not even read the obra.
 */
export default async function PurchasePricesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ item?: string; de?: string; ate?: string; fornecedor?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.prices");
  const sp = await searchParams;
  const itemId = oneId(sp.item);
  const supplierId = oneId(sp.fornecedor);
  const period = pricePeriod(sp.de, sp.ate);
  const withObra = canUseScreen(ctx, "obras");
  const [items, suppliers, history] = await Promise.all([
    pricedItemOptions(ctx.organizationId),
    priceSupplierOptions(ctx.organizationId),
    itemId ? priceHistory(ctx.organizationId, { itemId, ...period, supplierId }, { withObra }) : Promise.resolve(null),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
      </div>
      <PricesView
        items={items}
        suppliers={suppliers}
        itemId={itemId}
        period={period}
        supplierId={supplierId}
        history={history}
        withObra={withObra}
      />
    </div>
  );
}
```

- [ ] **Passo 4: a subaba "Preços"**

Em `src/components/supplies/supplies-nav.tsx`:
- em `SECTION_ROOTS`, depois de `"/app/supplies/approvals",`: `"/app/supplies/prices",`;
- `PURCHASE_PATHS` vira
  `["/app/supplies/purchases", "/app/supplies/requests", "/app/supplies/approvals", "/app/supplies/prices"]`;
- nas `subs` de Compras, depois da linha de `approvals`:

```tsx
      { href: "/app/supplies/prices", label: t("nav.prices"), active: pathname.startsWith("/app/supplies/prices") },
```

A subaba aparece sempre em Compras: a área inteira já exige a tela `supplies`.

- [ ] **Passo 5: o i18n**

Com `node $S/add-i18n-obj.js` (ou o Edit tool), nas duas línguas:

| Chave | pt | en |
|---|---|---|
| `supplies.nav.prices` | Preços | Prices |
| `supplies.prices.title` | Histórico de preços | Price history |
| `supplies.prices.subtitle` | Quanto já foi pago por item, nas compras aprovadas em diante. | What was paid per item, in purchases from approval on. |
| `supplies.prices.item` | Item | Item |
| `supplies.prices.pickItem` | Escolha um item para ver os preços pagos. | Choose an item to see the prices paid. |
| `supplies.prices.noItems` | Nenhum item do catálogo tem preço pago ainda. Os preços aparecem quando uma compra com o item é aprovada. | No catalog item has a price paid yet. Prices show up once a purchase with the item is approved. |
| `supplies.prices.from` | De | From |
| `supplies.prices.to` | Até | To |
| `supplies.prices.supplier` | Fornecedor | Supplier |
| `supplies.prices.allSuppliers` | Todos | All |
| `supplies.prices.apply` | Ver preços | Show prices |
| `supplies.prices.clear` | Limpar filtros | Clear filters |
| `supplies.prices.itemNotFound` | Item não encontrado. | Item not found. |
| `supplies.prices.empty` | Nenhum preço pago no período. | No price paid in the period. |
| `supplies.prices.last` | Último | Last |
| `supplies.prices.min` | Menor | Lowest |
| `supplies.prices.max` | Maior | Highest |
| `supplies.prices.count` | Preços no período | Prices in the period |
| `supplies.prices.truncated` | Mostrando os {shown} mais recentes de {total}. O último, o menor e o maior consideram todos. | Showing the {shown} most recent of {total}. Last, lowest and highest consider them all. |
| `supplies.prices.colDate` | Aprovação | Approval |
| `supplies.prices.colPurchase` | Compra | Purchase |
| `supplies.prices.colSupplier` | Fornecedor | Supplier |
| `supplies.prices.colObra` | Obra | Project |
| `supplies.prices.colQty` | Quantidade | Quantity |
| `supplies.prices.colPrice` | Preço unitário | Unit price |
| `supplies.prices.noSupplier` | Sem fornecedor | No supplier |

São 26 chaves (1 + 25). Conferir a paridade: as duas contagens iguais.

- [ ] **Passo 6: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde; o `check:page-guards` conta a página nova.

Mensagem: `[Obras] - Cria a tela do histórico de preços` (consultas, página, componente, subaba e i18n).

---

### Task 3: Os últimos preços na compra e as solicitações abertas na obra

**Arquivos:**
- Criar: `src/app/actions/purchase-prices.ts`
- Alterar: `src/components/supplies/purchase-form.tsx`
- Alterar: `src/lib/queries/purchase-requests.ts` (depois de `listPurchaseRequests`)
- Alterar: `src/app/[locale]/app/obras/[id]/page.tsx`
- Alterar: `src/messages/pt.json` e `src/messages/en.json` (4 chaves em `supplies.purchases` e 1 em `obras.general`)

**Interfaces:**
- Consome (Task 2): `recentItemPrices(organizationId, itemId): Promise<PriceHint[]>`; (Task 1) o tipo `PriceHint`.
- Produz:
  - `itemRecentPrices(itemId: string): Promise<PriceHintsResult>`, com
    `PriceHintsResult = { ok: true; hints: PriceHint[] } | { ok: false; error: "unauthorized" | "invalid" }`;
  - `countOpenObraRequests(organizationId: string, obraId: string): Promise<number>`.

- [ ] **Passo 1: `src/app/actions/purchase-prices.ts`**

```ts
"use server";

import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { recentItemPrices } from "@/lib/queries/purchase-prices";
import type { PriceHint } from "@/lib/supplies/price-history";

export type PriceHintsResult = { ok: true; hints: PriceHint[] } | { ok: false; error: "unauthorized" | "invalid" };

const isId = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 64;

/**
 * The last 3 prices paid for a catalog item (etapa 3 §4), shown under a line of the purchase form. Read only, for the
 * supplies screen (canUseScreen checks the module too). Another company's item reads as no price at all.
 */
export async function itemRecentPrices(itemId: string): Promise<PriceHintsResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return { ok: false, error: "unauthorized" };
  if (!isId(itemId)) return { ok: false, error: "invalid" };
  return { ok: true, hints: await recentItemPrices(ctx.organizationId, itemId) };
}
```

- [ ] **Passo 2: as dicas no `purchase-form.tsx`**

O import do React vira `import { useEffect, useMemo, useRef, useState, useTransition } from "react";`. Imports,
depois do import de `@/app/actions/purchases`:

```tsx
import { itemRecentPrices } from "@/app/actions/purchase-prices";
import { formatDay } from "@/lib/obras/dates";
import type { PriceHint } from "@/lib/supplies/price-history";
```

Depois do `selectCls`, fora do componente:

```tsx
type HintMap = Record<string, PriceHint[] | "loading" | "error">;

/** Asks the last prices of one item and stores the answer (etapa 3 §4); the caller marks it "loading" first. */
function askHints(itemId: string, setHints: React.Dispatch<React.SetStateAction<HintMap>>) {
  itemRecentPrices(itemId).then(
    (res) => setHints((h) => ({ ...h, [itemId]: res.ok ? res.hints : "error" })),
    () => setHints((h) => ({ ...h, [itemId]: "error" })),
  );
}
```

Depois da linha do `itemById`:

```tsx
  // The last 3 prices paid for each item (etapa 3 §4): asked once per item while the form is open (again only after
  // an error), keyed by item, so two lines with the same item share one answer. The items already on the lines of an
  // edited purchase are asked on mount, marked "loading" from the first render (no setState inside the effect).
  const initialItemIds = useMemo(
    () => [...new Set((initial?.items ?? []).flatMap((i) => (i.itemId ? [i.itemId] : [])))],
    [initial],
  );
  const [hints, setHints] = useState<HintMap>(() =>
    Object.fromEntries(initialItemIds.map((id) => [id, "loading" as const])),
  );
  useEffect(() => {
    for (const id of initialItemIds) askHints(id, setHints);
  }, [initialItemIds]);
  function loadHints(itemId: string) {
    const known = hints[itemId];
    if (known !== undefined && known !== "error") return;
    setHints((h) => ({ ...h, [itemId]: "loading" }));
    askHints(itemId, setHints);
  }
```

Em produção, uma consulta por item. No `npm run dev`, o React Strict Mode roda o efeito duas vezes e pode repetir a
consulta dos itens iniciais; é só leitura e a segunda resposta é igual.

No fim de `pickItem`, depois do `patchRow(...)`:

```tsx
    if (itemId) loadHints(itemId);
```

No `rows.map`, depois de `const lineTotal = ...`:

```tsx
            const hint = r.itemId ? hints[r.itemId] : undefined;
```

E, dentro do `<div key={r.key} ...>`, depois do último `<div className="flex items-center justify-between gap-2 sm:col-span-3">…</div>`:

```tsx
                {hint !== undefined ? (
                  <p className="text-xs text-muted-foreground sm:col-span-12" data-price-hints={r.itemId}>
                    {hint === "loading"
                      ? t("hintsLoading")
                      : hint === "error"
                        ? t("hintsError")
                        : hint.length === 0
                          ? t("hintsNone")
                          : `${t("hintsLabel")} ${hint
                              .map(
                                (p) =>
                                  `${p.day ? formatDay(p.day) : "—"} · ${p.supplier ?? t("noSupplier")} · ${brl.format(p.unitPrice)}`,
                              )
                              .join("; ")}`}
                  </p>
                ) : null}
```

`formatDay("2026-12-05")` lê o dia em UTC e mostra `05/12/2026`. As linhas que já vêm com item na edição mostram as
dicas desde a abertura (Decisão 7).

- [ ] **Passo 3: `countOpenObraRequests`**

Em `src/lib/queries/purchase-requests.ts`, depois de `listPurchaseRequests`:

```ts
/**
 * The obra's open requests, for its Geral (etapa 3 §4): stored OPEN with a line still to buy, the same rule as the
 * "A comprar" filter (a fulfilled request is not open).
 */
export async function countOpenObraRequests(organizationId: string, obraId: string): Promise<number> {
  return tenantDb(organizationId).purchaseRequest.count({
    where: { ...filterWhere(organizationId, "PENDING"), obraId },
  });
}
```

- [ ] **Passo 4: o card no Geral da obra**

Em `src/app/[locale]/app/obras/[id]/page.tsx`:
- o import de `@/lib/queries/purchase-requests` vira
  `import { countOpenObraRequests, listObraRequests, obraPurchases } from "@/lib/queries/purchase-requests";`;
- depois do bloco `const links = …`:

```tsx
  // Open purchase requests (etapa 3 §4): only with the company having Suprimentos; DORMANT hides it, the data stays.
  const openRequests = tab === "geral" && hasSupplies ? await countOpenObraRequests(ctx.organizationId, id) : null;
```

- a condição da grade de vínculos vira
  `{links?.finance || links?.purchases || links?.openTasks != null || openRequests != null ? (`;
- dentro dela, `links.finance`, `links.purchases` e `links.openTasks` viram `links?.finance`, `links?.purchases` e
  `links?.openTasks` (o `links` deixa de ser estreitado pela condição), inclusive no `{links.finance ? (` do link
  "Novo lançamento";
- na lista de cards, antes da linha das tarefas:

```tsx
                    ...(openRequests != null ? [[t("general.requestsOpen"), String(openRequests)]] : []),
```

- [ ] **Passo 5: o i18n**

| Chave | pt | en |
|---|---|---|
| `supplies.purchases.hintsLabel` | Últimos preços pagos: | Last prices paid: |
| `supplies.purchases.hintsLoading` | Buscando os últimos preços… | Loading the last prices… |
| `supplies.purchases.hintsNone` | Nenhum preço pago ainda para este item. | No price paid for this item yet. |
| `supplies.purchases.hintsError` | Não foi possível ler os últimos preços. | Could not load the last prices. |
| `obras.general.requestsOpen` | Solicitações de compra abertas | Open purchase requests |

São 5 chaves. Com as 26 da Task 2: 4289 + 31 = **4320** dos dois lados.

- [ ] **Passo 6: conferir e fazer o commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

Mensagem: `[Obras] - Mostra os últimos preços na compra e as solicitações abertas na obra`.

---

### Task 4: Ponta a ponta, mutações, documentação e PR

**Arquivos:**
- Criar (scratchpad, fora do repositório): `obras-5c-e2e.ts`, `mut-5c.js`, `mut-5c.sh`, `pr-5c-body.md`
- Alterar:
  - `docs/guia/03-multi-tenancy.md` (item novo depois do item do código da compra, que termina em "rede.", linha 279);
  - `docs/guia/04-modulos-e-permissoes.md` (parágrafo novo depois do item "Cronograma:" da solicitação, linha 413,
    antes do "Gating cross-módulo");
  - `docs/guia/06-antes-de-commitar.md` (parágrafo do `check:obras`, linhas 388 a 392);
  - `README.md` (linha 29 da tabela; §7, item novo depois do da solicitação, linha 250; §8, bloco depois do do PR 5b);
  - `src/config/modules.ts` (o `tagline` de Suprimentos, linha 109);
  - `CLAUDE.md` (4289 → 4320);
  - este plano (o resultado da execução, no fim desta Task).

- [ ] **Passo 1: o ponta a ponta**

`obras-5c-e2e.ts`, na mesma estrutura do `obras-5b-e2e.ts`:
- modos `criar` / `testar` / `limpar`, com os ids num `<scratchpad>/obras-5c-ids.json`, e `E2E_ONLY`/`E2E_REPEAT`;
- grava só no Postgres local: para logo no começo se `DATABASE_URL` ou `DIRECT_URL` não for `localhost:5433`;
- páginas lidas com cookie de `sealSession` (`html()`, e `redirect: "manual"` para conferir o `Location`);
- a action `itemRecentPrices` chamada pelo id do `.next/dev/server/server-reference-manifest.json`, **postada em
  `/app/supplies/purchases/new`** (a página cujo bundle tem a action, lição do 5a);
- os status, os preços e as datas esperados escritos no próprio teste, nunca importados do código testado.

Dados no Postgres local (todos sintéticos; as compras gravadas direto, com `approvedAt` fixo):
- **Empresa A** com `supplies` e `obras`. Pessoas: dono (OWNER), comp (MEMBER com `["supplies"]`), enc (MEMBER com
  `["obras"]`). Fornecedores S1 (ativo) e S2 (inativo). Obras A1 e A2. Itens I1, I2, I3 e I4.
- **Compras da A com o I1** (uma linha cada):

| Compra | Status | `approvedAt` (UTC) | Dia em Brasília | Fornecedor | Obra | Qtd | Preço |
|---|---|---|---|---|---|---|---|
| P1 | RECEIVED | 2026-11-10T13:00Z | 10/11 | S1 | A1 | 5 | 10,00 |
| P2 | APPROVED | 2026-12-02T02:30Z | **01/12** (23:30) | S2 | — | 2 | 12,50 |
| P3 | ORDERED | 2026-12-03T18:00Z | 03/12 | S1 | A1 | 1,5 | 9,00 |
| P4 | PARTIAL | 2026-12-05T12:00Z | 05/12 | — | — | 3 | 11,00 |
| P5 | DRAFT | — | — | S1 | — | 1 | 1,00 |
| P6 | PENDING_MANAGER | — | — | S1 | — | 1 | 2,00 |
| P7 | PENDING_DIRECTOR | — | — | S1 | — | 1 | 3,00 |
| P8 | CANCELED | 2026-12-04T12:00Z | 04/12 | S1 | — | 1 | 4,00 |
| P10 | APPROVED | 2026-12-06T15:00Z | 06/12 | S1 | — | 1 | **0,00** |

  P5 a P8 também têm uma linha do **I2** (por isso o I2 nunca tem preço). **P9** (RECEIVED, 2026-12-06T12:00Z) tem
  uma linha **livre** (`itemId` nulo) com a mesma descrição do I1 e preço 0,50. A **P10** é a mais nova: se a linha a
  0 entrasse, seria "o último" e "o menor". A P10 também tem a única linha do **I5**, a 0,00. O I3 não tem compra.
- **I4:** 41 compras RECEIVED, aprovadas em dias seguidos a partir de 2026-10-01T15:00Z, com 5 linhas do I4 cada
  (205 linhas). Todas a 100,00, menos duas linhas da compra **mais antiga**: 1,00 e 500,00. As 200 mostradas são as
  das 40 compras mais novas, então o menor e o maior ficam fora da tabela.
- **Solicitações da A1** (gravadas direto): R1 `OPEN` com 1 linha livre; R2 `OPEN` com 2 linhas, uma ligada a uma
  linha de compra (rascunho, sem item); R3 `OPEN` com a única linha ligada; R4 `REFUSED`, R5 `CANCELED` e R6
  `CLOSED`, com linhas livres. R7 `OPEN` com linha livre, na **A2**.
- **Empresa B** com `supplies`: dono B, fornecedor SB, item IB e uma compra RECEIVED do IB a 99,00.
- **Empresa C** com `obras` e com `supplies` **DORMANT**: dono C, obra C1 e uma solicitação `OPEN` com linha livre
  (gravada direto, de quando o módulo estava ativo).

| # | Caso | Esperado |
|---|---|---|
| 1 | O dono abre `?item=<I1>`. | 4 linhas, nesta ordem: P4, P3, P2, P1. Nenhuma de P5 a P10 (a P10 tem preço 0). Resumo: último 11,00, menor 9,00, maior 12,50 e contagem 4. |
| 2 | Período: `de=2026-12-02&ate=2026-12-03`; `de=2026-12-01&ate=2026-12-01`; invertido (`de=2026-12-03&ate=2026-12-02`); `de=2026-02-30`; `ate=2026-12-04`. | Só P3 (o P2 foi aprovado às 23:30 de 01/12 em Brasília); só P2; só P3; as 4 (o dia inválido é ignorado); P3, P2 e P1. |
| 3 | Fornecedor: S1; S2 (inativo); SB (da empresa B). | P3 e P1 (último 9,00, menor 9,00, maior 10,00); só P2, e o S2 aparece no select; nenhuma linha (`data-price-state="empty"`) e sem resumo. |
| 4 | A obra: o dono e o comp abrem `?item=<I1>`. | O dono vê a coluna Obra, com `data-obra` da A1 em P1 e P3. O comp não vê a coluna, e nem o id nem o nome da A1 aparecem no HTML. |
| 5 | O comp abre `/app/supplies/prices` e `/app/supplies/purchases`. | O select tem o I1 e o I4, nunca o I2, o I3, o I5 (só linha a 0) nem o IB. As subabas de Compras têm o link `/app/supplies/prices`. |
| 6 | Acesso: o enc e o dono C abrem a tela e chamam a action. | O enc vai para `/app` (sem a tela `supplies`); o dono C, para `/app/loja` (módulo DORMANT). A action responde `unauthorized` aos dois. |
| 7 | Isolamento: o dono B abre `?item=<I1>` e `?item=<IB>`, e chama a action com o I1. O comp chama a action com o IB. | Com o I1, "Item não encontrado" (`data-price-state="not-found"`), sem "12,50" nem a descrição do I1. Com o IB, uma linha a 99,00. A action devolve `hints: []` nos dois sentidos. |
| 8 | A action, pelo comp: I1, I3, `""` e um id de 65 caracteres. | I1: 3 dicas, P4 (`2026-12-05`, sem fornecedor, 11), P3 (`2026-12-03`, S1, 9) e P2 (`2026-12-01`, S2, 12,5), sem obra e sem a P10. I3: `[]`. Os dois últimos: `invalid`. |
| 9 | O dono abre `?item=<I4>`. | 200 linhas, `data-price-truncated="205"`, último 100,00, menor 1,00, maior 500,00 e contagem 205. |
| 10 | O Geral da A1 pelo dono e pelo enc; o da C1 pelo dono C. | Na A1, "Solicitações de compra abertas" com **2** (R1 e R2), para os dois. Na C1, o card não aparece. |

Cada caso que falha aparece com ✗. No fim, "casos que caíram:" e "de 10 casos". O modo `limpar` apaga tudo o que o
`criar` gravou (as compras antes das solicitações, por causa do `requestItemId`) e as pessoas pelo e-mail.

Run (com o servidor local no ar, `npm run dev`):

```bash
npx --no-install tsx --env-file=.env $S/obras-5c-e2e.ts criar $S/obras-5c-ids.json
npx --no-install tsx --env-file=.env $S/obras-5c-e2e.ts testar $S/obras-5c-ids.json
npx --no-install tsx --env-file=.env $S/obras-5c-e2e.ts limpar $S/obras-5c-ids.json
```

Esperado: `10 de 10 casos`, e depois do `limpar` nenhuma empresa `ob5c-e2e-*` no banco local.

- [ ] **Passo 2: as mutações**

`mut-5c.js` aplica uma mutação (troca de texto conferida: exatamente uma ocorrência), `mut-5c.sh` roda, para cada
uma, o `check:obras` e uma rodada inteira do e2e, e volta o arquivo. No fim, o diff de `src`, `scripts` e `prisma`
tem de ficar vazio.

| # | Mutação | Tem de cair em |
|---|---|---|
| 1 | `PURCHASE_PRICED_STATUSES` com `DRAFT` | check:obras; caso 1 |
| 2 | `PURCHASE_PRICED_STATUSES` sem `RECEIVED` | check:obras; casos 1 e 8 |
| 3 | `priceLinesWhere` sem o `itemId` | check:obras; casos 1 e 9 |
| 4 | o fim do período sem o dia a mais (`lt` no começo do próprio `ate`) | check:obras; caso 2 |
| 5 | o período em UTC (`T00:00:00Z` no `brasiliaDayStart`) | check:obras; caso 2 |
| 6 | `pricePeriod` sem a troca dos dias invertidos | check:obras; caso 2 |
| 7 | `PRICE_ORDER` ascendente | check:obras; casos 1 e 8 |
| 8 | o menor e o maior das linhas mostradas, não do `aggregate` | caso 9 |
| 9 | `priceHistory` lê a obra sem o `withObra` | caso 4 |
| 10 | a action sem o `canUseScreen` | caso 6 |
| 11 | a página sem o `guardArea` | check:page-guards; caso 6 |
| 12 | `pricedItemOptions` sem o filtro de status | caso 5 |
| 13 | o filtro de fornecedor ignorado | caso 3 |
| 14 | `recentItemPrices` com `PRICE_ROWS_SHOWN` no lugar de `PRICE_HINTS` | caso 8 |
| 15 | o item lido com o `prisma` cru, sem a empresa | caso 7 |
| 16 | `countOpenObraRequests` sem o `obraId` | caso 10 |
| 17 | `countOpenObraRequests` só com `status: "OPEN"` (sem a linha livre) | caso 10 |
| 18 | o card sem o `hasSupplies` | caso 10 |
| 19 | sem o `unitPrice: { gt: 0 }`, no `priceLinesWhere` e no `pricedItemOptions` (duas trocas) | check:obras; casos 1, 5 e 8 |

Se uma cair só às vezes, rodar o caso dela 10 vezes seguidas (`E2E_ONLY=<n> E2E_REPEAT=10`), como no 5b.

- [ ] **Passo 3: a documentação**

**Guia 03**, item novo depois do item do código da compra (o que termina em "rede."):

```markdown
- O histórico de preços ([src/lib/queries/purchase-prices.ts](../../src/lib/queries/purchase-prices.ts)) lê
  `purchaseOrderItem` pelo `tenantDb`, com o filtro montado em `priceLinesWhere`
  ([src/lib/supplies/price-history.ts](../../src/lib/supplies/price-history.ts)): a empresa vai na linha **e** no
  filtro de relação (`purchaseOrder: { is: { organizationId, … } }`). A compra, o fornecedor, a obra e o item são
  lidos à parte, com `id in`; o menor, o maior e a contagem saem de um `aggregate` com o mesmo `where`. Índice
  `purchase_order_items(organizationId, itemId)`.
```

**Guia 04**, parágrafo novo antes do "Gating cross-módulo":

```markdown
**Histórico de preços** ([src/lib/queries/purchase-prices.ts](../../src/lib/queries/purchase-prices.ts)). Subaba
Preços de Compras (`/app/supplies/prices`, tela `supplies`): os preços pagos por um item do catálogo, só de compras
`APPROVED`, `ORDERED`, `PARTIAL` ou `RECEIVED` (`PURCHASE_PRICED_STATUSES`). Linha sem item ou com preço zero não
entra.

- **Até 200**, da aprovação mais recente à mais velha. O último, o menor e o maior valem para o período inteiro, e
  um aviso aparece quando há mais de 200.
- **Filtros:** período (o dia de Brasília da aprovação, os dois dias incluídos) e fornecedor.
- **A obra** só para quem também tem a tela `obras`: sem ela, a consulta nem lê a obra.
- **No formulário da compra**, os 3 últimos preços de cada item escolhido, e na edição também os dos itens que já
  vêm nas linhas (action `itemRecentPrices`, tela `supplies`).
- **No Geral da obra**, "Solicitações de compra abertas": gravadas `OPEN` e com linha ainda a comprar (o filtro "A
  comprar"), só com a empresa tendo Suprimentos.
```

**Guia 06**, no parágrafo do `check:obras`: depois de "…que vale para obra, solicitação e compra.", acrescentar
"Do histórico de preços ([src/lib/supplies/price-history.ts](../../src/lib/supplies/price-history.ts)): os status que
entram, o filtro (o item, o preço acima de 0, a empresa na linha e na compra, o período em dias de Brasília com o
último dia incluído, o fornecedor), a ordem (a aprovação mais recente primeiro), o período da tela e o resumo." Na lista do "Rode sempre",
depois de `src/lib/supplies/purchase-request.ts`: `src/lib/supplies/price-history.ts`.

**README:**
- linha 29 (Suprimentos): "Estoque, solicitações e compras com aprovação e histórico de preços, patrimônio,
  manutenção, equip. de clientes";
- §7, item novo depois do da solicitação de compra:

```markdown
- **Histórico de preços (Suprimentos, etapa 3 de Obras):** plano
  `docs/superpowers/plans/2026-12-07-obras-pr5c-historico-precos.md`.
  - `/app/supplies/prices` (subaba Preços de Compras): os preços pagos por item, só de compras aprovadas em diante,
    com o último, o menor e o maior do período. Linha sem item ou com preço zero não entra. Sem tabela: lido das
    linhas de compra.
  - No formulário da compra, os 3 últimos preços pagos de cada item.
  - No Geral da obra, o número de solicitações de compra abertas.
```

- §8, depois do bloco do PR 5b:

```markdown
**Antes do merge da branch `feature/obras-etapa-3-pr5c` (módulo Obras, PR 5c: histórico de preços):**
- Só para saber, num editor separado: `SELECT count(*) FROM purchase_orders WHERE status IN ('APPROVED', 'ORDERED',
  'PARTIAL', 'RECEIVED') AND "approvedAt" IS NULL;` (esperado 0). Não bloqueia: uma compra contada aqui aparece no
  histórico sem data, no fim, e nunca num filtro de período.
- Aplicar `prisma/migrations/<carimbo>_obras_purchase_price_index/migration.sql` num editor vazio: `BEGIN;`, o
  arquivo inteiro e `COMMIT;` (guia 07). Ela só **cria** o índice `purchase_order_items_organizationId_itemId_idx`;
  não apaga nada. Enquanto o índice é criado, gravar linha de compra espera por um instante (a tabela é pequena).
- Conferir num editor separado:
  `SELECT indexname FROM pg_indexes WHERE indexname = 'purchase_order_items_organizationId_itemId_idx';` (1 linha).
  Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, nada quebra:** o histórico e as dicas funcionam, só ficam mais lentos com muitas compras. Mesmo assim, a
  migration vai antes do merge, como sempre.
```

O `<carimbo>` sai do nome da pasta criada na Task 1: trocar antes do commit.

**`src/config/modules.ts`**, Suprimentos (linha 109):
`"Estoque, solicitações e compras com aprovação por valor e histórico de preços, patrimônio, manutenção e equipamentos de clientes."`.

**`CLAUDE.md`**: "(4289 hoje)" vira "(4320 hoje)", conferido com a contagem das duas línguas.

**Este plano:** no fim desta Task, o parágrafo "Resultado" com o e2e, as mutações e o que mudou durante a execução.

- [ ] **Passo 4: conferir, fazer o commit e abrir o PR em rascunho**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde.

Mensagem: `[Obras] - Documenta o histórico de preços`.

```bash
git push -u origin feature/obras-etapa-3-pr5c
gh pr create --draft --base main --title "[Obras] - Histórico de preços (etapa 3, PR 5c)" --body-file $S/pr-5c-body.md
```

O corpo segue o do 5b: resumo, a migration (a conferência só para saber, o `BEGIN/COMMIT`, a conferência depois e o
impacto sem ela), a validação (as checagens, os 10 casos e a tabela das mutações) e o que mudou em relação ao plano.

- [ ] **Passo 5: o auditor e o ready**

Mandar o PR ao auditor. O `gh pr ready` só com as quatro condições: o APROVADO do auditor, nada pendente, o validate
verde e, como há migration, o print do Eduardo com o índice aplicado em produção e o label `migration-aplicada`. O
merge é do Eduardo.

**Resultado (07/12, depois da execução).** O e2e fechou 10 de 10. As 19 mutações do plano caíram onde devem, e a
20ª, extra, não caiu, como esperado. Cada rodada rodou o `check:obras`, o `check:page-guards` e o e2e inteiro, e no
fim o diff de `src`, `scripts` e `prisma` ficou vazio. Nenhuma oscilou, então nenhuma precisou das 10 repetições.

| # | Mutação | Caiu em |
|---|---|---|
| 1 | `PURCHASE_PRICED_STATUSES` com `DRAFT` | check:obras; casos 1 a 5 |
| 2 | `PURCHASE_PRICED_STATUSES` sem `RECEIVED` | check:obras; casos 1 a 5, 7 e 9 |
| 3 | `priceLinesWhere` sem o `itemId` | check:obras; casos 1 a 4, 7, 8 e 9 |
| 4 | o fim do período sem o dia a mais | check:obras; caso 2 |
| 5 | o período em UTC (`T00:00:00Z`) | check:obras; caso 2 |
| 6 | `pricePeriod` sem a troca | check:obras; caso 2 |
| 7 | `PRICE_ORDER` ascendente | check:obras; casos 1 a 4, 8 e 9 |
| 8 | o menor e o maior das linhas mostradas | caso 9 |
| 9 | a página com `withObra` sempre (redefinida, ver abaixo) | caso 4 |
| 10 | a action sem o `canUseScreen` | caso 6 |
| 11 | a página sem o `guardArea` | check:page-guards |
| 12 | `pricedItemOptions` sem o filtro de status | caso 5 |
| 13 | o filtro de fornecedor ignorado | check:obras; caso 3 |
| 14 | `recentItemPrices` com `PRICE_ROWS_SHOWN` | caso 8 |
| 15 | o item lido com o `prisma` cru | caso 7 |
| 16 | `countOpenObraRequests` sem o `obraId` | caso 10 |
| 17 | `countOpenObraRequests` só com `status: "OPEN"` | caso 10 |
| 18 | o card sem o `hasSupplies` | caso 10 |
| 19 | sem o `unitPrice: { gt: 0 }` (duas trocas) | check:obras; casos 1 a 5 e 8 |
| 20 | (extra) só a consulta lê a obra, sem o `withObra` | não cai, como esperado |

Os casos a mais, fora do alvo, são o mesmo erro visto de outro ângulo (o período, o fornecedor e a obra leem as
mesmas linhas do caso 1). O que ficou registrado:
- **Caso 10.** O next-intl manda ao cliente o namespace inteiro de mensagens, então o rótulo "Solicitações de compra
  abertas" aparece no HTML mesmo sem o card. O teste passou a procurar o card renderizado (o rótulo seguido do
  número) e, na C1, a conferir também que a aba Compras (`tab=compras`) não aparece.
- **M2 cai nos casos 1, 5 e 9, não no 8.** As 3 dicas do I1 (P4, P3 e P2) não têm compra `RECEIVED`: a P1, a única,
  é a quarta e fica fora das dicas. O caso 7 cai pela compra `RECEIVED` da empresa B.
- **M9 redefinida e M20 acrescentada.** A tela já esconde a coluna Obra sem o `withObra` (o cabeçalho e o
  `data-obra` só saem com ele), então tirar o `withObra` só da consulta não muda o HTML. São duas camadas: a página
  decide (`canUseScreen(ctx, "obras")`), e a consulta e a tela obedecem. A M9 passou a trocar a decisão da página
  (`const withObra = true;`) e cai no caso 4. A variante só na consulta virou a M20, que não cai.
- **M11 cai só no `check:page-guards`.** O layout de Suprimentos também chama o `guardArea` e redireciona, então o
  caso 6 passa mesmo sem a guarda da página. O `check:page-guards` é a rede dessa regra, e a mutação caiu nele.
- **Os comandos do passo 1** precisam do `--tsconfig scripts/tsconfig.server.json` (o shim do `server-only`), como
  os scripts do repositório; sem ele, o e2e para com "Cannot find module 'server-only'".

---

## Decisões fora da spec, para o auditor

1. **O menor, o maior e a contagem saem de um `aggregate`** com o mesmo filtro, sobre o período inteiro, não só das
   200 linhas mostradas. As linhas e o `aggregate` são duas leituras: sob READ COMMITTED, uma transação também não as
   tornaria uma fotografia só. Uma compra aprovada entre as duas aparece no próximo carregamento.
2. **"O último"** é o preço da aprovação mais recente (`approvedAt` desc); na mesma compra, a linha de `id` maior.
   Compra sem `approvedAt` (não deve existir; o README §8 manda conferir) vai para o fim e nunca entra num período.
3. **O período** é pelo dia de Brasília da **aprovação**, com os dois dias incluídos. Dia inválido é ignorado;
   invertido, trocado. Parâmetro repetido na URL conta como ausente.
4. **O select de itens** lista só os itens com algum preço pago, ativos ou não, até 2000, por descrição. Um `?item=`
   que não esteja na lista ainda abre, se for da empresa; de outra empresa, "Item não encontrado".
5. **O select de fornecedores** traz todos os da empresa, inativos também (um preço antigo pode ser deles), até 1000.
   O filtro é pelo fornecedor da compra; compra sem fornecedor só aparece sem o filtro.
6. **Linha livre** (sem `itemId`) nunca entra, nem com a mesma descrição do item (a spec diz "ligadas a um item do
   catálogo").
7. **As dicas do formulário** aparecem ao escolher o item, como diz a spec. Pela sugestão do auditor, na edição
   também aparecem as dos itens que já vêm nas linhas, pedidas na abertura. Continua uma consulta por item enquanto o
   formulário está aberto (de novo só depois de erro); com erro, um texto curto.
8. **A action devolve o dia de Brasília** (`AAAA-MM-DD`), não o instante, e nunca a obra.
9. **O card "Solicitações de compra abertas"** entra na grade de vínculos do Geral e conta pelo filtro "A comprar"
   (gravada `OPEN`, com linha ainda livre). Com Suprimentos `DORMANT`, some. Fica sem link, como os outros cards da
   grade: o auditor sugeriu `?tab=compras` como opcional, mas os cards são gerados de uma lista de pares e só este
   ganharia link. A aba Compras fica a um clique, nas abas da ficha.
10. **A subaba "Preços"** aparece sempre em Compras, sem depender do módulo Obras.
11. **A unidade** na coluna Quantidade é a do item hoje, no catálogo (a linha da compra não guarda unidade).
12. **Sem paginação** na tela: as 200 mais recentes, com o aviso quando há mais. Para ver as mais velhas, o filtro de
   período.
13. **`brasiliaDayStart`** entra em `dates.ts`, com o mesmo truque das 03:00Z do `brasiliaMonthStart` (sem horário de
   verão desde 2019).
14. **Nenhuma rota nova** em `src/app/api/`: o guia 05 não muda.
15. **Linha com preço 0 não entra** (ajuste do auditor): `unitPrice: { gt: 0 }` no `priceLinesWhere`, que vale para a
   tela, o resumo e as dicas, e no `pricedItemOptions`. Brinde ou preço esquecido não é preço praticado. Para pôr o
   brinde no histórico, basta tirar o filtro dos dois lugares.

**Observação para a etapa 4**, junto da do 5b (o `PURCHASE_CANCELABLE_STATUSES` inclui `PARTIAL`, e o cancelamento
devolve a linha pedida inteira): uma compra `PARTIAL` cancelada também some do histórico, mesmo tendo recebido parte
a esse preço. É coerente com a spec ("cancelada fica de fora"). A etapa 4 (custo por obra) decide as duas juntas.
