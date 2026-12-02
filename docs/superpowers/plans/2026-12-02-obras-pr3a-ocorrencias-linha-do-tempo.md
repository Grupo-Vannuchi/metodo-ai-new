# Módulo Obras — PR 3a (ocorrências e linha do tempo) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** as ocorrências da obra (clima, não conformidade, acidente, outra), com fotos e impacto em prazo e custo, e a
linha do tempo da obra, derivada do que já existe.

**Architecture:** spec em [docs/superpowers/specs/2026-12-01-obras-etapa-1-design.md](../specs/2026-12-01-obras-etapa-1-design.md)
(§2 `ObraOccurrence`, §4, §6 e §11, item 3). **O PR 3 da spec vira 3a + 3b + 3c**, para a revisão caber:
- 3a (este plano): `ObraOccurrence` + fotos (`ObraFile` com `occurrenceId`), abas **Ocorrências** e **Linha do
  tempo**, "ocorrências abertas" no Geral;
- 3b (plano próprio): `obraId` em `Task`/`FinanceEntry`/`PurchaseOrder`, aba **Tarefas**, campo "Obra" nos formulários,
  números de Financeiro/Suprimentos/Tarefas no Geral, "Criar obra" na oportunidade ganha;
- 3c (plano próprio): mapa (geocodificação com o limitador da Upstash) e PDF por período.

As fotos das ocorrências reaproveitam o 2b: as regras (`photo-rules.ts`), a redução no aparelho e a grade, que vira um
componente genérico; a leitura do upload sai da rota do RDO para um ajudante comum. A linha do tempo é uma consulta,
sem tabela: junta criação da obra, RDOs (abertura e cada `StatusTransition`), ocorrências (registro e resolução) e
documentos, do mais novo para o mais velho, 30 por página.

**Tech Stack:** Next.js 16 (route handlers e Server Actions), Prisma 6 + PrismaPg, zod 4, react-hook-form, next-intl,
lucide-react, tsx.

## Global Constraints

- Tudo da spec que já vale: `tenantDb`, `findFirst` + `updateMany`/`deleteMany`, sem `upsert`; nada de
  `process.env` fora de `env.ts`; i18n pt/en com as mesmas chaves; nome "Obras" e nunca o do ERP de referência.
- **Páginas:** `guardArea(ctx, "obras", locale)` logo depois do `requireOrgContext` e antes de qualquer leitura
  (`check:page-guards`).
- **Actions e rotas:** `canUseScreen(ctx, "obras")` primeiro (`unauthorized` / 403), depois o registro pelo `tenantDb`
  (404 / `not_found` para outra empresa). A tela nunca recebe a coluna `url`.
- **Fotos:** as regras do 2b valem iguais (bytes, 2 MB, `obraPhotosPerMonth` contando as removidas, redução no
  aparelho). A foto removida fica como linha com `deletedAt`.
- **Fuso:** a `date` da ocorrência é o dia de Brasília gravado como meia-noite UTC (`dayToDate`); data futura recusada.
- Migration só no Postgres local; em produção, o Eduardo aplica pelo **SQL Editor com BEGIN/COMMIT** (guia 07) antes do
  merge e põe o label `migration-aplicada`.
- Commits `[Obras] - …` com corpo e `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; PR em rascunho; auditor.
- A branch nasce em cima da `feature/obras-rdo-fotos` (#330, aprovado, esperando o CI). Depois do merge do #330:
  `git rebase main` antes de abrir o PR.

## Decisões deste plano, para o auditor

1. **Dividir o PR 3 em 3a, 3b e 3c** (acima).
2. **Quem faz o quê nas ocorrências:** quem tem a tela registra, edita, resolve, reabre e mexe nas fotos (como no RDO);
   **excluir** é do autor ou de OWNER/ADMIN (como documento e RDO). Ocorrência nova só em obra aberta
   (`ACTIVE`/`PAUSED`; senão `closed`, como o RDO); editar, resolver e excluir valem em qualquer status.
3. **Sem versão na ocorrência:** a última gravação vale. É um registro curto, feito por uma pessoa por vez; a versão do
   RDO existe porque o formulário é longo e salva sozinho.
4. **Fotos da ocorrência:** até **10** por ocorrência, contando para o `obraPhotosPerMonth` (mesmo `kind = PHOTO`).
   Nenhum snapshot aponta para elas, então remover = linha com `deletedAt` **e** arquivo apagado. Excluir a ocorrência
   faz o mesmo com todas, soltando as linhas (`occurrenceId` nulo; a chave nova é RESTRICT, como a do RDO), sob a trava
   da linha da ocorrência.
5. **Refatoração do 2b:** a leitura do upload (tamanho, bytes, data do aparelho), a chave do arquivo e a contagem do
   mês saem da rota do RDO para `src/lib/obras/photo-upload.ts`, usado pelas duas rotas. A grade `RdoPhotos` vira
   `PhotoGrid` (URL de envio, ação de remover e máximo por prop), e as chaves `obras.rdo.photos.*` passam para
   `obras.photos.*` (o texto ganha `{max}`). O ponta a ponta do 2b roda de novo para provar que nada mudou.
6. **Telas da ocorrência em página própria** (`/app/obras/[id]/occurrences/new` e `/[occurrenceId]`), como o RDO: a
   foto precisa do id, então o registro abre a página da ocorrência, onde entram as fotos.
7. **O valor do impacto em custo aparece para quem tem a tela** (diferente do valor do contrato): é a estimativa que
   o encarregado registra.
8. **Linha do tempo paginada por link** (`?tab=linha&antes=<instante>`), 30 por página, sem JavaScript. A página
   seguinte pede os eventos `<` o instante do último mostrado; por isso um empate na virada entra inteiro na página
   (que pode passar de 30), e nenhum evento some nem aparece duas vezes. Cada fonte busca 31 (`PAGE + 1`), para "tem
   mais" valer sem depender de qual fonte é a mais velha (ajustes 1 e 2 do auditor).
9. **As abas rolam na horizontal** no celular: com 5 (e 6 no 3b), não cabem em 360 px.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `src/lib/validations/occurrence.ts` (novo) | `occurrenceSchema`, tipos e valores vazios (puro) |
| `src/lib/obras/timeline.ts` (novo) | `mergeTimeline` e o tipo `TimelineEvent` (puro) |
| `src/lib/obras/photo-rules.ts` | `OCCURRENCE_PHOTOS_MAX = 10` |
| `scripts/check-obras.ts` | validação da ocorrência e junção da linha do tempo |
| `prisma/schema.prisma` + migration `<data>_obras_occurrences` | `ObraOccurrence`, enum, `ObraFile.occurrence` (RESTRICT) |
| `src/lib/tenant-db.ts`, `scripts/check-isolation.ts` | +1 model (93); caso 22 |
| `src/lib/obras/photo-upload.ts` (novo) | `readPhotoUpload`, `photoKey`, `monthPhotoWhere` (servidor) |
| `src/app/api/obras/[id]/rdo/[rdoId]/photos/route.ts` | passa a usar o ajudante |
| `src/app/api/obras/[id]/occurrences/[occurrenceId]/photos/route.ts` (novo) | upload da foto da ocorrência |
| `src/app/actions/occurrences.ts` (novo) | criar, editar, resolver, reabrir, excluir, remover foto |
| `src/lib/queries/occurrences.ts` (novo) | lista, ficha, abertas, fotos |
| `src/lib/queries/obra-timeline.ts` (novo) | a linha do tempo da obra |
| `src/components/obras/photo-grid.tsx` (era `rdo-photos.tsx`) | grade genérica |
| `src/components/obras/occurrence-form.tsx`, `occurrence-actions.tsx`, `occurrence-list.tsx`, `occurrence-photos.tsx`, `obra-timeline.tsx` (novos) | telas |
| `src/app/[locale]/app/obras/[id]/occurrences/new/page.tsx`, `.../[occurrenceId]/page.tsx` (novos) | páginas |
| `src/app/[locale]/app/obras/[id]/page.tsx`, `src/components/obras/rdo-editor.tsx` | abas novas, Geral, `PhotoGrid` |
| `src/messages/*.json` | `obras.photos.*` (movidas), `obras.occurrences.*`, `obras.timeline.*`, abas, Geral |
| guias 03/04/05/06, README §7/§8, `CLAUDE.md`, spec §6 | documentação |

---

### Task 1: Puras — validação da ocorrência, junção da linha do tempo, máximo de fotos

**Files:** Create `src/lib/validations/occurrence.ts`, `src/lib/obras/timeline.ts`; Modify
`src/lib/obras/photo-rules.ts`, `scripts/check-obras.ts`.

**Interfaces — Produces:**
- `OCCURRENCE_KINDS`, `type OccurrenceKindKey`, `occurrenceSchema`, `type OccurrenceInput`,
  `type OccurrenceFormValues`, `emptyOccurrence(day: string): OccurrenceFormValues`
- `type TimelineEvent`, `mergeTimeline(lists: TimelineEvent[][], take: number): { events: TimelineEvent[]; next: Date | null }`
- `OCCURRENCE_PHOTOS_MAX = 10`

- [ ] **Step 1: casos no `check:obras` (falham)** — imports:

```ts
import { occurrenceSchema, emptyOccurrence } from "../src/lib/validations/occurrence";
import { mergeTimeline, type TimelineEvent } from "../src/lib/obras/timeline";
```

e, antes do `console.log` final:

```ts
check("occurrence validation: kind, text, and each impact only with its switch", () => {
  const base = { ...emptyOccurrence("2026-12-02"), description: "Chuva forte parou a concretagem" };
  const ok = (v: object) => occurrenceSchema.safeParse({ ...base, ...v }).success;
  assert.equal(ok({}), true);
  assert.equal(ok({ kind: "ACCIDENT" }), true);
  assert.equal(ok({ kind: "FLOOD" }), false);
  assert.equal(ok({ description: "   " }), false);
  assert.equal(ok({ description: "x".repeat(5001) }), false);
  assert.equal(ok({ date: "2026-02-30" }), false);
  assert.equal(ok({ impactsSchedule: true, impactDays: 3 }), true);
  assert.equal(ok({ impactsSchedule: true, impactDays: null }), false);
  assert.equal(ok({ impactsSchedule: false, impactDays: 3 }), false);
  assert.equal(ok({ impactsSchedule: true, impactDays: 0 }), false);
  assert.equal(ok({ impactsCost: true, impactValue: 1500.5 }), true);
  assert.equal(ok({ impactsCost: true, impactValue: null }), false);
  assert.equal(ok({ impactsCost: false, impactValue: 10 }), false);
  assert.equal(ok({ impactsCost: true, impactValue: -1 }), false);
});

check("timeline: newest first across sources, cut at the page size, cursor = the last one shown", () => {
  const ev = (iso: string, name: string): TimelineEvent => ({
    kind: "document",
    at: new Date(iso),
    userId: null,
    name,
  });
  const a = [ev("2026-12-02T15:00:00Z", "a1"), ev("2026-12-01T15:00:00Z", "a2")];
  const b = [ev("2026-12-02T16:00:00Z", "b1"), ev("2026-11-30T10:00:00Z", "b2")];
  const page = mergeTimeline([a, b], 3);
  assert.deepEqual(
    page.events.map((e) => (e.kind === "document" ? e.name : "")),
    ["b1", "a1", "a2"],
  );
  assert.equal(page.next?.toISOString(), "2026-12-01T15:00:00.000Z");
  const last = mergeTimeline([a, b], 10);
  assert.equal(last.events.length, 4);
  assert.equal(last.next, null);
  assert.deepEqual(mergeTimeline([[], []], 30), { events: [], next: null });
});

check("timeline: a tie at the cut goes whole into the page (the next page asks for older than that instant)", () => {
  const ev = (iso: string, name: string): TimelineEvent => ({ kind: "document", at: new Date(iso), userId: null, name });
  const tied = mergeTimeline(
    [[ev("2026-12-02T16:00:00Z", "x1"), ev("2026-12-02T15:00:00Z", "x2")], [ev("2026-12-02T15:00:00Z", "y1"), ev("2026-12-02T14:00:00Z", "z")]],
    2,
  );
  assert.deepEqual(
    tied.events.map((e) => (e.kind === "document" ? e.name : "")).sort(),
    ["x1", "x2", "y1"],
  );
  assert.equal(tied.next?.toISOString(), "2026-12-02T15:00:00.000Z");
});
```

No comentário do topo: "Of the occurrences: the validation (each impact only with its switch); of the timeline: the
merge of the sources and the page cursor."

- [ ] **Step 2:** `npm run check:obras` → falha (módulos não existem).

- [ ] **Step 3: `src/lib/validations/occurrence.ts`**

```ts
import { z } from "zod";
import { isDay } from "@/lib/obras/dates";

export const OCCURRENCE_KINDS = ["WEATHER", "NONCONFORMITY", "ACCIDENT", "OTHER"] as const;
export type OccurrenceKindKey = (typeof OCCURRENCE_KINDS)[number];

/**
 * What createOccurrence/updateOccurrence accept (spec §6). Each impact goes with its switch: days only when the
 * schedule is affected, a value only when the cost is (the form sends null when the switch is off). The future date
 * is refused in the action (it depends on "now").
 */
export const occurrenceSchema = z
  .object({
    date: z.string().refine(isDay),
    kind: z.enum(OCCURRENCE_KINDS),
    description: z.string().trim().min(1).max(5000),
    impactsSchedule: z.boolean(),
    impactDays: z.number().int().min(1).max(3650).nullable(),
    impactsCost: z.boolean(),
    impactValue: z.number().positive().max(999_999_999_999).nullable(),
  })
  .refine((v) => (v.impactsSchedule ? v.impactDays != null : v.impactDays == null), { path: ["impactDays"] })
  .refine((v) => (v.impactsCost ? v.impactValue != null : v.impactValue == null), { path: ["impactValue"] });
export type OccurrenceInput = z.input<typeof occurrenceSchema>;

export type OccurrenceFormValues = {
  date: string;
  kind: OccurrenceKindKey;
  description: string;
  impactsSchedule: boolean;
  impactDays: number | null;
  impactsCost: boolean;
  impactValue: number | null;
};

export function emptyOccurrence(day: string): OccurrenceFormValues {
  return {
    date: day,
    kind: "OTHER",
    description: "",
    impactsSchedule: false,
    impactDays: null,
    impactsCost: false,
    impactValue: null,
  };
}
```

- [ ] **Step 4: `src/lib/obras/timeline.ts`**

```ts
/**
 * The obra's timeline (spec §6): derived, no table of its own. Each source brings at most one page of its newest
 * events before the cursor; this merges them, newest first, and cuts at the page size.
 */
export type TimelineEvent =
  | { kind: "obra_created"; at: Date; userId: string | null }
  | { kind: "rdo_opened"; at: Date; userId: string | null; rdoId: string; number: number }
  | {
      kind: "rdo_move";
      at: Date;
      userId: string | null;
      rdoId: string;
      number: number;
      move: "submitted" | "approved" | "returned" | "reopened";
      note: string | null;
    }
  | { kind: "occurrence_created" | "occurrence_resolved"; at: Date; userId: string | null; occurrenceId: string; occurrenceKind: string }
  | { kind: "document"; at: Date; userId: string | null; name: string };

/**
 * Newest first; `next` is the instant of the last event shown when there are older ones, else null. Each source
 * brings `take + 1` (listObraTimeline), so "more than `take`" means there is a next page. A tie at the cut goes
 * whole into this page: the next page asks for events `<` that instant, so a tied event left out would never show.
 */
export function mergeTimeline(lists: TimelineEvent[][], take: number): { events: TimelineEvent[]; next: Date | null } {
  const all = lists.flat().sort((a, b) => b.at.getTime() - a.at.getTime());
  let end = Math.min(take, all.length);
  while (end > 0 && end < all.length && all[end].at.getTime() === all[end - 1].at.getTime()) end++;
  const events = all.slice(0, end);
  return { events, next: all.length > end ? events[events.length - 1].at : null };
}
```

- [ ] **Step 5:** em `src/lib/obras/photo-rules.ts`, depois de `RDO_PHOTOS_MAX`:
`export const OCCURRENCE_PHOTOS_MAX = 10;`

- [ ] **Step 6:** `npm run check:obras` → todos `✓`; `npm run typecheck`. Commit
`[Obras] - Adiciona a validação da ocorrência e a junção da linha do tempo`.

---

### Task 2: Tabela das ocorrências, migration, isolamento

**Files:** Modify `prisma/schema.prisma` (editar sem `prisma format`), `src/lib/tenant-db.ts`,
`scripts/check-isolation.ts`, `docs/guia/03-multi-tenancy.md`; Create
`prisma/migrations/<data>_obras_occurrences/migration.sql`.

- [ ] **Step 1: caso 22 no `check:isolation`**, depois do 21:

```ts
    // 22) Occurrences are tenant-scoped, and so are their photos.
    const occA = await prisma.obraOccurrence.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        date: new Date("2026-12-01T00:00:00Z"),
        kind: "WEATHER",
        description: "Chuva",
      },
    });
    await prisma.obraFile.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        occurrenceId: occA.id,
        kind: "PHOTO",
        name: "o.jpg",
        mime: "image/jpeg",
        size: 1,
        url: "private:iso/o.jpg",
      },
    });
    const occB = await prisma.obraOccurrence.count({ where: { organizationId: orgB.id } });
    assert(occB === 0, "occurrence list scoped to org B excludes org A's occurrence");
    const wrongResolve = await prisma.obraOccurrence.updateMany({
      where: { id: occA.id, organizationId: orgB.id },
      data: { resolvedAt: new Date() },
    });
    assert(wrongResolve.count === 0, "resolving org A's occurrence with org B filter affects 0 rows");
```

Limpeza: `prisma.obraOccurrence.deleteMany(...)` **depois** do `obraFile.deleteMany` e **antes** do
`obra.deleteMany` (as fotos primeiro; a ocorrência aponta para a obra).

- [ ] **Step 2: schema** — antes de `model ObraFile`:

```prisma
enum ObraOccurrenceKind {
  WEATHER
  NONCONFORMITY
  ACCIDENT
  OTHER
}

/// Something that happened at the obra (spec §6), with photos (ObraFile with occurrenceId) and the impact on schedule
/// and cost. Deleting it detaches its photos first (occurrenceId null + deletedAt), because the key is RESTRICT.
model ObraOccurrence {
  id              String             @id @default(cuid())
  organizationId  String
  obraId          String
  /// The Brasília day, stored as UTC midnight (src/lib/obras/dates.ts).
  date            DateTime           @db.Date
  kind            ObraOccurrenceKind
  description     String
  impactsSchedule Boolean            @default(false)
  impactDays      Int?
  impactsCost     Boolean            @default(false)
  impactValue     Decimal?           @db.Decimal(14, 2)
  resolvedAt      DateTime?
  resolvedById    String?
  createdById     String?
  createdAt       DateTime           @default(now())
  updatedAt       DateTime           @updatedAt

  obra   Obra       @relation(fields: [obraId], references: [id], onDelete: Restrict)
  photos ObraFile[]

  @@index([organizationId, obraId, date])
  @@map("obra_occurrences")
}
```

Em `ObraFile`: o comentário do `occurrenceId` vira
`/// Occurrence photos. FK RESTRICT: deleteOccurrence detaches them (occurrenceId null + deletedAt) first.` e, depois
de `rdo  Rdo? @relation(...)`:
`occurrence ObraOccurrence? @relation(fields: [occurrenceId], references: [id], onDelete: Restrict)`.
Em `Obra`: `occurrences ObraOccurrence[]` depois de `rdos  Rdo[]`.

`TENANT_MODELS`, depois de `"StatusTransition",`: `"ObraOccurrence",`.

- [ ] **Step 3: migration local** — host do `.env` = `localhost:5433` (conferir), depois
`npx --no-install prisma migrate dev --create-only --name obras_occurrences`. O SQL deve ter só: `CREATE TYPE
"ObraOccurrenceKind"`, `CREATE TABLE "obra_occurrences"`, o índice `obra_occurrences_organizationId_obraId_date_idx` e
as chaves `obra_occurrences_obraId_fkey` e `obra_files_occurrenceId_fkey` (as duas RESTRICT). Qualquer outra linha,
reset, `DROP` ou `ALTER` de outra coisa: PARAR. `npm run db:migrate`; restaurar o `migration_lock.toml` se só a quebra
de linha mudar.

- [ ] **Step 4:** `npm run typecheck && npm run check:isolation` → caso 22 com 2 `✓` e "all checks passed". Guia 03:
"92 hoje" → "93 hoje". Commit `[Obras] - Cria a tabela das ocorrências da obra`.

---

### Task 3: Servidor — ajudante de upload, rotas de foto, actions, consultas

**Files:** Create `src/lib/obras/photo-upload.ts`, `src/app/api/obras/[id]/occurrences/[occurrenceId]/photos/route.ts`,
`src/app/actions/occurrences.ts`, `src/lib/queries/occurrences.ts`, `src/lib/queries/obra-timeline.ts`; Modify
`src/app/api/obras/[id]/rdo/[rdoId]/photos/route.ts`.

**Interfaces — Produces:**
- `readPhotoUpload(req: Request): Promise<{ ok: true; photo: PhotoUpload } | { ok: false; error: "size" | "invalid" | "type" }>`,
  `photoKey(obraId: string, folder: string, mime: PhotoMime): string`, `monthPhotoWhere(): { kind: "PHOTO"; createdAt: { gte: Date } }`
- `POST /api/obras/[id]/occurrences/[occurrenceId]/photos` → `{ ok: true, photo: RdoPhoto }` | `{ ok: false, error }`
  (`forbidden` 403, `not_found` 404, `size`/`invalid`/`type`/`count`/`quota` 400, `unknown` 500)
- actions: `createOccurrence(obraId, input)`, `updateOccurrence(id, input)` → `{ ok: true; id } | { ok: false; error }`;
  `resolveOccurrence(id)`, `reopenOccurrence(id)` (mesmo retorno; `conflict` se já estava assim);
  `deleteOccurrence(id)` → `{ ok: true; obraId } | …`; `removeOccurrencePhoto(photoId)` → `{ ok: true } | …`
- consultas: `listOccurrences(org, obraId): Promise<OccurrenceRow[]>`, `getOccurrence(org, obraId, id)`,
  `openOccurrenceCount(org, obraId): Promise<number>`, `listOccurrencePhotos(org, obraId, id): Promise<RdoPhoto[]>`,
  `listObraTimeline(org, obraId, before: Date | null): Promise<{ events: TimelineRow[]; next: Date | null } | null>`

- [ ] **Step 1: `src/lib/obras/photo-upload.ts`**

```ts
import "server-only";
import { randomUUID } from "crypto";
import { declaredTooLarge } from "@/lib/http/upload-size";
import { brasiliaMonthStart } from "@/lib/obras/dates";
import { PHOTO_EXT, PHOTO_MAX_BYTES, photoMimeFromBytes, takenAtFrom, type PhotoMime } from "@/lib/obras/photo-rules";

export type PhotoUpload = { buffer: Buffer; mime: PhotoMime; name: string; takenAt: Date | null };

/**
 * Reads and checks one photo upload (spec §5), the same for RDO and occurrence photos: the declared size before the
 * body is read, the real size, and the type by the first bytes, which must match the declared one.
 */
export async function readPhotoUpload(
  req: Request,
): Promise<{ ok: true; photo: PhotoUpload } | { ok: false; error: "size" | "invalid" | "type" }> {
  if (declaredTooLarge(req, PHOTO_MAX_BYTES)) return { ok: false, error: "size" };
  let file: File | null = null;
  let rawTakenAt: unknown = null;
  try {
    const form = await req.formData();
    const f = form.get("file");
    if (f instanceof File) file = f;
    rawTakenAt = form.get("takenAt");
  } catch {
    /* malformed body: answered as invalid below */
  }
  if (!file) return { ok: false, error: "invalid" };
  if (file.size > PHOTO_MAX_BYTES) return { ok: false, error: "size" };
  const buffer = Buffer.from(await file.arrayBuffer());
  const mime = photoMimeFromBytes(buffer);
  const declared = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!mime || mime !== declared) return { ok: false, error: "type" };
  return {
    ok: true,
    photo: { buffer, mime, name: (file.name || "foto.jpg").slice(0, 200), takenAt: takenAtFrom(rawTakenAt) },
  };
}

/** The storage key of a photo: obras/<obra>/<folder>/<uuid>.<ext>. */
export function photoKey(obraId: string, folder: string, mime: PhotoMime): string {
  return `obras/${obraId}/${folder}/${randomUUID()}.${PHOTO_EXT[mime]}`;
}

/** Every photo the company sent in this Brasília month, removed ones included (the obraPhotosPerMonth count). */
export function monthPhotoWhere() {
  return { kind: "PHOTO" as const, createdAt: { gte: brasiliaMonthStart() } };
}
```

- [ ] **Step 2: a rota do RDO passa a usar o ajudante** — em `.../rdo/[rdoId]/photos/route.ts`:
  - imports: sai `randomUUID`, `declaredTooLarge`, `brasiliaMonthStart` e, de `photo-rules`, ficam só
    `RDO_PHOTOS_MAX`; entra `import { monthPhotoWhere, photoKey, readPhotoUpload } from "@/lib/obras/photo-upload";`;
  - o trecho do `declaredTooLarge` até o `if (!mime || mime !== declared) …` vira:

```ts
  const read = await readPhotoUpload(req);
  if (!read.ok) return json({ ok: false, error: read.error }, 400);
  const { buffer, mime, name, takenAt } = read.photo;
```

  - `const monthWhere = monthPhotoWhere();` no lugar do par `monthStart`/`monthWhere`;
  - `const key = photoKey(id, \`rdo/${rdoId}\`, mime);`;
  - no `create`: `name,` e `takenAt,` no lugar de `(file.name || "foto.jpg").slice(0, 200)` e `takenAtFrom(rawTakenAt)`.

  O comportamento não muda (o ponta a ponta do 2b roda de novo na Task 5).

- [ ] **Step 3: a rota da foto da ocorrência** `src/app/api/obras/[id]/occurrences/[occurrenceId]/photos/route.ts`

```ts
import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { deleteMedia, putPrivate } from "@/lib/storage/blob";
import { canUseScreen } from "@/lib/access";
import { LIMITS } from "@/config/limits";
import { OCCURRENCE_PHOTOS_MAX } from "@/lib/obras/photo-rules";
import { monthPhotoWhere, photoKey, readPhotoUpload } from "@/lib/obras/photo-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status });

/**
 * Upload one photo to an occurrence (spec §6). Same gate as the Obras pages; the occurrence must be of this obra and
 * of the caller's company. The same checks as the RDO photos (src/lib/obras/photo-upload.ts). The row is written
 * under the occurrence's row lock, so two uploads count the 10 one after the other and a deletion in between makes
 * this `not_found`.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; occurrenceId: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return json({ ok: false, error: "forbidden" }, 403);

  const { id, occurrenceId } = await params;
  const db = tenantDb(ctx.organizationId);
  const occurrence = await db.obraOccurrence.findFirst({ where: { id: occurrenceId, obraId: id }, select: { id: true } });
  if (!occurrence) return json({ ok: false, error: "not_found" }, 404);

  const read = await readPhotoUpload(req);
  if (!read.ok) return json({ ok: false, error: read.error }, 400);
  const { buffer, mime, name, takenAt } = read.photo;

  const activeWhere = { occurrenceId, kind: "PHOTO" as const, deletedAt: null };
  const monthWhere = monthPhotoWhere();
  // Cheap checks before storing anything; the transaction checks again under the lock.
  if ((await db.obraFile.count({ where: activeWhere })) >= OCCURRENCE_PHOTOS_MAX) {
    return json({ ok: false, error: "count" }, 400);
  }
  if ((await db.obraFile.count({ where: monthWhere })) >= LIMITS.obraPhotosPerMonth) {
    return json({ ok: false, error: "quota" }, 400);
  }

  let storedRef: string | null = null;
  try {
    const stored = await putPrivate(photoKey(id, `occurrences/${occurrenceId}`, mime), buffer, mime);
    storedRef = stored.ref;
    const out = await db.$transaction(async (tx) => {
      const lock = await tx.obraOccurrence.updateMany({
        where: { id: occurrenceId, obraId: id },
        data: { updatedAt: new Date() },
      });
      if (lock.count === 0) return "not_found" as const;
      if ((await tx.obraFile.count({ where: activeWhere })) >= OCCURRENCE_PHOTOS_MAX) return "count" as const;
      if ((await tx.obraFile.count({ where: monthWhere })) >= LIMITS.obraPhotosPerMonth) return "quota" as const;
      return tx.obraFile.create({
        data: {
          organizationId: ctx.organizationId,
          obraId: id,
          occurrenceId,
          kind: "PHOTO",
          name,
          mime,
          size: stored.size,
          url: stored.ref,
          takenAt,
          uploadedById: ctx.userId,
        },
        select: { id: true, name: true, takenAt: true },
      });
    });
    if (typeof out === "string") {
      await deleteMedia(stored.ref).catch(() => {});
      return json({ ok: false, error: out }, out === "not_found" ? 404 : 400);
    }
    revalidatePath(`/app/obras/${id}/occurrences/${occurrenceId}`);
    return json({ ok: true, photo: { id: out.id, name: out.name, takenAt: out.takenAt?.toISOString() ?? null } });
  } catch (error) {
    if (storedRef) await deleteMedia(storedRef).catch(() => {});
    console.error("[obras] occurrence photo upload failed", error);
    return json({ ok: false, error: "unknown" }, 500);
  }
}
```

- [ ] **Step 4: `src/app/actions/occurrences.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { deleteMedia } from "@/lib/storage/blob";
import { occurrenceSchema, type OccurrenceInput } from "@/lib/validations/occurrence";
import { dayToDate, isFutureDay } from "@/lib/obras/dates";

type Err = "unauthorized" | "forbidden" | "invalid" | "not_found" | "closed" | "conflict" | "unknown";
export type OccurrenceResult = { ok: true; id: string } | { ok: false; error: Err };

const fail = (error: Err) => ({ ok: false as const, error });

/** Every occurrence action needs the "obras" screen (module included); deleting also the author or ADMIN+. */
async function screenContext() {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "obras") ? ctx : null;
}

function revalidateOccurrence(obraId: string, id?: string) {
  revalidatePath(`/app/obras/${obraId}`);
  if (id) revalidatePath(`/app/obras/${obraId}/occurrences/${id}`);
}

/** The validated row data, or null (invalid fields or a future day in Brasília). */
function parse(input: OccurrenceInput) {
  const v = occurrenceSchema.safeParse(input);
  if (!v.success || isFutureDay(v.data.date)) return null;
  const d = v.data;
  return {
    date: dayToDate(d.date),
    kind: d.kind,
    description: d.description,
    impactsSchedule: d.impactsSchedule,
    impactDays: d.impactDays,
    impactsCost: d.impactsCost,
    impactValue: d.impactValue,
  };
}

/** A new occurrence, only in an open obra (spec §6; DONE/ARCHIVED → `closed`, as for a new RDO). */
export async function createOccurrence(obraId: string, input: OccurrenceInput): Promise<OccurrenceResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const data = parse(input);
  if (!data) return fail("invalid");
  const db = tenantDb(ctx.organizationId);
  try {
    const obra = await db.obra.findFirst({ where: { id: obraId }, select: { status: true } });
    if (!obra) return fail("not_found");
    if (obra.status === "DONE" || obra.status === "ARCHIVED") return fail("closed");
    const row = await db.obraOccurrence.create({
      data: { organizationId: ctx.organizationId, obraId, ...data, createdById: ctx.userId },
      select: { id: true },
    });
    revalidateOccurrence(obraId);
    return { ok: true, id: row.id };
  } catch (error) {
    console.error("[obras] create occurrence failed", error);
    return fail("unknown");
  }
}

/** Edit an occurrence, by anyone with the screen (the last save wins: a short record, one person at a time). */
export async function updateOccurrence(id: string, input: OccurrenceInput): Promise<OccurrenceResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const data = parse(input);
  if (!data) return fail("invalid");
  const db = tenantDb(ctx.organizationId);
  try {
    const occ = await db.obraOccurrence.findFirst({ where: { id }, select: { obraId: true } });
    if (!occ) return fail("not_found");
    const res = await db.obraOccurrence.updateMany({ where: { id }, data });
    if (res.count === 0) return fail("not_found");
    revalidateOccurrence(occ.obraId, id);
    return { ok: true, id };
  } catch (error) {
    console.error("[obras] update occurrence failed", error);
    return fail("unknown");
  }
}

/** Resolve or reopen: a conditional updateMany, so doing it twice is `conflict`, never a second write. */
async function setResolved(id: string, resolved: boolean): Promise<OccurrenceResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const occ = await db.obraOccurrence.findFirst({ where: { id }, select: { obraId: true } });
    if (!occ) return fail("not_found");
    const res = await db.obraOccurrence.updateMany({
      where: { id, resolvedAt: resolved ? null : { not: null } },
      data: resolved ? { resolvedAt: new Date(), resolvedById: ctx.userId } : { resolvedAt: null, resolvedById: null },
    });
    if (res.count === 0) return fail("conflict");
    revalidateOccurrence(occ.obraId, id);
    return { ok: true, id };
  } catch (error) {
    console.error("[obras] resolve occurrence failed", error);
    return fail("unknown");
  }
}

export async function resolveOccurrence(id: string): Promise<OccurrenceResult> {
  return setResolved(id, true);
}

export async function reopenOccurrence(id: string): Promise<OccurrenceResult> {
  return setResolved(id, false);
}

/**
 * Delete an occurrence, by its author or ADMIN+. Under the occurrence's row lock (an upload waiting on it finds no
 * occurrence and removes its own file): its photos stay as removed rows (deletedAt, detached: the key is RESTRICT;
 * the month's limit still counts them) and their files leave storage (no snapshot points to them).
 */
export async function deleteOccurrence(id: string): Promise<{ ok: true; obraId: string } | { ok: false; error: Err }> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const occ = await db.obraOccurrence.findFirst({ where: { id }, select: { obraId: true, createdById: true } });
    if (!occ) return fail("not_found");
    if (occ.createdById !== ctx.userId && !hasRole(ctx.role, "ADMIN")) return fail("forbidden");
    const now = new Date();
    const files = await db.$transaction(async (tx) => {
      const lock = await tx.obraOccurrence.updateMany({ where: { id }, data: { updatedAt: now } });
      if (lock.count === 0) return null;
      const photos = await tx.obraFile.findMany({ where: { occurrenceId: id, deletedAt: null }, select: { url: true } });
      await tx.obraFile.updateMany({ where: { occurrenceId: id, deletedAt: null }, data: { deletedAt: now } });
      await tx.obraFile.updateMany({ where: { occurrenceId: id }, data: { occurrenceId: null } });
      await tx.obraOccurrence.deleteMany({ where: { id } });
      return photos;
    });
    if (!files) return fail("not_found");
    for (const f of files) await deleteMedia(f.url).catch(() => {});
    revalidateOccurrence(occ.obraId);
    return { ok: true, obraId: occ.obraId };
  } catch (error) {
    console.error("[obras] delete occurrence failed", error);
    return fail("unknown");
  }
}

/** Remove a photo of an occurrence, by anyone with the screen: the row stays with deletedAt, the file goes. */
export async function removeOccurrencePhoto(photoId: string): Promise<{ ok: true } | { ok: false; error: Err }> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const photo = await db.obraFile.findFirst({
      where: { id: photoId, kind: "PHOTO", deletedAt: null, occurrenceId: { not: null } },
      select: { url: true, obraId: true, occurrenceId: true },
    });
    if (!photo?.occurrenceId) return fail("not_found");
    const gone = await db.obraFile.updateMany({ where: { id: photoId, deletedAt: null }, data: { deletedAt: new Date() } });
    if (gone.count === 0) return fail("not_found");
    await deleteMedia(photo.url).catch(() => {});
    revalidateOccurrence(photo.obraId, photo.occurrenceId);
    return { ok: true };
  } catch (error) {
    console.error("[obras] remove occurrence photo failed", error);
    return fail("unknown");
  }
}
```

- [ ] **Step 5: `src/lib/queries/occurrences.ts`**

```ts
import "server-only";
import type { ObraOccurrenceKind } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";
import { dateToDay } from "@/lib/obras/dates";
import type { OccurrenceFormValues } from "@/lib/validations/occurrence";
import type { RdoPhoto } from "@/lib/obras/photo-rules";

export type OccurrenceRow = {
  id: string;
  date: Date;
  kind: ObraOccurrenceKind;
  description: string;
  impactDays: number | null;
  impactValue: number | null;
  resolvedAt: Date | null;
  photoCount: number;
  createdByName: string | null;
};

/** The occurrences of an obra: the open ones first, then the newest day first. */
export async function listOccurrences(organizationId: string, obraId: string): Promise<OccurrenceRow[]> {
  const rows = await tenantDb(organizationId).obraOccurrence.findMany({
    where: { obraId },
    orderBy: [{ resolvedAt: { sort: "desc", nulls: "first" } }, { date: "desc" }, { createdAt: "desc" }],
    take: 500,
    select: {
      id: true,
      date: true,
      kind: true,
      description: true,
      impactDays: true,
      impactValue: true,
      resolvedAt: true,
      createdById: true,
      _count: { select: { photos: { where: { organizationId, kind: "PHOTO", deletedAt: null } } } },
    },
  });
  const names = await memberNames(organizationId, rows.map((r) => r.createdById));
  return rows.map((r) => ({
    id: r.id,
    date: r.date,
    kind: r.kind,
    description: r.description,
    impactDays: r.impactDays,
    impactValue: r.impactValue == null ? null : Number(r.impactValue),
    resolvedAt: r.resolvedAt,
    photoCount: r._count.photos,
    createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
  }));
}

/** One occurrence of an obra, as its page needs it. Null when not this company's or not this obra's. */
export async function getOccurrence(organizationId: string, obraId: string, id: string) {
  const occ = await tenantDb(organizationId).obraOccurrence.findFirst({
    where: { id, obraId },
    include: { obra: { select: { id: true, code: true, name: true } } },
  });
  if (!occ) return null;
  const names = await memberNames(organizationId, [occ.createdById, occ.resolvedById]);
  const values: OccurrenceFormValues = {
    date: dateToDay(occ.date),
    kind: occ.kind,
    description: occ.description,
    impactsSchedule: occ.impactsSchedule,
    impactDays: occ.impactDays,
    impactsCost: occ.impactsCost,
    impactValue: occ.impactValue == null ? null : Number(occ.impactValue),
  };
  return {
    id: occ.id,
    obra: occ.obra,
    values,
    resolvedAt: occ.resolvedAt,
    createdById: occ.createdById,
    createdByName: occ.createdById ? (names.get(occ.createdById) ?? null) : null,
    resolvedByName: occ.resolvedById ? (names.get(occ.resolvedById) ?? null) : null,
  };
}
export type OccurrenceView = NonNullable<Awaited<ReturnType<typeof getOccurrence>>>;

/** Open occurrences of an obra (the Geral panel, spec §4). */
export function openOccurrenceCount(organizationId: string, obraId: string): Promise<number> {
  return tenantDb(organizationId).obraOccurrence.count({ where: { obraId, resolvedAt: null } });
}

/** The active photos of an occurrence, oldest first (never the `private:` reference). */
export async function listOccurrencePhotos(organizationId: string, obraId: string, id: string): Promise<RdoPhoto[]> {
  const rows = await tenantDb(organizationId).obraFile.findMany({
    where: { obraId, occurrenceId: id, kind: "PHOTO", deletedAt: null },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: { id: true, name: true, takenAt: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, takenAt: r.takenAt?.toISOString() ?? null }));
}
```

- [ ] **Step 6: `src/lib/queries/obra-timeline.ts`**

```ts
import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";
import { mergeTimeline, type TimelineEvent } from "@/lib/obras/timeline";

const PAGE = 30;
export type TimelineRow = TimelineEvent & { userName: string | null };

/** How a status change of an RDO reads in the timeline. */
function moveOf(from: string | null, to: string): "submitted" | "approved" | "returned" | "reopened" | null {
  if (to === "SUBMITTED") return "submitted";
  if (to === "APPROVED") return "approved";
  if (to === "DRAFT") return from === "APPROVED" ? "reopened" : "returned";
  return null;
}

/**
 * The obra's timeline (spec §6), newest first, one page of PAGE before `before` (null = from now). Each source brings
 * at most one page; mergeTimeline cuts. Null when the obra is not this company's.
 */
export async function listObraTimeline(organizationId: string, obraId: string, before: Date | null) {
  const db = tenantDb(organizationId);
  const obra = await db.obra.findFirst({ where: { id: obraId }, select: { createdAt: true, createdById: true } });
  if (!obra) return null;
  const at = before ? { lt: before } : undefined;
  const rdos = await db.rdo.findMany({
    where: { obraId },
    select: { id: true, number: true, createdAt: true, createdById: true },
  });
  const numberOf = new Map(rdos.map((r) => [r.id, r.number]));
  const [moves, created, resolved, documents] = await Promise.all([
    rdos.length
      ? db.statusTransition.findMany({
          where: { entity: "Rdo", entityId: { in: rdos.map((r) => r.id) }, ...(at ? { createdAt: at } : {}) },
          orderBy: { createdAt: "desc" },
          take: PAGE + 1,
          select: { entityId: true, from: true, to: true, note: true, userId: true, createdAt: true },
        })
      : Promise.resolve([]),
    db.obraOccurrence.findMany({
      where: { obraId, ...(at ? { createdAt: at } : {}) },
      orderBy: { createdAt: "desc" },
      take: PAGE + 1,
      select: { id: true, kind: true, createdAt: true, createdById: true },
    }),
    db.obraOccurrence.findMany({
      where: { obraId, resolvedAt: at ?? { not: null } },
      orderBy: { resolvedAt: "desc" },
      take: PAGE + 1,
      select: { id: true, kind: true, resolvedAt: true, resolvedById: true },
    }),
    db.obraFile.findMany({
      where: { obraId, kind: "DOCUMENT", ...(at ? { createdAt: at } : {}) },
      orderBy: { createdAt: "desc" },
      take: PAGE + 1,
      select: { name: true, createdAt: true, uploadedById: true },
    }),
  ]);

  const lists: TimelineEvent[][] = [
    !before || obra.createdAt < before ? [{ kind: "obra_created", at: obra.createdAt, userId: obra.createdById }] : [],
    rdos
      .filter((r) => !before || r.createdAt < before)
      .map((r) => ({ kind: "rdo_opened" as const, at: r.createdAt, userId: r.createdById, rdoId: r.id, number: r.number })),
    moves.flatMap((m) => {
      const move = moveOf(m.from, m.to);
      return move
        ? [{ kind: "rdo_move" as const, at: m.createdAt, userId: m.userId, rdoId: m.entityId, number: numberOf.get(m.entityId) ?? 0, move, note: m.note }]
        : [];
    }),
    created.map((o) => ({ kind: "occurrence_created" as const, at: o.createdAt, userId: o.createdById, occurrenceId: o.id, occurrenceKind: o.kind })),
    resolved.map((o) => ({ kind: "occurrence_resolved" as const, at: o.resolvedAt!, userId: o.resolvedById, occurrenceId: o.id, occurrenceKind: o.kind })),
    documents.map((d) => ({ kind: "document" as const, at: d.createdAt, userId: d.uploadedById, name: d.name })),
  ];
  const page = mergeTimeline(lists, PAGE);
  const names = await memberNames(organizationId, page.events.map((e) => e.userId));
  return {
    events: page.events.map((e): TimelineRow => ({ ...e, userName: e.userId ? (names.get(e.userId) ?? null) : null })),
    next: page.next,
  };
}
```

`rdo_opened` traz todos os RDOs (uma obra tem no máximo um por dia; 400 num ano) e corta em memória; as outras fontes
cortam no banco.

- [ ] **Step 7:** `npm run typecheck && npm run lint`. Commit
`[Obras] - Adiciona as actions, as consultas e as fotos das ocorrências e a linha do tempo`.

---

### Task 4: Telas — grade genérica, ocorrências, linha do tempo, abas, i18n

**Files:** Rename `src/components/obras/rdo-photos.tsx` → `src/components/obras/photo-grid.tsx`; Create
`src/components/obras/occurrence-form.tsx`, `occurrence-actions.tsx`, `occurrence-list.tsx`, `obra-timeline.tsx`,
`src/app/[locale]/app/obras/[id]/occurrences/new/page.tsx`, `src/app/[locale]/app/obras/[id]/occurrences/[occurrenceId]/page.tsx`;
Modify `src/components/obras/rdo-editor.tsx`, `src/app/[locale]/app/obras/[id]/page.tsx`, `src/components/obras/status-style.ts`,
`src/messages/pt.json`, `src/messages/en.json`.

- [ ] **Step 1: `PhotoGrid`** — `git mv src/components/obras/rdo-photos.tsx src/components/obras/photo-grid.tsx`, e no
arquivo:
  - `export function RdoPhotos` → `export function PhotoGrid`; o comentário de cima troca "The photos of an RDO" por
    "The photos of an RDO or an occurrence" e "Added and removed only while DRAFT" por "The server decides what can
    change (an RDO only while DRAFT)";
  - sai `import { removeRdoPhoto } from "@/app/actions/rdo";` e `RDO_PHOTOS_MAX` do import de `photo-rules`;
  - props:

```tsx
export function PhotoGrid({
  obraId,
  uploadUrl,
  initial,
  editable,
  max,
  remove,
  onBusy,
}: {
  obraId: string;
  uploadUrl: string;
  initial: RdoPhoto[];
  editable: boolean;
  max: number;
  remove: (photoId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onBusy?: (busy: boolean) => void;
}) {
```

  - `useTranslations("obras.rdo.photos")` → `useTranslations("obras.photos")`; sai a linha
    `const uploadUrl = …` (vem por prop); `RDO_PHOTOS_MAX` → `max` (no `active.current >= …`, no `full` e no título);
  - `useEffect(() => onBusy(progress !== null), [progress, onBusy]);` →
    `useEffect(() => onBusy?.(progress !== null), [progress, onBusy]);`;
  - em `remove`: `const r = await removeRdoPhoto(id);` → `const r = await remove(id);` e a função local passa a se
    chamar `removePhoto` (o nome `remove` é a prop);
  - `t("hint")` → `t("hint", { max })` e `t(\`error.${f.error}\`)` / `t(\`error.${r.error}\`)` → com `{ max }`.

No `rdo-editor.tsx`: o import vira `import { PhotoGrid } from "@/components/obras/photo-grid";`, entra
`removeRdoPhoto` no import de `@/app/actions/rdo` e `RDO_PHOTOS_MAX` de `@/lib/obras/photo-rules`, e o uso vira:

```tsx
      <PhotoGrid
        obraId={rdo.obraId}
        uploadUrl={`/api/obras/${rdo.obraId}/rdo/${rdo.id}/photos`}
        initial={photos}
        editable={editable}
        max={RDO_PHOTOS_MAX}
        remove={removeRdoPhoto}
        onBusy={setPhotosBusy}
      />
```

- [ ] **Step 2: estilo do status da ocorrência** em `status-style.ts`:

```ts
export const OCCURRENCE_KIND_STYLE: Record<string, string> = {
  WEATHER: "bg-sky-500/10 text-sky-600",
  NONCONFORMITY: "bg-amber-500/10 text-amber-600",
  ACCIDENT: "bg-red-500/10 text-red-600",
  OTHER: "bg-muted text-muted-foreground",
};
```

- [ ] **Step 3: `occurrence-form.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { Link, useRouter } from "@/i18n/navigation";
import { createOccurrence, updateOccurrence } from "@/app/actions/occurrences";
import { OCCURRENCE_KINDS, type OccurrenceFormValues } from "@/lib/validations/occurrence";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

/** Register or edit an occurrence (spec §6). A new one opens its page, where the photos go (they need its id). */
export function OccurrenceForm({
  obraId,
  id,
  defaults,
  today,
}: {
  obraId: string;
  id?: string;
  defaults: OccurrenceFormValues;
  today: string;
}) {
  const t = useTranslations("obras.occurrences");
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [impactValue, setImpactValue] = useState(defaults.impactValue ?? 0);
  const {
    register,
    handleSubmit,
    watch,
    formState: { isSubmitting, errors },
  } = useForm<OccurrenceFormValues>({ defaultValues: defaults });
  const impactsSchedule = watch("impactsSchedule");
  const impactsCost = watch("impactsCost");

  async function onSubmit(values: OccurrenceFormValues) {
    setServerError(null);
    setSaved(false);
    const payload = {
      ...values,
      impactDays: values.impactsSchedule ? Number(values.impactDays) || null : null,
      impactValue: values.impactsCost ? (impactValue > 0 ? impactValue : null) : null,
    };
    const result = id ? await updateOccurrence(id, payload) : await createOccurrence(obraId, payload);
    if (!result.ok) {
      setServerError(t(`error.${result.error}`));
      return;
    }
    if (id) {
      setSaved(true);
      router.refresh();
    } else {
      router.push(`/app/obras/${obraId}/occurrences/${result.id}`);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="occ-date">{t("date")}</Label>
          <Input id="occ-date" type="date" max={today} {...register("date", { required: true })} />
        </div>
        <div>
          <Label htmlFor="occ-kind">{t("kindLabel")}</Label>
          <select id="occ-kind" className={selectClass} {...register("kind")}>
            {OCCURRENCE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kind.${k}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="occ-description">{t("description")}</Label>
          <Textarea
            id="occ-description"
            rows={4}
            aria-invalid={Boolean(errors.description)}
            {...register("description", { validate: (v) => v.trim().length > 0 || t("descriptionRequired") })}
          />
          <p className="mt-1 text-xs text-muted-foreground">{t("hint")}</p>
          {errors.description ? <p className="mt-1 text-xs text-red-500">{errors.description.message}</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register("impactsSchedule")} />
            {t("impactsSchedule")}
          </label>
          {impactsSchedule ? (
            <div>
              <Label htmlFor="occ-days">{t("impactDays")}</Label>
              <Input id="occ-days" type="number" min={1} max={3650} {...register("impactDays", { valueAsNumber: true })} />
            </div>
          ) : null}
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register("impactsCost")} />
            {t("impactsCost")}
          </label>
          {impactsCost ? (
            <div>
              <Label htmlFor="occ-value">{t("impactValue")}</Label>
              <MoneyInput id="occ-value" defaultValue={impactValue} onValueChange={setImpactValue} />
            </div>
          ) : null}
        </div>
      </div>
      {serverError ? (
        <p role="alert" className="text-sm text-red-500">
          {serverError}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("saved")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {id ? t("save") : t("create")}
        </Button>
        <Link href={`/app/obras/${obraId}?tab=ocorrencias`} className={buttonVariants({ variant: "ghost" })}>
          {t("back")}
        </Link>
      </div>
    </form>
  );
}
```

- [ ] **Step 4: `occurrence-actions.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useRouter } from "@/i18n/navigation";
import { deleteOccurrence, reopenOccurrence, resolveOccurrence } from "@/app/actions/occurrences";

/** Resolve / reopen (anyone with the screen) and delete (author or ADMIN+; the server checks again). */
export function OccurrenceActions({
  id,
  obraId,
  resolved,
  canDelete,
}: {
  id: string;
  obraId: string;
  resolved: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations("obras.occurrences");
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setMessage(null);
    const r = resolved ? await reopenOccurrence(id) : await resolveOccurrence(id);
    setBusy(false);
    if (r.ok || r.error === "conflict") router.refresh();
    if (!r.ok) setMessage(t(`error.${r.error}`));
  }

  async function remove() {
    const ok = await confirm({ description: t("deleteConfirm"), confirmLabel: t("delete"), variant: "danger" });
    if (!ok) return;
    setBusy(true);
    const r = await deleteOccurrence(id);
    setBusy(false);
    if (r.ok) router.push(`/app/obras/${obraId}?tab=ocorrencias`);
    else setMessage(t(`error.${r.error}`));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={resolved ? "outline" : "primary"} disabled={busy} onClick={() => void toggle()}>
          {resolved ? <RotateCcw className="size-4" /> : <CheckCircle2 className="size-4" />}
          {resolved ? t("reopen") : t("resolve")}
        </Button>
        {canDelete ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void remove()}>
            <Trash2 className="size-4" />
            {t("delete")}
          </Button>
        ) : null}
      </div>
      {message ? (
        <p role="alert" className="text-xs text-red-500">
          {message}
        </p>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 5: `occurrence-list.tsx`** (sem estado; vale no servidor)

```tsx
import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { OCCURRENCE_KIND_STYLE } from "@/components/obras/status-style";
import type { OccurrenceRow } from "@/lib/queries/occurrences";

/** The Ocorrências tab: open ones first; "New occurrence" only while the obra is open. */
export async function OccurrenceList({ obraId, rows, canCreate }: { obraId: string; rows: OccurrenceRow[]; canCreate: boolean }) {
  const t = await getTranslations("obras.occurrences");
  return (
    <div className="flex flex-col gap-4">
      {canCreate ? (
        <Link href={`/app/obras/${obraId}/occurrences/new`} className={cn(buttonVariants(), "w-fit")}>
          <Plus className="size-4" />
          {t("new")}
        </Link>
      ) : (
        <p className="text-xs text-muted-foreground">{t("closedHint")}</p>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((o) => (
            <li key={o.id}>
              <Link
                href={`/app/obras/${obraId}/occurrences/${o.id}`}
                className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 hover:bg-muted/40"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={cn("rounded-full px-2 py-0.5 font-medium", OCCURRENCE_KIND_STYLE[o.kind])}>
                    {t(`kind.${o.kind}`)}
                  </span>
                  <span className="tabular-nums text-muted-foreground">{formatDay(o.date)}</span>
                  <span className={o.resolvedAt ? "text-green-600" : "text-amber-600"}>
                    {o.resolvedAt
                      ? t("resolvedOn", { day: o.resolvedAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) })
                      : t("open")}
                  </span>
                </div>
                <p className="line-clamp-2 text-sm">{o.description}</p>
                <p className="text-xs text-muted-foreground">
                  {[
                    o.impactDays != null ? t("impactDaysValue", { days: o.impactDays }) : null,
                    o.impactValue != null ? t("impactValueValue", { value: formatBRL(o.impactValue) }) : null,
                    o.photoCount > 0 ? t("photoCount", { count: o.photoCount }) : null,
                    o.createdByName ? t("by", { name: o.createdByName }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

`date` é `@db.Date` (meia-noite UTC do dia): `formatDay`. `resolvedAt` é um instante: o dia de Brasília pelo
`toLocaleDateString` com o fuso.

- [ ] **Step 6: `obra-timeline.tsx`**

```tsx
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import type { TimelineRow } from "@/lib/queries/obra-timeline";

const when = (d: Date) =>
  d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** The Linha do tempo tab (spec §6): newest first, 30 per page, "Older" by link. */
export async function ObraTimeline({ obraId, events, next }: { obraId: string; events: TimelineRow[]; next: Date | null }) {
  const t = await getTranslations("obras.timeline");
  const k = await getTranslations("obras.occurrences.kind");
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3 border-l border-border pl-4">
        {events.map((e, i) => {
          const name = e.userName ?? t("someone");
          const text =
            e.kind === "obra_created"
              ? t("obra_created", { name })
              : e.kind === "rdo_opened"
                ? t("rdo_opened", { name, number: e.number })
                : e.kind === "rdo_move"
                  ? t(`rdo_${e.move}`, { name, number: e.number })
                  : e.kind === "document"
                    ? t("document", { name, file: e.name })
                    : t(e.kind, { name, kind: k(e.occurrenceKind) });
          const href =
            e.kind === "rdo_opened" || e.kind === "rdo_move"
              ? `/app/obras/${obraId}/rdo/${e.rdoId}`
              : e.kind === "occurrence_created" || e.kind === "occurrence_resolved"
                ? `/app/obras/${obraId}/occurrences/${e.occurrenceId}`
                : e.kind === "document"
                  ? `/app/obras/${obraId}?tab=documentos`
                  : null;
          return (
            <li key={`${e.kind}-${e.at.toISOString()}-${i}`} className="flex flex-col">
              <span className="text-xs tabular-nums text-muted-foreground">{when(e.at)}</span>
              {href ? (
                <Link href={href} className="text-sm hover:underline">
                  {text}
                </Link>
              ) : (
                <span className="text-sm">{text}</span>
              )}
              {e.kind === "rdo_move" && e.note ? (
                <span className="text-xs text-muted-foreground">{t("reason", { note: e.note })}</span>
              ) : null}
            </li>
          );
        })}
      </ol>
      {next ? (
        <Link
          href={`/app/obras/${obraId}?tab=linha&antes=${encodeURIComponent(next.toISOString())}`}
          className="w-fit text-sm text-brand hover:underline"
        >
          {t("older")}
        </Link>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 7: páginas da ocorrência**

`src/app/[locale]/app/obras/[id]/occurrences/new/page.tsx`:

```tsx
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { getObra } from "@/lib/queries/obras";
import { brasiliaDay } from "@/lib/obras/dates";
import { emptyOccurrence } from "@/lib/validations/occurrence";
import { OccurrenceForm } from "@/components/obras/occurrence-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** New occurrence: anyone with the screen, only while the obra is open (createOccurrence checks again). */
export default async function NewOccurrencePage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  const obra = await getObra(ctx.organizationId, id);
  if (!obra) notFound();
  if (obra.status === "DONE" || obra.status === "ARCHIVED") redirect({ href: `/app/obras/${id}?tab=ocorrencias`, locale });
  const t = await getTranslations("obras.occurrences");
  const today = brasiliaDay();
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {obra.code} · {obra.name}
      </p>
      <h1 className="text-2xl font-bold tracking-tight">{t("newTitle")}</h1>
      <OccurrenceForm obraId={id} defaults={emptyOccurrence(today)} today={today} />
    </>
  );
}
```

`src/app/[locale]/app/obras/[id]/occurrences/[occurrenceId]/page.tsx`:

```tsx
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { getOccurrence, listOccurrencePhotos } from "@/lib/queries/occurrences";
import { brasiliaDay } from "@/lib/obras/dates";
import { OCCURRENCE_PHOTOS_MAX } from "@/lib/obras/photo-rules";
import { OccurrenceForm } from "@/components/obras/occurrence-form";
import { OccurrenceActions } from "@/components/obras/occurrence-actions";
import { OccurrencePhotos } from "@/components/obras/occurrence-photos";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** One occurrence: edit, photos, resolve/reopen (anyone with the screen), delete (author or ADMIN+). */
export default async function OccurrencePage({
  params,
}: {
  params: Promise<{ locale: string; id: string; occurrenceId: string }>;
}) {
  const { locale: rawLocale, id, occurrenceId } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  const [occ, photos] = await Promise.all([
    getOccurrence(ctx.organizationId, id, occurrenceId),
    listOccurrencePhotos(ctx.organizationId, id, occurrenceId),
  ]);
  if (!occ) notFound();
  const t = await getTranslations("obras.occurrences");
  const resolvedOn = occ.resolvedAt?.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return (
    <div className="flex flex-col gap-5 pb-12">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">
          {occ.obra.code} · {occ.obra.name}
        </p>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-xs text-muted-foreground">
          {[
            occ.createdByName ? t("by", { name: occ.createdByName }) : null,
            resolvedOn ? t("resolvedBy", { day: resolvedOn, name: occ.resolvedByName ?? "—" }) : t("open"),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <OccurrenceActions
        id={occ.id}
        obraId={id}
        resolved={occ.resolvedAt != null}
        canDelete={occ.createdById === ctx.userId || hasRole(ctx.role, "ADMIN")}
      />
      {/* Remount only when the saved content changes (a save, here or by someone else): resolving or adding a photo
          also touches updatedAt, and must not throw away what is being typed. */}
      <OccurrenceForm key={JSON.stringify(occ.values)} obraId={id} id={occ.id} defaults={occ.values} today={brasiliaDay()} />
      <OccurrencePhotos obraId={id} occurrenceId={occ.id} initial={photos} max={OCCURRENCE_PHOTOS_MAX} />
    </div>
  );
}
```

`OccurrencePhotos` é um invólucro cliente de três linhas (a action vem de import no cliente, não por prop do
servidor):

```tsx
"use client";

import { PhotoGrid } from "@/components/obras/photo-grid";
import { removeOccurrencePhoto } from "@/app/actions/occurrences";
import type { RdoPhoto } from "@/lib/obras/photo-rules";

/** The photos of an occurrence: the generic grid with its upload route and removal. */
export function OccurrencePhotos({ obraId, occurrenceId, initial, max }: { obraId: string; occurrenceId: string; initial: RdoPhoto[]; max: number }) {
  return (
    <PhotoGrid
      obraId={obraId}
      uploadUrl={`/api/obras/${obraId}/occurrences/${occurrenceId}/photos`}
      initial={initial}
      editable
      max={max}
      remove={removeOccurrencePhoto}
    />
  );
}
```

(`src/components/obras/occurrence-photos.tsx`, novo.)

- [ ] **Step 8: a ficha da obra** (`.../obras/[id]/page.tsx`):
  - `const TABS = ["geral", "rdo", "ocorrencias", "documentos", "linha"] as const;`
  - `searchParams: Promise<{ tab?: string; antes?: string }>`;
  - leituras por aba:

```tsx
  const occurrences = tab === "ocorrencias" ? await listOccurrences(ctx.organizationId, id) : [];
  const before = sp.antes && !Number.isNaN(Date.parse(sp.antes)) ? new Date(sp.antes) : null;
  const timeline = tab === "linha" ? await listObraTimeline(ctx.organizationId, id, before) : null;
  const openOccurrences = tab === "geral" ? await openOccurrenceCount(ctx.organizationId, id) : 0;
```

  - no Geral, um quinto cartão `[t("general.occurrencesOpen"), String(openOccurrences)]` (a grade passa a
    `grid-cols-2 lg:grid-cols-5`);
  - o `nav` ganha `overflow-x-auto` e cada link `whitespace-nowrap shrink-0`;
  - o corpo: `tab === "ocorrencias"` → `<OccurrenceList obraId={obra.id} rows={occurrences} canCreate={open} />`;
    `tab === "linha"` → `<ObraTimeline obraId={obra.id} events={timeline?.events ?? []} next={timeline?.next ?? null} />`;
    `documentos` continua no último `else`.

- [ ] **Step 9: i18n**, por script que insere texto sem regravar os arquivos (o mesmo do 2b), com paridade:
  - **move** o bloco `obras.rdo.photos` para `obras.photos`, com três textos novos: `hint` "Até {max} fotos. As fotos
    são reduzidas no aparelho antes de subir." / "Up to {max} photos. Photos are reduced on the device before
    uploading."; `removeConfirm` "Remover esta foto?" / "Remove this photo?"; `error.count` "Já há {max} fotos aqui.
    Remova uma para enviar outra." / "There are already {max} photos here. Remove one to add another.";
  - `obras.tabs.ocorrencias` "Ocorrências" / "Occurrences"; `obras.tabs.linha` "Linha do tempo" / "Timeline";
    `obras.general.occurrencesOpen` "Ocorrências abertas" / "Open occurrences";
  - `obras.occurrences`:

| Chave | pt | en |
|---|---|---|
| `title` | Ocorrência | Occurrence |
| `newTitle` | Nova ocorrência | New occurrence |
| `new` | Nova ocorrência | New occurrence |
| `empty` | Nenhuma ocorrência registrada. | No occurrences recorded. |
| `closedHint` | Obra concluída ou arquivada: não recebe ocorrência nova. | Finished or archived site: no new occurrences. |
| `kindLabel` | Tipo | Type |
| `kind.WEATHER` | Clima | Weather |
| `kind.NONCONFORMITY` | Não conformidade | Nonconformity |
| `kind.ACCIDENT` | Acidente | Accident |
| `kind.OTHER` | Outra | Other |
| `date` | Data | Date |
| `description` | O que aconteceu | What happened |
| `descriptionRequired` | Descreva a ocorrência. | Describe the occurrence. |
| `hint` | Registre o fato. Evite nome, CPF e dados de saúde de pessoas. | Record the fact. Avoid people's names, ID numbers and health data. |
| `impactsSchedule` | Afeta o prazo | Affects the schedule |
| `impactDays` | Dias de atraso | Days of delay |
| `impactsCost` | Afeta o custo | Affects the cost |
| `impactValue` | Custo estimado | Estimated cost |
| `impactDaysValue` | {days, plural, one {# dia} other {# dias}} de prazo | {days, plural, one {# day} other {# days}} of delay |
| `impactValueValue` | {value} de custo | {value} in cost |
| `photoCount` | {count, plural, one {# foto} other {# fotos}} | {count, plural, one {# photo} other {# photos}} |
| `by` | por {name} | by {name} |
| `open` | Aberta | Open |
| `resolvedOn` | Resolvida em {day} | Resolved on {day} |
| `resolvedBy` | Resolvida em {day} por {name} | Resolved on {day} by {name} |
| `resolve` | Marcar como resolvida | Mark as resolved |
| `reopen` | Reabrir | Reopen |
| `delete` | Excluir ocorrência | Delete occurrence |
| `deleteConfirm` | Excluir esta ocorrência e as fotos dela? | Delete this occurrence and its photos? |
| `create` | Registrar | Record |
| `save` | Salvar | Save |
| `saved` | Alterações salvas. | Changes saved. |
| `back` | Voltar | Back |
| `error.unauthorized` | Sua sessão expirou ou você perdeu o acesso às obras. Entre de novo. | Your session expired or you lost access to construction sites. Sign in again. |
| `error.forbidden` | Só quem registrou ou um administrador pode excluir. | Only who recorded it or an administrator can delete it. |
| `error.invalid` | Confira os campos (a data não pode ser futura, e cada impacto precisa do valor). | Check the fields (the date can't be in the future, and each impact needs its value). |
| `error.not_found` | Ocorrência ou obra não encontrada. | Occurrence or site not found. |
| `error.closed` | Esta obra está concluída ou arquivada e não recebe ocorrência nova. | This site is finished or archived and takes no new occurrences. |
| `error.conflict` | Alguém mudou esta ocorrência antes de você. A página foi atualizada. | Someone changed this occurrence first. The page was refreshed. |
| `error.unknown` | Não foi possível concluir agora. Tente de novo. | Could not finish right now. Try again. |

  - `obras.timeline`:

| Chave | pt | en |
|---|---|---|
| `empty` | Nada registrado ainda. | Nothing recorded yet. |
| `older` | Mais antigos | Older |
| `someone` | Alguém | Someone |
| `reason` | Motivo: {note} | Reason: {note} |
| `obra_created` | {name} criou a obra | {name} created the site |
| `rdo_opened` | {name} abriu o RDO nº {number} | {name} opened report #{number} |
| `rdo_submitted` | {name} enviou o RDO nº {number} para aprovação | {name} submitted report #{number} |
| `rdo_approved` | {name} aprovou o RDO nº {number} | {name} approved report #{number} |
| `rdo_returned` | {name} devolveu o RDO nº {number} | {name} returned report #{number} |
| `rdo_reopened` | {name} reabriu o RDO nº {number} | {name} reopened report #{number} |
| `occurrence_created` | {name} registrou uma ocorrência ({kind}) | {name} recorded an occurrence ({kind}) |
| `occurrence_resolved` | {name} resolveu uma ocorrência ({kind}) | {name} resolved an occurrence ({kind}) |
| `document` | {name} enviou o documento {file} | {name} uploaded the document {file} |

  Contagem: 3951 + 3 (abas e Geral) + 40 (ocorrências) + 13 (linha do tempo) = **4007** de cada lado (as fotos só
  mudam de lugar).

- [ ] **Step 10:** as cinco checagens + `check:obras` + `check:documents` + `check:page-guards`. Commit
`[Obras] - Adiciona as ocorrências e a linha do tempo na ficha da obra`.

---

### Task 5: Ponta a ponta, mutações, tela, documentação, PR

- [ ] **Step 1: o ponta a ponta do 2b de novo** (`scratchpad/obras-rdo-fotos-e2e.ts`, sem mudança) → 15 `✓`: a
refatoração da rota e da grade não mudou nada.

- [ ] **Step 2: `scratchpad/obras-ocorrencias-e2e.ts`**, no molde do do 2b (empresa A com id fixo na prévia, empresa B,
dono, membro, membro restrito, dono de B; dados só no Postgres local, apagados no fim; limpeza apaga `obraFile` antes de
`obraOccurrence` e `rdo`). Verificações:
1. o membro registra uma ocorrência (`ok`, `createdById`, data como meia-noite UTC do dia);
2. recusas: data futura → `invalid`; impacto em prazo sem dias → `invalid`; obra arquivada → `closed`; obra de outra
   empresa → `not_found`; sem a tela → `unauthorized`;
3. editar (o membro 2, que não registrou) → `ok`, os campos mudam;
4. resolver → `resolvedAt`/`resolvedById`; resolver de novo → `conflict`; reabrir → limpa; reabrir de novo → `conflict`;
5. foto: sobe privada (`private:obras/<obra>/occurrences/<ocorrência>/…`), abre pela rota de arquivo; bytes falsos
   `type`; outra empresa 404; ocorrência de outra obra na URL 404; sem a tela 403;
6. 10 fotos ativas, a 11ª `count`; o limite do mês conta as fotos das ocorrências junto com as do RDO (lápides até
   3.000 → `quota`);
7. remover foto: linha com `deletedAt`, arquivo fora do disco, rota 404; foto de outra empresa → `not_found`;
8. excluir: o membro 2 → `forbidden`; o autor → a ocorrência some, as fotos ficam com `deletedAt` e `occurrenceId`
   nulo, os arquivos saem do disco; ADMIN exclui a de outra pessoa;
9. linha do tempo: com obra, RDO aberto, enviado e devolvido com motivo, ocorrência registrada e resolvida e um
   documento, a ordem é do mais novo para o mais velho e cada evento aparece uma vez; com mais de 30, a página 2
   (`antes=`) continua sem repetir nem pular;
10. o Geral mostra as ocorrências abertas (uma aberta, uma resolvida → 1);
11. as páginas `occurrences/new` e `occurrences/[id]`: o membro sem a tela não recebe nada (marcador `NEXT_REDIRECT`
    e nenhum dado); outra empresa recebe o marcador de 404; obra arquivada em `new` redireciona.

- [ ] **Step 3: mutações** (uma por vez, `git checkout --` depois, quebra de linha conferida):
  - sem o `closed` no `createOccurrence` → falha o 2;
  - `setResolved` sem a condição em `resolvedAt` → falha o 4;
  - sem a conferência de autor/ADMIN no `deleteOccurrence` → falha o 8;
  - sem `deletedAt: null` na contagem das 10 → falha o 6;
  - `removeOccurrencePhoto` sem apagar o arquivo → falha o 7;
  - `obraId` fora do `findFirst` da rota de foto → falha o 5 (ocorrência de outra obra).

- [ ] **Step 4: tela a 360 px** no Chrome de automação, **só com a autorização do Eduardo**, no localhost: as abas
rolando, registrar uma ocorrência com impacto, subir 2 fotos, resolver, a linha do tempo.

- [ ] **Step 5: documentação**
  - guia 03: 93 models (feito na Task 2);
  - guia 04: ocorrências (quem registra, edita, resolve e exclui; fotos até 10; a remoção e a exclusão) e a linha do
    tempo, que é **derivada**: reabrir uma ocorrência tira o "resolveu" dela da linha, e o que é excluído (ocorrência,
    RDO nunca enviado, documento) some da linha;
  - guia 05: a rota de foto da ocorrência e o ajudante `photo-upload.ts` comum às duas;
  - guia 06: `check:obras` com a validação da ocorrência e a junção da linha do tempo;
  - README §7 (ocorrências e linha do tempo) e §8: "Aplicada em 02/12/2026" no bloco do 2b, e o bloco novo
    (`SELECT count(*) FROM obra_files WHERE "occurrenceId" IS NOT NULL;` = 0 antes; o arquivo entre `BEGIN;` e
    `COMMIT;`; depois, `SELECT count(*) FROM obra_occurrences;` = 0 e
    `SELECT conname FROM pg_constraint WHERE conname IN ('obra_occurrences_obraId_fkey','obra_files_occurrenceId_fkey');`
    = 2 linhas; o label);
  - `CLAUDE.md`: 4007 chaves;
  - spec §6: até 10 fotos por ocorrência; editar, resolver e reabrir por quem tem a tela; excluir por autor ou
    ADMIN+, com as fotos soltas e os arquivos apagados.

- [ ] **Step 6:** `git rebase main` (depois do merge do #330); as cinco checagens + `check:obras` + `check:documents` +
`check:page-guards`; push; PR em rascunho com a migration, a contagem de chaves, o ponta a ponta (do 2b e o novo), as
mutações e a saída **vazia** de `grep -rn "rdo.photos" src` (o typecheck não pega chave do next-intl: é a prova de que
nenhuma tela ficou com a chave velha); auditor.

---

## Ajustes do auditor (aprovação de aa05bdb)

As 9 decisões foram aceitas. Ajustes, já incorporados nas tasks acima:

1. **Empate na virada da página** (Task 1): o `mergeTimeline` estende a página enquanto o próximo tem o mesmo instante
   do último mostrado; caso novo no `check:obras`; a decisão 8 corrigida.
2. **Cada fonte busca `PAGE + 1`** (Task 3, Step 6), para "tem mais" valer sozinho, sem depender do "obra criada".
3. **A chave do formulário da ocorrência vem dos valores salvos** (`JSON.stringify(occ.values)`, Task 4, Step 7):
   resolver ou subir foto mexem no `updatedAt` e não podem apagar o que a pessoa está digitando.
4. **`listOccurrences` conta as fotos com `_count`** e a empresa explícita no filtro aninhado (Task 3, Step 5).
5. **Guia 04:** a linha do tempo é derivada; reabrir e excluir mudam o que ela mostra (Task 5, Step 5).
6. **No PR, a saída vazia de `grep -rn "rdo.photos" src`** (Task 5, Step 6).

---

## Autorrevisão

- **Cobertura da spec (§6 e §4):** ocorrência com data, tipo, descrição, fotos, impacto em prazo (dias) e custo
  (valor), "resolvida" com data (Tasks 1–4; testes 1–8); quem tem a tela cria e resolve (actions; teste 3–4); linha do
  tempo derivada com criação, RDOs pelo `StatusTransition`, ocorrências e documentos, decrescente e paginada (Tasks 1, 3
  e 4; teste 9); "ocorrências abertas" no Geral (teste 10); isolamento (Task 2).
- **Fica para o 3b e o 3c:** aba Tarefas, `obraId` em tarefas, lançamentos e compras, números do Financeiro e de
  Suprimentos no Geral, "Criar obra" na oportunidade (3b); mapa e PDF por período (3c).
- **Pontos de atenção:** a refatoração do 2b (rota e grade) só passa com o ponta a ponta do 2b de novo; a ordem da
  limpeza nos testes (fotos antes de ocorrência e RDO); `prisma format` proibido.
