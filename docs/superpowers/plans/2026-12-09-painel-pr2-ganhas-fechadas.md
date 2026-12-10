# Painel PR 2: a lista das ganhas na tela Fechadas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o cartão "Ganhos no período" do Painel abre a lista das ganhas na tela Fechadas, com o mesmo período e o mesmo
funil, a mesma contagem do cartão, as colunas Serviço e Cidade e paginação de 50 numa ordem estável.

**Architecture:**
- As partes puras ficam em dois arquivos novos, sem banco:
  - `src/lib/crm/company-city.ts`: a Cidade/UF da empresa cliente. O `getTopLocations` passa a usar, e o PR 3 também vai
    usar;
  - `src/lib/crm/closed-list.ts`: a página da URL, o tamanho da página e o endereço da lista.
- O `listClosedOpportunities` recebe o intervalo (`closedInPeriod`, o mesmo do cartão), confere o funil no `tenantDb`
  (como o `getSalesReport`), conta o total e devolve uma página de 50.
- A tela Fechadas resolve o período com o `resolveDashboardPeriod` do PR 1 (padrão "Tudo") e mostra os filtros ativos,
  o total, as colunas novas e a paginação por links, renderizados no servidor.

**Tech Stack:** Next.js 16 (App Router, server components), Prisma 6 + PrismaPg, next-intl, Tailwind 4; checks em tsx.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-09-painel-periodo-ganhas-design.md` §3 (e §5, linha do PR 2).
- O nome do ERP de referência nunca aparece em código, i18n, commit, PR ou spec.
- Toda leitura de tabela de negócio pelo `tenantDb(orgId)`. O funil da URL só filtra depois de achado nesta empresa
  (`findFirst` no `tenantDb`); um id de fora é ignorado e a lista conta todos os funis.
- A contagem da lista = a do cartão: mesmo `closedInPeriod`, mesmo status `WON`, mesmo funil (ou nenhum, em "Geral").
- Ordem: `closedAt desc` com `nulls: "last"`, depois `updatedAt desc`, depois `id desc`.
- `?page=` inválido (texto, 0, negativo, fração, repetido) vira 1. Página além do fim mostra "Nada nesta página" com
  link para a última, sem erro e sem consulta com OFFSET enorme.
- i18n: `pt.json` e `en.json` com as mesmas chaves; a contagem no CLAUDE.md (4380 hoje).
- O servidor roda em UTC: toda data mostrada é a de Brasília (`timeZone: "America/Sao_Paulo"`).
- Sem migration. Sem dependência nova.
- Antes de qualquer commit: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards` (com `</dev/null`),
  mais os checks do assunto.

## Decisões deste plano (para o auditor)

1. **A data da coluna "Fechada em"** passa a ser a data em que a venda conta (`closedDate`: o `closedAt`, ou o
   `updatedAt` das antigas sem ele), formatada em Brasília. Hoje a tela formata o `closedAt` no fuso do servidor (UTC):
   uma venda às 23:30 de 10/05 aparece como 11/05, fora do intervalo que a filtrou, e as antigas aparecem com "—" mesmo
   contando no período.
2. **A paginação é por links no servidor**, não o componente `Pagination` (client). O `Pagination` guarda a página por
   sessão e por caminho e a restaura sem `?page=`: quem chega pelo link do Painel cairia na página 3 de outro filtro.
   As frases vêm do namespace `pagination` que já existe ("Anterior", "Próxima", "Mostrando…", "Página X de Y").
3. **`company-city.ts`** tira do `getTopLocations` a regra da Cidade/UF (chave sem maiúsculas + UF; rótulo
   "Santos/SP" ou só a cidade). A lista e o PR 3 usam a mesma regra; o caso 5 do check de banco prova que as cidades
   do Painel não mudam.
4. **O guia 01** aponta `pt.json#L322` para a chave `app.nav.dashboard`, que hoje está na linha 338 (deslocou antes
   deste pacote). Corrijo para `#L338` nos dois arquivos. As chaves novas deste PR ficam depois da 338.

## Ajustes do parecer do auditor (APROVADO em 09/12, com 3 nits)

- **a)** As antigas, sem `closedAt`, mostram a data da última alteração (`updatedAt`), que pode ser recente e fica no
  fim da lista. Ganham um "≈" discreto junto da data, com `title` e nome acessível "Data aproximada: …", na tabela e no
  cartão do celular. Chave `crm.closed.approxDate` (a contagem vai a **4389**).
- **b)** O caso 10 confere, antes da soma do valor, que o total cabe numa página (`assert.ok(list.total <= CLOSED_PAGE_SIZE)`).
- **c)** A data usa o idioma da página (`pt` → "pt-BR", `en` → "en-US"), sempre com `timeZone: "America/Sao_Paulo"`.

## Arquivos

- Create: `src/lib/crm/company-city.ts`, `src/lib/crm/closed-list.ts`
- Modify: `src/lib/queries/dashboard-extra.ts` (o `getTopLocations` usa `companyCity`)
- Modify: `src/lib/queries/crm.ts` (`listClosedOpportunities`)
- Modify: `src/app/[locale]/app/crm/closed/page.tsx` (a tela)
- Modify: `src/app/[locale]/app/page.tsx` (o cartão vira link)
- Modify: `scripts/check-painel.ts` (3 casos), `scripts/check-dashboard-funnel-db.ts` (casos 10 e 11)
- Modify: `src/messages/pt.json`, `src/messages/en.json` (9 chaves em `crm.closed`), `CLAUDE.md` (4380 → 4389)
- Modify: `README.md` (o Painel e a Fechadas), `docs/guia/03-multi-tenancy.md` (o funil da Fechadas),
  `docs/guia/06-antes-de-commitar.md` (os casos e as mutações), `docs/guia/01-primeiros-passos.md` (L322 → L338)

---

### Task 1: as partes puras (Cidade/UF, página e endereço da lista)

**Files:**
- Create: `src/lib/crm/company-city.ts`, `src/lib/crm/closed-list.ts`
- Modify: `scripts/check-painel.ts`, `src/lib/queries/dashboard-extra.ts:191-205`, guia 06 (o parágrafo do `check:painel`)

**Interfaces:**
- Consumes: `DashboardPeriod`, `resolveDashboardPeriod` (PR 1, `src/lib/dashboard-range.ts`).
- Produces:
  - `companyCity(address: unknown): { key: string; label: string } | null`;
  - `CLOSED_PAGE_SIZE = 50`, `parsePage(raw: string | string[] | undefined): number`;
  - `closedListHref(f: { status: string; period?: DashboardPeriod | null; pipelineId?: string | null; page?: number }): string`.

- [ ] **Step 1: os casos no `check-painel.ts` (vão falhar: os módulos não existem)**

Imports, depois do `value-from-product`:

```ts
import { companyCity } from "../src/lib/crm/company-city";
import { CLOSED_PAGE_SIZE, closedListHref, parsePage } from "../src/lib/crm/closed-list";
```

O comentário do topo do script ganha "the closed list's page and address (src/lib/crm/closed-list.ts) and the client's
city (src/lib/crm/company-city.ts)". Os casos, no fim do array:

```ts
  {
    name: "the client's city: trimmed, UF upper case, one key for any case; no city is null",
    fn: () => {
      assert.deepEqual(companyCity({ city: " Santos ", uf: "sp" }), { key: "santos|SP", label: "Santos/SP" });
      assert.deepEqual(companyCity({ city: "SANTOS", uf: "SP" })?.key, "santos|SP");
      assert.deepEqual(companyCity({ city: "Campinas" }), { key: "campinas|", label: "Campinas" });
      assert.equal(companyCity({ city: "  ", uf: "SP" }), null);
      assert.equal(companyCity({}), null);
      assert.equal(companyCity(null), null);
      assert.equal(companyCity({ city: 3, uf: "SP" }), null);
    },
  },
  {
    name: "?page= is a whole number from 1; text, 0, negative, fraction, repeated or 7+ digits are page 1",
    fn: () => {
      assert.equal(CLOSED_PAGE_SIZE, 50);
      assert.equal(parsePage("2"), 2);
      assert.equal(parsePage("999999"), 999999);
      for (const bad of [undefined, "", "abc", "0", "-3", "1.5", "2e3", " 2", "02", "1000000", ["2", "3"]]) {
        assert.equal(parsePage(bad), 1, JSON.stringify(bad));
      }
    },
  },
  {
    name: "the closed list's address keeps status, period and funnel; never page 1; 'Tudo' is the default (left out)",
    fn: () => {
      const month = resolveDashboardPeriod({ period: "MONTH" }, "ALL", NOW);
      const custom = resolveDashboardPeriod({ from: "2026-12-01", to: "2026-12-09" }, "ALL", NOW);
      const all = resolveDashboardPeriod({}, "ALL", NOW);
      assert.equal(closedListHref({ status: "WON", period: month, pipelineId: "p1" }), "/app/crm/closed?status=WON&period=MONTH&pipeline=p1");
      assert.equal(closedListHref({ status: "WON", period: custom, pipelineId: null }), "/app/crm/closed?status=WON&from=2026-12-01&to=2026-12-09");
      assert.equal(closedListHref({ status: "LOST", period: all }), "/app/crm/closed?status=LOST");
      assert.equal(closedListHref({ status: "ALL", period: null, pipelineId: null }), "/app/crm/closed?status=ALL");
      assert.equal(closedListHref({ status: "WON", period: month, page: 1 }), "/app/crm/closed?status=WON&period=MONTH");
      assert.equal(closedListHref({ status: "WON", period: month, page: 3 }), "/app/crm/closed?status=WON&period=MONTH&page=3");
    },
  },
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:painel`
Expected: falha de import (`../src/lib/crm/company-city`).

- [ ] **Step 3: `src/lib/crm/company-city.ts`**

```ts
/**
 * The city of a client company, from its address (Company.address, JSON with `city` and `uf`): the key that groups it
 * (the city in lower case + the UF, so "Santos" and "SANTOS" are one) and the label to show ("Santos/SP", or the city
 * alone without a UF). Null without a city. Pure: the dashboard's cities, the closed list and check:painel use it.
 */
export function companyCity(address: unknown): { key: string; label: string } | null {
  const a = (address && typeof address === "object" ? address : {}) as { city?: unknown; uf?: unknown };
  const city = typeof a.city === "string" ? a.city.trim() : "";
  if (!city) return null;
  const uf = typeof a.uf === "string" ? a.uf.trim().toUpperCase() : "";
  return { key: `${city.toLowerCase()}|${uf}`, label: uf ? `${city}/${uf}` : city };
}
```

- [ ] **Step 4: `src/lib/crm/closed-list.ts`**

```ts
/**
 * The closed list (/app/crm/closed) pieces with no database: the page size, the page of the URL and the list's address.
 * Pure: the closed page, the dashboard's won card and check:painel import it.
 */
import type { DashboardPeriod } from "@/lib/dashboard-range";

export const CLOSED_PAGE_SIZE = 50;

/** `?page=` as a page number: a whole number from 1, up to 6 digits. Anything else (text, 0, negative, fraction,
 * repeated) is page 1, so an edited URL never throws. */
export function parsePage(raw: string | string[] | undefined): number {
  return typeof raw === "string" && /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : 1;
}

/**
 * The closed list's address with the filters that stay: the status, the period (`period=`, or `from`/`to` for a custom
 * one; "Tudo" is this screen's default and is left out) and the funnel. The page goes only past page 1: a new status or
 * a cleared filter starts at page 1.
 */
export function closedListHref(f: {
  status: string;
  period?: DashboardPeriod | null;
  pipelineId?: string | null;
  page?: number;
}): string {
  const params = new URLSearchParams({ status: f.status });
  const p = f.period;
  if (p?.kind === "CUSTOM") {
    params.set("from", p.from);
    params.set("to", p.to);
  } else if (p && p.kind !== "ALL") {
    params.set("period", p.kind);
  }
  if (f.pipelineId) params.set("pipeline", f.pipelineId);
  if (f.page && f.page > 1) params.set("page", String(f.page));
  return `/app/crm/closed?${params.toString()}`;
}
```

- [ ] **Step 5: o `getTopLocations` usa `companyCity`**

Em `dashboard-extra.ts`, o import `import { companyCity } from "@/lib/crm/company-city";` entra, e o laço passa de:

```ts
    const address = (o.company?.address ?? {}) as { city?: unknown; uf?: unknown };
    const city = typeof address.city === "string" ? address.city.trim() : "";
    const uf = typeof address.uf === "string" ? address.uf.trim().toUpperCase() : "";
    const key = city ? `${city.toLowerCase()}|${uf}` : "";
    const label = city ? (uf ? `${city}/${uf}` : city) : null;
```

para:

```ts
    const c = companyCity(o.company?.address);
    const key = c?.key ?? "";
    const label = c?.label ?? null;
```

O resto do laço (a linha "none", a grafia com maiúscula) não muda.

- [ ] **Step 6: rodar e ver passar**

Run: `npm run check:painel && npm run check:dashboard-funnel:db`
Expected: `✅ Painel (pure parts): 12 checks passed.` e `✅ Dashboard by funnel (database): 10 checks passed.` (o caso 5
prova que as cidades do Painel não mudaram).

- [ ] **Step 7: guia 06 e commit**

O parágrafo do `check:painel` ganha o item: "a Cidade/UF da empresa cliente (`companyCity`); a página da URL
(`parsePage`: texto, 0, negativo, fração e repetido viram 1) e o endereço da lista Fechadas (`closedListHref`: mantém
situação, período e funil; nunca leva a página 1)".

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:dashboard-funnel:db` (com `</dev/null`)

```bash
git add src/lib/crm/company-city.ts src/lib/crm/closed-list.ts scripts/check-painel.ts src/lib/queries/dashboard-extra.ts docs/guia/06-antes-de-commitar.md docs/superpowers/plans/2026-12-09-painel-pr2-ganhas-fechadas.md
git commit -m "[Painel] - Separa a cidade do cliente e o endereço da lista das fechadas" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: a consulta da lista, com o período, o funil e a página

**Files:**
- Modify: `src/lib/queries/crm.ts:229-272`
- Modify: `scripts/check-dashboard-funnel-db.ts` (casos 10 e 11, depois do 9)
- Modify: `docs/guia/03-multi-tenancy.md` (o item do funil do Painel), guia 06 (a lista do `check:dashboard-funnel:db`)

**Interfaces:**
- Consumes: `closedInPeriod` e `closedDate` (`src/lib/crm/closed-in.ts`), `PeriodRange` (PR 1), `companyCity` e
  `CLOSED_PAGE_SIZE` (Task 1).
- Produces:
  ```ts
  export type ClosedRow = {
    id: string; code: string | null; title: string; value: number; status: OpportunityStatus;
    closedAt: Date | null; closedOn: Date; outcomeReason: string | null; stageName: string | null;
    companyName: string | null; contactName: string | null; service: string | null; city: string | null;
  };
  export type ClosedList = { rows: ClosedRow[]; total: number; page: number; pageCount: number; funnel: { id: string; name: string } | null };
  listClosedOpportunities(organizationId, opts?: { status?: ClosedStatusFilter; range?: PeriodRange; pipelineId?: string | null; page?: number; ownerId?: string }): Promise<ClosedList>
  ```

- [ ] **Step 1: os casos 10 e 11 (vão falhar: a função ainda devolve um array)**

Em `check-dashboard-funnel-db.ts`, os imports `import { listClosedOpportunities } from "@/lib/queries/crm";` e
`import { CLOSED_PAGE_SIZE } from "@/lib/crm/closed-list";` entram depois do import do `dashboard-extra`. Os casos, depois do 9:

```ts
check("10. the closed list counts what the won card counts; a foreign funnel is ignored; never another company's", async () => {
  for (const [pipelineId, range, what] of [
    [s.vendas, presetRange("MONTH"), "Vendas, mês"],
    [s.obras, presetRange("MONTH"), "Obras, mês"],
    [null, presetRange("MONTH"), "Geral, mês"],
    [s.vendas, presetRange("ALL"), "Vendas, tudo"],
    [null, presetRange("ALL"), "Geral, tudo"],
  ] as const) {
    const card = await getDashboardInsights(s.orgA, { pipelineId, range });
    const list = await listClosedOpportunities(s.orgA, { status: "WON", range, pipelineId });
    assert.equal(list.total, card.pipeline.wonCount, `lista = cartão (${what})`);
    assert.ok(list.total <= CLOSED_PAGE_SIZE, `o caso de valor cabe numa página (${what})`);
    near(list.rows.reduce((a, r) => a + r.value, 0), card.pipeline.wonValue, `valor (${what})`);
    assert.equal(list.funnel?.id ?? null, pipelineId, `funil (${what})`);
  }
  assert.equal((await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: s.vendas })).funnel?.name, "Vendas");

  const e1 = await prisma.stage.findFirstOrThrow({ where: { organizationId: s.orgB, pipelineId: s.grande, name: "E1" }, select: { id: true } });
  const foreignWon = await opp(s.orgB, s.grande, e1.id, "Ganha da B", 999, { status: "WON", closedAt: new Date() });
  try {
    // A funnel of company B: ignored, the list counts every funnel of A ("Geral").
    const foreign = await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: s.grande });
    const geral = await listClosedOpportunities(s.orgA, { status: "WON" });
    assert.equal(foreign.funnel, null, "funil de fora ignorado");
    assert.equal(foreign.total, geral.total, "funil de fora conta todos os funis");
    for (const l of [foreign, geral, await listClosedOpportunities(s.orgA, {})]) {
      assert.ok(!l.rows.some((r) => r.id === foreignWon), "a ganha da B nunca aparece na A");
    }
    assert.ok((await listClosedOpportunities(s.orgB, { status: "WON" })).rows.some((r) => r.id === foreignWon), "aparece na B");
  } finally {
    await prisma.opportunity.deleteMany({ where: { id: foreignWon } });
  }
});

check("11. the closed list pages by 50 in a stable order: a batch with the same closedAt and the old ones without it", async () => {
  const lote = await funnel(s.orgA, "Lote", 2);
  const fim = await stage(s.orgA, lote, "Fim", 0, 100);
  const same = new Date("2025-06-10T15:00:00Z");
  const base = { organizationId: s.orgA, pipelineId: lote, stageId: fim, value: 1, status: "WON" as const };
  try {
    await prisma.opportunity.createMany({
      data: [
        // A batch closed at the same instant, edited at the same instant: only the id tells them apart.
        ...Array.from({ length: 70 }, (_, i) => ({ ...base, title: `Lote ${i}`, closedAt: same, updatedAt: same })),
        ...Array.from({ length: 20 }, (_, i) => ({ ...base, title: `Distinta ${i}`, closedAt: new Date(same.getTime() + (i + 1) * 3_600_000) })),
        // Closed before closedAt existed: they count (and sort) by updatedAt, after every deal with a closedAt.
        ...Array.from({ length: 15 }, (_, i) => ({ ...base, title: `Antiga ${i}`, closedAt: null, updatedAt: new Date(same.getTime() + (i % 5) * 86_400_000) })),
      ],
    });
    const all = await prisma.opportunity.findMany({ where: { organizationId: s.orgA, pipelineId: lote }, select: { id: true } });
    assert.equal(all.length, 105);

    const rows: Awaited<ReturnType<typeof listClosedOpportunities>>["rows"] = [];
    for (let page = 1; page <= 3; page++) {
      const r = await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: lote, page });
      assert.equal(r.total, 105);
      assert.equal(r.pageCount, 3);
      assert.equal(r.page, page);
      assert.equal(r.rows.length, page < 3 ? 50 : 5, `página ${page}`);
      rows.push(...r.rows);
    }
    assert.equal(new Set(rows.map((r) => r.id)).size, 105, "nenhuma linha repetida entre as páginas");
    assert.deepEqual(rows.map((r) => r.id).sort(), all.map((a) => a.id).sort(), "nenhuma linha perdida");

    const firstOld = rows.findIndex((r) => r.closedAt === null);
    assert.equal(firstOld, 90, "as antigas, sem closedAt, vêm depois de todas as outras");
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = [rows[i - 1], rows[i]];
      if ((a.closedAt === null) !== (b.closedAt === null)) continue;
      assert.ok(a.closedOn.getTime() >= b.closedOn.getTime(), `ordem pela data em que conta (${i})`);
      if (a.closedOn.getTime() === b.closedOn.getTime() && a.closedAt?.getTime() === b.closedAt?.getTime()) {
        assert.ok(a.id > b.id, `empate desfeito pelo id, decrescente (${i})`);
      }
    }

    // Past the last page: no rows, the total and the last page to link to.
    const beyond = await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: lote, page: 4 });
    assert.deepEqual([beyond.rows.length, beyond.total, beyond.pageCount, beyond.page], [0, 105, 3, 4]);
  } finally {
    await prisma.opportunity.deleteMany({ where: { organizationId: s.orgA, pipelineId: lote } });
    await prisma.stage.deleteMany({ where: { id: fim } });
    await prisma.pipeline.deleteMany({ where: { id: lote } });
  }
});
```

O `createMany` com `updatedAt` explícito grava o valor dado (conferido no Postgres local em 09/12: os três `updatedAt`
voltaram iguais ao informado), e o `orderBy` com `{ sort: "desc", nulls: "last" }` é aceito pelo Prisma 6.

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:dashboard-funnel:db`
Expected: o caso 10 cai em "lista = cartão (Vendas, mês)", porque `list.total` é `undefined` (a função devolve um
array).

- [ ] **Step 3: `listClosedOpportunities`**

Em `crm.ts`, os imports ganham:

```ts
import { closedDate, closedInPeriod } from "@/lib/crm/closed-in";
import { companyCity } from "@/lib/crm/company-city";
import { CLOSED_PAGE_SIZE } from "@/lib/crm/closed-list";
import type { PeriodRange } from "@/lib/dashboard-range";
```

A função (`:229-272`) vira:

```ts
export type ClosedStatusFilter = "LOST" | "CANCELED" | "DECLINED" | "WON" | "ALL";

export type ClosedRow = {
  id: string;
  code: string | null;
  title: string;
  value: number;
  status: OpportunityStatus;
  closedAt: Date | null;
  /** The day it counts at (closedIn): closedAt, or updatedAt for a deal closed before closedAt existed. */
  closedOn: Date;
  outcomeReason: string | null;
  stageName: string | null;
  companyName: string | null;
  contactName: string | null;
  /** The opportunity's product or service (its catalog name). */
  service: string | null;
  /** City/UF of the client company (companyCity). */
  city: string | null;
};

export type ClosedList = {
  rows: ClosedRow[];
  total: number;
  page: number;
  pageCount: number;
  /** The funnel that filtered, once found in this company; null = every funnel. */
  funnel: { id: string; name: string } | null;
};

/**
 * Closed opportunities (won/lost/canceled/declined) — the "archive" where deals go when they leave the board, found and
 * reopened on the closed page. With `range`, the ones closed in it (closedInPeriod, the dashboard's won card rule); with
 * `pipelineId`, that funnel's, once found in this company (an id from elsewhere is ignored: every funnel). A page of
 * CLOSED_PAGE_SIZE in a stable order (closedAt desc, the old ones without it last; updatedAt; id), the total and the page
 * count. Past the last page: no rows, and no query with a huge offset. Reads scoped to the org via `tenantDb`.
 */
export async function listClosedOpportunities(
  organizationId: string,
  opts: { status?: ClosedStatusFilter; range?: PeriodRange; pipelineId?: string | null; page?: number; ownerId?: string } = {},
): Promise<ClosedList> {
  const db = tenantDb(organizationId);
  const CLOSED: OpportunityStatus[] = ["LOST", "CANCELED", "DECLINED", "WON"];
  const statusWhere = opts.status && opts.status !== "ALL" ? opts.status : { in: CLOSED };
  // The funnel only filters once found in this company: the raw id never becomes a filter (like getSalesReport).
  const funnel = opts.pipelineId
    ? await db.pipeline.findFirst({ where: { id: opts.pipelineId }, select: { id: true, name: true } })
    : null;
  const where = {
    status: statusWhere,
    ...closedInPeriod(opts.range ?? {}),
    ...(funnel ? { pipelineId: funnel.id } : {}),
    ...(opts.ownerId ? { ownerId: opts.ownerId } : {}),
  };

  const total = await db.opportunity.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / CLOSED_PAGE_SIZE));
  const page = opts.page && opts.page > 0 ? Math.floor(opts.page) : 1;
  const opps =
    page > pageCount
      ? []
      : await db.opportunity.findMany({
          where,
          orderBy: [{ closedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * CLOSED_PAGE_SIZE,
          take: CLOSED_PAGE_SIZE,
          select: {
            id: true,
            code: true,
            title: true,
            value: true,
            status: true,
            closedAt: true,
            updatedAt: true,
            outcomeReason: true,
            stage: { select: { name: true } },
            company: { select: { name: true, address: true } },
            contact: { select: { name: true } },
            productService: { select: { name: true } },
          },
        });

  return {
    rows: opps.map((o) => ({
      id: o.id,
      code: o.code,
      title: o.title,
      value: Number(o.value),
      status: o.status,
      closedAt: o.closedAt,
      closedOn: closedDate(o),
      outcomeReason: o.outcomeReason,
      stageName: o.stage?.name ?? null,
      companyName: o.company?.name ?? null,
      contactName: o.contact?.name ?? null,
      service: o.productService?.name ?? null,
      city: companyCity(o.company?.address)?.label ?? null,
    })),
    total,
    page,
    pageCount,
    funnel,
  };
}
```

- [ ] **Step 4: rodar e ver passar**

Run: `npm run check:dashboard-funnel:db`
Expected: `✅ Dashboard by funnel (database): 12 checks passed.`

Run: `npm run typecheck`
Expected: erro só na tela Fechadas (`opps.length`/`opps.map` num `ClosedList`).

- [ ] **Step 4b: a troca mínima na tela, para o commit ficar verde**

Em `closed/page.tsx`, `const opps = await listClosedOpportunities(ctx.organizationId, { status });` passa a
`const { rows: opps } = await listClosedOpportunities(ctx.organizationId, { status });`. A Task 3 reescreve a tela.

Run: `npm run typecheck`
Expected: verde.

- [ ] **Step 5: guia 03 e guia 06**

- Guia 03, no item do funil do Painel, depois de "O `getSalesReport`, que o Copiloto também chama, confere o id ele mesmo
  (`findFirst` no `tenantDb`) antes de filtrar.": "A lista Fechadas (`/app/crm/closed?pipeline=`, aberta pelo cartão
  'Ganhos no período') faz o mesmo no `listClosedOpportunities` ([src/lib/queries/crm.ts](../../src/lib/queries/crm.ts)):
  um id de outra empresa é ignorado, e a lista conta todos os funis."; e "o Painel, o relatório, as metas e o conector"
  passa a "o Painel, o relatório, a lista Fechadas, as metas e o conector".
- Guia 06, na lista do `check:dashboard-funnel:db`, dois itens:
  - "a lista Fechadas conta o mesmo que o cartão 'Ganhos no período' (quantidade e valor), com funil e em 'Geral';
    um funil de outra empresa é ignorado, e uma ganha de outra empresa nunca aparece;"
  - "a lista Fechadas pagina de 50 em 50 sem repetir nem perder linhas, com 70 ganhas no mesmo instante e 15 antigas
    sem `closedAt` (sempre no fim); depois da última página, nenhuma linha e o total."

- [ ] **Step 6: commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:dashboard-funnel:db` (com `</dev/null`)

```bash
git add src/lib/queries/crm.ts "src/app/[locale]/app/crm/closed/page.tsx" scripts/check-dashboard-funnel-db.ts docs/guia/03-multi-tenancy.md docs/guia/06-antes-de-commitar.md
git commit -m "[CRM] - Pagina a lista das fechadas e filtra por período e funil" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: as telas (o cartão do Painel e a Fechadas)

**Files:**
- Modify: `src/app/[locale]/app/page.tsx` (o tipo `kpis`, o cartão de ganhos e o render dos cartões)
- Modify: `src/app/[locale]/app/crm/closed/page.tsx` (inteira)
- Modify: `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md`, `README.md`, `docs/guia/01-primeiros-passos.md`

**Interfaces:**
- Consumes: `resolveDashboardPeriod` (PR 1), `closedListHref`, `parsePage`, `CLOSED_PAGE_SIZE` (Task 1),
  `listClosedOpportunities` e `ClosedStatusFilter` (Task 2).

- [ ] **Step 1: i18n (9 chaves em `crm.closed`, depois de `colClosedAt`)**

| chave | pt | en |
|---|---|---|
| `colService` | Serviço | Service |
| `colCity` | Cidade | City |
| `total` | {count, plural, =1 {# oportunidade} other {# oportunidades}} | {count, plural, =1 {# deal} other {# deals}} |
| `activePeriod` | Período: {period} | Period: {period} |
| `activeFunnel` | Funil: {name} | Funnel: {name} |
| `clearFilters` | Limpar | Clear |
| `emptyPage` | Nada nesta página. | Nothing on this page. |
| `lastPage` | Ir para a última página | Go to the last page |
| `approxDate` | Data aproximada: a última alteração (venda anterior ao registro da data de fechamento) | Approximate date: the last change (a sale from before the close date was recorded) |

A contagem vai de 4380 para **4389**. `CLAUDE.md`: "(4380 hoje)" → "(4389 hoje)".

- [ ] **Step 2: o cartão "Ganhos no período" vira link**

Em `src/app/[locale]/app/page.tsx`:
- o import `import { closedListHref } from "@/lib/crm/closed-list";` entra depois do `dashboard-range`;
- o tipo de `kpis` ganha `href?: string;` (depois de `note`);
- o cartão de ganhos ganha `href: closedListHref({ status: "WON", period, pipelineId }),` (em "Geral" o `pipelineId` é
  `null` e o endereço vai sem funil; o período "Mês" vai explícito, porque o padrão da Fechadas é "Tudo");
- o render dos cartões (`kpis.map`) passa a:

```tsx
        {kpis.map((k) => {
          const body = (
            <>
              <div className="flex items-center gap-2 text-muted-foreground">
                <k.icon className="size-4" />
                <span className="text-sm">{k.label}</span>
                {k.href ? <ArrowRight className="ml-auto size-4" aria-hidden /> : null}
              </div>
              <p className="mt-2 text-2xl font-bold">{k.value}</p>
              {k.hint ? <p className="mt-1 text-xs text-muted-foreground">{k.hint}</p> : null}
              {k.note ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {k.note.text}
                  {k.note.href ? (
                    <>
                      {" · "}
                      <Link href={k.note.href} className="font-medium text-brand hover:underline">
                        {t("configure")}
                      </Link>
                    </>
                  ) : null}
                </p>
              ) : null}
            </>
          );
          const cls = "hover-lift glass rounded-xl border border-border p-5 shadow-sm";
          // The won card opens the list of those deals (closed page), same period and funnel (spec §3).
          return k.href ? (
            <Link key={k.label} href={k.href} className={cn(cls, "block hover:border-brand/40")}>
              {body}
            </Link>
          ) : (
            <div key={k.label} className={cls}>
              {body}
            </div>
          );
        })}
```

Só o cartão de ganhos tem `href`, e ele não tem `note`: nenhum link fica dentro de outro.

- [ ] **Step 3: a tela Fechadas**

`src/app/[locale]/app/crm/closed/page.tsx` inteira:

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { listClosedOpportunities, type ClosedStatusFilter } from "@/lib/queries/crm";
import { ReopenButton } from "@/components/crm/reopen-button";
import { DeleteButton } from "@/components/crm/delete-button";
import { deleteOpportunity } from "@/app/actions/opportunities";
import { OpenRow } from "@/components/ui/open-row";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";
import { resolveDashboardPeriod } from "@/lib/dashboard-range";
import { CLOSED_PAGE_SIZE, closedListHref, parsePage } from "@/lib/crm/closed-list";

export const dynamic = "force-dynamic";

const FILTERS: ClosedStatusFilter[] = ["ALL", "LOST", "CANCELED", "DECLINED", "WON"];
const STATUS_STYLE: Record<string, string> = {
  WON: "bg-green-500/10 text-green-600",
  LOST: "bg-red-500/10 text-red-600",
  CANCELED: "bg-amber-500/10 text-amber-600",
  DECLINED: "bg-slate-500/10 text-slate-600",
};

type Param = string | string[] | undefined;

export default async function ClosedOpportunitiesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: Param; period?: Param; from?: Param; to?: Param; pipeline?: Param; page?: Param }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "crm", locale);
  const t = await getTranslations("crm.closed");
  const to = await getTranslations("crm.opportunity");
  const tc = await getTranslations("crm.common");
  const tb = await getTranslations("crm.board");
  const tp = await getTranslations("pagination");

  const sp = await searchParams;
  const status = (FILTERS.includes(sp.status as ClosedStatusFilter) ? sp.status : "ALL") as ClosedStatusFilter;
  // The period of the URL, by the dashboard's rule (from/to win; an invalid pair shows everything, this screen's default).
  const period = resolveDashboardPeriod(sp, "ALL");
  const list = await listClosedOpportunities(ctx.organizationId, {
    status,
    range: period.range,
    pipelineId: typeof sp.pipeline === "string" ? sp.pipeline : null,
    page: parsePage(sp.page),
  });
  const { rows: opps, total, page, pageCount, funnel } = list;
  const pipelineId = funnel?.id ?? null;
  const href = (s: ClosedStatusFilter, p?: number) => closedListHref({ status: s, period, pipelineId, page: p });

  // The day a closed deal counts at, in Brasília: the server runs in UTC, and 23:30 would show as the next day.
  const fmtDate = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const fmtDay = (day: string) => day.split("-").reverse().join("/");
  const periodLabel =
    period.kind === "CUSTOM"
      ? `${fmtDay(period.from)} – ${fmtDay(period.to)}`
      : period.kind === "ALL"
        ? null
        : tb(`filters.period.${period.kind}`);
  const navCls = cn(buttonVariants({ variant: "outline", size: "sm" }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Link href="/app/crm" className={buttonVariants({ variant: "outline" })}>
          {to("back")}
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={href(f)}
            className={cn(
              "inline-flex items-center rounded-full border px-3 py-1 text-sm transition-colors max-md:min-h-11",
              f === status
                ? "border-brand bg-brand/10 font-medium text-brand"
                : "border-border text-muted-foreground hover:bg-muted",
            )}
          >
            {t(`filter.${f}`)}
          </Link>
        ))}
      </div>

      {/* The period and the funnel that came from the dashboard's card (or the URL), with a way out. */}
      {periodLabel || funnel ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          {periodLabel ? <span>{t("activePeriod", { period: periodLabel })}</span> : null}
          {periodLabel && funnel ? <span aria-hidden>·</span> : null}
          {funnel ? <span>{t("activeFunnel", { name: funnel.name })}</span> : null}
          <Link
            href={closedListHref({ status })}
            className="inline-flex items-center font-medium text-brand hover:underline max-md:min-h-11"
          >
            {t("clearFilters")}
          </Link>
        </p>
      ) : null}

      {total === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : opps.length === 0 ? (
        // Past the last page (an old link, an edited URL): say so and offer the last one.
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          <p>{t("emptyPage")}</p>
          <Link href={href(status, pageCount)} className="mt-2 inline-block font-medium text-brand hover:underline">
            {t("lastPage")}
          </Link>
        </div>
      ) : (
        <>
          <p className="-mt-2 text-sm text-muted-foreground">{t("total", { count: total })}</p>

          {/* Phone: one card per opportunity (the table's value, status and actions were off screen). */}
          <ul className="flex flex-col gap-2 md:hidden">
            {opps.map((o) => (
              <li key={o.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {o.code ? <p className="text-xs tabular-nums text-muted-foreground">{o.code}</p> : null}
                    <Link href={`/app/crm/${o.id}`} className="font-medium hover:underline">
                      {o.title}
                    </Link>
                    {o.companyName || o.contactName ? (
                      <p className="text-xs text-muted-foreground">{[o.companyName, o.contactName].filter(Boolean).join(" · ")}</p>
                    ) : null}
                    <p className="text-xs text-muted-foreground">
                      {t("colService")}: {o.service ?? "—"} · {t("colCity")}: {o.city ?? "—"}
                    </p>
                    {o.outcomeReason ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {to("outcomeReason")}: {o.outcomeReason}
                      </p>
                    ) : null}
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[o.status])}>
                    {to(`status${o.status}`)}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    <span className="font-semibold tabular-nums text-brand">{formatBRL(o.value)}</span> · {fmtDate(o.closedOn)}
                  </span>
                  <div className="flex items-center gap-1">
                    <ReopenButton id={o.id} label={tc("reopenNamed", { name: o.title })} />
                    <DeleteButton action={deleteOpportunity.bind(null, o.id)} label={tc("deleteNamed", { name: o.title })} />
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="overflow-x-auto rounded-xl border border-border bg-card max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">{t("colOpp")}</th>
                  <th className="px-5 py-3 font-medium">{t("colService")}</th>
                  <th className="px-5 py-3 font-medium">{t("colCity")}</th>
                  <th className="px-5 py-3 font-medium">{t("colValue")}</th>
                  <th className="px-5 py-3 font-medium">{t("colStatus")}</th>
                  <th className="px-5 py-3 font-medium">{t("colClosedAt")}</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody>
                {opps.map((o) => (
                  <OpenRow
                    key={o.id}
                    href={`/app/crm/${o.id}`}
                    title={t("openHint")}
                    className="border-b border-border last:border-0 align-top hover:bg-muted/40"
                  >
                    <td className="px-5 py-3">
                      <div className="flex flex-col">
                        <span className="font-medium">
                          {o.code ? <span className="mr-2 text-xs tabular-nums text-muted-foreground">{o.code}</span> : null}
                          {/* A real link: the row's click is mouse-only. */}
                          <Link href={`/app/crm/${o.id}`} className="hover:underline">
                            {o.title}
                          </Link>
                        </span>
                        {o.companyName || o.contactName ? (
                          <span className="text-xs text-muted-foreground">
                            {[o.companyName, o.contactName].filter(Boolean).join(" · ")}
                          </span>
                        ) : null}
                        {o.outcomeReason ? (
                          <span className="mt-0.5 text-xs text-muted-foreground">
                            {to("outcomeReason")}: {o.outcomeReason}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{o.service ?? "—"}</td>
                    <td className="px-5 py-3 text-muted-foreground">{o.city ?? "—"}</td>
                    <td className="px-5 py-3 font-semibold tabular-nums text-brand">{formatBRL(o.value)}</td>
                    <td className="px-5 py-3">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[o.status])}>
                        {to(`status${o.status}`)}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{fmtDate(o.closedOn)}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <ReopenButton id={o.id} label={tc("reopenNamed", { name: o.title })} />
                        <DeleteButton action={deleteOpportunity.bind(null, o.id)} label={tc("deleteNamed", { name: o.title })} />
                      </div>
                    </td>
                  </OpenRow>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pages by link, rendered on the server: no remembered page (the client Pagination restores one per path). */}
          {pageCount > 1 ? (
            <nav aria-label={tp("label")} className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p className="text-muted-foreground">
                {tp("showing", {
                  from: (page - 1) * CLOSED_PAGE_SIZE + 1,
                  to: Math.min(page * CLOSED_PAGE_SIZE, total),
                  total,
                })}
              </p>
              <div className="flex items-center gap-2">
                {page > 1 ? (
                  <Link href={href(status, page - 1)} className={navCls}>
                    {tp("prev")}
                  </Link>
                ) : (
                  <span aria-disabled="true" className={cn(navCls, "pointer-events-none opacity-50")}>
                    {tp("prev")}
                  </span>
                )}
                <span aria-current="page" className="px-2 tabular-nums">
                  {tp("page", { page, total: pageCount })}
                </span>
                {page < pageCount ? (
                  <Link href={href(status, page + 1)} className={navCls}>
                    {tp("next")}
                  </Link>
                ) : (
                  <span aria-disabled="true" className={cn(navCls, "pointer-events-none opacity-50")}>
                    {tp("next")}
                  </span>
                )}
              </div>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
```

`tb("filters.period.MONTH" | "30D" | "YEAR")` são "Este mês", "Últimos 30 dias" e "Este ano", que já existem.

- [ ] **Step 4: typecheck e lint**

Run: `npm run typecheck && npx --no-install eslint "src/app/[locale]/app/crm/closed/page.tsx" "src/app/[locale]/app/page.tsx"`
Expected: verdes.

- [ ] **Step 5: README e guia 01**

- README, no parágrafo do Painel, depois da frase das legendas: "O cartão 'Ganhos no período' abre a lista dessas
  vendas na tela Fechadas (`/app/crm/closed?status=WON&…`, montado por `closedListHref`), com o mesmo período e o mesmo
  funil; a quantidade bate com a do cartão. A Fechadas resolve o período pela mesma regra (padrão 'Tudo'), mostra o
  período e o funil ativos com 'Limpar', as colunas Serviço e Cidade, e pagina de 50 em 50 (`?page=`) na ordem
  `closedAt desc` (as antigas sem `closedAt` no fim), `updatedAt` e `id`. A data 'Fechada em' é a de Brasília."
- Guia 01: `pt.json:322`/`#L322` → `pt.json:338`/`#L338` e `en.json:322`/`#L322` → `en.json:338`/`#L338`.

- [ ] **Step 6: commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:dashboard-funnel:db` (com `</dev/null`)

```bash
git add "src/app/[locale]/app/page.tsx" "src/app/[locale]/app/crm/closed/page.tsx" src/messages/pt.json src/messages/en.json CLAUDE.md README.md docs/guia/01-primeiros-passos.md
git commit -m "[Painel] - Abre as ganhas do período na tela Fechadas, com serviço, cidade e páginas" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: conferência na tela, mutações e PR em rascunho

- [ ] **Step 1: dados sintéticos e tela local, com o OK do Eduardo pela caixa**

Um script em `$S/fix/seed-fechadas.js` (`up`/`down`, recusa banco que não seja local) cria na empresa de demonstração
local, com títulos `TESTE-FECHADAS …`:
- 60 ganhas no funil padrão neste mês, algumas com produto e empresa com cidade;
- 3 ganhas no mês passado e 2 perdidas;
- uma ganha às 23:30 de Brasília do último dia de um intervalo.

O `down` apaga tudo o que começa com `TESTE-FECHADAS`.

No Chrome de automação, servidor local, sem nenhum clique que grave:
- no Painel, "Ganhos no período" mostra N; o clique abre a Fechadas com `status=WON&period=MONTH`, o total N, o
  "Período: Este mês" e 2 páginas;
- com um funil escolhido no Painel, o endereço leva `pipeline=` e a linha mostra "Funil: …"; em "Geral", sem funil;
- com um intervalo personalizado, o endereço leva `from`/`to`, e a ganha das 23:30 aparece com a data do dia dela;
- "Perdidas" mantém o período e o funil e volta à página 1; "Limpar" deixa só a situação;
- "Próxima"/"Anterior"; `?page=abc` mostra a página 1; `?page=9` mostra "Nada nesta página" e o link leva à última;
- as colunas Serviço e Cidade (com "—" quando falta), e os cartões do celular com as duas;
- 375, 1024 e 1440 px, sem estouro horizontal, com a janela à frente.

Depois, `down`.

- [ ] **Step 2: mutações (script `$S/fix/mut-fechadas.js`, `ONLY=Nx`, devolve o arquivo original)**

| # | Mutação | Cai em |
|---|---|---|
| N1 | `listClosedOpportunities` sem o `closedInPeriod` | caso 10 (lista = cartão, mês) |
| N2 | o funil filtra pelo id cru, sem o `findFirst` | caso 10 (funil de fora ignorado) |
| N3 | sem o `nulls: "last"` | caso 11 (as antigas no fim) |
| N4 | sem o `id: "desc"` | caso 11 (empate pelo id) |
| N5 | página além do fim vira a última | caso 11 (depois da última página) |
| N6 | `parsePage` com `Number(raw) \|\| 1` | check:painel (fração/negativo) |
| N7 | `closedListHref` levando a página 1 | check:painel (nunca a página 1) |
| N8 | `companyCity` sem o `toUpperCase` da UF | check:painel e caso 5 |
| N9 | `listClosedOpportunities` com `prisma` cru no lugar do `tenantDb` | caso 10 (a ganha da B aparece na A) |

- [ ] **Step 3: PR em rascunho**

```bash
git push -u origin feature/painel-ganhas-fechadas
gh pr create --draft --base main --title "[Painel] - A lista das ganhas na tela Fechadas" --body-file "$S/fix/pr-body-painel2.md"
```

O corpo: o que muda para quem usa, a paridade com o cartão, a ordem e a paginação, as 4 decisões deste plano, os
checks com as saídas, as mutações, a conferência na tela e "Sem migration". Vai ao auditor; o `gh pr ready` só sai com
o APROVADO e o validate verde.

---

## Self-review

- **Cobertura da spec §3:**
  - link do cartão com o mesmo período e funil, "Geral" sem funil: Task 3 Step 2 e `closedListHref` (Task 1);
  - funil conferido no `tenantDb`, id de fora ignorado: Task 2 (caso 10);
  - mesmo resolvedor e mesmo `closedIn`, contagem igual: Task 2 (caso 10) e Task 3 (`resolveDashboardPeriod`);
  - linha do período e do funil com "Limpar"; situações mantendo período e funil: Task 3 Step 3;
  - colunas Serviço e Cidade, também no celular: Tasks 2 e 3;
  - 50 por página com o total; ordem estável; `?page=` inválido; além do fim: Tasks 1, 2 e 3;
  - quem vê: a Fechadas continua com `guardArea(ctx, "crm")`; o `check:page-guards` roda em cada commit.
- **§5, linha do PR 2:** paridade com funil e "Geral", ganha de outra empresa, funil de outra empresa, paginação com o
  mesmo `closedAt` e sem `closedAt`, `?page=` inválido: casos 10 e 11 e o check puro.
- **Nomes conferidos entre as tasks:** `companyCity`, `CLOSED_PAGE_SIZE`, `parsePage`, `closedListHref`, `ClosedRow`,
  `ClosedList` e `listClosedOpportunities(org, { status, range, pipelineId, page })`.
