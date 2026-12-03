# Módulo Obras — PR 3c (mapa da obra e PDF do período) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a obra ganha coordenadas ao ser salva e mostra o mapa no Geral (carregado só no clique); a aba RDO ganha o
PDF de um período (a medição do mês), com os RDOs enviados e aprovados, um por página. Fecha a etapa 1 de Obras.

**Architecture:** spec em [docs/superpowers/specs/2026-12-01-obras-etapa-1-design.md](../specs/2026-12-01-obras-etapa-1-design.md)
(§3 rotas, §4 Geral, §7 Mapa, §10 testes). As coordenadas vêm da BrasilAPI (CEP v2, quando traz `location`) ou do
Nominatim, pelo `safeFetch`, depois da resposta (`after()`, como o disparo de e-mails), e só são gravadas se a obra
ainda tem o mesmo endereço. O Nominatim passa por um limitador novo que **fecha** na falha. O PDF do período é uma
rota nova que reaproveita a folha do RDO de `rdo-document.ts`, com uma consulta que busca o período de uma vez.

**Tech Stack:** Next.js 16 (`after` de `next/server`), Prisma 6, Upstash Ratelimit, next-intl, tsx.

## Global Constraints

- Tudo que já vale: `tenantDb`, `findFirst` + `updateMany`; i18n pt/en com as mesmas chaves; nome "Obras".
- **Sem migration:** `latitude`/`longitude` existem desde o PR 1 (`20261201185513_obras`, já em produção).
- **Sem variável de ambiente nova e sem dependência nova.** As URLs de BrasilAPI e Nominatim são constantes; o teste
  injeta outras por parâmetro.
- **Chamada de saída** só pelo `safeFetch`, com o User-Agent `MetodoAI/1.0 (+https://metodotia.com)` (spec §7), sem
  dado de usuário. **Log sem endereço**: só o código do erro.
- **Páginas:** nenhuma página nova; a ficha da obra já chama `guardArea` (`check:page-guards`).
- **Rota nova** (guia 05): a tela `obras` antes de qualquer leitura; outra empresa = 404.
- Commits `[Obras] - …`; PR em rascunho; auditor antes do ready.

## Decisões deste plano, para o auditor

1. **Quando geocodifica:** ao criar ou salvar a obra, se o endereço tem CEP completo ou rua + cidade **e** mudou, ou
   se a obra ainda está sem coordenadas (a "nova tentativa no próximo salvamento" da spec). Mudou = CEP, rua, número,
   cidade ou UF diferentes, sem diferenciar maiúscula nem espaço; bairro e complemento não movem o ponto.
2. **Endereço mudou → as coordenadas antigas saem na hora** (`latitude`/`longitude` null no mesmo `updateMany`); as
   novas chegam depois.
3. **Depois da resposta:** a busca roda no `after()` da action (já usado em produção pelo disparo de e-mails e pelos
   grupos do WhatsApp). Salvar nunca espera terceiro. A gravação é
   `updateMany({ where: { id, zip, street, number, city, uf } })` pelo `tenantDb`: se outro salvamento mudou o endereço
   nesse meio-tempo, ela não grava nada.
4. **Ordem das fontes (spec §7):** a BrasilAPI só com CEP de 8 dígitos; usa `location.coordinates` quando vem e está
   dentro do Brasil. Senão, o Nominatim em busca estruturada (`street` = "número rua", `city`, `state` com o nome da UF,
   `countrycodes=br`, `limit=1`); sem rua + cidade, só o CEP (`postalcode`). Coordenada fora da caixa do Brasil
   (ilhas incluídas) é descartada.
5. **Limitador que fecha** (`makeStrictRateLimiter` em `src/lib/ratelimit.ts`): mesma janela deslizante da Upstash,
   mas erro, demora ou token recusado = `success: false`; Redis não configurado = `null` = não consulta. Chave global
   (`geocode` + identificador `"all"`), 1 por segundo. **Consequência:** o `.env` local não tem Upstash, então fora de
   produção só a BrasilAPI dá coordenadas. Em produção, depende da Upstash estar configurada na Hostinger (o login já
   usa); se não estiver, também só a BrasilAPI.
6. **Obras antigas** (as de teste da Vannuchi Engenharia) ganham coordenadas no próximo salvamento. Sem carga em lote.
7. **Mapa:** só no Geral, só quando a obra tem coordenadas. Botão "Ver no mapa" monta o iframe do OpenStreetMap
   (`export/embed.html` com marcador) **só no clique**, com `referrerPolicy="no-referrer"`; e o link "Abrir no mapa"
   (openstreetmap.org com o ponto). As páginas não têm CSP global hoje (só os documentos de impressão), então nada
   bloqueia o iframe; a nota do `frame-src` vai para o guia 05.
8. **PDF do período:** `GET /api/obras/[id]/rdo/document?from=&to=&fotos=1&format=pdf`, mesmo portão do PDF de um RDO
   (tela `obras`). Período de **até 31 dias** (de 01/11 a 01/12 passa; um dia a mais, 400). Entram **só os RDOs
   enviados e aprovados**, do mais antigo ao mais novo, um por página, depois de uma capa com a obra, o período, a
   contagem por situação e o índice; os rascunhos do período são só contados na capa ("2 rascunhos do período ficam
   fora deste PDF"). **Sem fotos por padrão**; com `fotos=1`, as 4 primeiras de cada RDO e "Mais N fotos deste RDO no
   sistema". Sem valor de contrato, como o PDF de um RDO. Só em português, como ele.
9. **Formulário do período** na aba RDO, só quando a obra tem algum RDO: "De" (padrão: dia 1 do mês de Brasília),
   "Até" (padrão: hoje), "Com fotos (até 4 por RDO)", "Gerar PDF" (abre em outra aba). O navegador confere o período
   antes; o servidor confere de novo.
10. **`rdo-document.ts` muda por dentro sem mudar o PDF de um RDO:** a folha vira `rdoSheet`, o HTML em volta vira
    `page`. A saída de `renderRdoDocument` é conferida byte a byte antes e depois (Task 4, passos 1 e 4).
11. **Testes:** `check:obras` (as partes puras: endereço, URLs, respostas, links do mapa, período, os dois documentos),
    `check:ratelimit` (o limitador que fecha, contra a Upstash falsa que já existe), um script novo
    `check:obras-geo` (BrasilAPI e Nominatim falsos em 127.0.0.1, limitador injetado) e o ponta a ponta no servidor
    local (nenhuma obra do teste tem CEP, e sem Upstash o Nominatim não roda: nada sai para a rede).
12. **i18n:** 11 chaves em pt e en (`obras.map.*` 4, `obras.rdoPeriod.*` 7): 4022 → 4033.

## Mapa de arquivos

| Arquivo | O quê |
|---|---|
| `src/lib/ratelimit.ts` | `makeStrictRateLimiter`; `warnUnavailable` diz se deixou passar ou recusou |
| `scripts/check-ratelimit.ts` | o limitador que fecha: dentro/fora do limite, 401, 500, sem resposta, fora do ar |
| `src/lib/obras/geo.ts` (novo, puro) | endereço geocodificável, "mudou?", URLs, leitura das respostas, caixa do Brasil, links do OSM |
| `src/lib/obras/geocode.ts` (novo, server-only) | `geocodeAddress(endereço, deps?)` |
| `scripts/check-obras-geo.ts` (novo) + `package.json` | `check:obras-geo` com servidores falsos |
| `src/app/actions/obras.ts` | geocodifica depois de criar/salvar; limpa as coordenadas quando o endereço muda |
| `src/components/obras/obra-map.tsx` (novo) | botão, iframe no clique, link |
| `src/lib/obras/rdo-period.ts` (novo, puro) | `RDO_PERIOD_MAX_DAYS`, `RDO_PERIOD_PHOTOS`, `parseRdoPeriod`, `defaultRdoPeriod` |
| `src/lib/obras/rdo-document.ts` | `page` + `rdoSheet` + `renderRdoPeriodDocument` |
| `src/lib/queries/rdos.ts` | `rdoValues` (extraído do `getRdoView`) e `getRdoPeriod` |
| `src/app/api/obras/[id]/rdo/document/route.ts` (novo) | a rota do PDF do período |
| `src/components/obras/rdo-period-pdf.tsx` (novo) | o formulário do período |
| `src/app/[locale]/app/obras/[id]/page.tsx` | o mapa no Geral; o formulário na aba RDO |
| `scripts/check-obras.ts` | geo, período e documentos |
| `src/messages/pt.json`, `en.json` | 11 chaves |
| guias 05 e 06, README §7, CLAUDE.md | documentação |

---

### Task 1: limitador que fecha na falha

**Files:**
- Modify: `src/lib/ratelimit.ts`
- Test: `scripts/check-ratelimit.ts`

**Interfaces:**
- Produces: `makeStrictRateLimiter(prefix: string, limit: number, windowSeconds: number): RateLimiter | null`.

- [ ] **Step 1: testes do limitador que fecha** em `scripts/check-ratelimit.ts`. No `import` dinâmico, trazer também
  `makeStrictRateLimiter`. Depois do teste "within the limit passes, over it blocks…":

```ts
    await check("the strict limiter passes within the limit, blocks over it, and is never the fail-open one", async () => {
      const strict = makeStrictRateLimiter("check-strict", 1, 60);
      assert.ok(strict);
      assert.equal(makeStrictRateLimiter("check-strict", 1, 60), strict, "same instance");
      assert.notEqual(makeRateLimiter("check-strict", 1, 60), strict, "the fail-open limiter is another one");
      assert.deepEqual([(await strict.limit("all")).success, (await strict.limit("all")).success], [true, false]);
    });
```

  Depois do teste do 401 (o `mode` ainda é `"unauthorized"`):

```ts
    await check("…while the strict limiter refuses (fail-closed) and says so", async () => {
      const res = await makeStrictRateLimiter("check-strict-401", 1, 60)!.limit("all");
      assert.equal(res.success, false);
      assert.equal(warningsFor("check-strict-401").length, 1, warnings.join("\n"));
      assert.ok(warningsFor("check-strict-401")[0].includes("refusing the request"));
    });
```

  Depois do teste do 500:

```ts
    await check("…and refuses on a 500", async () => {
      assert.equal((await makeStrictRateLimiter("check-strict-500", 1, 60)!.limit("all")).success, false);
    });
```

  Depois do teste do "never answers":

```ts
    await check(`…and refuses when Redis never answers, after ~${RATE_LIMIT_TIMEOUT_MS} ms`, async () => {
      const [res, ms] = await timed(() => makeStrictRateLimiter("check-strict-hang", 1, 60)!.limit("all"));
      assert.equal(res.success, false);
      assert.ok(ms < RATE_LIMIT_TIMEOUT_MS + 1500, `answered in ${ms} ms`);
    });
```

  Dentro do teste "a Redis that is down…", no fim:

```ts
      assert.equal((await makeStrictRateLimiter("check-strict-down", 1, 60)!.limit("all")).success, false, "strict: refuses");
```

  E no comentário do topo: "…and that the strict limiter (`makeStrictRateLimiter`, for a third party's usage policy)
  refuses in every one of those cases (fail-closed)."

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:ratelimit`
Expected: FAIL (`makeStrictRateLimiter is not a function`).

- [ ] **Step 3: implementar** em `src/lib/ratelimit.ts`. `warnUnavailable` ganha o desfecho:

```ts
function warnUnavailable(prefix: string, reason: unknown, outcome = "letting the request through"): void {
  const now = Date.now();
  if (now - (lastWarnAt.get(prefix) ?? 0) < WARN_EVERY_MS) return;
  lastWarnAt.set(prefix, now);
  // Upstash errors end with ", command was: [...]", whose keys carry the
  // identifier (an e-mail, a user id): keep it out of the log.
  const message = reason instanceof Error ? reason.message : String(reason);
  const detail = message.split(", command was:")[0].slice(0, 200);
  console.warn(`[ratelimit] ${prefix}: Redis unavailable, ${outcome} (${detail})`);
}
```

  E, depois de `makeRateLimiter`:

```ts
/**
 * Like makeRateLimiter, but fail-CLOSED: a Redis error, a timeout or a refused token answers `success: false`. For a
 * third party's usage policy (the Nominatim's 1 request per second for the whole app, spec §7 of Obras), where going
 * over is worse than skipping. Null when Redis isn't configured: the caller treats null as "don't". Covered by
 * `npm run check:ratelimit`.
 */
export function makeStrictRateLimiter(prefix: string, limit: number, windowSeconds: number): RateLimiter | null {
  const r = getRedis();
  if (!r) return null;
  const key = `strict|${prefix}|${limit}|${windowSeconds}`;
  const cached = limiters.get(key);
  if (cached) return cached;

  const inner = new Ratelimit({
    redis: r,
    limiter: Ratelimit.slidingWindow(limit, `${windowSeconds} s`),
    prefix,
    analytics: false,
    timeout: RATE_LIMIT_TIMEOUT_MS,
  });
  const limiter: RateLimiter = {
    async limit(identifier) {
      try {
        const res = await inner.limit(rateLimitKey(identifier));
        if (res.reason === "timeout") {
          warnUnavailable(prefix, `no answer in ${RATE_LIMIT_TIMEOUT_MS} ms`, "refusing the request");
          return { success: false };
        }
        return { success: res.success };
      } catch (e) {
        warnUnavailable(prefix, e, "refusing the request");
        return { success: false };
      }
    },
  };
  limiters.set(key, limiter);
  return limiter;
}
```

  O comentário do topo do arquivo ganha: "One exception, `makeStrictRateLimiter`: fail-closed, for a third party's
  usage policy."

- [ ] **Step 4: rodar e ver passar**

Run: `npm run check:ratelimit`
Expected: `OK: 13 checks passed` (9 de antes + 4 novos; o caso "fora do ar" entra no teste que já existe).

- [ ] **Step 5: commit** — `[Obras] - Adiciona o limitador que fecha na falha, para o Nominatim`

---

### Task 2: geocodificação

**Files:**
- Create: `src/lib/obras/geo.ts`, `src/lib/obras/geocode.ts`, `scripts/check-obras-geo.ts`
- Modify: `package.json` (script `check:obras-geo`), `scripts/check-obras.ts`

**Interfaces:**
- Consumes: `makeStrictRateLimiter` (Task 1), `safeFetch`/`SafeFetchError`.
- Produces (geo.ts): `type GeoAddress = { zip; street; number; city; uf: string | null }`,
  `type LatLng = { lat: number; lng: number }`, `GEO_USER_AGENT`, `BRASILAPI_BASE`, `NOMINATIM_BASE`, `cepDigits`,
  `isGeocodable`, `sameGeoAddress`, `needsGeocode(before | null, after)`, `brasilApiCepUrl`, `nominatimSearchUrl`,
  `inBrazil`, `coordsFromBrasilApi`, `coordsFromNominatim`, `osmEmbedUrl`, `osmLinkUrl`.
- Produces (geocode.ts): `geocodeAddress(a: GeoAddress, deps?: GeocodeDeps): Promise<LatLng | null>`.

- [ ] **Step 1: testes puros** em `scripts/check-obras.ts` (import de `../src/lib/obras/geo`; o comentário do topo
  ganha "Of the map: what is geocoded and when, the BrasilAPI and Nominatim URLs, reading their answers (Brazil only)
  and the OpenStreetMap links."):

```ts
const addr = (o: Partial<GeoAddress> = {}): GeoAddress => ({ zip: null, street: null, number: null, city: null, uf: null, ...o });

check("geo: what is geocodable, and when a save looks it up", () => {
  assert.equal(isGeocodable(addr()), false);
  assert.equal(isGeocodable(addr({ zip: "01310-100" })), true);
  assert.equal(isGeocodable(addr({ zip: "0131" })), false);
  assert.equal(isGeocodable(addr({ street: "Av. Paulista" })), false, "a street without a city is not enough");
  assert.equal(isGeocodable(addr({ street: "Av. Paulista", city: "São Paulo" })), true);
  const a = addr({ street: "Av. Paulista", number: "1000", city: "São Paulo", uf: "SP" });
  assert.equal(sameGeoAddress(a, { ...a, street: " av. paulista " }), true, "case and spaces do not move the obra");
  assert.equal(sameGeoAddress(a, { ...a, number: "1001" }), false);
  assert.equal(needsGeocode(null, a), true, "a new obra with an address");
  assert.equal(needsGeocode({ ...a, latitude: -23.56, longitude: -46.65 }, a), false, "same address, has coordinates");
  assert.equal(needsGeocode({ ...a, latitude: null, longitude: null }, a), true, "same address, still without: try again");
  assert.equal(needsGeocode({ ...a, latitude: -23.56, longitude: -46.65 }, { ...a, number: "1001" }), true, "moved");
  assert.equal(needsGeocode({ ...a, latitude: -23.56, longitude: -46.65 }, addr()), false, "no address: nothing to look up");
});

check("geo: the BrasilAPI and Nominatim URLs (structured search, Brazil only, one result)", () => {
  assert.equal(brasilApiCepUrl(BRASILAPI_BASE, "01310100"), "https://brasilapi.com.br/api/cep/v2/01310100");
  const u = new URL(nominatimSearchUrl(NOMINATIM_BASE, addr({ street: "Av. Paulista", number: "1000", city: "São Paulo", uf: "sp" }))!);
  assert.equal(u.origin + u.pathname, "https://nominatim.openstreetmap.org/search");
  assert.equal(u.searchParams.get("street"), "1000 Av. Paulista");
  assert.equal(u.searchParams.get("city"), "São Paulo");
  assert.equal(u.searchParams.get("state"), "São Paulo");
  assert.equal(u.searchParams.get("countrycodes"), "br");
  assert.equal(u.searchParams.get("limit"), "1");
  assert.equal(u.searchParams.get("format"), "jsonv2");
  assert.equal(u.searchParams.get("postalcode"), null, "street + city: no CEP in the query");
  const byCep = new URL(nominatimSearchUrl(NOMINATIM_BASE, addr({ zip: "01310100" }))!);
  assert.equal(byCep.searchParams.get("postalcode"), "01310-100");
  assert.equal(byCep.searchParams.get("street"), null);
  assert.equal(nominatimSearchUrl(NOMINATIM_BASE, addr({ street: "Rua Sem Cidade" })), null);
});

check("geo: reading the answers, only coordinates inside Brazil", () => {
  assert.deepEqual(
    coordsFromBrasilApi({ location: { type: "Point", coordinates: { latitude: "-23.5613", longitude: "-46.6565" } } }),
    { lat: -23.5613, lng: -46.6565 },
  );
  assert.equal(coordsFromBrasilApi({ location: { type: "Point", coordinates: {} } }), null);
  assert.equal(coordsFromBrasilApi({ location: { coordinates: { latitude: "", longitude: "" } } }), null, "empty is not 0,0");
  assert.equal(coordsFromBrasilApi({ cep: "01310100" }), null);
  assert.equal(coordsFromBrasilApi(null), null);
  assert.deepEqual(coordsFromNominatim([{ lat: "-22.9068", lon: "-43.1729" }]), { lat: -22.9068, lng: -43.1729 });
  assert.equal(coordsFromNominatim([]), null);
  assert.equal(coordsFromNominatim({ error: "x" }), null);
  assert.equal(coordsFromNominatim([{ lat: "48.85", lon: "2.35" }]), null, "Paris is not a Brazilian obra");
  assert.equal(inBrazil({ lat: -3.85, lng: -32.42 }), true, "Fernando de Noronha");
  assert.equal(inBrazil({ lat: 0, lng: 0 }), false);
});

check("geo: the OpenStreetMap embed and link carry the point", () => {
  const p = { lat: -23.5613, lng: -46.6565 };
  const embed = new URL(osmEmbedUrl(p));
  assert.equal(embed.origin + embed.pathname, "https://www.openstreetmap.org/export/embed.html");
  assert.equal(embed.searchParams.get("marker"), "-23.561300,-46.656500");
  assert.equal(embed.searchParams.get("bbox"), "-46.660500,-23.565300,-46.652500,-23.557300");
  assert.equal(osmLinkUrl(p), "https://www.openstreetmap.org/?mlat=-23.561300&mlon=-46.656500#map=17/-23.561300/-46.656500");
});
```

- [ ] **Step 2: rodar e ver falhar** — `npm run check:obras` → FAIL (módulo `geo` não existe).

- [ ] **Step 3: `src/lib/obras/geo.ts`**

```ts
/**
 * The pure part of the obra map (spec §7): which address is looked up and when, the BrasilAPI and Nominatim URLs,
 * reading their answers (only points inside Brazil) and the OpenStreetMap links. No server-only: check:obras imports it.
 */
export type GeoAddress = {
  zip: string | null;
  street: string | null;
  number: string | null;
  city: string | null;
  uf: string | null;
};
export type LatLng = { lat: number; lng: number };

/** Identifies the app to both services (the Nominatim's policy asks for it), without any user data. */
export const GEO_USER_AGENT = "MetodoAI/1.0 (+https://metodotia.com)";
export const BRASILAPI_BASE = "https://brasilapi.com.br";
export const NOMINATIM_BASE = "https://nominatim.openstreetmap.org";

const UF_NAMES: Record<string, string> = {
  AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal",
  ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso", MS: "Mato Grosso do Sul",
  MG: "Minas Gerais", PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí",
  RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima",
  SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins",
};
const FIELDS = ["zip", "street", "number", "city", "uf"] as const;
const clean = (s: string | null) => (s ?? "").trim();

/** The CEP's 8 digits, or null. */
export function cepDigits(a: GeoAddress): string | null {
  const d = clean(a.zip).replace(/\D/g, "");
  return d.length === 8 ? d : null;
}

/** Something to look up: a full CEP, or a street and a city. */
export function isGeocodable(a: GeoAddress): boolean {
  return cepDigits(a) !== null || (clean(a.street) !== "" && clean(a.city) !== "");
}

/** Same point on the map: the fields the lookup uses, ignoring case and spaces (neighborhood and complement don't move it). */
export function sameGeoAddress(a: GeoAddress, b: GeoAddress): boolean {
  return FIELDS.every((k) => clean(a[k]).toLowerCase() === clean(b[k]).toLowerCase());
}

/** Whether saving `after` looks up coordinates: a geocodable address that moved, or that still has none. */
export function needsGeocode(
  before: (GeoAddress & { latitude: number | null; longitude: number | null }) | null,
  after: GeoAddress,
): boolean {
  if (!isGeocodable(after)) return false;
  if (!before) return true;
  return !sameGeoAddress(before, after) || before.latitude == null || before.longitude == null;
}

export function brasilApiCepUrl(base: string, cep: string): string {
  return `${base.replace(/\/+$/, "")}/api/cep/v2/${encodeURIComponent(cep)}`;
}

/** Structured search, Brazil only, one result: street + city when there are, the CEP alone otherwise. */
export function nominatimSearchUrl(base: string, a: GeoAddress): string | null {
  const u = new URL("/search", base);
  const p = u.searchParams;
  p.set("format", "jsonv2");
  p.set("limit", "1");
  p.set("countrycodes", "br");
  const street = clean(a.street);
  const city = clean(a.city);
  if (street && city) {
    p.set("street", [clean(a.number), street].filter(Boolean).join(" "));
    p.set("city", city);
    const state = UF_NAMES[clean(a.uf).toUpperCase()];
    if (state) p.set("state", state);
  } else {
    const cep = cepDigits(a);
    if (!cep) return null;
    p.set("postalcode", `${cep.slice(0, 5)}-${cep.slice(5)}`);
  }
  p.set("country", "Brasil");
  return u.toString();
}

/** Brazil's bounding box, the oceanic islands included: anything outside is a wrong answer, not an obra. */
export function inBrazil(p: LatLng): boolean {
  return p.lat >= -34 && p.lat <= 5.5 && p.lng >= -74.5 && p.lng <= -28.5;
}

const toNumber = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
function point(lat: unknown, lng: unknown): LatLng | null {
  const la = toNumber(lat);
  const ln = toNumber(lng);
  if (la == null || ln == null) return null;
  const p = { lat: la, lng: ln };
  return inBrazil(p) ? p : null;
}

/** BrasilAPI CEP v2: `location.coordinates.{latitude, longitude}`, as strings, often missing or empty. */
export function coordsFromBrasilApi(json: unknown): LatLng | null {
  const c = (json as { location?: { coordinates?: { latitude?: unknown; longitude?: unknown } } } | null)?.location
    ?.coordinates;
  return c ? point(c.latitude, c.longitude) : null;
}

/** Nominatim jsonv2: an array; the first item's `lat`/`lon`, as strings. */
export function coordsFromNominatim(json: unknown): LatLng | null {
  if (!Array.isArray(json) || json.length === 0) return null;
  const first = json[0] as { lat?: unknown; lon?: unknown } | null;
  return point(first?.lat, first?.lon);
}

const fixed = (n: number) => n.toFixed(6);

/** The OpenStreetMap embed around the point, with its marker (loaded only on click). */
export function osmEmbedUrl(p: LatLng, delta = 0.004): string {
  const bbox = [p.lng - delta, p.lat - delta, p.lng + delta, p.lat + delta].map(fixed).join(",");
  const marker = `${fixed(p.lat)},${fixed(p.lng)}`;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${encodeURIComponent(marker)}`;
}

/** "Open in the map": the point on openstreetmap.org. */
export function osmLinkUrl(p: LatLng): string {
  const lat = fixed(p.lat);
  const lng = fixed(p.lng);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}
```

- [ ] **Step 4: rodar e ver passar** — `npm run check:obras` → as 4 novas passam.

- [ ] **Step 5: o teste com servidores falsos**, `scripts/check-obras-geo.ts`:

```ts
/**
 * Self-check of the obra geocoding (src/lib/obras/geocode.ts) against a fake BrasilAPI and a fake Nominatim on
 * 127.0.0.1: no real network, no database, no `.env` (dummy values only let env.ts load). The limiter is injected
 * here; its fail-closed behavior against a fake Upstash is in check:ratelimit. Run: npm run check:obras-geo
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

type Reply = { status: number; body: unknown; delayMs?: number };
const hits: { path: string; ua: string }[] = [];
let brasil: Reply = { status: 200, body: {} };
let nominatim: Reply = { status: 200, body: [] };

const server = http.createServer((req, res) => {
  const path = req.url ?? "";
  hits.push({ path, ua: String(req.headers["user-agent"] ?? "") });
  const r: Reply = path.startsWith("/api/cep/v2/") ? brasil : path.startsWith("/search") ? nominatim : { status: 404, body: {} };
  const send = () => {
    if (res.destroyed) return;
    res.writeHead(r.status, { "content-type": "application/json" });
    res.end(JSON.stringify(r.body));
  };
  if (r.delayMs) setTimeout(send, r.delayMs);
  else send();
});

let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  hits.length = 0;
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.DATABASE_URL ??= "postgresql://check:check@127.0.0.1:1/check";
  process.env.SESSION_SECRET ??= "check-obras-geo-session-secret-000000000";
  process.env.INTEGRATION_ENC_KEY ??= "0".repeat(64);
  process.env.CRON_SECRET ??= "check-obras-geo-cron-secret-0000000000000";
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;

  const { geocodeAddress } = await import("../src/lib/obras/geocode");
  const { GEO_USER_AGENT } = await import("../src/lib/obras/geo");
  type Limiter = { limit: (id: string) => Promise<{ success: boolean }> };
  const allow: Limiter = { limit: async () => ({ success: true }) };
  const deny: Limiter = { limit: async () => ({ success: false }) };
  const deps = (limiter: Limiter | null = allow, timeoutMs = 2000) => ({
    brasilApiBase: base,
    nominatimBase: base,
    limiter,
    timeoutMs,
  });
  const withCep = { zip: "01310-100", street: "Av. Paulista", number: "1000", city: "São Paulo", uf: "SP" };
  const noCep = { ...withCep, zip: null };
  const at = (lat: string, lon: string) => [{ lat, lon }];
  const brasilAt = (latitude: string, longitude: string): Reply => ({
    status: 200,
    body: { cep: "01310100", location: { type: "Point", coordinates: { latitude, longitude } } },
  });
  const paths = () => hits.map((h) => h.path.split("?")[0]);

  try {
    await check("the CEP's coordinates from the BrasilAPI win, and the Nominatim is not asked", async () => {
      brasil = brasilAt("-23.5613", "-46.6565");
      nominatim = { status: 200, body: at("-1", "-50") };
      assert.deepEqual(await geocodeAddress(withCep, deps()), { lat: -23.5613, lng: -46.6565 });
      assert.deepEqual(paths(), ["/api/cep/v2/01310100"]);
      assert.equal(hits[0].ua, GEO_USER_AGENT);
    });

    await check("BrasilAPI without coordinates, 404 or outside Brazil: the Nominatim answers", async () => {
      nominatim = { status: 200, body: at("-23.5614", "-46.6559") };
      const answers: Reply[] = [
        { status: 200, body: { cep: "01310100", location: { type: "Point", coordinates: {} } } },
        { status: 404, body: { message: "não encontrado" } },
        brasilAt("40.7", "-74.0"),
      ];
      for (const b of answers) {
        brasil = b;
        hits.length = 0;
        assert.deepEqual(await geocodeAddress(withCep, deps()), { lat: -23.5614, lng: -46.6559 });
        assert.deepEqual(paths(), ["/api/cep/v2/01310100", "/search"]);
      }
      const q = new URL(hits[1].path, base).searchParams;
      assert.equal(q.get("street"), "1000 Av. Paulista");
      assert.equal(q.get("state"), "São Paulo");
      assert.equal(hits[1].ua, GEO_USER_AGENT, "identifies the app, no user data");
    });

    await check("without a CEP, only the Nominatim", async () => {
      nominatim = { status: 200, body: at("-23.5614", "-46.6559") };
      assert.deepEqual(await geocodeAddress(noCep, deps()), { lat: -23.5614, lng: -46.6559 });
      assert.deepEqual(paths(), ["/search"]);
    });

    await check("limited, or Redis not configured: no Nominatim at all (fail-closed)", async () => {
      assert.equal(await geocodeAddress(noCep, deps(deny)), null);
      assert.equal(await geocodeAddress(noCep, deps(null)), null);
      // The app's own limiter: no Upstash here, so it is null and nothing goes out.
      assert.equal(await geocodeAddress(noCep, { brasilApiBase: base, nominatimBase: base }), null);
      assert.deepEqual(hits, []);
    });

    await check("Nominatim with nothing, an error or no answer in time: null, without throwing", async () => {
      nominatim = { status: 200, body: [] };
      assert.equal(await geocodeAddress(noCep, deps()), null);
      nominatim = { status: 500, body: { error: "x" } };
      assert.equal(await geocodeAddress(noCep, deps()), null);
      nominatim = { status: 200, body: at("-23.5", "-46.6"), delayMs: 1500 };
      const start = Date.now();
      assert.equal(await geocodeAddress(noCep, deps(allow, 300)), null);
      assert.ok(Date.now() - start < 1200, "gives up at the deadline");
    });

    await check("nothing to look up: no request", async () => {
      const nothing = { zip: null, street: "Rua Sem Cidade", number: null, city: null, uf: null };
      assert.equal(await geocodeAddress(nothing, deps()), null);
      assert.deepEqual(hits, []);
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
  console.log(`\nOK: ${passed} checks passed`);
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
```

  `package.json`, depois de `check:obras`:
  `"check:obras-geo": "tsx --tsconfig scripts/tsconfig.server.json scripts/check-obras-geo.ts",`

- [ ] **Step 6: rodar e ver falhar** — `npm run check:obras-geo` → FAIL (`geocode` não existe).

- [ ] **Step 7: `src/lib/obras/geocode.ts`**

```ts
import "server-only";
import { safeFetch, SafeFetchError } from "@/lib/net/safe-fetch";
import { makeStrictRateLimiter, type RateLimiter } from "@/lib/ratelimit";
import {
  BRASILAPI_BASE,
  NOMINATIM_BASE,
  GEO_USER_AGENT,
  brasilApiCepUrl,
  cepDigits,
  coordsFromBrasilApi,
  coordsFromNominatim,
  nominatimSearchUrl,
  type GeoAddress,
  type LatLng,
} from "@/lib/obras/geo";

/** check:obras-geo points these at fake servers on 127.0.0.1 and injects the limiter; the app uses the defaults. */
export type GeocodeDeps = {
  brasilApiBase?: string;
  nominatimBase?: string;
  limiter?: RateLimiter | null;
  timeoutMs?: number;
};

/** The Nominatim's usage policy: at most 1 request per second for the whole app (spec §7). */
const NOMINATIM_PER_SECOND = 1;

/** Only the error's code goes to the log, never the address. */
const reason = (e: unknown) => (e instanceof SafeFetchError ? e.code : e instanceof Error ? e.name : "error");

async function getJson(url: string, timeoutMs: number): Promise<unknown> {
  const res = await safeFetch(url, {
    headers: { Accept: "application/json", "User-Agent": GEO_USER_AGENT },
    timeoutMs,
    maxBytes: 256 * 1024,
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  return res.json();
}

/**
 * Coordinates of an obra's address (spec §7): the BrasilAPI CEP v2 first, when it brings them; otherwise the
 * Nominatim, only when the app-wide limiter lets it (fail-closed: limited, Redis down or not configured = no lookup).
 * Null on any failure, never throws: the obra stays without a map and the next save tries again.
 */
export async function geocodeAddress(a: GeoAddress, deps: GeocodeDeps = {}): Promise<LatLng | null> {
  const timeoutMs = deps.timeoutMs ?? 5000;
  const cep = cepDigits(a);
  if (cep) {
    try {
      const p = coordsFromBrasilApi(await getJson(brasilApiCepUrl(deps.brasilApiBase ?? BRASILAPI_BASE, cep), timeoutMs));
      if (p) return p;
    } catch (e) {
      console.warn(`[geocode] brasilapi: ${reason(e)}`);
    }
  }
  const url = nominatimSearchUrl(deps.nominatimBase ?? NOMINATIM_BASE, a);
  if (!url) return null;
  const limiter =
    deps.limiter !== undefined ? deps.limiter : makeStrictRateLimiter("geocode", NOMINATIM_PER_SECOND, 1);
  if (!limiter || !(await limiter.limit("all")).success) return null;
  try {
    return coordsFromNominatim(await getJson(url, timeoutMs));
  } catch (e) {
    console.warn(`[geocode] nominatim: ${reason(e)}`);
    return null;
  }
}
```

- [ ] **Step 8: rodar e ver passar** — `npm run check:obras-geo` → `OK: 6 checks passed`; `npm run check:obras` → tudo.

- [ ] **Step 9: commit** — `[Obras] - Busca as coordenadas da obra na BrasilAPI e no Nominatim`

---

### Task 3: o mapa na obra

**Files:**
- Modify: `src/app/actions/obras.ts`, `src/app/[locale]/app/obras/[id]/page.tsx`, `src/messages/pt.json`, `src/messages/en.json`
- Create: `src/components/obras/obra-map.tsx`

**Interfaces:**
- Consumes: `geocodeAddress` (Task 2), `needsGeocode`, `sameGeoAddress`, `osmEmbedUrl`, `osmLinkUrl`, `GeoAddress`.

- [ ] **Step 1: actions** (`src/app/actions/obras.ts`). Imports:

```ts
import { after } from "next/server";
import { geocodeAddress } from "@/lib/obras/geocode";
import { needsGeocode, sameGeoAddress, type GeoAddress } from "@/lib/obras/geo";
```

  Depois de `toData`:

```ts
/** The address fields the map uses, as saved (toData already trimmed them and uppercased the UF). */
function geoOf(d: ReturnType<typeof toData>): GeoAddress {
  return { zip: d.zip, street: d.street, number: d.number, city: d.city, uf: d.uf };
}

/**
 * After the response (saving never waits for a third party, spec §7): look up the coordinates and write them only if
 * the obra still has this same address, so a save made in between wins. Any failure leaves the obra without a map;
 * the next save tries again (needsGeocode).
 */
function geocodeLater(organizationId: string, obraId: string, a: GeoAddress) {
  after(async () => {
    try {
      const p = await geocodeAddress(a);
      if (!p) return;
      await tenantDb(organizationId).obra.updateMany({
        where: { id: obraId, zip: a.zip, street: a.street, number: a.number, city: a.city, uf: a.uf },
        data: { latitude: p.lat, longitude: p.lng },
      });
    } catch (error) {
      console.error("[obras] geocode failed", error instanceof Error ? error.name : "error");
    }
  });
}
```

  `createObra`: `const data = toData(parsed.data);` antes do laço; no `create`, `...data` no lugar de
  `...toData(parsed.data)`; depois do `create` com sucesso, antes do `revalidatePath`:

```ts
        const geo = geoOf(data);
        if (needsGeocode(null, geo)) geocodeLater(org, obra.id, geo);
```

  `updateObra`: o `select` do `current` ganha `zip: true, street: true, number: true, city: true, uf: true,
  latitude: true, longitude: true`. Antes do `updateMany`:

```ts
    const data = toData(parsed.data);
    const geo = geoOf(data);
    // A new address takes the old point off at once; the new one comes after the response.
    const moved = !sameGeoAddress(current, geo);
```

  No `data` do `updateMany`: `...data,` no lugar de `...toData(parsed.data),` e, logo depois,
  `...(moved ? { latitude: null, longitude: null } : {}),`. Depois do `res.count === 0`:

```ts
    if (needsGeocode(current, geo)) geocodeLater(org, id, geo);
```

- [ ] **Step 2: `src/components/obras/obra-map.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { osmEmbedUrl, osmLinkUrl } from "@/lib/obras/geo";

/**
 * The obra on the map (spec §7). The OpenStreetMap iframe loads only on click: it sends OSM the viewer's IP and the
 * point, and the obra may be a private client's home. No referrer, so our URL stays here.
 */
export function ObraMap({ lat, lng }: { lat: number; lng: number }) {
  const t = useTranslations("obras.map");
  const [shown, setShown] = useState(false);
  const p = { lat, lng };
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        {shown ? null : (
          <Button type="button" variant="outline" onClick={() => setShown(true)}>
            <MapPin className="size-4" />
            {t("show")}
          </Button>
        )}
        <a
          href={osmLinkUrl(p)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sm text-brand hover:underline max-md:min-h-11"
        >
          <ExternalLink className="size-4" />
          {t("open")}
        </a>
      </div>
      {shown ? (
        <iframe
          title={t("frameTitle")}
          src={osmEmbedUrl(p)}
          className="h-72 w-full rounded-lg border border-border"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      ) : (
        <p className="text-xs text-muted-foreground">{t("hint")}</p>
      )}
    </div>
  );
}
```

- [ ] **Step 3: a ficha** — import `ObraMap`; no Geral, depois do `</dl>` dos dados e antes das observações:

```tsx
          {obra.latitude != null && obra.longitude != null ? <ObraMap lat={obra.latitude} lng={obra.longitude} /> : null}
```

- [ ] **Step 4: i18n** (pelo script de linhas, pt/en): `obras.map.show` "Ver no mapa" / "Show on map";
  `obras.map.open` "Abrir no mapa" / "Open in map"; `obras.map.frameTitle` "Mapa da obra" / "Site map";
  `obras.map.hint` "O mapa vem do OpenStreetMap e só carrega quando você pede." / "The map comes from OpenStreetMap
  and only loads when you ask."

- [ ] **Step 5: typecheck, lint, `check:obras`** e o caso do mapa no ponta a ponta (Task 5, casos 1 e 2).

- [ ] **Step 6: commit** — `[Obras] - Mostra a obra no mapa e geocodifica ao salvar`

---

### Task 4: o PDF do período

**Files:**
- Create: `src/lib/obras/rdo-period.ts`, `src/app/api/obras/[id]/rdo/document/route.ts`, `src/components/obras/rdo-period-pdf.tsx`
- Modify: `src/lib/obras/rdo-document.ts`, `src/lib/queries/rdos.ts`, `src/app/[locale]/app/obras/[id]/page.tsx`, `scripts/check-obras.ts`, `src/messages/pt.json`, `src/messages/en.json`

**Interfaces:**
- Produces: `RDO_PERIOD_MAX_DAYS = 31`, `RDO_PERIOD_PHOTOS = 4`, `parseRdoPeriod(from, to): { from; to } | null`,
  `defaultRdoPeriod(now?): { from; to }`; `type RdoPeriodDocumentData`, `renderRdoPeriodDocument(d, opts)`;
  `getRdoPeriod(org, obraId, from, to, photosPerRdo): Promise<{ items; drafts }>`.

- [ ] **Step 1: a referência do PDF de um RDO, antes de mexer.** Script no scratchpad
  (`rdo-doc-ref.ts`, roda com `npx --no-install tsx --tsconfig scripts/tsconfig.server.json <script> <saída>`):

```ts
import { writeFileSync } from "node:fs";
import { renderRdoDocument } from "../../../../../Projetos/metodo-ai-new/src/lib/obras/rdo-document";
import { EMPTY_RDO } from "../../../../../Projetos/metodo-ai-new/src/lib/validations/rdo";

const out = process.argv[2];
const obra = { id: "o1", code: "0001/26", name: "Casa <A> & B", artNumber: "ART-1", street: "Rua A", number: "10",
  complement: "fundos", neighborhood: "Centro", city: "Campinas", uf: "SP", companyName: "Cliente", technicalLeadName: "Téc", foremanName: null };
const rdo = { number: 7, status: "APPROVED", approvedAt: new Date("2026-11-03T20:00:00Z"), approvedByName: "Dono",
  history: [{ to: "SUBMITTED", createdAt: new Date("2026-11-03T19:00:00Z"), userName: "Membro" }],
  values: { ...EMPTY_RDO, date: "2026-11-03", weatherMorning: "RAIN" as const, workableMorning: false, workStart: "07:00",
    productiveHours: 6.5, activitiesDone: "linha 1\nlinha <2>", labor: [{ supplierId: "", companyName: "Emp", role: "Pedreiro", quantity: 3 }],
    equipment: [{ assetId: "", name: "Betoneira", quantity: 1, hours: 4 }] } };
const photos = [{ id: "f1", name: "a.jpg", takenAt: "2026-11-03T13:00:00.000Z" }, { id: "f2", name: "b.jpg", takenAt: null }];
writeFileSync(out, [
  renderRdoDocument({ orgName: "Org", obra, rdo, photos }),
  renderRdoDocument({ orgName: "Org", obra, rdo: { ...rdo, status: "DRAFT", approvedAt: null, history: [] }, photos: [] }, { autoPrint: true }),
].join("\n=====\n"));
```

  (O caminho do import é o do scratchpad até o repositório; ajustar se o scratchpad mudar.) Rodar e guardar em
  `rdo-doc-antes.html`.

- [ ] **Step 2: testes puros** em `scripts/check-obras.ts` (imports de `../src/lib/obras/rdo-period` e
  `../src/lib/obras/rdo-document`; o comentário do topo ganha "Of the period PDF: the period (up to 31 days) and the
  documents."):

```ts
check("period: up to 31 days, start not after the end, real days; the default is the Brasília month so far", () => {
  assert.equal(RDO_PERIOD_MAX_DAYS, 31);
  assert.deepEqual(parseRdoPeriod("2026-11-01", "2026-11-30"), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(parseRdoPeriod("2026-11-01", "2026-12-01"), { from: "2026-11-01", to: "2026-12-01" }, "31 days");
  assert.equal(parseRdoPeriod("2026-11-01", "2026-12-02"), null, "32 days");
  assert.deepEqual(parseRdoPeriod("2026-11-05", "2026-11-05"), { from: "2026-11-05", to: "2026-11-05" });
  assert.equal(parseRdoPeriod("2026-11-06", "2026-11-05"), null);
  assert.equal(parseRdoPeriod("2026-02-29", "2026-03-01"), null);
  assert.equal(parseRdoPeriod(null, "2026-11-05"), null);
  assert.equal(parseRdoPeriod("05/11/2026", "2026-11-05"), null);
  assert.deepEqual(defaultRdoPeriod(new Date("2026-12-01T02:00:00Z")), { from: "2026-11-01", to: "2026-11-30" }, "23:00 of 30/11 in Brasília");
  assert.deepEqual(defaultRdoPeriod(new Date("2026-12-03T15:00:00Z")), { from: "2026-12-01", to: "2026-12-03" });
});

const docObra: RdoDocumentData["obra"] = {
  id: "obra1", code: "0001/26", name: "Casa <Teste>", artNumber: null, street: "Rua A", number: "10", complement: null,
  neighborhood: null, city: "Campinas", uf: "SP", companyName: "Cliente & Cia", technicalLeadName: null, foremanName: null,
};
const docRdo = (number: number, date: string, status: string): RdoDocumentData["rdo"] => ({
  number,
  status,
  values: { ...EMPTY_RDO, date, labor: [{ supplierId: "", companyName: "", role: "Pedreiro", quantity: 3 }] },
  approvedAt: null,
  approvedByName: null,
  history: [],
});
const docPhoto = (i: number) => ({ id: `f${i}`, name: `foto${i}.jpg`, takenAt: null });
const sheets = (html: string) => html.split('<div class="sheet">').length - 1;

check("period PDF: a cover, then one page per RDO in the order given, escaped, without photos by default", () => {
  const html = renderRdoPeriodDocument({
    orgName: "Construtora <X>", obra: docObra, from: "2026-11-01", to: "2026-11-30", withPhotos: false, drafts: 2,
    items: [
      { rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [], morePhotos: 0 },
      { rdo: docRdo(4, "2026-11-04", "SUBMITTED"), photos: [], morePhotos: 0 },
    ],
  });
  assert.equal(sheets(html), 3, "cover + 2");
  assert.ok(html.indexOf("Relatório Diário de Obra nº 3") < html.indexOf("Relatório Diário de Obra nº 4"));
  assert.ok(html.includes("01/11/2026 a 30/11/2026"));
  assert.ok(html.includes("2 RDOs: 1 aprovado, 1 aguardando aprovação."));
  assert.ok(html.includes("2 rascunhos do período ficam fora deste PDF."));
  assert.ok(!html.includes("<h2>Fotos</h2>") && !html.includes("<img"), "no photo section without fotos=1");
  assert.ok(html.includes("Construtora &lt;X&gt;") && html.includes("Casa &lt;Teste&gt;") && !html.includes("<Teste>"));
  assert.ok(html.includes(".sheet+.sheet{break-before:page}"));
});

check("period PDF: with photos, the ones given plus how many stayed out; an empty period says so", () => {
  const html = renderRdoPeriodDocument({
    orgName: "X", obra: docObra, from: "2026-11-01", to: "2026-11-30", withPhotos: true, drafts: 0,
    items: [{ rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [1, 2, 3, 4].map(docPhoto), morePhotos: 2 }],
  });
  assert.equal(html.split("<img ").length - 1, 4);
  assert.ok(html.includes("Mais 2 fotos deste RDO no sistema."));
  assert.ok(html.includes(`Até ${RDO_PERIOD_PHOTOS} fotos por RDO.`));
  const empty = renderRdoPeriodDocument({
    orgName: "X", obra: docObra, from: "2026-11-01", to: "2026-11-30", withPhotos: false, drafts: 1, items: [],
  });
  assert.equal(sheets(empty), 1);
  assert.ok(empty.includes("Nenhum RDO enviado no período."));
  assert.ok(empty.includes("1 rascunho do período fica fora deste PDF."));
});

check("the one-RDO document keeps one sheet and its photo section", () => {
  const html = renderRdoDocument({ orgName: "X", obra: docObra, rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [] });
  assert.equal(sheets(html), 1);
  assert.ok(html.includes('<h2>Fotos</h2><p class="empty">Sem fotos.</p>'));
  assert.ok(!html.includes("break-before"));
});
```

- [ ] **Step 3: rodar e ver falhar** — `npm run check:obras` → FAIL.

- [ ] **Step 4: implementar as partes puras e o documento.**

  `src/lib/obras/rdo-period.ts`:

```ts
import { brasiliaDay, isDay } from "@/lib/obras/dates";

/**
 * The period of the RDO PDF (spec §3, "a medição do mês"): Brasília calendar days, up to 31 of them (a whole month).
 * Pure: check:obras imports it.
 */
export const RDO_PERIOD_MAX_DAYS = 31;
/** With "with photos", the first photos of each RDO (22 RDOs × 20 photos would pass 100 MB in the browser). */
export const RDO_PERIOD_PHOTOS = 4;

const DAY_MS = 86_400_000;

/** Both real days, start not after the end, at most RDO_PERIOD_MAX_DAYS days counting both. Null otherwise. */
export function parseRdoPeriod(from: string | null | undefined, to: string | null | undefined): { from: string; to: string } | null {
  if (!from || !to || !isDay(from) || !isDay(to) || from > to) return null;
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  return days <= RDO_PERIOD_MAX_DAYS ? { from, to } : null;
}

/** The form's default: from day 1 of the Brasília month to today. */
export function defaultRdoPeriod(now: Date = new Date()): { from: string; to: string } {
  const today = brasiliaDay(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}
```

  `src/lib/obras/rdo-document.ts` — o tipo `RdoDocumentData`, `WEATHER`, `STATUS`, `PERIODS`, `TEXTS`, `esc`,
  `multiline`, `when`, `yesNo`, `num` e `table` ficam como estão. Muda o resto:

```ts
import { RDO_PERIOD_PHOTOS } from "@/lib/obras/rdo-period";

/** The period PDF (spec §3): a cover, then the obra's sent and approved RDOs of the period, one per page. */
export type RdoPeriodDocumentData = {
  orgName: string;
  obra: RdoDocumentData["obra"];
  from: string;
  to: string;
  withPhotos: boolean;
  /** Drafts of the period, only counted on the cover. */
  drafts: number;
  items: { rdo: RdoDocumentData["rdo"]; photos: RdoPhoto[]; morePhotos: number }[];
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const STYLE = `*{box-sizing:border-box}body{margin:0;font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1a1a1a;background:#f4f4f5}
.sheet{max-width:820px;margin:24px auto;background:#fff;padding:28px 32px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
header{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #1a1a1a;padding-bottom:12px;margin-bottom:16px}
header h1{font-size:20px;margin:0}.sub{font-size:12px;color:#555}
.status{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;background:#eee;white-space:nowrap;align-self:flex-start}
dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:0 0 12px}dt{color:#555}dd{margin:0}
h2{font-size:14px;margin:18px 0 6px;border-bottom:1px solid #ddd;padding-bottom:3px}h3{font-size:12px;margin:10px 0 2px;color:#333}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f4f4f5;font-weight:600}
.total{text-align:right;font-weight:600;margin:4px 0 0}.empty{color:#777;margin:2px 0}.line{margin:6px 0}
.photos{display:grid;grid-template-columns:1fr 1fr;gap:10px}figure{margin:0;break-inside:avoid}figure img{width:100%;height:auto;display:block;border:1px solid #ddd}
figcaption{font-size:11px;color:#555;margin-top:2px}footer{margin-top:24px;font-size:12px;color:#333}
@media print{@page{size:A4;margin:12mm}body{background:#fff}.sheet{max-width:none;margin:0;padding:0;box-shadow:none}}`;
/** Only the period PDF: each RDO starts a new page. */
const PERIOD_STYLE = `\n@media print{.sheet+.sheet{break-before:page}}`;

/** The HTML around the sheets (the same head and style for both documents). */
function page(title: string, body: string, autoPrint: boolean | undefined, extraStyle = ""): string {
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
${STYLE}${extraStyle}
</style></head><body>${body}${autoPrint ? AUTO_PRINT_SCRIPT : ""}</body></html>`;
}

function obraInfo(o: RdoDocumentData["obra"]): [string, string | null][] {
  const address = [
    [o.street, o.number].filter(Boolean).join(", "),
    o.complement,
    o.neighborhood,
    [o.city, o.uf].filter(Boolean).join("/"),
  ]
    .filter((s) => s && s.trim())
    .join(" · ");
  return (
    [
      ["Obra", `${o.code} · ${o.name}`],
      ["Cliente", o.companyName],
      ["Endereço", address],
      ["ART", o.artNumber],
      ["Responsável técnico", o.technicalLeadName],
      ["Encarregado", o.foremanName],
    ] as [string, string | null][]
  ).filter(([, x]) => x && x.trim());
}

function photosHtml(obraId: string, photos: RdoPhoto[]): string {
  return photos.length
    ? `<div class="photos">${photos
        .map(
          (p) =>
            `<figure><img src="/api/obras/${esc(encodeURIComponent(obraId))}/files/${esc(encodeURIComponent(p.id))}"` +
            ` alt="${esc(p.name)}"><figcaption>${esc(p.takenAt ? `Do aparelho: ${when(p.takenAt)}` : p.name)}</figcaption></figure>`,
        )
        .join("")}</div>`
    : `<p class="empty">Sem fotos.</p>`;
}

/** One RDO as a sheet. `photos` is the Fotos section's content; null leaves the section out. */
function rdoSheet(d: Omit<RdoDocumentData, "photos">, photos: string | null): string {
  const { obra: o, rdo } = d;
  const v = rdo.values;
  const info = obraInfo(o);
  const sent = [...rdo.history].reverse().find((h) => h.to === "SUBMITTED");
  const laborTotal = v.labor.reduce((s, l) => s + l.quantity, 0);
  const none = `<p class="empty">Sem registro.</p>`;

  const weather = table(
    ["Período", "Clima", "Praticável"],
    PERIODS.map(([label, w, k]) => [esc(label), esc(v[w] ? WEATHER[v[w]!] : "—"), esc(yesNo(v[k]))]),
  );
  const hours =
    `<p class="line"><b>Início:</b> ${esc(v.workStart || "—")} · <b>Fim:</b> ${esc(v.workEnd || "—")}` +
    ` · <b>Horas produtivas:</b> ${esc(num(v.productiveHours))}</p>`;
  const labor = v.labor.length
    ? table(
        ["Empresa", "Função", "Qtd."],
        v.labor.map((l) => [esc(l.companyName || "—"), esc(l.role), esc(l.quantity)]),
      ) + `<p class="total">Total: ${laborTotal}</p>`
    : none;
  const equipment = v.equipment.length
    ? table(
        ["Equipamento", "Qtd.", "Horas"],
        v.equipment.map((e) => [esc(e.name), esc(e.quantity), esc(num(e.hours))]),
      )
    : none;
  const texts = TEXTS.filter(([k]) => v[k].trim())
    .map(([k, label]) => `<h3>${esc(label)}</h3><p>${multiline(v[k])}</p>`)
    .join("");
  const signatures = [
    sent ? `Enviado por ${esc(sent.userName ?? "—")} em ${esc(when(sent.createdAt))}` : null,
    rdo.approvedAt ? `Aprovado por ${esc(rdo.approvedByName ?? "—")} em ${esc(when(rdo.approvedAt))}` : null,
  ]
    .filter(Boolean)
    .join("<br>");

  return `<div class="sheet">
<header><div><div class="sub">${esc(d.orgName)}</div><h1>Relatório Diário de Obra nº ${esc(rdo.number)}</h1><div class="sub">${esc(formatDay(v.date))}</div></div><span class="status">${esc(STATUS[rdo.status] ?? rdo.status)}</span></header>
<dl>${info.map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join("")}</dl>
<h2>Clima e horário</h2>${weather}${hours}
<h2>Mão de obra</h2>${labor}
<h2>Equipamentos</h2>${equipment}
${texts ? `<h2>Atividades e registros</h2>${texts}` : ""}
${photos === null ? "" : `<h2>Fotos</h2>${photos}\n`}${signatures ? `<footer>${signatures}</footer>` : ""}
</div>`;
}

export function renderRdoDocument(d: RdoDocumentData, opts: { autoPrint?: boolean } = {}): string {
  const title = `RDO nº ${esc(d.rdo.number)} · ${esc(d.obra.code)} · ${esc(formatDay(d.rdo.values.date))}`;
  return page(title, rdoSheet(d, photosHtml(d.obra.id, d.photos)), opts.autoPrint);
}

const morePhotos = (n: number) =>
  n === 0 ? "" : `<p class="empty">${n === 1 ? "Mais 1 foto deste RDO no sistema." : `Mais ${n} fotos deste RDO no sistema.`}</p>`;

export function renderRdoPeriodDocument(d: RdoPeriodDocumentData, opts: { autoPrint?: boolean } = {}): string {
  const o = d.obra;
  const range = `${formatDay(d.from)} a ${formatDay(d.to)}`;
  const approved = d.items.filter((i) => i.rdo.status === "APPROVED").length;
  const notes = [
    `${plural(d.items.length, "RDO", "RDOs")}: ${plural(approved, "aprovado", "aprovados")}, ${d.items.length - approved} aguardando aprovação.`,
    d.drafts === 0
      ? null
      : d.drafts === 1
        ? "1 rascunho do período fica fora deste PDF."
        : `${d.drafts} rascunhos do período ficam fora deste PDF.`,
    d.withPhotos ? `Até ${RDO_PERIOD_PHOTOS} fotos por RDO.` : "Sem fotos.",
  ]
    .filter((s): s is string => s !== null)
    .map((s) => `<p class="line">${esc(s)}</p>`)
    .join("");
  const index = d.items.length
    ? table(
        ["RDO", "Data", "Situação", "Mão de obra"],
        d.items.map(({ rdo }) => [
          esc(`nº ${rdo.number}`),
          esc(formatDay(rdo.values.date)),
          esc(STATUS[rdo.status] ?? rdo.status),
          esc(rdo.values.labor.reduce((s, l) => s + l.quantity, 0)),
        ]),
      )
    : `<p class="empty">Nenhum RDO enviado no período.</p>`;
  const cover = `<div class="sheet">
<header><div><div class="sub">${esc(d.orgName)}</div><h1>Relatórios Diários de Obra</h1><div class="sub">${esc(range)}</div></div></header>
<dl>${obraInfo(o).map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join("")}</dl>
${notes}
<h2>RDOs do período</h2>${index}
</div>`;
  const pages = d.items.map((i) =>
    rdoSheet(
      { orgName: d.orgName, obra: o, rdo: i.rdo },
      d.withPhotos ? photosHtml(o.id, i.photos) + morePhotos(i.morePhotos) : null,
    ),
  );
  return page(`RDOs · ${esc(o.code)} · ${esc(range)}`, [cover, ...pages].join("\n"), opts.autoPrint, PERIOD_STYLE);
}
```

  O comentário do topo ganha: "The period PDF (/api/obras/[id]/rdo/document) uses the same sheet, one per page."

- [ ] **Step 5: rodar** — `npm run check:obras` passa; rodar o script do passo 1 de novo para `rdo-doc-depois.html` e
  `cmp rdo-doc-antes.html rdo-doc-depois.html` → **sem diferença**.

- [ ] **Step 6: a consulta** em `src/lib/queries/rdos.ts`. Imports novos: `import type { Prisma } from "@prisma/client";`,
  `RDO_PHOTOS_MAX` de `@/lib/obras/photo-rules` e `RDO_PERIOD_MAX_DAYS` de `@/lib/obras/rdo-period`; `dayToDate` junto
  com o `dateToDay`. O mapeamento do `getRdoView` sai para uma função (o `getRdoView` passa a fazer
  `const values = rdoValues(rdo);`):

```ts
type RdoWithLines = Prisma.RdoGetPayload<{ include: { labor: true; equipment: true } }>;

/** The form values of an RDO row with its labor and equipment (the editor and the PDFs read the same shape). */
function rdoValues(rdo: RdoWithLines): RdoFormValues {
  return {
    // (exatamente o objeto que hoje está em `const values: RdoFormValues = { … }` no getRdoView)
  };
}
```

  E a consulta do período:

```ts
/**
 * The period PDF (spec §3): the obra's SUBMITTED and APPROVED RDOs between two Brasília days, oldest first, with the
 * "sent by" line, and the first `photosPerRdo` photos of each (0 = none) plus how many stayed out. Drafts only counted.
 */
export async function getRdoPeriod(organizationId: string, obraId: string, from: string, to: string, photosPerRdo: number) {
  const db = tenantDb(organizationId);
  const date = { gte: dayToDate(from), lte: dayToDate(to) };
  const [rows, drafts] = await Promise.all([
    db.rdo.findMany({
      where: { obraId, date, status: { in: ["SUBMITTED", "APPROVED"] } },
      orderBy: { date: "asc" },
      take: RDO_PERIOD_MAX_DAYS,
      include: { labor: { orderBy: { id: "asc" } }, equipment: { orderBy: { id: "asc" } } },
    }),
    db.rdo.count({ where: { obraId, date, status: "DRAFT" } }),
  ]);
  const ids = rows.map((r) => r.id);
  const [sent, photos] = await Promise.all([
    ids.length
      ? db.statusTransition.findMany({
          where: { entity: "Rdo", entityId: { in: ids }, to: "SUBMITTED" },
          orderBy: { createdAt: "asc" },
          select: { entityId: true, to: true, userId: true, createdAt: true },
        })
      : [],
    ids.length && photosPerRdo > 0
      ? db.obraFile.findMany({
          where: { obraId, rdoId: { in: ids }, kind: "PHOTO", deletedAt: null },
          orderBy: { createdAt: "asc" },
          take: ids.length * RDO_PHOTOS_MAX,
          select: { id: true, name: true, takenAt: true, rdoId: true },
        })
      : [],
  ]);
  const names = await memberNames(organizationId, [...rows.map((r) => r.approvedById), ...sent.map((s) => s.userId)]);
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const items = rows.map((r) => {
    const mine = photos.filter((p) => p.rdoId === r.id);
    return {
      rdo: {
        number: r.number,
        status: r.status,
        values: rdoValues(r),
        approvedAt: r.approvedAt,
        approvedByName: name(r.approvedById),
        history: sent
          .filter((s) => s.entityId === r.id)
          .map((s) => ({ to: s.to, createdAt: s.createdAt, userName: name(s.userId) })),
      },
      photos: mine.slice(0, photosPerRdo).map((p) => ({ id: p.id, name: p.name, takenAt: p.takenAt?.toISOString() ?? null })),
      morePhotos: Math.max(0, mine.length - photosPerRdo),
    };
  });
  return { items, drafts };
}
```

- [ ] **Step 7: a rota** `src/app/api/obras/[id]/rdo/document/route.ts`:

```ts
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { getObra } from "@/lib/queries/obras";
import { getRdoPeriod } from "@/lib/queries/rdos";
import { parseRdoPeriod, RDO_PERIOD_MAX_DAYS, RDO_PERIOD_PHOTOS } from "@/lib/obras/rdo-period";
import { renderRdoPeriodDocument } from "@/lib/obras/rdo-document";
import { documentHtmlHeaders } from "@/lib/print-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The RDOs of a period as one print page (spec §3, "a medição do mês"): `?from=&to=` (Brasília days, up to 31),
 * `fotos=1` for the first photos of each RDO, `format=pdf` to open the print dialog. Same gate as the one-RDO PDF,
 * checked before any read; another company's obra is 404. Only the URL's obra, only sent and approved RDOs.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return new Response("Forbidden", { status: 403 });

  const sp = new URL(req.url).searchParams;
  const period = parseRdoPeriod(sp.get("from"), sp.get("to"));
  if (!period) {
    return new Response(`Período inválido: até ${RDO_PERIOD_MAX_DAYS} dias, com o início antes do fim.`, {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const { id } = await params;
  const obra = await getObra(ctx.organizationId, id);
  if (!obra) return new Response("Not found", { status: 404 });

  const withPhotos = sp.get("fotos") === "1";
  const { items, drafts } = await getRdoPeriod(
    ctx.organizationId,
    id,
    period.from,
    period.to,
    withPhotos ? RDO_PERIOD_PHOTOS : 0,
  );
  const html = renderRdoPeriodDocument(
    { orgName: ctx.organization.name, obra, from: period.from, to: period.to, withPhotos, drafts, items },
    { autoPrint: sp.get("format") === "pdf" },
  );
  return new Response(html, { headers: documentHtmlHeaders() });
}
```

- [ ] **Step 8: o formulário** `src/components/obras/rdo-period-pdf.tsx`:

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { parseRdoPeriod, RDO_PERIOD_MAX_DAYS, RDO_PERIOD_PHOTOS } from "@/lib/obras/rdo-period";

/**
 * The period PDF (spec §3): a plain GET form to the document route, opened in another tab. The browser checks the
 * period first so a wrong one never opens a bare 400; the route checks it again.
 */
export function RdoPeriodPdf({ obraId, from, to, today }: { obraId: string; from: string; to: string; today: string }) {
  const t = useTranslations("obras.rdoPeriod");
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const [photos, setPhotos] = useState(false);
  const [invalid, setInvalid] = useState(false);

  return (
    <form
      action={`/api/obras/${obraId}/rdo/document`}
      method="get"
      target="_blank"
      onSubmit={(e) => {
        const ok = parseRdoPeriod(start, end) !== null;
        setInvalid(!ok);
        if (!ok) e.preventDefault();
      }}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <h2 className="text-sm font-semibold">{t("title")}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="rdo-period-from" className="mb-1 block text-xs text-muted-foreground">
            {t("from")}
          </label>
          <Input id="rdo-period-from" name="from" type="date" max={today} value={start} onChange={(e) => setStart(e.target.value)} required />
        </div>
        <div>
          <label htmlFor="rdo-period-to" className="mb-1 block text-xs text-muted-foreground">
            {t("to")}
          </label>
          <Input id="rdo-period-to" name="to" type="date" max={today} value={end} onChange={(e) => setEnd(e.target.value)} required />
        </div>
        <label className="flex items-center gap-2 text-sm max-md:min-h-11">
          <input type="checkbox" name="fotos" value="1" checked={photos} onChange={(e) => setPhotos(e.target.checked)} className="size-4" />
          {t("photos", { max: RDO_PERIOD_PHOTOS })}
        </label>
        <input type="hidden" name="format" value="pdf" />
        <Button type="submit" variant="outline">
          <FileDown className="size-4" />
          {t("submit")}
        </Button>
      </div>
      {invalid ? (
        <p role="alert" className="text-sm text-red-500">
          {t("invalid", { max: RDO_PERIOD_MAX_DAYS })}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{t("hint")}</p>
      )}
    </form>
  );
}
```

- [ ] **Step 9: a ficha** — import `RdoPeriodPdf` e `defaultRdoPeriod`; na aba RDO, entre o `RdoNew` e o `RdoList`:

```tsx
          {rdos.length > 0 ? <RdoPeriodPdf obraId={obra.id} {...defaultRdoPeriod()} today={brasiliaDay()} /> : null}
```

- [ ] **Step 10: i18n** (pt/en): `obras.rdoPeriod.title` "PDF do período" / "Period PDF"; `.from` "De" / "From";
  `.to` "Até" / "To"; `.photos` "Com fotos (até {max} por RDO)" / "With photos (up to {max} per report)";
  `.submit` "Gerar PDF" / "Create PDF"; `.hint` "Os RDOs enviados e aprovados do período, um por página; os
  rascunhos ficam de fora." / "The period's submitted and approved reports, one per page; drafts are left out.";
  `.invalid` "Escolha um período de até {max} dias, com o início antes do fim." / "Pick a period of up to {max} days,
  starting before it ends."

- [ ] **Step 11: typecheck, lint, `check:obras`** e os casos 4 a 7 do ponta a ponta.

- [ ] **Step 12: commit** — `[Obras] - Gera o PDF dos RDOs de um período`

---

### Task 5: ponta a ponta, mutações, documentação, PR

- [ ] **Step 1: ponta a ponta** no scratchpad (`obras-3c-e2e.ts`, contra o servidor local, dados só no Postgres local
  conferido em `localhost:5433`, apagados no fim; **nenhuma obra do teste tem CEP**, e sem Upstash o Nominatim não
  roda: nada sai para a rede). Empresa A com dono (OWNER) e membro sem a tela Obras; empresa B com dono.
  1. **Mapa:** obra com coordenadas (gravadas direto no banco) → o Geral tem `>Ver no mapa<` e o link
     `https://www.openstreetmap.org/?mlat=` com o ponto, e **não** tem `export/embed` (o iframe só no clique). Obra sem
     coordenadas → sem `>Ver no mapa<`.
  2. **Salvar:** `updateObra` (pela action, como no 3b) mudando a rua → `latitude`/`longitude` ficam null; mudando só
     as observações, o bairro ou o complemento → as coordenadas ficam. Depois de 2 s, a obra de rua nova continua sem
     coordenadas (sem CEP e sem Upstash, o `after()` não acha nada).
  3. **Criar:** `createObra` com rua e cidade → 200, a obra nasce sem coordenadas e continua assim (mesmo motivo).
  4. **PDF do período:** na obra X, RDOs em 03/11 (APPROVED, 6 fotos), 04/11 (SUBMITTED), 05/11 (DRAFT), 20/10
     (APPROVED, fora do período); na obra Y da mesma empresa, um RDO APPROVED em 04/11. `from=2026-11-01&to=2026-11-30`
     → 200, cabeçalho `Content-Security-Policy` presente, os RDOs de 03/11 e 04/11 nessa ordem, nem o rascunho, nem o de
     20/10, nem o da obra Y; "1 rascunho do período fica fora deste PDF"; nenhum `<img`. Com `fotos=1` → 4 `<img` e
     "Mais 2 fotos deste RDO no sistema."
  5. **Período inválido:** 01/11 a 01/12 → 200 (31 dias); 01/11 a 02/12 → 400; `from` depois de `to` → 400; data
     inexistente → 400; sem `from` → 400.
  6. **Portão:** sem sessão → 401; membro sem a tela Obras → 403; dono da empresa B pedindo a obra X → 404.
  7. **Aba RDO:** a obra X mostra `>PDF do período<`; uma obra sem RDO não mostra.

- [ ] **Step 2: mutações** (cada uma quebra uma regra; o teste tem de falhar e o arquivo volta):
  1. `getRdoPeriod` com `DRAFT` no `status.in` → caso 4.
  2. `getRdoPeriod` sem `obraId` no `where` → caso 4 (aparece o RDO da obra Y).
  3. sem o `slice(0, photosPerRdo)` → caso 4 (6 `<img`).
  4. `parseRdoPeriod` sem o limite de dias → `check:obras` e caso 5.
  5. a rota sem o `canUseScreen` → caso 6.
  6. `ObraMap` começando com `shown = true` → caso 1.
  7. `updateObra` sem limpar as coordenadas quando o endereço muda → caso 2.
  8. `makeStrictRateLimiter` devolvendo `success: true` no `catch` → `check:ratelimit`.
  9. `geocodeAddress` sem o `return p` da BrasilAPI → `check:obras-geo`.
  10. `point()` sem o `inBrazil` → `check:obras` e `check:obras-geo`.
  11. `geocodeAddress` sem conferir o limitador → `check:obras-geo`.

- [ ] **Step 3: documentação** (no mesmo commit):
  - **Guia 05**, depois do parágrafo do PDF de um RDO: a rota `GET /api/obras/[id]/rdo/document` (tela `obras` antes
    de qualquer leitura; período pelo `parseRdoPeriod`, inválido = 400; a obra pelo `tenantDb`, outra empresa = 404;
    só os RDOs enviados e aprovados da obra da URL; fotos só com `fotos=1`, até 4 por RDO, pela rota de arquivo
    privado). E as chamadas de saída da obra: a geocodificação roda no `after()` das actions de obra, sempre pelo
    `safeFetch`, e o Nominatim só com o `makeStrictRateLimiter` (fecha na falha). As páginas não têm CSP global; se um
    dia tiverem, o mapa da obra precisa de `frame-src https://www.openstreetmap.org`.
  - **Guia 06:** o `check:obras` também cobre a geocodificação pura e o período/documentos do PDF; o
    `check:ratelimit`, o limitador que fecha; o novo `check:obras-geo` (o que prova e que não usa rede nem banco).
  - **README §7**, no parágrafo de Obras: **Mapa** (BrasilAPI pelo CEP ou Nominatim, 1 por segundo para o app inteiro
    pelo limitador que fecha; sem Upstash, só a BrasilAPI; depois da resposta; o mapa só carrega no clique) e **PDF do
    período** (`/api/obras/[id]/rdo/document?from=&to=`, até 31 dias, só enviados e aprovados, fotos com `fotos=1`,
    até 4 por RDO). Onde o README lista os `check:*`, o `check:obras-geo`.
  - **Guia 03:** sem mudança. A consulta nova (`getRdoPeriod`) segue as regras de sempre (`tenantDb`, `obraId` da URL) e
    não cria regra nova.
  - **CLAUDE.md:** 4033 chaves.

- [ ] **Step 4: as cinco checagens** + `check:page-guards`, `check:obras`, `check:obras-geo`, `check:ratelimit`.

- [ ] **Step 5: commit, push, PR em rascunho** (texto neutro, sem id, sem migration a aplicar) e o auditor.

- [ ] **Step 6 (só com a autorização do Eduardo):** a ficha a 360 px no Chrome de automação: o botão e o link do mapa,
  o iframe depois do clique e o formulário do período cabendo na largura.

## Ajustes do auditor (aprovação de ffa291f)

O plano foi aprovado com quatro ajustes, que entram direto no código (sem novo commit do plano):

1. **`getRdoPeriod`:** os includes aninhados levam o filtro explícito, `labor: { where: { organizationId }, orderBy }`
   e o mesmo no `equipment` (regra do guia 03: a extensão do `tenantDb` não cobre include aninhado).
2. **O ponta a ponta prova que nada sai para a rede:** antes de rodar, aborta se o `.env` ou o ambiente do servidor
   local tiver a chave `UPSTASH_REDIS_REST_URL` (só o nome da chave, nunca o valor). Em 27/11 essas variáveis chegaram
   a estar no `.env` local apontando para o Redis de produção: o teste mandaria endereços ao Nominatim e gastaria a
   janela do limitador de produção.
3. **README §7, no Mapa:** o que sai e para onde. O CEP vai para a BrasilAPI; rua, número, cidade e UF vão para o
   Nominatim (OpenStreetMap Foundation, fora do Brasil); nunca o nome do cliente, da obra ou da empresa. A coordenada
   fica gravada na obra, que é o cache que a política do Nominatim pede.
4. **CI:** `check:obras`, `check:obras-geo` e `check:ratelimit` entram no `ci.yml` neste PR, num commit à parte com o
   guia 06, desde que rodem sem rede externa e sem segredo.

Informação: a Upstash está configurada em produção desde 27/11 (o limite do login foi provado lá), então em produção o
Nominatim roda.
