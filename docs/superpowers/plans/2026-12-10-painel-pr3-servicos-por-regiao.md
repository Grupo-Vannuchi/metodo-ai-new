# Painel PR 3: serviços ganhos por região — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o Painel ganha o ranking "Serviços ganhos por região": as 6 cidades do cliente com mais valor ganho no
período e no funil, cada uma com os seus 3 serviços de maior valor, e "Sem cidade" numa linha à parte.

**Architecture:**
- O agrupamento é uma função pura, `rankWonByRegion`, num arquivo novo (`src/lib/crm/won-by-region.ts`), sem banco.
  Ela usa a regra da cidade de `company-city.ts`, que ganha o `betterCityLabel` (hoje em linha no `getTopLocations`).
- A consulta `getWonByRegion(org, intervalo, funil)` em `dashboard-extra.ts` lê as ganhas pelo `tenantDb`, com o
  `closedInPeriod` e o funil já resolvido (as mesmas regras do cartão "Ganhos no período"), e entrega à função pura.
- O Painel mostra o ranking embaixo dos "mais orçados" e das "cidades", na largura toda do bloco de desempenho.

**Tech Stack:** Next.js 16 (App Router, server components), Prisma 6 + PrismaPg, next-intl, Tailwind 4; checks em tsx.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-09-painel-periodo-ganhas-design.md` §4 (e §5, linha do PR 3).
- O nome do ERP de referência nunca aparece em código, i18n, commit, PR ou spec.
- Toda leitura de tabela de negócio pelo `tenantDb(orgId)`. O funil chega já resolvido (`resolveDashboardFunnel`).
- "Ganha no período" = status `WON` + `closedInPeriod(range)`, a mesma regra do cartão.
- Serviço = o Produto/serviço da própria oportunidade (nome do catálogo, mesmo inativo); sem ele, "Sem serviço".
- Região = Cidade/UF da empresa cliente (`companyCity`); sem empresa ou sem cidade, "Sem cidade", fora das 6 e no fim.
- Ordem pelo valor ganho, com a quantidade ao lado. Limites: 6 cidades, 3 serviços por cidade.
- i18n: `pt.json` e `en.json` com as mesmas chaves; a contagem no CLAUDE.md (4389 hoje).
- Sem migration. Sem dependência nova.
- Antes de qualquer commit: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards` (com `</dev/null`),
  mais o `check:painel` e o `check:dashboard-funnel:db`.

## Decisões deste plano (para o auditor)

1. **O agrupamento é puro e roda no CI.** A spec pede o check de banco para o agrupamento. O plano põe a regra (cidade,
   serviço, ordem, limites, "Sem cidade", "Sem serviço", centavos) em `rankWonByRegion` e a testa no `check:painel`,
   que roda no CI. O check de banco (caso 12) cobre o que só o banco prova: o status, o período, o funil, a outra
   empresa e o nome do catálogo de um item inativo.
2. **Uma regra só para o rótulo da cidade.** O `startsLower` sai do `dashboard-extra.ts` e vira `betterCityLabel` em
   `company-city.ts`. O `getTopLocations` passa a usá-la sem mudar o resultado; o caso 5 do check de banco prova isso.
3. **A linha do serviço diz a quantidade com a palavra**: "Reforma R$ 80.000,00 · 2 vendas", no lugar do "· 2" do
   exemplo da spec. Um número solto ao lado de um valor é fácil de ler errado. A chave do plural é a mesma da cidade.
4. **Onde fica:** na largura toda do bloco "Desempenho de vendas", embaixo dos "mais orçados" e das "cidades"
   (`lg:col-span-2`), com a legenda da spec. O bloco já diz "Ganhos e perdas contam pela data de fechamento".
5. **O teto `RANKING_SCAN` lê as mais recentes primeiro**: `closedAt desc` com `nulls: "last"`, `updatedAt desc`, `id
   desc`, a mesma ordem da lista Fechadas. Só importa com mais de 20.000 ganhas no período.
6. **Empates:** valor desc, depois quantidade desc, depois a chave (cidade sem maiúsculas; id do serviço). A ordem não
   muda entre uma visita e outra. O caso puro prova os dois desempates, nas cidades e nos serviços (nit a do auditor).
7. **Sem link por cidade.** A lista Fechadas não filtra por cidade; fica fora deste PR.

## Arquivos

- Create: `src/lib/crm/won-by-region.ts`
- Modify: `src/lib/crm/company-city.ts` (`betterCityLabel`)
- Modify: `src/lib/queries/dashboard-extra.ts` (`getWonByRegion`; o `getTopLocations` usa `betterCityLabel`)
- Modify: `src/app/[locale]/app/page.tsx` (o cartão)
- Modify: `scripts/check-painel.ts` (2 casos), `scripts/check-dashboard-funnel-db.ts` (caso 12)
- Modify: `src/messages/pt.json`, `src/messages/en.json` (5 chaves em `app.dashboard`), `CLAUDE.md` (4389 → 4394)
- Modify: `README.md` (o Painel), `docs/guia/03-multi-tenancy.md` (a lista das consultas do Painel),
  `docs/guia/06-antes-de-commitar.md` (os casos e as mutações)

---

### Task 1: as partes puras (o rótulo da cidade e o agrupamento)

**Files:**
- Modify: `src/lib/crm/company-city.ts`
- Create: `src/lib/crm/won-by-region.ts`
- Modify: `src/lib/queries/dashboard-extra.ts:160-205` (o `getTopLocations` usa `betterCityLabel`)
- Modify: `scripts/check-painel.ts` (2 casos, depois do da cidade do cliente)
- Modify: `docs/guia/06-antes-de-commitar.md` (o item do `check:painel`)

**Interfaces:**
- Produces:
  ```ts
  betterCityLabel(current: string, candidate: string): string
  type WonDeal = { value: number; address: unknown; serviceId: string | null; serviceName: string | null };
  type RegionService = { key: string; name: string | null; value: number; count: number };
  type RegionRow = { key: string; label: string; value: number; count: number; services: RegionService[] };
  type WonByRegion = { regions: RegionRow[]; noCity: { value: number; count: number } | null };
  REGION_LIMIT = 6; REGION_SERVICE_LIMIT = 3;
  rankWonByRegion(deals: WonDeal[]): WonByRegion
  ```

- [ ] **Step 1: os 2 casos no `check:painel` (vão falhar: os módulos ainda não existem)**

Imports novos em `scripts/check-painel.ts` (o de `company-city` ganha o `betterCityLabel`):

```ts
import { betterCityLabel, companyCity } from "../src/lib/crm/company-city";
import { REGION_LIMIT, REGION_SERVICE_LIMIT, rankWonByRegion } from "../src/lib/crm/won-by-region";
```

O comentário do topo do arquivo ganha "and the won deals by region (src/lib/crm/won-by-region.ts)". Os casos, depois do
"the client's city":

```ts
  {
    name: "the same city typed in different cases shows a spelling that starts with a capital",
    fn: () => {
      assert.equal(betterCityLabel("santos/SP", "Santos/SP"), "Santos/SP");
      assert.equal(betterCityLabel("Santos/SP", "santos/SP"), "Santos/SP");
      assert.equal(betterCityLabel("SANTOS/SP", "Santos/SP"), "SANTOS/SP");
      assert.equal(betterCityLabel("árvore/MG", "Árvore/MG"), "Árvore/MG");
      assert.equal(betterCityLabel("santos/SP", "sANTOS/SP"), "santos/SP");
    },
  },
  {
    name: "won by region: top 6 cities by value, 3 services each by value, 'Sem cidade' apart, cents",
    fn: () => {
      assert.deepEqual([REGION_LIMIT, REGION_SERVICE_LIMIT], [6, 3]);
      assert.deepEqual(rankWonByRegion([]), { regions: [], noCity: null });
      const d = (value: number, address: unknown, serviceId: string | null = null, serviceName: string | null = null) =>
        ({ value, address, serviceId, serviceName });
      const at = (city: string, uf = "SP") => ({ city, uf });
      const r = rankWonByRegion([
        d(50_000, at("santos", "sp"), "reforma", "Reforma"),
        d(30_000, at("Santos"), "reforma", "Reforma"),
        // Out of value order on purpose: a sort by count alone (stable) would keep Elétrica in the top 3.
        d(2_000, at("Santos"), "eletrica", "Elétrica"),
        d(5_000, at("Santos")),
        d(8_000, at("Santos"), "telhado", "Telhado"),
        d(10_000, at("Santos"), "pintura", "Pintura"),
        d(25_000, at("Campinas")),
        d(15_000, at("Campinas"), "pintura", "Pintura"),
        // 10.000,10 three times is 30000.300000000003 in floating point: the cents make it 30000.3.
        d(10_000.1, at("Cidade 3", "MG")),
        d(10_000.1, at("Cidade 3", "MG")),
        d(10_000.1, at("Cidade 3", "MG")),
        d(20_000, at("Cidade 4", "MG")),
        d(10_000, at("Cidade 5", "MG")),
        d(2_000, at("Cidade 6", "MG")),
        d(2_000, at("Cidade 6", "MG")),
        d(2_000, at("Cidade 6", "MG")),
        d(1_000, at("Cidade 7", "MG")),
        // No city: larger than any city, and still apart.
        d(200_000.2, {}),
        d(100_000.1, null),
      ]);
      const row = (x: { label: string; value: number; count: number }) => `${x.label}:${x.value}:${x.count}`;
      assert.deepEqual(r.regions.map(row), [
        "Santos/SP:105000:6",
        "Campinas/SP:40000:2",
        "Cidade 3/MG:30000.3:3",
        "Cidade 4/MG:20000:1",
        "Cidade 5/MG:10000:1",
        "Cidade 6/MG:6000:3",
      ]);
      const services = (i: number) => r.regions[i].services.map((s) => `${s.name}:${s.value}:${s.count}`);
      // Santos: the 4th ("Sem serviço", 5.000) and the 5th (Elétrica) are left out.
      assert.deepEqual(services(0), ["Reforma:80000:2", "Pintura:10000:1", "Telhado:8000:1"]);
      // "Sem serviço" ranks by value like any service.
      assert.deepEqual(services(1), ["null:25000:1", "Pintura:15000:1"]);
      assert.deepEqual(services(2), ["null:30000.3:3"]);
      assert.deepEqual(services(5), ["null:6000:3"]);
      assert.deepEqual(r.noCity, { value: 300_000.3, count: 2 });

      // Ties (the same value): more deals first, then the key. Inserted out of order, so a missing rule shows.
      const tiedCities = rankWonByRegion([
        d(1_000, at("Beta")),
        d(1_000, at("Alfa")),
        d(500, at("Gama")),
        d(500, at("Gama")),
        d(1_000, at("Delta")),
      ]).regions.map(row);
      assert.deepEqual(tiedCities, ["Gama/SP:1000:2", "Alfa/SP:1000:1", "Beta/SP:1000:1", "Delta/SP:1000:1"]);
      const tiedServices = rankWonByRegion([
        d(800, at("Santos"), "b", "B"),
        d(800, at("Santos"), "a", "A"),
        d(400, at("Santos"), "c", "C"),
        d(400, at("Santos"), "c", "C"),
      ]).regions[0].services.map((s) => s.name);
      assert.deepEqual(tiedServices, ["C", "A", "B"]);
    },
  },
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:painel`
Expected: erro de import (`betterCityLabel` não exportado / `won-by-region` não encontrado).

- [ ] **Step 3: `betterCityLabel` em `company-city.ts`**

No fim de `src/lib/crm/company-city.ts`:

```ts
/** True when the text starts with a lowercase letter (accents included). */
function startsLower(text: string): boolean {
  const first = text.charAt(0);
  return first !== first.toUpperCase() && first === first.toLowerCase();
}

/**
 * The same city typed in different cases is one row (companyCity's key): keep a spelling that starts with a capital.
 * The dashboard's cities and the won deals by region show the same label.
 */
export function betterCityLabel(current: string, candidate: string): string {
  return startsLower(current) && !startsLower(candidate) ? candidate : current;
}
```

Em `dashboard-extra.ts`, o `startsLower` (linhas 160–164) sai, o import vira
`import { betterCityLabel, companyCity } from "@/lib/crm/company-city";` e, no `getTopLocations`, a linha

```ts
    if (label && row.label && startsLower(row.label) && !startsLower(label)) row.label = label;
```

vira

```ts
    if (label && row.label) row.label = betterCityLabel(row.label, label);
```

- [ ] **Step 4: `src/lib/crm/won-by-region.ts`**

```ts
import { betterCityLabel, companyCity } from "./company-city";

/** A won deal as the ranking reads it: its value, the client company's address and its catalog item. */
export type WonDeal = { value: number; address: unknown; serviceId: string | null; serviceName: string | null };

export type RegionService = {
  /** The catalog item's id, or "none" for the deals without one ("Sem serviço"). */
  key: string;
  /** The catalog name (an inactive item keeps its name); null = "Sem serviço". */
  name: string | null;
  value: number;
  count: number;
};

export type RegionRow = {
  /** companyCity's key: one row for the same city typed in different cases. */
  key: string;
  label: string;
  value: number;
  count: number;
  /** The top services of this city by won value. */
  services: RegionService[];
};

export type WonByRegion = {
  /** The cities with the largest won value. */
  regions: RegionRow[];
  /** The deals without a company or a city: apart, never taking a city's place; null when there is none. */
  noCity: { value: number; count: number } | null;
};

export const REGION_LIMIT = 6;
export const REGION_SERVICE_LIMIT = 3;

const cents = (n: number) => Math.round(n * 100) / 100;

/** Value desc, then count desc, then the key: the same order on every visit. */
function byValue(a: { value: number; count: number; key: string }, b: { value: number; count: number; key: string }) {
  return b.value - a.value || b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/**
 * The won deals by region (spec §4): grouped by the client's city (companyCity, the dashboard's cities rule), and
 * inside each city by the deal's catalog item. The REGION_LIMIT cities with the largest won value, each with its
 * REGION_SERVICE_LIMIT services of largest value. The deals without a city are summed apart.
 */
export function rankWonByRegion(deals: WonDeal[]): WonByRegion {
  type City = { label: string; value: number; count: number; services: Map<string, RegionService> };
  const cities = new Map<string, City>();
  let noCityValue = 0;
  let noCityCount = 0;

  for (const d of deals) {
    const c = companyCity(d.address);
    if (!c) {
      noCityValue += d.value;
      noCityCount += 1;
      continue;
    }
    const city = cities.get(c.key) ?? {
      label: c.label,
      value: 0,
      count: 0,
      services: new Map<string, RegionService>(),
    };
    city.label = betterCityLabel(city.label, c.label);
    city.value += d.value;
    city.count += 1;
    const key = d.serviceId ?? "none";
    const service = city.services.get(key) ?? { key, name: d.serviceId ? d.serviceName : null, value: 0, count: 0 };
    service.value += d.value;
    service.count += 1;
    city.services.set(key, service);
    cities.set(c.key, city);
  }

  const regions = [...cities.entries()]
    .map(([key, c]) => ({
      key,
      label: c.label,
      value: cents(c.value),
      count: c.count,
      services: [...c.services.values()]
        .map((s) => ({ ...s, value: cents(s.value) }))
        .sort(byValue)
        .slice(0, REGION_SERVICE_LIMIT),
    }))
    .sort(byValue)
    .slice(0, REGION_LIMIT);
  return { regions, noCity: noCityCount ? { value: cents(noCityValue), count: noCityCount } : null };
}
```

- [ ] **Step 5: rodar e ver passar**

Run: `npm run check:painel`
Expected: `✅ Painel (pure parts): 14 checks passed.`

Run: `npm run check:dashboard-funnel:db`
Expected: `✅ Dashboard by funnel (database): 12 checks passed.` (o caso 5 prova que as cidades do Painel não mudaram)

- [ ] **Step 6: guia 06**

No item do `check:painel`, depois de "a Cidade/UF da empresa cliente (`companyCity`);": "o rótulo da mesma cidade
digitada de jeitos diferentes (`betterCityLabel`, o de maiúscula); o agrupamento dos serviços ganhos por região
(`rankWonByRegion`): as 6 cidades de maior valor, 3 serviços em cada, 'Sem serviço' entre eles pelo valor, 'Sem cidade'
à parte mesmo quando é a maior, os centavos e os empates (mais vendas primeiro, depois a chave);".

- [ ] **Step 7: commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel && npm run check:dashboard-funnel:db` (com `</dev/null`)

```bash
git add src/lib/crm/company-city.ts src/lib/crm/won-by-region.ts src/lib/queries/dashboard-extra.ts scripts/check-painel.ts docs/guia/06-antes-de-commitar.md
git commit -m "[Painel] - Agrupa as vendas ganhas por cidade e serviço" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: a consulta, com o período, o funil e a empresa

**Files:**
- Modify: `src/lib/queries/dashboard-extra.ts` (`getWonByRegion`, no fim)
- Modify: `scripts/check-dashboard-funnel-db.ts` (caso 12, depois do 11)
- Modify: `docs/guia/03-multi-tenancy.md` (a lista das consultas do Painel), guia 06 (a lista do `check:dashboard-funnel:db`)

**Interfaces:**
- Consumes: `rankWonByRegion`, `WonByRegion` (Task 1); `closedInPeriod` e `PeriodRange` (PR 1).
- Produces: `getWonByRegion(organizationId: string, range: PeriodRange, pipelineId?: string | null): Promise<WonByRegion>`

- [ ] **Step 1: o caso 12 (vai falhar: a função ainda não existe)**

O import de `dashboard-extra` ganha `getWonByRegion`. O caso, depois do 11:

```ts
check("12. won by region: won in the period, the funnel, never another company's; an inactive service keeps its name", async () => {
  const regioes = await funnel(s.orgA, "Regiões", 3);
  const fim = await stage(s.orgA, regioes, "Fim", 0, 100);
  const proposta = await prisma.stage.findFirstOrThrow({
    where: { organizationId: s.orgA, pipelineId: s.vendas, name: "Proposta" },
    select: { id: true },
  });
  const e1 = await prisma.stage.findFirstOrThrow({
    where: { organizationId: s.orgB, pipelineId: s.grande, name: "E1" },
    select: { id: true },
  });
  const company = async (org: string, name: string, address?: { city: string; uf: string }) =>
    (await prisma.company.create({ data: { organizationId: org, name, ...(address ? { address } : {}) } })).id;
  const companies = [
    await company(s.orgA, "Região Santos", { city: "Santos", uf: "SP" }),
    await company(s.orgA, "Região Vitória", { city: "Vitória", uf: "ES" }),
    await company(s.orgA, "Região sem endereço"),
    await company(s.orgB, "Região da B", { city: "Cidade da B", uf: "RJ" }),
  ];
  const [santos, vitoria, semEndereco, daB] = companies;
  const reforma = (await prisma.productService.create({ data: { organizationId: s.orgA, name: "Reforma" } })).id;
  const telhado = (
    await prisma.productService.create({ data: { organizationId: s.orgA, name: "Telhado antigo", active: false } })
  ).id;
  type Place = { organizationId: string; pipelineId: string; stageId: string };
  const inRegioes: Place = { organizationId: s.orgA, pipelineId: regioes, stageId: fim };
  const deal = (
    title: string,
    value: number,
    extra: {
      status?: "WON" | "LOST" | "OPEN";
      closedAt?: Date | null;
      updatedAt?: Date;
      companyId?: string;
      productServiceId?: string;
    },
    place: Place = inRegioes,
  ) => ({
    ...place,
    title: `Região ${title}`,
    value,
    status: extra.status ?? "WON",
    // Won now unless told otherwise (the month is Brasília's; "now" is inside it, like the seed's).
    closedAt: extra.closedAt === undefined ? now : extra.closedAt,
    ...(extra.updatedAt ? { updatedAt: extra.updatedAt } : {}),
    companyId: extra.companyId ?? null,
    productServiceId: extra.productServiceId ?? null,
  });
  try {
    await prisma.opportunity.createMany({
      data: [
        deal("Santos reforma 1", 50_000, { companyId: santos, productServiceId: reforma }),
        deal("Santos reforma 2", 30_000, { companyId: santos, productServiceId: reforma }),
        deal("Santos telhado", 8_000, { companyId: santos, productServiceId: telhado }),
        deal("Vitória", 4_000, { companyId: vitoria }),
        // Closed before closedAt existed: counts by updatedAt (now).
        deal("Vitória antiga", 600, { companyId: vitoria, closedAt: null, updatedAt: now }),
        deal("Sem endereço", 3_000, { companyId: semEndereco }),
        deal("Sem empresa", 1_000, {}),
        // Out: won last month, lost, open.
        deal("Santos mês passado", 999_999, { companyId: santos, closedAt: lastMonth }),
        deal("Santos perdida", 777_777, { companyId: santos, status: "LOST" }),
        deal("Santos aberta", 555_555, { companyId: santos, status: "OPEN", closedAt: null }),
        // Another funnel: out with a funnel, in "Geral".
        deal("Vitória em Vendas", 20_000, { companyId: vitoria, productServiceId: reforma }, { organizationId: s.orgA, pipelineId: s.vendas, stageId: proposta.id }),
        // Company B: never in A.
        deal("da B", 123, { companyId: daB }, { organizationId: s.orgB, pipelineId: s.grande, stageId: e1.id }),
        // The custom period's edge (01/05 → 10/05/2025): 23:30 of 10/05 in Brasília is in, 00:00 of 11/05 is out.
        deal("Borda dentro", 111, { companyId: santos, closedAt: new Date("2025-05-11T02:30:00Z") }),
        deal("Borda fora", 222, { companyId: santos, closedAt: new Date("2025-05-11T03:00:00Z") }),
      ],
    });

    const flat = (r: Awaited<ReturnType<typeof getWonByRegion>>) => ({
      regions: r.regions.map((x) => [x.label, x.value, x.count, x.services.map((s2) => `${s2.name}:${s2.value}:${s2.count}`)]),
      noCity: r.noCity,
    });
    assert.deepEqual(flat(await getWonByRegion(s.orgA, presetRange("MONTH"), regioes)), {
      regions: [
        ["Santos/SP", 88_000, 3, ["Reforma:80000:2", "Telhado antigo:8000:1"]],
        ["Vitória/ES", 4_600, 2, ["null:4600:2"]],
      ],
      noCity: { value: 4_000, count: 2 },
    });

    // "Geral": every funnel of A (the seed's "Obra ganha", 900 in Santos, and Vendas' 20.000 in Vitória), never B's.
    const geral = await getWonByRegion(s.orgA, presetRange("MONTH"), null);
    near(geral.regions.find((x) => x.label === "Santos/SP")?.value ?? -1, 88_900, "Geral, Santos");
    near(geral.regions.find((x) => x.label === "Vitória/ES")?.value ?? -1, 24_600, "Geral, Vitória");
    assert.ok(!geral.regions.some((x) => x.label === "Cidade da B/RJ"), "a cidade da B nunca aparece na A");
    assert.deepEqual((await getWonByRegion(s.orgB, presetRange("MONTH"), null)).regions.map((x) => x.label), ["Cidade da B/RJ"]);

    const edge = brasiliaDayInterval("2025-05-01", "2025-05-10");
    assert.ok(edge);
    assert.deepEqual(flat(await getWonByRegion(s.orgA, edge, regioes)), {
      regions: [["Santos/SP", 111, 1, ["null:111:1"]]],
      noCity: null,
    });
  } finally {
    await prisma.opportunity.deleteMany({ where: { organizationId: { in: [s.orgA, s.orgB] }, title: { startsWith: "Região " } } });
    await prisma.productService.deleteMany({ where: { id: { in: [reforma, telhado] } } });
    await prisma.company.deleteMany({ where: { id: { in: companies } } });
    await prisma.stage.deleteMany({ where: { id: fim } });
    await prisma.pipeline.deleteMany({ where: { id: regioes } });
  }
});
```

O `main()` já apaga as empresas, as oportunidades, os estágios e os funis das duas organizações no fim; o
`productService` não está lá, e o `finally` do caso apaga os dois produtos.

As contas do caso:
- funil Regiões, mês: Santos = 50.000 + 30.000 + 8.000 (3 vendas); Vitória = 4.000 + 600 da antiga (2, sem serviço);
  "Sem cidade" = 3.000 + 1.000 (2). Ficam fora: a do mês passado, a perdida, a aberta e as duas de 2025;
- "Geral", mês: Santos ganha a "Obra ganha" da semente (900, cliente em Santos, funil Obras); Vitória ganha a de Vendas
  (20.000);
- borda (01/05 a 10/05/2025, funil Regiões): só a das 23:30 de 10/05 em Brasília (111).

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:dashboard-funnel:db`
Expected: o caso 12 cai com `getWonByRegion is not a function`.

- [ ] **Step 3: `getWonByRegion`**

Em `dashboard-extra.ts`, o import `import { rankWonByRegion, type WonByRegion } from "@/lib/crm/won-by-region";` e, no fim:

```ts
/**
 * Services won by region (spec §4): the deals won in the period (closedInPeriod, the won card's rule) and in the funnel,
 * grouped by the client's city and, inside it, by the deal's catalog item (rankWonByRegion). Reads the most recent
 * RANKING_SCAN deals.
 */
export async function getWonByRegion(
  organizationId: string,
  range: PeriodRange,
  pipelineId: string | null = null,
): Promise<WonByRegion> {
  const db = tenantDb(organizationId);
  const opps = await db.opportunity.findMany({
    where: { status: "WON", ...closedInPeriod(range), ...inFunnel(pipelineId) },
    select: {
      value: true,
      productServiceId: true,
      productService: { select: { name: true } },
      company: { select: { address: true } },
    },
    orderBy: [{ closedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }],
    take: RANKING_SCAN,
  });
  return rankWonByRegion(
    opps.map((o) => ({
      value: Number(o.value),
      address: o.company?.address,
      serviceId: o.productServiceId,
      serviceName: o.productService?.name ?? null,
    })),
  );
}
```

- [ ] **Step 4: rodar e ver passar**

Run: `npm run check:dashboard-funnel:db`
Expected: `✅ Dashboard by funnel (database): 13 checks passed.`

- [ ] **Step 5: guia 03 e guia 06**

- Guia 03, no item do funil do Painel: a lista das consultas que recebem só o id resolvido ganha `getWonByRegion`
  ("…, `getTopProducts`, `getTopLocations`, `getWonByRegion`) recebem só o id resolvido").
- Guia 06, na lista do `check:dashboard-funnel:db`, um item: "os serviços ganhos por região contam só as ganhas do
  período (a antiga sem `closedAt` pelo `updatedAt`) e do funil, somam todos os funis em 'Geral', nunca mostram a cidade
  de outra empresa, mostram o nome de um serviço inativo e, no período personalizado, contam o dia 'até' inteiro;".

- [ ] **Step 6: commit**

Run: a mesma linha da Task 1.

```bash
git add src/lib/queries/dashboard-extra.ts scripts/check-dashboard-funnel-db.ts docs/guia/03-multi-tenancy.md docs/guia/06-antes-de-commitar.md
git commit -m "[Painel] - Consulta os serviços ganhos por região no período e no funil" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: o cartão no Painel

**Files:**
- Modify: `src/app/[locale]/app/page.tsx`
- Modify: `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md`, `README.md`

**Interfaces:**
- Consumes: `getWonByRegion` (Task 2).

- [ ] **Step 1: i18n (5 chaves em `app.dashboard`, depois de `topLocationsBase`)**

| chave | pt | en |
|---|---|---|
| `wonByRegionTitle` | Serviços ganhos por região | Services won by region |
| `wonByRegionBase` | Vendas ganhas no período, pela cidade do cliente | Deals won in the period, by the client's city |
| `wonByRegionEmpty` | Nenhuma venda ganha no período. | No deals won in this period. |
| `wonByRegionCount` | {count, plural, =1 {# venda} other {# vendas}} | {count, plural, =1 {# deal} other {# deals}} |
| `noService` | Sem serviço | No service |

"Sem cidade" usa a chave `noCity`, que já existe. A contagem vai de 4389 para **4394**; `CLAUDE.md`: "(4389 hoje)" →
"(4394 hoje)".

- [ ] **Step 2: a consulta na página**

- O import de `dashboard-extra` ganha `getWonByRegion`.
- O `Promise.all` ganha um nono item, `getWonByRegion(ctx.organizationId, range, pipelineId)`, e a desestruturação
  ganha `wonByRegion` no fim.
- Depois de `maxLocation`: `const maxRegion = Math.max(1, ...wonByRegion.regions.map((r) => r.value));`

- [ ] **Step 3: o cartão**

Dentro do `<div className="mt-6 grid gap-6 border-t border-border pt-5 lg:grid-cols-2">` dos rankings, depois do
`<div>` das cidades:

```tsx
          {/* Services won by region: the client's city, its top services by value; "Sem cidade" apart (spec §4). */}
          <div className="lg:col-span-2">
            <p className="mb-2 text-xs font-medium text-muted-foreground">{t("wonByRegionTitle")}</p>
            <p className="-mt-1 mb-2 text-[11px] text-muted-foreground">{t("wonByRegionBase")}</p>
            {wonByRegion.regions.length === 0 && !wonByRegion.noCity ? (
              <p className="py-4 text-center text-xs text-muted-foreground">{t("wonByRegionEmpty")}</p>
            ) : (
              <>
                <ul className="@container flex flex-col gap-3">
                  {wonByRegion.regions.map((r) => (
                    <li key={r.key} className="flex flex-col gap-1">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 @md:flex @md:gap-2">
                        <span className="truncate text-xs font-medium @md:w-32 @md:shrink-0" title={r.label}>
                          {r.label}
                        </span>
                        <div className="col-span-2 row-start-2 h-4 overflow-hidden rounded-md bg-muted @md:flex-1">
                          <div
                            className="h-full rounded-md bg-emerald-500/70"
                            style={{ width: `${Math.max(6, (r.value / maxRegion) * 100)}%` }}
                          />
                        </div>
                        <span className="text-right text-xs tabular-nums text-muted-foreground @md:w-48 @md:shrink-0">
                          <span className="font-medium text-foreground">{formatBRL(r.value)}</span>
                          {" · "}
                          {t("wonByRegionCount", { count: r.count })}
                        </span>
                      </div>
                      {/* The services start under the bar (w-32 + gap-2) in a wide list; full width in a narrow one. */}
                      <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground @md:pl-34">
                        {r.services.map((s) => (
                          <li key={s.key} className="min-w-0 max-w-full truncate">
                            <span className={cn("text-foreground", !s.name && "italic text-muted-foreground")}>
                              {s.name ?? t("noService")}
                            </span>{" "}
                            <span className="tabular-nums">
                              {formatBRL(s.value)} · {t("wonByRegionCount", { count: s.count })}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
                {wonByRegion.noCity ? (
                  <p className="mt-3 text-xs text-muted-foreground">
                    <span className="italic">{t("noCity")}</span>: {formatBRL(wonByRegion.noCity.value)} ·{" "}
                    {t("wonByRegionCount", { count: wonByRegion.noCity.count })}
                  </p>
                ) : null}
              </>
            )}
          </div>
```

- [ ] **Step 4: typecheck e lint**

Run: `npm run typecheck && npx --no-install eslint "src/app/[locale]/app/page.tsx"`
Expected: verdes.

- [ ] **Step 5: README**

No parágrafo do Painel, depois da frase das legendas ("…cada cartão diz isso."): "O ranking 'Serviços ganhos por
região' (`getWonByRegion`, com o agrupamento puro em `src/lib/crm/won-by-region.ts`) mostra as 6 cidades do cliente
com mais valor ganho no período e no funil, cada uma com os 3 serviços (o Produto/serviço da oportunidade) de maior
valor; 'Sem serviço' entra pelo valor, e 'Sem cidade' fica numa linha à parte."

- [ ] **Step 6: commit**

Run: a mesma linha da Task 1.

```bash
git add "src/app/[locale]/app/page.tsx" src/messages/pt.json src/messages/en.json CLAUDE.md README.md
git commit -m "[Painel] - Mostra os serviços ganhos por região" -m "<corpo>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: conferência na tela, mutações e PR em rascunho

- [ ] **Step 1: dados sintéticos e tela local, com o OK do Eduardo pela caixa (avisando o auditor antes)**

Um script em `$S/fix/seed-regioes.js` (`info`/`up`/`down`, recusa banco que não seja local) cria na empresa de
demonstração local, com o prefixo `TESTE-REGIOES`:
- 8 cidades com ganhas neste mês, uma delas escrita de dois jeitos ("santos"/"sp" e "Santos"/"SP");
- numa cidade, 4 serviços e uma ganha sem serviço; um serviço inativo;
- 2 ganhas sem cidade (uma empresa sem endereço e uma sem empresa);
- uma perdida e uma ganha no mês passado, que não entram;
- uma cidade com valor de 8 dígitos e mais de 100 vendas (por exemplo "R$ 12.345.678,90 · 123 vendas"), para a
  coluna `@md:w-48` (nit c do auditor).

O `down` apaga tudo o que começa com `TESTE-REGIOES` e mostra a contagem que sobrou.

No Chrome de automação, servidor local, sem nenhum clique que grave:
- o cartão com 6 cidades pela ordem do valor, "Santos/SP" uma vez só, 3 serviços por cidade e "Sem cidade" no fim;
- o serviço inativo com o nome; "Sem serviço" em itálico;
- com um funil escolhido e com um intervalo personalizado, os números mudam junto com o cartão "Ganhos no período";
- 375, 1024 e 1440 px, sem estouro horizontal, com a janela à frente; os serviços quebram linha sem sair do cartão;
- a 1024 e a 1440 px, o "R$ 12.345.678,90 · 123 vendas" pode quebrar em duas linhas, mas não sai do cartão nem empurra a
  barra.

Depois, `down`.

- [ ] **Step 2: mutações (script `$S/fix/mut-regioes.js`, `ONLY=Rx`, devolve o arquivo original)**

| # | Mutação | Cai em |
|---|---|---|
| R1 | sem o `.slice(0, REGION_LIMIT)` | check:painel (7 cidades) |
| R2 | "Sem cidade" entrando como cidade (chave "") | check:painel (as 6 cidades) |
| R3 | sem o `.slice(0, REGION_SERVICE_LIMIT)` | check:painel (os serviços de Santos) |
| R4 | os serviços pela quantidade, não pelo valor | check:painel (os serviços de Santos: os de 1 venda empatam e vão pela chave) |
| R5 | a cidade pelo rótulo, não pela chave | check:painel (Santos em duas linhas) |
| R6 | `betterCityLabel` sempre com o primeiro | check:painel (o rótulo) |
| R7 | sem o `cents` na cidade | check:painel (30000.300000000003) |
| R7b | sem o `cents` nos serviços | check:painel (os serviços da Cidade 3) |
| R7c | sem o `cents` no "Sem cidade" | check:painel (300000.30000000005) |
| R8 | `getWonByRegion` sem o `status: "WON"` | caso 12 (Santos) |
| R9 | `getWonByRegion` sem o `closedInPeriod` | caso 12 (Santos) |
| R10 | `getWonByRegion` sem o `inFunnel` | caso 12 (Vitória) |
| R11 | `getWonByRegion` com o `lt` ignorado | caso 12 (a borda) |
| R12 | `getWonByRegion` com `prisma` cru no lugar do `tenantDb` | caso 12 (a cidade da B) |
| R13 | `byValue` sem o desempate pela quantidade | check:painel (os empates) |
| R14 | o serviço inativo vira "Sem serviço" (o nome só quando `active`) | caso 12 ("Telhado antigo") |
| R15 | `byValue` sem o desempate pela chave | check:painel (os empates) |

- [ ] **Step 3: PR em rascunho**

Com o APROVADO do auditor e o OK do Eduardo pela caixa (avisando o auditor antes):

```bash
git push -u origin feature/painel-servicos-regiao
gh pr create --draft --base main --title "[Painel] - Serviços ganhos por região" --body-file "$S/fix/pr-body-painel3.md"
```

O corpo: o que muda para quem usa, as regras (status, período, funil, cidade, serviço, limites, "Sem cidade"), as 7
decisões deste plano, os checks com as saídas, as mutações, a conferência na tela e "Sem migration". O `gh pr ready` só
sai com o APROVADO do auditor e o validate verde.

---

## Self-review

- **Cobertura da spec §4:**
  - cartão novo no bloco de rankings, com a legenda: Task 3;
  - `getWonByRegion(org, intervalo, funil)` em `dashboard-extra.ts`, ganhas do intervalo (`closedIn`) e do funil, teto
    `RANKING_SCAN`: Task 2;
  - por cidade com a mesma chave e o mesmo rótulo do `getTopLocations`: `companyCity` e `betterCityLabel` (Task 1);
  - dentro da cidade por `productServiceId`; 6 cidades, 3 serviços, nome do catálogo mesmo inativo, "Sem serviço":
    Tasks 1 e 2;
  - "Sem cidade" fora das 6, numa linha à parte no fim: Tasks 1 e 3;
  - a barra do valor e os serviços embaixo, com `@container`: Task 3.
- **§5, linha do PR 3:** agrupamento por cidade e serviço, "Sem serviço", "Sem cidade" fora das 6 e no fim, ordem por
  valor, os limites de 6 e 3: o caso puro (Task 1) e o caso 12 (Task 2).
- **Nomes conferidos entre as tasks:** `betterCityLabel`, `rankWonByRegion`, `WonDeal`, `RegionService`, `RegionRow`,
  `WonByRegion`, `REGION_LIMIT`, `REGION_SERVICE_LIMIT`, `getWonByRegion(org, range, pipelineId)`.
