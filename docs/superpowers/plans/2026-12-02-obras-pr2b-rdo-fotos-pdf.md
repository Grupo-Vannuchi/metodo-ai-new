# Módulo Obras — PR 2b (fotos e PDF do RDO) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** fotos no RDO (tiradas no celular, reduzidas no aparelho, guardadas no armazenamento privado) e o PDF do RDO
(página de impressão com cabeçalho da obra, campos, mão de obra, equipamentos, fotos e quem enviou e aprovou).

**Architecture:** spec em [docs/superpowers/specs/2026-12-01-obras-etapa-1-design.md](../specs/2026-12-01-obras-etapa-1-design.md)
(§3, §5 "Fotos" e "PDF", §9, §10). Segunda metade do PR 2 da spec; a primeira (2a, #329) está no ar. As fotos são
linhas `ObraFile` com `kind = PHOTO` e `rdoId`, servidas pela rota de arquivo que já existe
(`/api/obras/[id]/files/[fileId]`). Upload numa rota própria, que grava a linha sob a **trava da linha do RDO** (um
`updateMany` que só casa com `DRAFT`), sem somar na `version` do editor. O PDF segue o molde da proposta e do holerite
(`documentHtmlHeaders` + `AUTO_PRINT_SCRIPT`).

**Tech Stack:** Next.js 16 (route handlers e Server Actions), Prisma 6 + PrismaPg, next-intl, lucide-react, tsx;
canvas do navegador para reduzir a foto (sem biblioteca nova).

## Global Constraints

- Tudo da spec que já vale: `tenantDb`, `findFirst` + `updateMany`/`deleteMany`, sem `upsert`; nada de
  `process.env` fora de `env.ts`; i18n pt/en com as mesmas chaves; nome "Obras" e nunca o do ERP de referência.
- **Rotas:** `getOrgContext` (401) → `canUseScreen(ctx, "obras")` (403) **antes** de procurar a linha → registro pelo
  `tenantDb` (404 para outra empresa). A tela nunca recebe a coluna `url` (`private:`).
- **Fotos (spec §5):** até **20 ativas** por RDO (sem `deletedAt`); **2 MB** por arquivo; `obraPhotosPerMonth` =
  **3.000** por empresa, contando **todas** as fotos enviadas no mês de Brasília, inclusive as removidas; tipo pelos
  **bytes iniciais** (JPEG, PNG ou WebP), nunca só pelo declarado; reduzidas no aparelho (lado maior 1600 px, JPEG
  0,7), uma a uma, com nova tentativa; HEIC que o navegador não decodifica = erro, o original nunca sobe.
- **Estados:** foto entra e sai só em `DRAFT`. Aprovação guarda os ids das fotos ativas no snapshot.
- Migration só no Postgres local; em produção, o Eduardo aplica pelo **SQL Editor com BEGIN/COMMIT** (guia 07) antes do
  merge e põe o label `migration-aplicada`.
- Commits `[Obras] - …` com corpo e `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; PR em rascunho; auditor.

## Decisões deste plano, para o auditor

1. **Foto removida vira "lápide".** A spec §5 diz "se o RDO nunca foi aprovado, apaga de verdade (linha e depois o
   arquivo)" e, no mesmo parágrafo, que o limite do mês conta "inclusive as removidas". As duas coisas não cabem juntas
   (linha apagada some da contagem). Proposta: a linha **sempre** fica, com `deletedAt`; o **arquivo** sai do
   armazenamento quando nenhum snapshot de aprovação lista a foto (ninguém mais o abre: `deletedAt` = 404) e fica
   quando algum lista (ajuste 1 do auditor). Excluir um RDO nunca enviado faz o mesmo com as fotos dele (`deletedAt` + `rdoId` nulo,
   arquivos apagados). A spec §5 é corrigida no mesmo PR.
2. **Chave estrangeira `obra_files.rdoId → rdos.id` (RESTRICT)**, que o PR 1 deixou para "quando a tabela do RDO
   chegar". Migration de uma linha. Sem ela aplicada, o app funciona igual (o Prisma consulta a relação sem a chave);
   ela só impede um RDO de sumir com fotos penduradas.
3. **Rota própria de upload**, `POST /api/obras/[id]/rdo/[rdoId]/photos`, em vez de um campo a mais no
   `POST /api/obras/[id]/files`: regras diferentes (2 MB, bytes, 20, limite do mês, trava do RDO).
4. **Trava sem versão.** Upload, remoção e exclusão tomam a trava da linha do RDO com
   `updateMany({ where: { id, status: "DRAFT" }, data: { updatedAt } })`. Não somam na `version`, senão cada foto
   derrubaria o salvamento automático do próprio editor em `conflict`. O snapshot continua certo: foto só muda em
   `DRAFT`, e toda mudança de status soma 1 na `version` (o `approve` exige a versão lida).
5. **Quem remove foto:** quem tem a tela, enquanto `DRAFT` (o mesmo de editar o texto do RDO).
6. **Dois erros de limite**, `count` (20 por RDO) e `quota` (limite do mês), para a mensagem dizer qual foi (a spec §9
   usa `count` para os dois).
7. **Data da foto** = `File.lastModified`, mandado à parte (na câmera do celular é a hora da foto; ler o EXIF pediria
   código ou biblioteca a mais). Aceita só instante entre 2000 e amanhã.
8. **PDF só em português**, como a proposta e o holerite. Sem miniaturas no servidor (não há biblioteca de imagem): a
   grade carrega a foto reduzida com `loading="lazy"`.
9. O limite do mês é contado dentro da trava do RDO, não da empresa: dois RDOs subindo juntos podem passar de 3.000 por
   uma ou duas fotos. É freio contra laço ou bug, não cobrança.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `src/lib/obras/photo-rules.ts` (novo) | constantes, tipo pelos bytes, tamanho na redução, data do aparelho, `RdoPhoto` (puro) |
| `src/lib/obras/dates.ts` | `brasiliaMonthStart` |
| `src/config/limits.ts` | `obraPhotosPerMonth: 3_000` |
| `scripts/check-obras.ts` | 4 casos novos |
| `prisma/schema.prisma` + migration `<data>_obras_rdo_photos` | `ObraFile.rdo` (RESTRICT), `Rdo.photos` |
| `scripts/check-isolation.ts` | caso 21 (foto) e ordem da limpeza |
| `src/app/api/obras/[id]/rdo/[rdoId]/photos/route.ts` (novo) | upload |
| `src/lib/queries/rdos.ts` | `listRdoPhotos` |
| `src/app/actions/rdo.ts` | `removeRdoPhoto`; `deleteRdo` com as fotos; `photoIds` no snapshot |
| `src/app/api/obras/[id]/files/[fileId]/route.ts` | só o comentário (fotos já passam por ela) |
| `src/lib/obras/rdo-document.ts` (novo) | HTML do RDO para impressão |
| `src/app/api/obras/[id]/rdo/[rdoId]/document/route.ts` (novo) | PDF do RDO |
| `scripts/check-documents.ts` | caso do RDO (escape e script único) |
| `src/lib/obras/compress-photo.ts` (novo) | redução no navegador |
| `src/components/obras/rdo-photos.tsx` (novo) | grade, envio em fila, nova tentativa, remoção |
| `src/components/obras/rdo-editor.tsx`, `src/app/[locale]/app/obras/[id]/rdo/[rdoId]/page.tsx` | fotos e botão PDF |
| `src/messages/*.json` | `obras.rdo.photos.*`, `obras.rdo.pdf` (25 chaves) |
| `src/lib/print-document.ts` | só o comentário do topo (três documentos) |
| guias 04/05/06, README §1/§7/§8, `CLAUDE.md`, spec §5 | documentação |

---

### Task 1: Puras — bytes, redução, data do aparelho, mês de Brasília, limite

**Files:** Create `src/lib/obras/photo-rules.ts`; Modify `src/lib/obras/dates.ts`, `src/config/limits.ts`,
`scripts/check-obras.ts`.

**Interfaces — Produces:**
- `RDO_PHOTOS_MAX = 20`, `PHOTO_MAX_BYTES = 2 * 1024 * 1024`, `PHOTO_MAX_SIDE = 1600`, `PHOTO_QUALITY = 0.7`
- `type PhotoMime = "image/jpeg" | "image/png" | "image/webp"`, `PHOTO_EXT: Record<PhotoMime, string>`
- `photoMimeFromBytes(b: Uint8Array): PhotoMime | null`
- `fitWithin(width: number, height: number, max: number): { width: number; height: number }`
- `takenAtFrom(raw: unknown, now?: Date): Date | null`
- `type RdoPhoto = { id: string; name: string; takenAt: string | null }` (ISO; vai à tela e ao PDF)
- `brasiliaMonthStart(now?: Date): Date`; `LIMITS.obraPhotosPerMonth`

- [ ] **Step 1: casos no `check:obras` (falham)** — imports no topo:

```ts
import { photoMimeFromBytes, fitWithin, takenAtFrom } from "../src/lib/obras/photo-rules";
```

e `brasiliaMonthStart` no import de `../src/lib/obras/dates`. Antes do `console.log` final:

```ts
check("photo type by the first bytes: JPEG, PNG and WebP; nothing else", () => {
  const b = (...xs: number[]) => Uint8Array.from(xs);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  assert.equal(photoMimeFromBytes(b(0xff, 0xd8, 0xff, 0xe0, 0, 0)), "image/jpeg");
  assert.equal(photoMimeFromBytes(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)), "image/png");
  assert.equal(photoMimeFromBytes(b(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBPVP8 "))), "image/webp");
  assert.equal(photoMimeFromBytes(b(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WAVEfmt "))), null);
  assert.equal(photoMimeFromBytes(b(...ascii("GIF89a"))), null);
  assert.equal(photoMimeFromBytes(b(...ascii("<html><script>"))), null);
  assert.equal(photoMimeFromBytes(b(0xff, 0xd8)), null);
  assert.equal(photoMimeFromBytes(b(0x89, 0x50, 0x4e, 0x47)), null); // PNG pede a assinatura inteira (8 bytes)
  assert.equal(photoMimeFromBytes(new Uint8Array(0)), null);
});

check("photo size on the device: longer side 1600, proportion kept, never enlarged", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(0, 0, 1600), { width: 1, height: 1 });
});

check("device date of a photo: kept when sane, null otherwise", () => {
  const now = new Date("2026-12-02T15:00:00Z");
  assert.equal(takenAtFrom(String(Date.UTC(2026, 11, 2, 12)), now)?.toISOString(), "2026-12-02T12:00:00.000Z");
  for (const raw of [null, "", "abc", "12.5", "-1", String(Date.UTC(1999, 0, 1)), String(now.getTime() + 2 * 86_400_000)]) {
    assert.equal(takenAtFrom(raw, now), null, String(raw));
  }
});

check("the Brasília month starts at 03:00 UTC of day 1 (23:30 on 30/11 in Brasília is still November)", () => {
  assert.equal(brasiliaMonthStart(new Date("2026-12-01T02:30:00Z")).toISOString(), "2026-11-01T03:00:00.000Z");
  assert.equal(brasiliaMonthStart(new Date("2026-12-01T03:00:00Z")).toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(brasiliaMonthStart(new Date("2027-01-15T12:00:00Z")).toISOString(), "2027-01-01T03:00:00.000Z");
});
```

No comentário do topo, acrescentar em "Covers:": "the photo type by its first bytes, the size on the device, the
device date and the start of the Brasília month".

- [ ] **Step 2:** `npm run check:obras` → falha (módulo `photo-rules` não existe).

- [ ] **Step 3: `src/lib/obras/photo-rules.ts`**

```ts
/**
 * Rules of the RDO photos (spec §5), pure: used by the upload route, the device-side reduction and check:obras.
 */
export const RDO_PHOTOS_MAX = 20;
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.7;

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";
export const PHOTO_EXT: Record<PhotoMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** A photo as the screen and the PDF get it (never the `private:` reference). `takenAt` is ISO. */
export type RdoPhoto = { id: string; name: string; takenAt: string | null };

/** The photo type by its first bytes (never only the declared type). Null for anything else. */
export function photoMimeFromBytes(b: Uint8Array): PhotoMime | null {
  const at = (sig: number[], off = 0) => b.length >= off + sig.length && sig.every((x, i) => b[off + i] === x);
  if (at([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Width and height with the longer side at most `max`, the proportion kept, never enlarged, at least 1 px. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * The device's date for a photo: `File.lastModified` in ms, sent apart because the reduction strips the EXIF. Null
 * unless it is a whole number between 2000-01-01 and one day after `now`.
 */
export function takenAtFrom(raw: unknown, now: Date = new Date()): Date | null {
  if (typeof raw !== "string" || !/^\d{1,15}$/.test(raw)) return null;
  const ms = Number(raw);
  if (ms < Date.UTC(2000, 0, 1) || ms > now.getTime() + 86_400_000) return null;
  return new Date(ms);
}
```

- [ ] **Step 4: `brasiliaMonthStart`** em `src/lib/obras/dates.ts`, depois de `isFutureDay`:

```ts
/** The instant the current Brasília month began: 00:00 of day 1 in Brasília = 03:00 UTC (no DST since 2019). */
export function brasiliaMonthStart(now: Date = new Date()): Date {
  return new Date(`${brasiliaDay(now).slice(0, 7)}-01T03:00:00Z`);
}
```

- [ ] **Step 5: limite** em `src/config/limits.ts` — no tipo, depois de `taskBoardColumnsMax`:

```ts
  /** RDO photos per org per Brasília month, removed ones included (a backstop against an upload loop or bug). */
  obraPhotosPerMonth: number;
```

e no valor, depois de `taskBoardColumnsMax: 20,`: `obraPhotosPerMonth: 3_000,`.

- [ ] **Step 6:** `npm run check:obras` → todos `✓` (4 novos); `npm run typecheck` limpo.
Commit `[Obras] - Adiciona as regras puras das fotos do RDO e o limite do mês`.

---

### Task 2: Chave estrangeira das fotos, migration, isolamento

**Files:** Modify `prisma/schema.prisma` (CRLF: editar respeitando a quebra de linha; **nunca** `prisma format`),
`scripts/check-isolation.ts`; Create `prisma/migrations/<data>_obras_rdo_photos/migration.sql`.

- [ ] **Step 1: caso 21 no `check:isolation`**, depois do caso 20 e antes do `console.log` final:

```ts
    // 21) An RDO photo is tenant-scoped, and a removal with org B's filter touches nothing.
    const photoA = await prisma.obraFile.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        rdoId: rdoA.id,
        kind: "PHOTO",
        name: "f.jpg",
        mime: "image/jpeg",
        size: 1,
        url: "private:iso/f.jpg",
      },
    });
    const photosB = await prisma.obraFile.count({ where: { organizationId: orgB.id, kind: "PHOTO" } });
    assert(photosB === 0, "RDO photo list scoped to org B excludes org A's photo");
    const wrongRemoval = await prisma.obraFile.updateMany({
      where: { id: photoA.id, organizationId: orgB.id },
      data: { deletedAt: new Date() },
    });
    assert(wrongRemoval.count === 0, "removing org A's photo with org B filter affects 0 rows");
```

- [ ] **Step 2: schema.** Em `ObraFile`, trocar o comentário do `rdoId` por
`/// RDO photos. FK RESTRICT: deleteRdo detaches them (rdoId null + deletedAt) before deleting the RDO.` e, depois de
`obra Obra @relation(...)`:

```prisma
  rdo  Rdo? @relation(fields: [rdoId], references: [id], onDelete: Restrict)
```

Em `Rdo`, depois de `equipment RdoEquipment[]`: `photos    ObraFile[]`.

- [ ] **Step 3: migration local** — host do `.env` = `localhost:5433` (conferir), depois
`npx --no-install prisma migrate dev --create-only --name obras_rdo_photos`. O SQL deve ter **só**:

```sql
-- AddForeignKey
ALTER TABLE "obra_files" ADD CONSTRAINT "obra_files_rdoId_fkey" FOREIGN KEY ("rdoId") REFERENCES "rdos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

Qualquer outra linha, pedido de reset, `DROP` ou `ALTER` de outra tabela: PARAR. `npm run db:migrate`; restaurar o
`migration_lock.toml` se só a quebra de linha mudar.

- [ ] **Step 4: limpeza do isolamento.** Rodar `npm run check:isolation`: a limpeza falha com P2003 (apaga `rdo` antes
das fotos). Mover o `prisma.obraFile.deleteMany(...)` para **antes** do `prisma.rdo.deleteMany(...)`, com o comentário
`// Photos first: obra_files.rdoId → rdos is RESTRICT.` Rodar de novo → caso 21 com 2 `✓` e o fim
"all checks passed".

- [ ] **Step 5:** `npm run typecheck`. Commit `[Obras] - Liga as fotos ao RDO com chave estrangeira`.

---

### Task 3: Servidor — upload, lista, remoção, exclusão do RDO, snapshot

**Files:** Create `src/app/api/obras/[id]/rdo/[rdoId]/photos/route.ts`; Modify `src/lib/queries/rdos.ts`,
`src/app/actions/rdo.ts`, `src/app/api/obras/[id]/files/[fileId]/route.ts`.

**Interfaces:**
- Consumes: Task 1 (`photo-rules`, `brasiliaMonthStart`, `LIMITS.obraPhotosPerMonth`), Task 2 (`Rdo.photos`).
- Produces: `POST /api/obras/[id]/rdo/[rdoId]/photos` (form-data `file`, `takenAt`) →
  `{ ok: true, photo: RdoPhoto }` | `{ ok: false, error: "forbidden"|"not_found"|"locked"|"size"|"invalid"|"type"|"count"|"quota"|"unknown" }`
  (401 texto puro sem sessão; 403; 404; 409 `locked`; 400; 500);
  `listRdoPhotos(organizationId: string, obraId: string, rdoId: string): Promise<RdoPhoto[]>`;
  `removeRdoPhoto(photoId: string): Promise<{ ok: true } | { ok: false; error: "unauthorized"|"not_found"|"locked"|"unknown" }>`.

- [ ] **Step 1: a rota de upload** `src/app/api/obras/[id]/rdo/[rdoId]/photos/route.ts`:

```ts
import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { deleteMedia, putPrivate } from "@/lib/storage/blob";
import { canUseScreen } from "@/lib/access";
import { declaredTooLarge } from "@/lib/http/upload-size";
import { LIMITS } from "@/config/limits";
import { brasiliaMonthStart } from "@/lib/obras/dates";
import {
  PHOTO_EXT,
  PHOTO_MAX_BYTES,
  RDO_PHOTOS_MAX,
  photoMimeFromBytes,
  takenAtFrom,
} from "@/lib/obras/photo-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status });

/**
 * Upload one photo to a DRAFT RDO (spec §5). Same gate as the Obras pages; the RDO must be of this obra and of the
 * caller's company. The type comes from the first bytes (JPEG, PNG or WebP) and must match the declared one. The row
 * is written under the RDO's row lock (an updateMany that only matches a DRAFT, without touching `version`): a
 * submission in between makes this `locked`, and two uploads to the same RDO count the 20 one after the other. The
 * month's limit counts every photo sent in the Brasília month, removed ones included (they stay with deletedAt).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; rdoId: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return json({ ok: false, error: "forbidden" }, 403);

  const { id, rdoId } = await params;
  const db = tenantDb(ctx.organizationId);
  const rdo = await db.rdo.findFirst({ where: { id: rdoId, obraId: id }, select: { status: true } });
  if (!rdo) return json({ ok: false, error: "not_found" }, 404);
  if (rdo.status !== "DRAFT") return json({ ok: false, error: "locked" }, 409);

  // Refused by the declared size before the body is read into memory (src/lib/http/upload-size.ts).
  if (declaredTooLarge(req, PHOTO_MAX_BYTES)) return json({ ok: false, error: "size" }, 400);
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
  if (!file) return json({ ok: false, error: "invalid" }, 400);
  if (file.size > PHOTO_MAX_BYTES) return json({ ok: false, error: "size" }, 400);

  const buffer = Buffer.from(await file.arrayBuffer());
  const mime = photoMimeFromBytes(buffer);
  const declared = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!mime || mime !== declared) return json({ ok: false, error: "type" }, 400);

  const monthStart = brasiliaMonthStart();
  const activeWhere = { rdoId, kind: "PHOTO" as const, deletedAt: null };
  const monthWhere = { kind: "PHOTO" as const, createdAt: { gte: monthStart } };
  // Cheap checks before storing anything; the transaction checks again under the lock.
  if ((await db.obraFile.count({ where: activeWhere })) >= RDO_PHOTOS_MAX) return json({ ok: false, error: "count" }, 400);
  if ((await db.obraFile.count({ where: monthWhere })) >= LIMITS.obraPhotosPerMonth) {
    return json({ ok: false, error: "quota" }, 400);
  }

  const key = `obras/${id}/rdo/${rdoId}/${randomUUID()}.${PHOTO_EXT[mime]}`;
  let storedRef: string | null = null;
  try {
    const stored = await putPrivate(key, buffer, mime);
    storedRef = stored.ref;
    const out = await db.$transaction(async (tx) => {
      const lock = await tx.rdo.updateMany({
        where: { id: rdoId, obraId: id, status: "DRAFT" },
        data: { updatedAt: new Date() },
      });
      if (lock.count === 0) return "locked" as const;
      if ((await tx.obraFile.count({ where: activeWhere })) >= RDO_PHOTOS_MAX) return "count" as const;
      if ((await tx.obraFile.count({ where: monthWhere })) >= LIMITS.obraPhotosPerMonth) return "quota" as const;
      return tx.obraFile.create({
        data: {
          organizationId: ctx.organizationId,
          obraId: id,
          rdoId,
          kind: "PHOTO",
          name: (file.name || "foto.jpg").slice(0, 200),
          mime,
          size: stored.size,
          url: stored.ref,
          takenAt: takenAtFrom(rawTakenAt),
          uploadedById: ctx.userId,
        },
        select: { id: true, name: true, takenAt: true },
      });
    });
    if (typeof out === "string") {
      await deleteMedia(stored.ref).catch(() => {});
      return json({ ok: false, error: out }, out === "locked" ? 409 : 400);
    }
    revalidatePath(`/app/obras/${id}/rdo/${rdoId}`);
    return json({ ok: true, photo: { id: out.id, name: out.name, takenAt: out.takenAt?.toISOString() ?? null } });
  } catch (error) {
    // The row failed after the file was stored: remove the file so it is not left orphaned in storage.
    if (storedRef) await deleteMedia(storedRef).catch(() => {});
    console.error("[obras] photo upload failed", error);
    return json({ ok: false, error: "unknown" }, 500);
  }
}
```

- [ ] **Step 2: `listRdoPhotos`** em `src/lib/queries/rdos.ts` (import `type RdoPhoto` de `@/lib/obras/photo-rules`),
depois de `getRdoView`:

```ts
/** The active photos of an RDO, oldest first (never the `private:` reference). */
export async function listRdoPhotos(organizationId: string, obraId: string, rdoId: string): Promise<RdoPhoto[]> {
  const rows = await tenantDb(organizationId).obraFile.findMany({
    where: { obraId, rdoId, kind: "PHOTO", deletedAt: null },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { id: true, name: true, takenAt: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, takenAt: r.takenAt?.toISOString() ?? null }));
}
```

- [ ] **Step 3: snapshot com as fotos** em `src/app/actions/rdo.ts`:
  - `RdoWithLines` passa a `include: { labor: true; equipment: true; obra: { select: { code: true } }; photos: { select: { id: true } } }`;
  - no `move`, o `include` do `findFirst` ganha
    `photos: { where: { organizationId: org, kind: "PHOTO", deletedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true } }`;
  - em `approvedSnapshot`, `photoIds: rdo.photos.map((p) => p.id),` e o comentário de cima perde "Photo ids come with
    the photos (PR 2b)".

- [ ] **Step 4: `removeRdoPhoto`** em `src/app/actions/rdo.ts` (import `deleteMedia` de `@/lib/storage/blob`), depois
de `reopenRdo`:

```ts
/**
 * Remove a photo of a DRAFT RDO (spec §5), by anyone with the screen (like editing the RDO). The row always stays,
 * with deletedAt (the month's limit still counts it, and the file route answers 404); the file leaves storage unless
 * an approval snapshot lists this photo (a photo added after the last approval and removed before the next one is in
 * no snapshot, so its file goes). Under the RDO's row lock: a submission in between makes this `locked`.
 */
export async function removeRdoPhoto(photoId: string): Promise<{ ok: true } | { ok: false; error: Err }> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const photo = await db.obraFile.findFirst({
      where: { id: photoId, kind: "PHOTO", deletedAt: null, rdoId: { not: null } },
      select: { rdoId: true, obraId: true, url: true },
    });
    if (!photo?.rdoId) return fail("not_found");
    const rdoId = photo.rdoId;
    const out = await db.$transaction(async (tx) => {
      const lock = await tx.rdo.updateMany({ where: { id: rdoId, status: "DRAFT" }, data: { updatedAt: new Date() } });
      if (lock.count === 0) return "locked" as const;
      const inSnapshot =
        (await tx.statusTransition.count({
          where: {
            entity: "Rdo",
            entityId: rdoId,
            to: "APPROVED",
            snapshot: { path: ["photoIds"], array_contains: [photoId] },
          },
        })) > 0;
      const gone = await tx.obraFile.updateMany({
        where: { id: photoId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (gone.count === 0) return "not_found" as const;
      return inSnapshot ? ("keep" as const) : ("drop" as const);
    });
    if (out === "locked" || out === "not_found") return fail(out);
    if (out === "drop") await deleteMedia(photo.url).catch(() => {});
    revalidateRdo(photo.obraId, rdoId);
    return { ok: true };
  } catch (error) {
    console.error("[rdo] remove photo failed", error);
    return fail("unknown");
  }
}
```

Se o filtro de JSON (`path` + `array_contains`) não rodar no engine `client` (erro no ponta a ponta, casos 8, 9 e 9b),
trocar `inSnapshot` por "existe aprovação depois da foto": ler `createdAt` da foto no `findFirst` e contar
`{ entity: "Rdo", entityId: rdoId, to: "APPROVED", createdAt: { gt: photo.createdAt } }`. Dá o mesmo resultado aqui
(a foto ativa agora esteve ativa em toda aprovação posterior a ela) e vai registrado no PR.

- [ ] **Step 5: `deleteRdo` com as fotos** — trocar o miolo do `try` (depois do `forbidden`) por:

```ts
    const now = new Date();
    // Under the RDO's row lock: an upload waiting on it finds no RDO and removes its own file.
    const files = await db.$transaction(async (tx) => {
      const lock = await tx.rdo.updateMany({ where: { id, submittedAt: null }, data: { updatedAt: now } });
      if (lock.count === 0) return null;
      const photos = await tx.obraFile.findMany({ where: { rdoId: id, deletedAt: null }, select: { url: true } });
      // The rows stay (the month's limit counts them), detached: obra_files.rdoId → rdos is RESTRICT.
      await tx.obraFile.updateMany({ where: { rdoId: id, deletedAt: null }, data: { deletedAt: now } });
      await tx.obraFile.updateMany({ where: { rdoId: id }, data: { rdoId: null } });
      await tx.rdo.deleteMany({ where: { id, submittedAt: null } });
      return photos;
    });
    if (!files) return fail("locked");
    // Never submitted = never approved: no snapshot points to these files.
    for (const f of files) await deleteMedia(f.url).catch(() => {});
    revalidateRdo(rdo.obraId);
    return { ok: true, obraId: rdo.obraId };
```

e o comentário da função ganha: "Its photos stay as removed rows (deletedAt, detached) and their files leave storage."

- [ ] **Step 6: rota de arquivo** — só o comentário: "A file of an obra: a document or an RDO photo." (tirar "from
PR 2 on").

- [ ] **Step 7:** `npm run typecheck && npm run lint`. Commit
`[Obras] - Adiciona o envio, a remoção e o snapshot das fotos do RDO`.

---

### Task 4: PDF do RDO

**Files:** Create `src/lib/obras/rdo-document.ts`, `src/app/api/obras/[id]/rdo/[rdoId]/document/route.ts`; Modify
`scripts/check-documents.ts`.

**Interfaces — Produces:** `renderRdoDocument(d: RdoDocumentData, opts?: { autoPrint?: boolean }): string`;
`GET /api/obras/[id]/rdo/[rdoId]/document[?format=pdf]` (401/403/404, 200 com `documentHtmlHeaders()`).

- [ ] **Step 1: caso no `check:documents` (falha)** — imports `renderRdoDocument`, `type RdoDocumentData` de
`@/lib/obras/rdo-document` e `EMPTY_RDO` de `@/lib/validations/rdo`; antes do resumo final:

```ts
check("RDO document: every value escaped, only the auto-print script, photos from the private route", () => {
  const hostile = "<img src=x onerror=alert(1)>";
  const data: RdoDocumentData = {
    orgName: "<b>Org</b>",
    obra: {
      id: "o1",
      code: "0001/26",
      name: hostile,
      artNumber: null,
      street: null,
      number: null,
      complement: null,
      neighborhood: null,
      city: "São Paulo",
      uf: "SP",
      companyName: '"><svg onload=alert(1)>',
      technicalLeadName: null,
      foremanName: null,
    },
    rdo: {
      number: 3,
      status: "APPROVED",
      values: {
        ...EMPTY_RDO,
        date: "2026-12-02",
        activitiesDone: "<script>alert(1)</script>",
        labor: [{ supplierId: "", companyName: "", role: hostile, quantity: 2 }],
      },
      approvedAt: new Date("2026-12-02T18:00:00Z"),
      approvedByName: "<i>Ana</i>",
      history: [{ to: "SUBMITTED", createdAt: new Date("2026-12-02T17:00:00Z"), userName: "Bruno" }],
    },
    photos: [{ id: "p1", name: hostile, takenAt: "2026-12-02T15:00:00.000Z" }],
  };
  const printed = renderRdoDocument(data, { autoPrint: true });
  assert.equal(printed.match(/<script\b/gi)?.length, 1);
  assert.ok(printed.includes(AUTO_PRINT_SCRIPT));
  for (const raw of ["<img src=x", "<svg", "<script>alert", "<b>Org", "<i>Ana"]) assert.ok(!printed.includes(raw), raw);
  assert.ok(printed.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(printed.includes('src="/api/obras/o1/files/p1"'));
  assert.ok(printed.includes("Aprovado por &lt;i&gt;Ana&lt;/i&gt;"));
  assert.equal(renderRdoDocument(data).match(/<script\b/gi), null);
});
```

No comentário do topo: "(proposal, payslip and RDO)" e "a rendered RDO with hostile values carries only that script".

- [ ] **Step 2:** `npm run check:documents` → falha (módulo não existe).

- [ ] **Step 3: `src/lib/obras/rdo-document.ts`**

```ts
import "server-only";
import { AUTO_PRINT_SCRIPT } from "@/lib/print-document";
import { formatDay } from "@/lib/obras/dates";
import type { RdoFormValues } from "@/lib/validations/rdo";
import type { RdoPhoto } from "@/lib/obras/photo-rules";

/**
 * Print-ready HTML of one RDO (A4), served by /api/obras/[id]/rdo/[rdoId]/document with DOCUMENT_CSP. Portuguese
 * only, like the proposal and the payslip. Every value is escaped; the photos load from the private-file route of
 * the obra (same origin, `img-src 'self'`). The fields are a subset of getObra + getRdoView, so a check builds one.
 */
export type RdoDocumentData = {
  orgName: string;
  obra: {
    id: string;
    code: string;
    name: string;
    artNumber: string | null;
    street: string | null;
    number: string | null;
    complement: string | null;
    neighborhood: string | null;
    city: string | null;
    uf: string | null;
    companyName: string | null;
    technicalLeadName: string | null;
    foremanName: string | null;
  };
  rdo: {
    number: number;
    status: string;
    values: RdoFormValues;
    approvedAt: Date | null;
    approvedByName: string | null;
    history: { to: string; createdAt: Date; userName: string | null }[];
  };
  photos: RdoPhoto[];
};

const WEATHER: Record<string, string> = { CLEAR: "Claro", CLOUDY: "Nublado", RAIN: "Chuva", STORM: "Tempestade" };
const STATUS: Record<string, string> = { DRAFT: "Rascunho", SUBMITTED: "Aguardando aprovação", APPROVED: "Aprovado" };
const PERIODS = [
  ["Manhã", "weatherMorning", "workableMorning"],
  ["Tarde", "weatherAfternoon", "workableAfternoon"],
  ["Noite", "weatherNight", "workableNight"],
] as const;
const TEXTS = [
  ["activitiesDone", "Atividades executadas"],
  ["activitiesStopped", "Atividades paralisadas"],
  ["materialsReceived", "Materiais recebidos"],
  ["materialsUsed", "Materiais utilizados"],
  ["visits", "Visitas"],
  ["comments", "Comentários"],
] as const;

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
const multiline = (s: string) => esc(s).replace(/\r?\n/g, "<br>");
const when = (d: Date | string) =>
  new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const yesNo = (b: boolean | null) => (b == null ? "—" : b ? "Sim" : "Não");
const num = (n: number | null) => (n == null ? "—" : n.toLocaleString("pt-BR"));

function table(head: string[], rows: string[][]): string {
  const th = head.map((h) => `<th>${esc(h)}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

export function renderRdoDocument(d: RdoDocumentData, opts: { autoPrint?: boolean } = {}): string {
  const { obra: o, rdo } = d;
  const v = rdo.values;
  const address = [
    [o.street, o.number].filter(Boolean).join(", "),
    o.complement,
    o.neighborhood,
    [o.city, o.uf].filter(Boolean).join("/"),
  ]
    .filter((s) => s && s.trim())
    .join(" · ");
  const info = (
    [
      ["Obra", `${o.code} · ${o.name}`],
      ["Cliente", o.companyName],
      ["Endereço", address],
      ["ART", o.artNumber],
      ["Responsável técnico", o.technicalLeadName],
      ["Encarregado", o.foremanName],
    ] as [string, string | null][]
  ).filter(([, x]) => x && x.trim());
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
  const photos = d.photos.length
    ? `<div class="photos">${d.photos
        .map(
          (p) =>
            `<figure><img src="/api/obras/${esc(encodeURIComponent(o.id))}/files/${esc(encodeURIComponent(p.id))}"` +
            ` alt="${esc(p.name)}"><figcaption>${esc(p.takenAt ? `Do aparelho: ${when(p.takenAt)}` : p.name)}</figcaption></figure>`,
        )
        .join("")}</div>`
    : `<p class="empty">Sem fotos.</p>`;
  const signatures = [
    sent ? `Enviado por ${esc(sent.userName ?? "—")} em ${esc(when(sent.createdAt))}` : null,
    rdo.approvedAt ? `Aprovado por ${esc(rdo.approvedByName ?? "—")} em ${esc(when(rdo.approvedAt))}` : null,
  ]
    .filter(Boolean)
    .join("<br>");

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>RDO nº ${esc(rdo.number)} · ${esc(o.code)} · ${esc(formatDay(v.date))}</title>
<style>
*{box-sizing:border-box}body{margin:0;font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1a1a1a;background:#f4f4f5}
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
@media print{@page{size:A4;margin:12mm}body{background:#fff}.sheet{max-width:none;margin:0;padding:0;box-shadow:none}}
</style></head><body><div class="sheet">
<header><div><div class="sub">${esc(d.orgName)}</div><h1>Relatório Diário de Obra nº ${esc(rdo.number)}</h1><div class="sub">${esc(formatDay(v.date))}</div></div><span class="status">${esc(STATUS[rdo.status] ?? rdo.status)}</span></header>
<dl>${info.map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join("")}</dl>
<h2>Clima e horário</h2>${weather}${hours}
<h2>Mão de obra</h2>${labor}
<h2>Equipamentos</h2>${equipment}
${texts ? `<h2>Atividades e registros</h2>${texts}` : ""}
<h2>Fotos</h2>${photos}
${signatures ? `<footer>${signatures}</footer>` : ""}
</div>${opts.autoPrint ? AUTO_PRINT_SCRIPT : ""}</body></html>`;
}
```

- [ ] **Step 4: a rota** `src/app/api/obras/[id]/rdo/[rdoId]/document/route.ts`:

```ts
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { getObra } from "@/lib/queries/obras";
import { getRdoView, listRdoPhotos } from "@/lib/queries/rdos";
import { renderRdoDocument } from "@/lib/obras/rdo-document";
import { documentHtmlHeaders } from "@/lib/print-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The RDO as a print page (spec §3). `?format=pdf` opens the print dialog (Save as PDF); without it, the page only.
 * Same gate as the RDO page, checked before any read; another company's RDO is 404. No contract value in it.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; rdoId: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return new Response("Forbidden", { status: 403 });

  const { id, rdoId } = await params;
  const rdo = await getRdoView(ctx.organizationId, id, rdoId);
  if (!rdo) return new Response("Not found", { status: 404 });
  const [obra, photos] = await Promise.all([
    getObra(ctx.organizationId, id),
    listRdoPhotos(ctx.organizationId, id, rdoId),
  ]);
  if (!obra) return new Response("Not found", { status: 404 });

  const autoPrint = new URL(req.url).searchParams.get("format") === "pdf";
  const html = renderRdoDocument({ orgName: ctx.organization.name, obra, rdo, photos }, { autoPrint });
  return new Response(html, { headers: documentHtmlHeaders() });
}
```

- [ ] **Step 5: comentário do `src/lib/print-document.ts`** (ajuste 6 do auditor), que passa a valer para três
documentos:

```ts
/**
 * The HTML documents the app serves itself as whole pages: the proposal (/api/proposals/[id]/document), the
 * payslip (/api/hr/payroll/items/[id]/payslip) and the RDO (/api/obras/[id]/rdo/[rdoId]/document). All of them may
 * carry the auto-print script below, and all are served with DOCUMENT_CSP, which runs that script and no other.
 */
```

- [ ] **Step 6:** `npm run check:documents` → todos `✓`; `npm run typecheck`. Commit
`[Obras] - Adiciona o PDF do RDO`.

---

### Task 5: Tela — redução no aparelho, grade de fotos, botão PDF, i18n

**Files:** Create `src/lib/obras/compress-photo.ts`, `src/components/obras/rdo-photos.tsx`; Modify
`src/components/obras/rdo-editor.tsx`, `src/app/[locale]/app/obras/[id]/rdo/[rdoId]/page.tsx`, `src/messages/pt.json`,
`src/messages/en.json`.

**Interfaces — Consumes:** Task 1 (`fitWithin`, constantes, `RdoPhoto`), Task 3 (rota de upload, `listRdoPhotos`,
`removeRdoPhoto`), Task 4 (rota do PDF).

- [ ] **Step 1: `src/lib/obras/compress-photo.ts`** (só navegador):

```ts
import { PHOTO_MAX_BYTES, PHOTO_MAX_SIDE, PHOTO_QUALITY, fitWithin } from "@/lib/obras/photo-rules";

/** Why a photo could not be prepared on the device: not decodable (HEIC on some browsers) or too big even reduced. */
export class PhotoError extends Error {
  constructor(readonly code: "decode" | "size") {
    super(code);
  }
}

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

/** createImageBitmap first (respects the EXIF orientation); an <img> as fallback (Safari decodes HEIC there). */
async function decode(file: File): Promise<Decoded> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }
}

/**
 * The photo reduced on the device (spec §5): longer side PHOTO_MAX_SIDE, JPEG at PHOTO_QUALITY (0.5 if it still
 * passes PHOTO_MAX_BYTES), on white (a transparent PNG would turn black). The original never leaves the device.
 */
export async function compressPhoto(file: File): Promise<Blob> {
  let img: Decoded;
  try {
    img = await decode(file);
  } catch {
    throw new PhotoError("decode");
  }
  try {
    const { width, height } = fitWithin(img.width, img.height, PHOTO_MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    if (!g) throw new PhotoError("decode");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, width, height);
    g.drawImage(img.source, 0, 0, width, height);
    for (const quality of [PHOTO_QUALITY, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (!blob) throw new PhotoError("decode");
      if (blob.size <= PHOTO_MAX_BYTES) return blob;
    }
    throw new PhotoError("size");
  } finally {
    img.close();
  }
}
```

- [ ] **Step 2: `src/components/obras/rdo-photos.tsx`**

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Camera, ImagePlus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { compressPhoto, PhotoError } from "@/lib/obras/compress-photo";
import { RDO_PHOTOS_MAX, type RdoPhoto } from "@/lib/obras/photo-rules";
import { removeRdoPhoto } from "@/app/actions/rdo";

type Sent = { ok: true; photo: RdoPhoto } | { ok: false; error: string; retry: boolean };
type Failed = { key: number; name: string; error: string; blob: Blob | null; takenAt: number | null };

const RETRY_WAIT_MS = [2000, 5000];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jpgName = (name: string) => `${(name || "foto").replace(/\.[^.]+$/, "").slice(0, 100) || "foto"}.jpg`;
const shortWhen = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

async function sendOnce(url: string, blob: Blob, name: string, takenAt: number | null): Promise<Sent> {
  const fd = new FormData();
  fd.append("file", new File([blob], name, { type: blob.type }));
  if (takenAt != null) fd.append("takenAt", String(takenAt));
  try {
    const res = await fetch(url, { method: "POST", body: fd });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; photo?: RdoPhoto; error?: string } | null;
    if (res.ok && data?.ok && data.photo) return { ok: true, photo: data.photo };
    return {
      ok: false,
      error: data?.error ?? (res.status === 401 ? "unauthorized" : "unknown"),
      retry: res.status >= 500,
    };
  } catch {
    return { ok: false, error: "network", retry: true };
  }
}

/** One photo, with two more tries when the network or the server failed (never after a refusal). */
async function send(url: string, blob: Blob, name: string, takenAt: number | null): Promise<Sent> {
  let r = await sendOnce(url, blob, name, takenAt);
  for (const ms of RETRY_WAIT_MS) {
    if (r.ok || !r.retry) return r;
    await wait(ms);
    r = await sendOnce(url, blob, name, takenAt);
  }
  return r;
}

/**
 * The photos of an RDO (spec §5): reduced on the device and sent one at a time, apart from the form's autosave. Two
 * ways in, the same queue: "Take photo" opens the camera (`capture`, one at a time; some Android versions show only
 * the system photo picker for a plain `multiple` input) and "From gallery" picks several. A photo that failed on the
 * network keeps its reduced copy in memory for "Try again", and leaving the page while photos are going up or
 * waiting for that asks first. Added and removed only while DRAFT (the server checks again). `onBusy` lets the
 * editor hold the submission while photos are still going up.
 */
export function RdoPhotos({
  obraId,
  rdoId,
  initial,
  editable,
  onBusy,
}: {
  obraId: string;
  rdoId: string;
  initial: RdoPhoto[];
  editable: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const t = useTranslations("obras.rdo.photos");
  const confirm = useConfirm();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const active = useRef(initial.length);
  const [photos, setPhotos] = useState(initial);
  const [failed, setFailed] = useState<Failed[]>([]);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const uploadUrl = `/api/obras/${obraId}/rdo/${rdoId}/photos`;
  const fileUrl = (id: string) => `/api/obras/${obraId}/files/${id}`;

  useEffect(() => onBusy(progress !== null), [progress, onBusy]);

  // Photos going up or waiting for "Try again" would be lost on leaving: ask first (ajuste 3 do auditor).
  const unsent = progress !== null || failed.some((f) => f.blob);
  useEffect(() => {
    if (!unsent) return;
    const leave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [unsent]);

  function fail(name: string, error: string, blob: Blob | null = null, takenAt: number | null = null) {
    setFailed((f) => [...f, { key: ++seq.current, name, error, blob, takenAt }]);
  }

  async function upload(blob: Blob, name: string, takenAt: number | null) {
    const r = await send(uploadUrl, blob, name, takenAt);
    if (r.ok) {
      active.current += 1;
      setPhotos((p) => [...p, r.photo]);
    } else {
      fail(name, r.error, r.retry ? blob : null, takenAt);
    }
  }

  async function onPick(el: HTMLInputElement) {
    const files = Array.from(el.files ?? []);
    el.value = ""; // the same file can be picked again
    if (files.length === 0 || progress) return;
    setMessage(null);
    for (const [i, file] of files.entries()) {
      setProgress({ current: i + 1, total: files.length });
      if (active.current >= RDO_PHOTOS_MAX) {
        fail(file.name, "count");
        continue;
      }
      let blob: Blob;
      try {
        blob = await compressPhoto(file);
      } catch (error) {
        fail(file.name, error instanceof PhotoError ? error.code : "decode");
        continue;
      }
      await upload(blob, jpgName(file.name), Number.isFinite(file.lastModified) ? file.lastModified : null);
    }
    setProgress(null);
  }

  async function retry(f: Failed) {
    if (!f.blob || progress) return;
    setFailed((x) => x.filter((y) => y.key !== f.key));
    setProgress({ current: 1, total: 1 });
    await upload(f.blob, f.name, f.takenAt);
    setProgress(null);
  }

  async function remove(id: string) {
    const ok = await confirm({ description: t("removeConfirm"), confirmLabel: t("remove"), variant: "danger" });
    if (!ok) return;
    const r = await removeRdoPhoto(id);
    if (r.ok) {
      active.current -= 1;
      setPhotos((p) => p.filter((x) => x.id !== id));
    } else {
      setMessage(t(`error.${r.error}`));
    }
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">
          {t("title")} · {photos.length}/{RDO_PHOTOS_MAX}
        </h2>
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <input
              ref={camera}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(e) => void onPick(e.currentTarget)}
            />
            <input
              ref={gallery}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => void onPick(e.currentTarget)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={progress !== null || photos.length >= RDO_PHOTOS_MAX}
              onClick={() => camera.current?.click()}
            >
              <Camera className="size-4" />
              {t("camera")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={progress !== null || photos.length >= RDO_PHOTOS_MAX}
              onClick={() => gallery.current?.click()}
            >
              <ImagePlus className="size-4" />
              {t("gallery")}
            </Button>
          </div>
        ) : null}
      </div>
      {editable ? <p className="mb-3 text-xs text-muted-foreground">{t("hint")}</p> : null}
      {progress ? (
        <p role="status" className="mb-2 text-xs text-muted-foreground">
          {t("sending", progress)}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="mb-2 text-xs text-destructive">
          {message}
        </p>
      ) : null}
      {failed.length > 0 ? (
        <ul className="mb-3 flex flex-col gap-1">
          {failed.map((f) => (
            <li key={f.key} className="flex flex-wrap items-center gap-2 text-xs text-amber-600">
              <span>{t("failed", { name: f.name, reason: t(`error.${f.error}`) })}</span>
              {f.blob ? (
                <button type="button" className="underline" disabled={progress !== null} onClick={() => void retry(f)}>
                  {t("retry")}
                </button>
              ) : null}
              <button
                type="button"
                aria-label={t("dismiss")}
                onClick={() => setFailed((x) => x.filter((y) => y.key !== f.key))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {photos.map((p) => (
            <li key={p.id} className="relative overflow-hidden rounded-lg border border-border">
              <a href={fileUrl(p.id)} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- private file behind the authenticated route */}
                <img src={fileUrl(p.id)} alt={p.name} loading="lazy" className="aspect-square w-full object-cover" />
              </a>
              {p.takenAt ? (
                <span className="absolute inset-x-0 bottom-0 bg-black/50 px-1.5 py-0.5 text-[10px] text-white">
                  {t("takenAt", { when: shortWhen(p.takenAt) })}
                </span>
              ) : null}
              {editable ? (
                <button
                  type="button"
                  aria-label={t("remove")}
                  onClick={() => void remove(p.id)}
                  className="absolute right-1 top-1 rounded-full bg-black/60 p-1.5 text-white"
                >
                  <Trash2 className="size-3.5" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
```

Se o lint do React Compiler recusar o `setState`/callback no efeito do `onBusy`, trocar o `useEffect` por chamadas
diretas `onBusy(true)` no começo de `onPick`/`retry` e `onBusy(false)` no fim (o mesmo efeito, sem efeito).

- [ ] **Step 3: editor** (`rdo-editor.tsx`):
  - imports: `FileDown` no `lucide-react`; `RdoPhotos` de `@/components/obras/rdo-photos`; `type RdoPhoto` de
    `@/lib/obras/photo-rules`;
  - props: `photos: RdoPhoto[]`;
  - estado: `const [photosBusy, setPhotosBusy] = useState(false);`;
  - no cabeçalho, depois do selo de status:

```tsx
          <a
            href={`/api/obras/${rdo.obraId}/rdo/${rdo.id}/document?format=pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted"
          >
            <FileDown className="size-3.5" />
            {t("pdf")}
          </a>
```

  - depois do `fieldset` de "Atividades e registros" e antes do histórico:

```tsx
      <RdoPhotos obraId={rdo.obraId} rdoId={rdo.id} initial={photos} editable={editable} onBusy={setPhotosBusy} />
```

  - no botão de cada movimento, `disabled={busy || (m === "submit" && (!!stale || photosBusy))}`.

- [ ] **Step 4: página** (`.../rdo/[rdoId]/page.tsx`): `listRdoPhotos` entra no `Promise.all` (depois do
`guardArea`, que continua antes de qualquer leitura) e vai como `photos={photos}` ao `RdoEditor`.

- [ ] **Step 5: i18n** — em `obras.rdo`, as chaves abaixo (pt / en), por script que respeite a ordem e a quebra de
linha dos dois arquivos:

| Chave | pt | en |
|---|---|---|
| `pdf` | PDF | PDF |
| `photos.title` | Fotos | Photos |
| `photos.hint` | Até 20 por RDO. As fotos são reduzidas no aparelho antes de subir. | Up to 20 per report. Photos are reduced on the device before uploading. |
| `photos.camera` | Tirar foto | Take photo |
| `photos.gallery` | Da galeria | From gallery |
| `photos.empty` | Nenhuma foto ainda. | No photos yet. |
| `photos.sending` | Enviando {current} de {total}… | Sending {current} of {total}… |
| `photos.remove` | Remover foto | Remove photo |
| `photos.removeConfirm` | Remover esta foto do RDO? | Remove this photo from the report? |
| `photos.retry` | Tentar de novo | Try again |
| `photos.dismiss` | Fechar | Dismiss |
| `photos.failed` | {name}: {reason} | {name}: {reason} |
| `photos.takenAt` | Do aparelho: {when} | Device: {when} |
| `photos.error.type` | Esse arquivo não é uma foto aceita (JPEG, PNG ou WebP). | This file is not an accepted photo (JPEG, PNG or WebP). |
| `photos.error.decode` | Não foi possível ler esta foto no aparelho. Tire de novo ou envie em JPEG. | This photo could not be read on the device. Take it again or send a JPEG. |
| `photos.error.size` | A foto passa de 2 MB mesmo reduzida. | The photo is over 2 MB even reduced. |
| `photos.error.count` | Este RDO já tem 20 fotos. Remova uma para enviar outra. | This report already has 20 photos. Remove one to add another. |
| `photos.error.quota` | A empresa chegou ao limite de fotos deste mês. | The company reached this month's photo limit. |
| `photos.error.locked` | Este RDO não está mais em rascunho: as fotos não mudam. | This report is no longer a draft: its photos can't change. |
| `photos.error.invalid` | Escolha uma foto para enviar. | Choose a photo to send. |
| `photos.error.not_found` | RDO ou foto não encontrado. | Report or photo not found. |
| `photos.error.forbidden` | Você não tem acesso às obras. | You don't have access to construction sites. |
| `photos.error.unauthorized` | Sua sessão expirou ou você perdeu o acesso às obras. Entre de novo. | Your session expired or you lost access to construction sites. Sign in again. |
| `photos.error.network` | Sem conexão. A foto não subiu. | No connection. The photo was not sent. |
| `photos.error.unknown` | Não foi possível enviar agora. Tente de novo. | Could not send right now. Try again. |

25 chaves novas de cada lado (3926 → 3951); conferir a paridade com o script de contagem.

- [ ] **Step 6:** as cinco checagens + `check:obras` + `check:documents` + `check:page-guards`. Commit
`[Obras] - Adiciona as fotos e o botão de PDF na tela do RDO`.

---

### Task 6: Ponta a ponta local, mutações, tela no celular, documentação, PR

- [ ] **Step 1: `scratchpad/obras-rdo-fotos-e2e.ts`** — no molde do `obras-rdo-e2e.ts` (mesmas pessoas e empresas,
id fixo da empresa A, sessão por `sealSession`, actions pelo id do manifesto, dados só no Postgres local e apagados no
fim; a limpeza apaga `obraFile` **antes** de `rdo`). O servidor local sobe sem `SUPABASE_*` no `.env` (conferido: 0),
então os arquivos vão para `.media-private/`. Ajudantes:

```ts
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(400, 1)]);
async function photo(cookie: string, obraId: string, rdoId: string, body: Buffer, type = "image/jpeg", name = "f.jpg") {
  const fd = new FormData();
  fd.append("file", new Blob([body], { type }), name);
  fd.append("takenAt", String(Date.now() - 60_000));
  const r = await fetch(`${BASE}/api/obras/${obraId}/rdo/${rdoId}/photos`, { method: "POST", headers: { cookie, Origin: BASE }, body: fd });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; photo?: { id: string } } };
}
const onDisk = (ref: string) => existsSync(path.join(REPO, ".media-private", ref.replace(/^private:/, "")));
```

Verificações:
1. o membro sobe um JPEG num RDO em rascunho → 200; a linha é `PHOTO`, `url` `private:obras/<obra>/rdo/<rdo>/…`,
   `takenAt` gravado; o arquivo está no disco; abre pela rota de arquivo com `image/jpeg` e `inline`;
2. bytes de HTML declarados `image/jpeg` → `type`; PNG declarado `image/jpeg` → `type`; acima de 2 MB → `size`; sem
   arquivo → `invalid`;
3. RDO de outra empresa → 404; membro sem a tela → 403; sem sessão → 401; obra trocada na URL (RDO da obra 1 pela
   obra 2) → 404;
4. com 20 ativas, a 21ª → `count`; remove uma e sobe outra → 200 (a removida não conta nas 20);
5. a removida (RDO nunca aprovado): linha com `deletedAt`, arquivo **fora** do disco, rota de arquivo → 404;
6. limite do mês: com as linhas da empresa completadas até 3.000 **por lápides** (`createMany` de `PHOTO` com
   `deletedAt` e `createdAt` agora) → `quota`; apagadas as lápides do teste, volta a subir;
7. o membro envia o RDO; subir foto → 409 `locked`; remover foto → `locked`;
8. o dono aprova → o snapshot tem `photoIds` igual às fotos ativas, na ordem de envio;
9. o dono reabre; o membro remove uma foto → `deletedAt`, mas o arquivo **continua** no disco (o snapshot aponta para
   ele), e a rota de arquivo → 404;
   9b. no mesmo RDO reaberto, o membro sobe uma foto nova e a remove → o arquivo **sai** do disco (nenhum snapshot a
   lista);
10. `removeRdoPhoto` com a foto de outra empresa → `not_found`; membro sem a tela → `unauthorized`;
11. excluir um RDO nunca enviado com 2 fotos → o RDO some; as duas linhas ficam com `deletedAt` e `rdoId` nulo; os
    arquivos saem do disco; a contagem do mês continua com elas;
12. PDF: `?format=pdf` → 200, `Content-Security-Policy` com `script-src 'sha256-`, o número do RDO, uma função da mão
    de obra, `src="/api/obras/<obra>/files/<foto ativa>"` e **sem** o id da removida; sem `format` → sem `<script`;
    outra empresa → 404; sem a tela → 403; sem sessão → 401;
13. a página do RDO traz os ids das fotos ativas e não o da removida, nem `private:`.

- [ ] **Step 2: mutações** (uma por vez, `git checkout --` depois, e conferir a quebra de linha do arquivo):
  - sem `status: "DRAFT"` na trava do upload → falha o 7;
  - sem a conferência dos bytes (`mime` = declarado) → falha o 2;
  - sem `deletedAt: null` na contagem das 20 → falha o 4;
  - com `deletedAt: null` na contagem do mês → falha o 6;
  - sem o `inSnapshot` (sempre apaga o arquivo) → falha o 9;
  - sem o `photoIds` no snapshot (lista vazia) → falha o 8;
  - sem `status: "DRAFT"` na trava do `removeRdoPhoto` → falha o 7.

- [ ] **Step 3: tela no celular (360 px)** no Chrome de automação, **só com a autorização do Eduardo** e no servidor
local: abrir um RDO de teste, subir 2 fotos de verdade pela galeria (uma grande, para ver a redução), remover uma,
abrir o PDF. Prints em `scratchpad/prints/obras/`. O PR registra que esse teste **não prova a câmera** (o
`capture="environment"`): quem prova é o celular de verdade, no canteiro.

- [ ] **Step 4: documentação**
  - guia 05: na "Rota que entrega um arquivo privado", as fotos do RDO pela mesma rota; o upload de foto
    (`POST /api/obras/[id]/rdo/[rdoId]/photos`): tela antes da linha, RDO pelo `tenantDb` e da obra da URL, bytes
    conferidos, 2 MB, 20 ativas, limite do mês, trava do RDO; na "Rota que devolve uma página HTML inteira", o PDF do
    RDO (`/api/obras/[id]/rdo/[rdoId]/document`, tela `obras`);
  - guia 04: no parágrafo do RDO, as fotos (quem tem a tela sobe e remove em `DRAFT`; a remoção deixa a linha com
    `deletedAt`; o arquivo só fica se um snapshot de aprovação lista a foto; `photoIds` no snapshot;
    `obraPhotosPerMonth` em `limits.ts`);
  - guia 06: `check:obras` (bytes, redução, data do aparelho, mês de Brasília) e `check:documents` (o RDO);
  - README §1 (linha do módulo Obras: "Obras, documentos e o diário de obra (RDO) com fotos e PDF"), §7 (fotos e PDF no
    lugar de "fotos e PDF vêm no PR 2b") e §8:

```markdown
**Antes do merge da branch `feature/obras-rdo-fotos` (módulo Obras, PR 2b: fotos e PDF do RDO):**
- Num editor do SQL Editor, conferir `SELECT count(*) FROM obra_files WHERE "rdoId" IS NOT NULL;` (deve dar 0).
- Aplicar `prisma/migrations/<data>_obras_rdo_photos/migration.sql` num editor vazio, entre `BEGIN;` e `COMMIT;`.
- Ela só acrescenta a chave `obra_files_rdoId_fkey` (`obra_files.rdoId` → `rdos.id`, RESTRICT): não cria nem apaga
  tabela. Conferir num editor separado com
  `SELECT conname FROM pg_constraint WHERE conname = 'obra_files_rdoId_fkey';` (1 linha) e pôr o label
  `migration-aplicada` no PR.
- Sem ela, o app funciona igual: a chave é proteção a mais.
```

  - `CLAUDE.md`: "3926 hoje" → "3951 hoje";
  - spec §5, "Remover foto": a linha sempre fica com `deletedAt`; o arquivo sai do armazenamento quando nenhum snapshot
    de aprovação lista a foto; excluir RDO nunca enviado desliga as fotos (`rdoId` nulo) e apaga os arquivos. §9: `count` (20) e
    `quota` (mês).

- [ ] **Step 5:** as cinco checagens + `check:obras` + `check:documents` + `check:page-guards`; push; PR em rascunho
com o que a migration faz, a contagem de chaves, o resultado do ponta a ponta e das mutações, e a seção "Para depois,
se o teste no canteiro pedir" com as três notas do auditor (abaixo); auditor.

---

## Ajustes do auditor (aprovação de c532925)

As 9 decisões foram aceitas. Ajustes, já incorporados nas tasks acima:

1. **O arquivo só fica se um snapshot aponta para ele** (Task 3, Step 4): `inSnapshot` pelo filtro de JSON
   (`snapshot.photoIds` contém o id), com a alternativa "aprovação depois da foto" se o filtro não rodar no engine
   `client`. Caso 9b no ponta a ponta.
2. **Dois botões** (Task 5, Step 2): "Tirar foto" (`capture="environment"`, uma por vez) e "Da galeria" (`multiple`),
   na mesma fila. i18n: `photos.add` sai, entram `photos.camera` e `photos.gallery` (25 chaves, 3951). O PR registra
   que o teste a 360 px não prova a câmera.
3. **Sair da página com fotos na fila pergunta antes** (Task 5, Step 2): o `beforeunload` fica no próprio
   `RdoPhotos`, ligado enquanto há foto subindo ou esperando "Tentar de novo" (o do editor continua cuidando do
   texto). O efeito é o pedido: a pessoa não perde as fotos em silêncio.
4. **`photos.error.unauthorized`** fala de sessão expirada (Task 5, Step 5).
5. **Mutação 7**: sem `status: "DRAFT"` na trava do `removeRdoPhoto` → falha o caso 7 (Task 6, Step 2).
6. **Comentário do `print-document.ts`** para os três documentos (Task 4, Step 5).

**Para depois, se o teste no canteiro pedir** (vai no PR, sem mudança agora):
- a grade baixa as fotos inteiras a cada visita (`private, no-store`, e a CDN reescreve para `no-cache`): até
  20 × ~400 KB por abertura no 4G. Se pesar, ETag/304 ou miniatura;
- "Tentar de novo" depois de um timeout pode duplicar uma foto que o servidor já gravou. É aceitável, porque a pessoa
  remove a repetida;
- foto de 50 a 108 MP em Android barato pode estourar a memória no `createImageBitmap`. Vigiar no teste de campo.

---

## Autorrevisão

- **Cobertura da spec:** fotos reduzidas no aparelho, uma a uma, com nova tentativa (Task 5); 20 ativas (Task 3,
  teste 4, mutação 3); 2 MB (Task 3, teste 2); `obraPhotosPerMonth` contando as removidas (Tasks 1 e 3, teste 6,
  mutação 4); bytes JPEG/PNG/WebP (Tasks 1 e 3, teste 2, mutação 2); HEIC → erro, original nunca sobe (Task 5,
  `PhotoError("decode")`); `takenAt` à parte (Tasks 1 e 3); remover só em `DRAFT`, com `deletedAt` quando já aprovado
  (Task 3, testes 5, 7 e 9, mutação 5); ids no snapshot (Task 3, teste 8, mutação 6); excluir RDO nunca enviado com as
  fotos (Task 3, teste 11); rota de arquivo com `deletedAt` = 404 (já existe; testes 5 e 9); PDF com cabeçalho e ART,
  campos, mão de obra, equipamentos, fotos e quem enviou e aprovou (Task 4, teste 12); isolamento da foto (Task 2).
- **Fica fora:** "ver a versão aprovada" (spec §3, para depois); PDF por período (PR 3 ou etapa 5); fila offline de
  fotos (fora da etapa).
- **Pontos de atenção na execução:** `schema.prisma` e vários arquivos são CRLF; `prisma format` proibido; mutações
  voltam com `git checkout --` e a quebra de linha conferida; nenhum dado fora do Postgres local; nada de rede externa
  no teste.
