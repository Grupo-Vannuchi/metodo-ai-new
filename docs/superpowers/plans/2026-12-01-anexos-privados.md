# Anexos no armazenamento privado — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** os anexos de oportunidade, proposta, tarefa e e-mail em massa passam a ficar no bucket `private`, servidos só por rotas que conferem login, empresa e tela, e os 7 arquivos que já existem são movidos por um comando único.

**Architecture:** um módulo puro monta os cabeçalhos e lê os caminhos antigos; um ajudante de servidor devolve o arquivo privado; três rotas GET (uma por tela) usam o ajudante; uploads e exclusões passam a conferir a tela; o despachante do e-mail lê do privado com recuo para o público; um endpoint de cron, rodado à mão, move os antigos.

**Tech Stack:** Next.js 16 (App Router, rotas em `src/app/api`), Prisma 6 com `tenantDb`, Supabase Storage (REST) e disco local em desenvolvimento, `tsx` para os checks.

**Spec:** [docs/superpowers/specs/2026-12-01-anexos-privados-design.md](../specs/2026-12-01-anexos-privados-design.md)

## Global Constraints

- Branch `feature/anexos-privados`; PR em rascunho para a `main`; o auditor revisa antes do merge; o merge é do Eduardo.
- Commits `[ÁREA] - Verbo + Tarefa`, com corpo, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. O `AGENTS.md` não entra.
- Acesso ao banco pelo `tenantDb(orgId)`; `findFirst` + `updateMany`/`deleteMany`; Prisma cru só no comando de sistema (guia 03).
- `pt.json` e `en.json` com as mesmas chaves (3721 hoje; 3723 depois deste plano).
- Nenhuma rota redireciona para a URL guardada na linha (guia 05).
- O `POST` do comando exige `?confirm=1`; o comando não é agendado.
- PDF inline só com `Content-Security-Policy: frame-ancestors 'self'`; os outros com `default-src 'none'; sandbox`.
- `legacyMediaPathname` aceita só a origem exata de `env.SUPABASE_URL` e o `/api/media/`.
- O despachante só recua para o público quando o privado diz "não existe" (`null`); erro do privado pausa o envio.
- Testes só contra o Postgres local e o disco local; nada em produção.
- Antes do commit final: `npm run typecheck && npm run lint && npm run build && npm run check:isolation && npm run check:node`.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `src/lib/storage/file-headers.ts` (novo) | puro: `privateFileHeaders`, `contentDisposition`, `legacyMediaPathname` |
| `scripts/check-private-files.ts` (novo) | `npm run check:private-files` |
| `src/lib/storage/blob.ts` | `readPrivateBytes`, `listMediaFiles`, `mediaUrlFor`, `x-upsert` no `putPrivate` |
| `src/lib/storage/serve.ts` (novo) | `privateFileResponse` |
| `src/app/api/hr/documents/[id]/route.ts` | passa a usar `privateFileResponse` |
| `src/app/api/{opportunities,proposals,tasks}/[id]/attachments/[attachmentId]/route.ts` (novos) | download |
| `src/app/api/{opportunities,proposals,tasks}/[id]/attachments/route.ts` | upload com tela e `putPrivate` |
| `src/app/actions/{opportunities,proposals,tasks}.ts` | exclusão com tela |
| `src/lib/queries/{crm,proposals,tasks}.ts` | listas sem `url` |
| `src/components/crm/opportunity-attachments.tsx`, `src/components/proposals/proposal-attachments.tsx`, `src/components/tasks/task-detail.tsx` | `href` pela rota |
| `src/messages/{pt,en}.json` | `forbidden` em `crm.attachments.error` e `proposals.attachments.error` |
| `src/app/api/email/attachment/route.ts` | `putPrivate` |
| `src/lib/email-broadcast/dispatch.ts` | `readAttachmentBytes` |
| `src/lib/storage/move-to-private.ts` (novo) | o comando: contar e mover |
| `src/app/api/cron/private-attachments/route.ts` (novo) | GET conta, POST move |
| `docs/guia/05-rotas-e-jobs.md`, `docs/guia/06-antes-de-commitar.md`, `README.md`, `CLAUDE.md` | documentação |

---

### Task 1: Cabeçalhos e caminhos antigos (puro) + check

**Files:**
- Create: `src/lib/storage/file-headers.ts`
- Create: `scripts/check-private-files.ts`
- Modify: `package.json` (script `check:private-files`, depois de `check:upload-guards`)

**Interfaces:**
- Produces: `privateFileHeaders(file: { name: string; mime: string; inline: boolean }): Record<string, string>`; `contentDisposition(name: string, kind: "inline" | "attachment"): string`; `legacyMediaPathname(url: string, supabaseUrl: string | undefined): string | null`.

- [ ] **Step 1: o check (falha, o módulo não existe)**

```ts
/**
 * Self-check for src/lib/storage/file-headers.ts, all pure: no database, network or `.env`.
 * Covers: inline only for PDF and the four image types, and only when asked; a type the browser would render as a
 * page becomes a download; the PDF inline carries only `frame-ancestors`; names with accents and quotes; the legacy
 * pathname is read only from this project's public media URL or `/api/media/`, never from another Supabase project,
 * and never with "..", ".", "%" or "\".
 *
 * Run: npm run check:private-files
 */
import assert from "node:assert/strict";
import { contentDisposition, legacyMediaPathname, privateFileHeaders } from "../src/lib/storage/file-headers";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const PROJECT = "https://abcd.supabase.co";
const PUBLIC = `${PROJECT}/storage/v1/object/public/media/`;

check("inline only for PDF and the four image types, and only when asked", () => {
  for (const mime of ["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]) {
    assert.match(privateFileHeaders({ name: "a", mime, inline: true })["Content-Disposition"], /^inline;/, mime);
    assert.match(privateFileHeaders({ name: "a", mime, inline: false })["Content-Disposition"], /^attachment;/, mime);
  }
  for (const mime of ["text/plain", "text/csv", "application/msword", "application/zip"]) {
    assert.match(privateFileHeaders({ name: "a", mime, inline: true })["Content-Disposition"], /^attachment;/, mime);
  }
});

check("a type the browser renders as a page is served as a download", () => {
  for (const mime of ["text/html", "image/svg+xml", "application/xml"]) {
    const h = privateFileHeaders({ name: "a", mime, inline: true });
    assert.equal(h["Content-Type"], "application/octet-stream", mime);
    assert.match(h["Content-Disposition"], /^attachment;/, mime);
  }
});

check("security headers: nosniff, no-store, no-referrer; CSP sandbox except the inline PDF", () => {
  const pdf = privateFileHeaders({ name: "a.pdf", mime: "application/pdf", inline: true });
  assert.equal(pdf["Content-Security-Policy"], "frame-ancestors 'self'");
  const pdfDownload = privateFileHeaders({ name: "a.pdf", mime: "application/pdf", inline: false });
  assert.equal(pdfDownload["Content-Security-Policy"], "default-src 'none'; sandbox");
  const img = privateFileHeaders({ name: "a.png", mime: "image/png", inline: true });
  assert.equal(img["Content-Security-Policy"], "default-src 'none'; sandbox");
  for (const h of [pdf, pdfDownload, img]) {
    assert.equal(h["X-Content-Type-Options"], "nosniff");
    assert.equal(h["Cache-Control"], "private, no-store");
    assert.equal(h["Referrer-Policy"], "no-referrer");
  }
});

check("file names: ASCII fallback plus the UTF-8 form, quotes neutralized", () => {
  const d = contentDisposition('Proposta "final" ção.pdf', "attachment");
  assert.equal(d, `attachment; filename="Proposta _final_ __o.pdf"; filename*=UTF-8''${encodeURIComponent('Proposta "final" ção.pdf')}`);
  assert.match(contentDisposition("", "inline"), /filename="documento"/);
});

check("legacy pathname from this project's public URL and from /api/media/", () => {
  assert.equal(legacyMediaPathname(`${PUBLIC}opportunities/o1/u-a.pdf`, PROJECT), "opportunities/o1/u-a.pdf");
  assert.equal(legacyMediaPathname("/api/media/opportunities/o1/u-a.pdf", PROJECT), "opportunities/o1/u-a.pdf");
  assert.equal(legacyMediaPathname("/api/media/tasks/t1/u-a.pdf", undefined), "tasks/t1/u-a.pdf");
});

check("legacy pathname refuses another project, another bucket, queries and climbing out", () => {
  for (const url of [
    "https://outro.supabase.co/storage/v1/object/public/media/opportunities/o1/u-a.pdf",
    `${PROJECT}/storage/v1/object/public/private/opportunities/o1/u-a.pdf`,
    `${PUBLIC}opportunities/o1/u-a.pdf?x=1`,
    `${PUBLIC}..%2Fprivate%2Fx`,
    `${PUBLIC}a/%2E%2E/b`,
    `${PUBLIC}a%5Cb`,
    "/api/media/../x",
    "/api/media/a//b",
    "/api/media/",
    "private:opportunities/o1/u-a.pdf",
    "nao e url",
  ]) {
    assert.equal(legacyMediaPathname(url, PROJECT), null, url);
  }
  assert.equal(legacyMediaPathname(`${PUBLIC}opportunities/o1/u-a.pdf`, undefined), null, "no project configured");
});

console.log(`\nOK: ${passed} checks passed`);
```

E no `package.json`, logo depois de `"check:upload-guards"`:

```json
    "check:private-files": "tsx scripts/check-private-files.ts",
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:private-files`
Expected: FAIL com "Cannot find module '../src/lib/storage/file-headers'".

- [ ] **Step 3: o módulo**

```ts
import { servedContentType } from "@/lib/storage/content-type";

/**
 * Pure helpers for serving a private file (src/lib/storage/serve.ts) and for reading the pathname out of a legacy
 * public URL (the one-off move, src/lib/storage/move-to-private.ts). Pure: the check script imports it.
 */

/** Types the browser may show in a tab: PDF and the raster images uploads accept. */
const INLINE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

/** `inline`/`attachment` with the original name: an ASCII fallback plus the UTF-8 form (RFC 6266 / 5987). */
export function contentDisposition(name: string, kind: "inline" | "attachment"): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "documento";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * Headers for a private file. The type goes through servedContentType (a page-like type becomes a download);
 * inline only for PDF and images, and only when the route asks for it. The PDF shown inline carries just
 * `frame-ancestors 'self'`: with `default-src` or `sandbox`, some Chrome versions show the PDF viewer blocked, and
 * the PDF viewers never give the file's script access to our origin. Everything else is sandboxed.
 */
export function privateFileHeaders(file: { name: string; mime: string; inline: boolean }): Record<string, string> {
  const type = servedContentType(file.mime);
  const base = type.split(";")[0].trim().toLowerCase();
  const inline = file.inline && INLINE_TYPES.has(base);
  return {
    "Content-Type": type,
    "Content-Disposition": contentDisposition(file.name, inline ? "inline" : "attachment"),
    "Content-Security-Policy": inline && base === "application/pdf" ? "frame-ancestors 'self'" : "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
}

const PUBLIC_MEDIA_PATH = "/storage/v1/object/public/media/";
const LOCAL_MEDIA_PREFIX = "/api/media/";

/**
 * The pathname inside the public `media` bucket that a legacy row URL points to, or null. Only this project's
 * public URL (the exact origin of SUPABASE_URL, compared as text) or the local media route. The URL is never
 * parsed or decoded: `new URL` would resolve "%2E%2E" and ".." before any check. Keys the app writes are
 * `[\w.-]` names, so any "%", "?", "#" or "\" is refused, and so is a "..", "." or empty segment.
 */
export function legacyMediaPathname(url: string, supabaseUrl: string | undefined): string | null {
  let raw: string;
  if (url.startsWith(LOCAL_MEDIA_PREFIX)) {
    raw = url.slice(LOCAL_MEDIA_PREFIX.length);
  } else {
    if (!supabaseUrl) return null;
    let origin: string;
    try {
      origin = new URL(supabaseUrl).origin;
    } catch {
      return null;
    }
    const prefix = `${origin}${PUBLIC_MEDIA_PATH}`;
    if (!url.startsWith(prefix)) return null;
    raw = url.slice(prefix.length);
  }
  if (!raw || /[%?#\\]/.test(raw) || raw.startsWith("/")) return null;
  if (raw.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return raw;
}
```

- [ ] **Step 4: rodar e ver passar**

Run: `npm run check:private-files`
Expected: `OK: 6 checks passed`.

- [ ] **Step 5:** sem commit separado; o commit é um só no fim (Task 6), como nos PRs anteriores.

---

### Task 2: Armazenamento e resposta de arquivo privado

**Files:**
- Modify: `src/lib/storage/blob.ts` (`putPrivate`, depois de `readPrivate`, e o fim do arquivo)
- Create: `src/lib/storage/serve.ts`
- Modify: `src/app/api/hr/documents/[id]/route.ts`

**Interfaces:**
- Consumes: `privateFileHeaders` (Task 1).
- Produces: `readPrivateBytes(ref: string): Promise<Buffer | null>` (null = não existe; erro lança); `listMediaFiles(folder: string): Promise<string[]>` (caminhos completos no bucket público); `mediaUrlFor(pathname: string): string`; `privateFileResponse(ref: string, file: { name: string; mime: string; inline: boolean }): Promise<Response>`.

- [ ] **Step 1: `putPrivate` com `x-upsert`** (repetir o comando regrava a cópia):

```ts
      headers: { ...sbHeaders(), "Content-Type": contentType, "x-upsert": "true" },
```

no `fetch` do `putPrivate` (hoje: `headers: { ...sbHeaders(), "Content-Type": contentType },`).

- [ ] **Step 2: `readPrivateBytes`, logo depois do `readPrivate`**

```ts
/**
 * The whole bytes of a private file (the e-mail sender attaches them). Unlike readPrivate, it tells "not there"
 * from an error: null only when the file does not exist (or the reference is invalid); a storage error throws, so
 * a caller with a fallback never mistakes an outage for a missing file.
 */
export async function readPrivateBytes(ref: string): Promise<Buffer | null> {
  const pathname = privatePathname(ref);
  if (!pathname) return null;
  if (supabaseEnabled()) {
    const res = await fetch(
      `${env.SUPABASE_URL}/storage/v1/object/authenticated/${PRIVATE_BUCKET}/${pathname}`,
      { headers: sbHeaders(), signal: AbortSignal.timeout(30_000) },
    );
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (res.status === 404) return null;
    // Older Storage versions answer a missing object with 400 and {"statusCode":"404"}.
    if (res.status === 400) {
      const body = (await res.json().catch(() => null)) as { statusCode?: string; error?: string } | null;
      if (body?.statusCode === "404" || /not.?found/i.test(body?.error ?? "")) return null;
    }
    throw new Error(`Supabase private read failed: ${res.status}`);
  }
  if (blobEnabled()) throw new Error("Private files need Supabase Storage (or local disk in development)");
  const file = path.resolve(LOCAL_PRIVATE_DIR, pathname);
  if (!file.startsWith(LOCAL_PRIVATE_DIR + path.sep)) return null;
  try {
    return await fs.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
```

- [ ] **Step 3: `mediaUrlFor` e `listMediaFiles`, no fim do arquivo** (para o comando único):

```ts
// ── Maintenance (the one-off move to private storage) ───────────────────────

/** The public URL putMedia would return for `pathname` (Supabase or local), for deleteMedia. */
export function mediaUrlFor(pathname: string): string {
  return supabaseEnabled() ? `${env.SUPABASE_URL}${SUPABASE_PUBLIC}${pathname}` : `${LOCAL_PREFIX}${pathname}`;
}

/**
 * Every file under `folder` in the PUBLIC media bucket, as full pathnames, up to three levels deep
 * (`email-attachments/<org>/<file>`). Maintenance only: the app never lists storage.
 */
export async function listMediaFiles(folder: string, depth = 3): Promise<string[]> {
  if (depth <= 0) return [];
  if (supabaseEnabled()) {
    const out: string[] = [];
    for (let offset = 0; ; offset += 1000) {
      const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/list/${SUPABASE_BUCKET}`, {
        method: "POST",
        headers: { ...sbHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ prefix: folder, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
      });
      if (!res.ok) throw new Error(`Supabase list failed: ${res.status}`);
      const entries = (await res.json()) as { name: string; id: string | null }[];
      for (const e of entries) {
        if (e.name.startsWith(".emptyFolderPlaceholder")) continue;
        if (e.id === null) out.push(...(await listMediaFiles(`${folder}/${e.name}`, depth - 1)));
        else out.push(`${folder}/${e.name}`);
      }
      if (entries.length < 1000) return out;
    }
  }
  if (blobEnabled()) throw new Error("Listing needs Supabase Storage (or local disk in development)");
  const dir = path.resolve(LOCAL_DIR, folder);
  if (!dir.startsWith(LOCAL_DIR + path.sep)) return [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    if (e.isDirectory()) out.push(...(await listMediaFiles(`${folder}/${e.name}`, depth - 1)));
    else if (e.isFile()) out.push(`${folder}/${e.name}`);
  }
  return out;
}
```

- [ ] **Step 4: `src/lib/storage/serve.ts`**

```ts
import "server-only";
import { readPrivate } from "@/lib/storage/blob";
import { privateFileHeaders } from "@/lib/storage/file-headers";

/**
 * Send a private file (a `private:` reference) as the response, after the route checked session, company and
 * screen. 404 when the reference is not private or the file is gone: never a redirect to a stored URL (guide 05).
 */
export async function privateFileResponse(
  ref: string,
  file: { name: string; mime: string; inline: boolean },
): Promise<Response> {
  const stored = await readPrivate(ref);
  if (!stored) return new Response("Not found", { status: 404 });
  return new Response(stored.body, { headers: privateFileHeaders(file) });
}
```

- [ ] **Step 5: a rota do RH usa o ajudante** (o mesmo comportamento: sempre `attachment`, CSP com sandbox). O arquivo inteiro fica:

```ts
import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canUseScreen } from "@/lib/access";
import { privateFileResponse } from "@/lib/storage/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Download of an employee document. The HR screen links here, never to the file itself. Same gate as the
 * HR pages (session, the "hr" screen and the HR module), and the document must be of the caller's company
 * (tenantDb). The file is sent from private storage, so no link to it reaches the browser. Every HR
 * document is private (`private:` reference): production had none left on the public bucket on 01/12/2026,
 * so a row with anything else is 404, never a redirect. Always a download.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "hr")) {
    return new Response("Forbidden", { status: 403 });
  }

  const { id } = await params;
  const doc = await tenantDb(ctx.organizationId).employeeDocument.findFirst({
    where: { id },
    select: { url: true, name: true, mime: true },
  });
  if (!doc) return new Response("Not found", { status: 404 });
  return privateFileResponse(doc.url, { name: doc.name, mime: doc.mime, inline: false });
}
```

- [ ] **Step 6:** `npx --no-install tsc --noEmit -p .` sem erros.

---

### Task 3: Oportunidade, proposta e tarefa (rotas, uploads, exclusões, telas)

**Files:**
- Create: `src/app/api/opportunities/[id]/attachments/[attachmentId]/route.ts`
- Create: `src/app/api/proposals/[id]/attachments/[attachmentId]/route.ts`
- Create: `src/app/api/tasks/[id]/attachments/[attachmentId]/route.ts`
- Modify: os três `.../attachments/route.ts`, as três actions de exclusão, as três consultas, os três componentes, `pt.json`/`en.json`

**Interfaces:**
- Consumes: `privateFileResponse` (Task 2), `putPrivate` (existente), `canUseScreen(ctx, screen)` de `@/lib/access`.
- Produces: `GET /api/{opportunities,proposals,tasks}/[id]/attachments/[attachmentId]`; upload responde `{ ok: true, attachment: { id, name, mime, size, createdAt } }` ou `{ ok: false, error: "forbidden" }` (403).

- [ ] **Step 1: as três rotas de download.** Oportunidade (`screen` = `"crm"`, tabela `opportunityAttachment`, chave `opportunityId`):

```ts
import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canUseScreen } from "@/lib/access";
import { privateFileResponse } from "@/lib/storage/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Open or download an opportunity attachment. The CRM screen links here, never to the file. Session, then the
 * CRM screen BEFORE looking the row up (a caller without the screen learns nothing about the id), then the row of
 * the caller's company (tenantDb). PDF and images open in the tab; the rest downloads.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "crm")) return new Response("Forbidden", { status: 403 });

  const { id, attachmentId } = await params;
  const att = await tenantDb(ctx.organizationId).opportunityAttachment.findFirst({
    where: { id: attachmentId, opportunityId: id },
    select: { url: true, name: true, mime: true },
  });
  if (!att) return new Response("Not found", { status: 404 });
  return privateFileResponse(att.url, { name: att.name, mime: att.mime, inline: true });
}
```

Proposta: o mesmo arquivo com `"proposals"`, `proposalAttachment`, `proposalId` e o comentário "Open or download a proposal attachment. The Proposals screen links here…". Tarefa: `"tasks"`, `taskAttachment`, `taskId`, "…a task attachment. The Tasks screen links here…".

- [ ] **Step 2: os três uploads.** Em cada `POST`, logo depois de `if (!ctx) return new Response("Unauthorized", { status: 401 });`:

```ts
  if (!canUseScreen(ctx, "crm")) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
```

(`"proposals"` e `"tasks"` nos outros dois), com `import { canUseScreen } from "@/lib/access";`. Troca `import { putMedia } from "@/lib/storage/blob";` por `import { putPrivate } from "@/lib/storage/blob";`, e o bloco de gravação:

```ts
    const stored = await putPrivate(key, buffer, mime);
    const attachment = await db.opportunityAttachment.create({
      data: {
        organizationId: ctx.organizationId,
        opportunityId: id,
        name: (file.name || safeName).slice(0, 200),
        mime,
        size: stored.size,
        url: stored.ref,
        uploadedById: ctx.userId,
      },
      select: { id: true, name: true, mime: true, size: true, createdAt: true },
    });
```

(nos outros, `proposalAttachment`/`proposalId` e `taskAttachment`/`taskId`). O comentário do `POST` passa a dizer: "Bytes go to PRIVATE storage (putPrivate); the row keeps a `private:` reference, served only by the `[attachmentId]` route."

- [ ] **Step 3: as três exclusões.** `opportunities.ts`, `deleteOpportunityAttachment`:

```ts
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false };
```

`proposals.ts`, `deleteProposalAttachment`: o mesmo com `"proposals"`. `tasks.ts`, `deleteTaskAttachment`:

```ts
  const ctx = await getOrgContext();
  if (!ctx) return { ok: false, error: "unauthorized" };
  if (!canUseScreen(ctx, "tasks")) return { ok: false, error: "unauthorized" };
```

Cada arquivo ganha `import { canUseScreen } from "@/lib/access";` (se ainda não tiver).

- [ ] **Step 4: as consultas sem `url`.** Em `listOpportunityAttachments` (`src/lib/queries/crm.ts`), `listProposalAttachments` (`src/lib/queries/proposals.ts`) e no `attachments` da tarefa (`src/lib/queries/tasks.ts`):

```ts
    select: { id: true, name: true, mime: true, size: true, createdAt: true },
```

- [ ] **Step 5: os componentes.** Em `opportunity-attachments.tsx` e `proposal-attachments.tsx`: tirar `url: string;` do tipo `Attachment`; o link do nome abre (sem `download`, porque numa rota da mesma origem o `download` forçaria a baixa) e o botão baixa:

```tsx
                <a
                  href={`/api/opportunities/${opportunityId}/attachments/${a.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
                >
                  {a.name}
                </a>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{humanSize(a.size)}</span>
                <a
                  href={`/api/opportunities/${opportunityId}/attachments/${a.id}`}
                  download={a.name}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label={t("download")}
                >
```

(na proposta, `/api/proposals/${proposalId}/attachments/${a.id}`). Em `task-detail.tsx`: `type Attachment = { id: string; name: string; mime: string; size: number };` e `href={`/api/tasks/${taskId}/attachments/${att.id}`}`.

- [ ] **Step 6: i18n.** Em `crm.attachments.error` e `proposals.attachments.error`: pt `"forbidden": "Você não tem permissão para anexar arquivos aqui."`, en `"forbidden": "You don't have permission to attach files here."` (editar com Python, `newline=""`, porque os JSON têm `\r` soltos). Contagem: 3723 nos dois.

- [ ] **Step 7:** `npx --no-install tsc --noEmit -p .` sem erros (pega qualquer uso restante de `.url` desses anexos).

---

### Task 4: Anexos do e-mail em massa

**Files:**
- Modify: `src/app/api/email/attachment/route.ts`
- Modify: `src/lib/email-broadcast/dispatch.ts`

**Interfaces:**
- Consumes: `putPrivate`, `readPrivateBytes` (Task 2), `readMedia` (existente).

- [ ] **Step 1: upload.** `import { mediaReadable, putPrivate } from "@/lib/storage/blob";` e `await putPrivate(key, buffer, contentType);` no lugar do `putMedia`. Comentário: "The file goes to PRIVATE storage under the same key; the send keeps only the key."

- [ ] **Step 2: despachante.** `import { readMedia, readPrivateBytes } from "@/lib/storage/blob";`, a função perto do topo:

```ts
/**
 * A send's attachment bytes. From private storage; a file that is not there (uploaded before 01/12/2026 and not
 * moved yet by /api/cron/private-attachments) from the public bucket. An ERROR from private storage is not "not
 * there": it throws, and the send pauses as attachment_unavailable instead of quietly reading the public copy.
 * The key was already checked against the send's company (checkAttachments).
 */
async function readAttachmentBytes(key: string): Promise<Buffer> {
  const stored = await readPrivateBytes(`private:${key}`);
  if (stored) return stored;
  return readMedia(key);
}
```

e no laço, `data = await readAttachmentBytes(a.key);` no lugar de `readMedia(a.key)`.

- [ ] **Step 3:** `npx --no-install tsc --noEmit -p .` sem erros.

---

### Task 5: O comando único

**Files:**
- Create: `src/lib/storage/move-to-private.ts`
- Create: `src/app/api/cron/private-attachments/route.ts`

**Interfaces:**
- Consumes: `legacyMediaPathname` (Task 1); `putPrivate`, `readPrivateBytes`, `readMedia`, `deleteMedia`, `listMediaFiles`, `mediaUrlFor` (Task 2); `isCronAuthorized`, `cronUnauthorized` de `@/lib/cron-auth`; `attachmentContentType` de `@/lib/email-broadcast/attachments`.
- Produces: `countPendingPrivate(): Promise<Record<Kind, { pending: number }>>`; `moveAllToPrivate(): Promise<Record<Kind, { pending: number; moved: number; failed: number }>>`, com `Kind = "opportunity" | "proposal" | "task" | "email"`.

- [ ] **Step 1: `src/lib/storage/move-to-private.ts`**

```ts
import "server-only";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { deleteMedia, listMediaFiles, mediaUrlFor, putPrivate, readMedia, readPrivateBytes } from "@/lib/storage/blob";
import { legacyMediaPathname } from "@/lib/storage/file-headers";
import { attachmentContentType } from "@/lib/email-broadcast/attachments";

/**
 * The one-off move of attachments uploaded before 01/12/2026 from the public `media` bucket to `private`
 * (spec 2026-12-01-anexos-privados). System context, run by hand through /api/cron/private-attachments: raw
 * Prisma over every company, touching only the `url` column of the three attachment tables (guide 03).
 * Per file: read, copy to private, swap the row's URL only if it is still the old one, and only then delete the
 * original. One failure never stops the others, and running it again is safe. Logs carry ids or the folder,
 * never a file name.
 */
export type Kind = "opportunity" | "proposal" | "task" | "email";
type Counts = { pending: number; moved: number; failed: number };
type Row = { id: string; url: string; mime: string };

const NOT_PRIVATE = { NOT: { url: { startsWith: "private:" } } };
const SELECT = { id: true, url: true, mime: true } as const;

const TABLES: Record<Exclude<Kind, "email">, { pending(): Promise<Row[]>; swap(id: string, from: string, to: string): Promise<number> }> = {
  opportunity: {
    pending: () => prisma.opportunityAttachment.findMany({ where: NOT_PRIVATE, select: SELECT }),
    swap: async (id, from, to) => (await prisma.opportunityAttachment.updateMany({ where: { id, url: from }, data: { url: to } })).count,
  },
  proposal: {
    pending: () => prisma.proposalAttachment.findMany({ where: NOT_PRIVATE, select: SELECT }),
    swap: async (id, from, to) => (await prisma.proposalAttachment.updateMany({ where: { id, url: from }, data: { url: to } })).count,
  },
  task: {
    pending: () => prisma.taskAttachment.findMany({ where: NOT_PRIVATE, select: SELECT }),
    swap: async (id, from, to) => (await prisma.taskAttachment.updateMany({ where: { id, url: from }, data: { url: to } })).count,
  },
};

const EMAIL_FOLDER = "email-attachments";

/** Where an e-mail attachment lives, without its file name: `email-attachments/<org>`. */
function emailFolderOf(pathname: string): string {
  return pathname.split("/").slice(0, 2).join("/");
}

export async function countPendingPrivate(): Promise<Record<Kind, { pending: number }>> {
  const [opportunity, proposal, task, email] = await Promise.all([
    TABLES.opportunity.pending(),
    TABLES.proposal.pending(),
    TABLES.task.pending(),
    listMediaFiles(EMAIL_FOLDER),
  ]);
  return {
    opportunity: { pending: opportunity.length },
    proposal: { pending: proposal.length },
    task: { pending: task.length },
    email: { pending: email.length },
  };
}

async function moveRow(kind: Exclude<Kind, "email">, row: Row): Promise<boolean> {
  const pathname = legacyMediaPathname(row.url, env.SUPABASE_URL);
  if (!pathname) {
    console.error("[private-attachments] unknown URL shape", kind, row.id);
    return false;
  }
  try {
    const bytes = await readMedia(pathname);
    const { ref } = await putPrivate(pathname, bytes, row.mime || "application/octet-stream");
    const swapped = await TABLES[kind].swap(row.id, row.url, ref);
    if (swapped !== 1) {
      console.error("[private-attachments] row changed meanwhile", kind, row.id);
      return false;
    }
    await deleteMedia(row.url);
    return true;
  } catch (error) {
    console.error("[private-attachments] move failed", kind, row.id, error instanceof Error ? error.message : error);
    return false;
  }
}

async function moveEmailFile(pathname: string): Promise<boolean> {
  try {
    const bytes = await readMedia(pathname);
    const type = attachmentContentType(pathname.split("/").pop() ?? "") ?? "application/octet-stream";
    await putPrivate(pathname, bytes, type);
    const copy = await readPrivateBytes(`private:${pathname}`);
    if (!copy || copy.byteLength !== bytes.byteLength) {
      console.error("[private-attachments] copy not confirmed", emailFolderOf(pathname));
      return false;
    }
    await deleteMedia(mediaUrlFor(pathname));
    return true;
  } catch (error) {
    console.error("[private-attachments] move failed", "email", emailFolderOf(pathname), error instanceof Error ? error.message : error);
    return false;
  }
}

export async function moveAllToPrivate(): Promise<Record<Kind, Counts>> {
  const result = {} as Record<Kind, Counts>;
  for (const kind of ["opportunity", "proposal", "task"] as const) {
    const rows = await TABLES[kind].pending();
    const counts: Counts = { pending: rows.length, moved: 0, failed: 0 };
    for (const row of rows) {
      if (await moveRow(kind, row)) counts.moved++;
      else counts.failed++;
    }
    result[kind] = counts;
  }
  const files = await listMediaFiles(EMAIL_FOLDER);
  const email: Counts = { pending: files.length, moved: 0, failed: 0 };
  for (const pathname of files) {
    if (await moveEmailFile(pathname)) email.moved++;
    else email.failed++;
  }
  result.email = email;
  return result;
}
```

- [ ] **Step 2: `src/app/api/cron/private-attachments/route.ts`**

```ts
import { isCronAuthorized, cronUnauthorized } from "@/lib/cron-auth";
import { countPendingPrivate, moveAllToPrivate } from "@/lib/storage/move-to-private";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One-off maintenance (spec 2026-12-01-anexos-privados): moves the attachments uploaded before 01/12/2026 from the
 * public bucket to private storage. MANUAL, ONCE, NEVER SCHEDULED; it leaves in the next PR. GET only counts;
 * POST with ?confirm=1 moves (without it, 400, so a stray curl changes nothing). Both need the CRON_SECRET.
 * The answer carries only numbers.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return cronUnauthorized();
  return Response.json({ ok: true, dryRun: true, ...(await countPendingPrivate()) });
}

export async function POST(req: Request) {
  if (!isCronAuthorized(req)) return cronUnauthorized();
  if (new URL(req.url).searchParams.get("confirm") !== "1") {
    return Response.json({ ok: false, error: "confirm_required" }, { status: 400 });
  }
  return Response.json({ ok: true, ...(await moveAllToPrivate()) });
}
```

- [ ] **Step 3:** `npx --no-install tsc --noEmit -p .` sem erros.

---

### Task 6: Documentação, testes de ponta a ponta, checagens e PR

**Files:**
- Modify: `docs/guia/05-rotas-e-jobs.md`, `docs/guia/06-antes-de-commitar.md`, `README.md`, `CLAUDE.md`

- [ ] **Step 1: guia 05.** Na seção "Rota que entrega um arquivo privado": a lista passa a ter o documento de RH e os anexos de oportunidade (`crm`), proposta (`proposals`) e tarefa (`tasks`), todos pelo `privateFileResponse` de `src/lib/storage/serve.ts`; a tela conferida ANTES de procurar a linha; PDF e imagem `inline`, o resto `attachment`. Na tabela de crons, uma linha: `/api/cron/private-attachments` — "manual, uma vez só, sai no PR seguinte; GET conta, POST `?confirm=1` move".
- [ ] **Step 2: guia 06.** Parágrafo do `npm run check:private-files` (o que cobre: inline só nos cinco tipos; tipo de página vira download; CSP do PDF inline; nomes; caminho antigo só do próprio projeto).
- [ ] **Step 3: README.** §2 "Storage": privados = documentos de RH e anexos de oportunidade, proposta, tarefa e e-mail em massa (desde a data do merge); públicos = imagens do corpo do e-mail e dos modelos de proposta, fotos de perfil e mídias das conversas. Crons: linha do `private-attachments`. §8: "Anexos: mover os antigos para o privado (uma vez)", com os dois `curl` da spec (§7.1), a conferência (consulta só de leitura) e o que fazer com `failed > 0` (rodar de novo; se persistir, olhar o log `[private-attachments]`). §10 item 7: "depois do comando com 0 pendentes, tirar o recuo do despachante e o endpoint". `CLAUDE.md`: 3721 → 3723 chaves.
- [ ] **Step 4: ponta a ponta no servidor local** (`npm run dev`; script em `scratchpad/`, dados só no Postgres local e no disco, apagados no fim), duas empresas com os módulos `crm`, `tasks` e `marketing`, e um MEMBER com modelo de acesso sem `crm`, `proposals` e `tasks`:
  1. upload de cada tipo: 200, linha com `private:`, arquivo em `.media-private/`;
  2. download: 200; PDF com `inline` e CSP `frame-ancestors 'self'`; `.docx` com `attachment`;
  3. outra empresa: 404; MEMBER sem a tela: 403 no download e no upload; exclusão pelo MEMBER não apaga (pelo protocolo de Server Actions, como no #316, ou conferindo a linha);
  4. linhas com URL pública e com `private:../x`: 404, sem `Location`;
  5. legado: arquivo em `.media/opportunities/<id>/…` com linha `/api/media/…` e arquivo em `.media/email-attachments/<org>/…`; `GET` do comando conta 1 e 1; `POST` sem `confirm` dá 400; `POST ?confirm=1` move (linha vira `private:`, original apagado, cópia em `.media-private/`); segundo `POST` responde 0 pendentes; sem o segredo, 401;
  6. despachante: `readAttachmentBytes` com a chave já privada e com uma chave só no público (recuo) — por um script `tsx` que importa a função, ou por um envio de teste para `delivered+…@resend.dev` só se o Eduardo autorizar.
- [ ] **Step 5: PDF inline num navegador de verdade.** Só com a autorização do Eduardo (Chrome de automação, `BU_CDP_URL`), abrir um PDF anexado pela rota e ver o leitor renderizar.
- [ ] **Step 6: as cinco checagens + `check:private-files` + `check:upload-guards`.**
- [ ] **Step 7: commit, PR em rascunho, auditor.**

```bash
git add <arquivos do mapa> && git commit -F <mensagem> && git push -u origin feature/anexos-privados
gh pr create --draft --base main --head feature/anexos-privados --title "[Segurança] - Guarda os anexos no armazenamento privado" --body-file <corpo>
```

Mensagem ao auditor `metodo-ai-new-09` com o que mudou, o teste e os pontos em aberto. Depois do merge, o Eduardo roda o `GET` e o `POST ?confirm=1` (README §8) e a consulta de conferência.
