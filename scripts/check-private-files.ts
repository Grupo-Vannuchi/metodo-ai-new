/**
 * Self-check for src/lib/storage/file-headers.ts, all pure: no database, network or `.env`.
 * Covers: inline only for PDF and the four image types, and only when asked; a type the browser would render as a
 * page becomes a download; the PDF inline carries only `frame-ancestors`; names with accents and quotes; the legacy
 * pathname is read only from this project's public media URL or `/api/media/`, never from another Supabase project,
 * and never with "..", ".", "%" or "\"; and which Storage answers mean "the object does not exist" (a missing bucket
 * does not).
 *
 * Run: npm run check:private-files
 */
import assert from "node:assert/strict";
import { contentDisposition, isMissingObjectAnswer, legacyMediaPathname, privateFileHeaders } from "../src/lib/storage/file-headers";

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
  assert.equal(legacyMediaPathname(`${PUBLIC}opportunities/o1/u-a.pdf`, `${PROJECT}/`), "opportunities/o1/u-a.pdf", "trailing slash in env");
  assert.equal(legacyMediaPathname("/api/media/opportunities/o1/u-a.pdf", PROJECT), "opportunities/o1/u-a.pdf");
  assert.equal(legacyMediaPathname("/api/media/tasks/t1/u-a.pdf", undefined), "tasks/t1/u-a.pdf");
});

check("legacy pathname refuses another project, another bucket, queries and climbing out", () => {
  for (const url of [
    "https://outro.supabase.co/storage/v1/object/public/media/opportunities/o1/u-a.pdf",
    "https://abcd.supabase.co.evil.com/storage/v1/object/public/media/opportunities/o1/u-a.pdf",
    `${PROJECT}/storage/v1/object/public/private/opportunities/o1/u-a.pdf`,
    `${PUBLIC}opportunities/o1/u-a.pdf?x=1`,
    `${PUBLIC}opportunities/o1/u-a.pdf#x`,
    `${PUBLIC}..%2Fprivate%2Fx`,
    `${PUBLIC}a/%2E%2E/b`,
    `${PUBLIC}a/../b`,
    `${PUBLIC}a%5Cb`,
    `${PUBLIC}a\\b`,
    "/api/media/../x",
    "/api/media/a//b",
    "/api/media/./a",
    "/api/media/",
    "private:opportunities/o1/u-a.pdf",
    "nao e url",
  ]) {
    assert.equal(legacyMediaPathname(url, PROJECT), null, url);
  }
  assert.equal(legacyMediaPathname(`${PUBLIC}opportunities/o1/u-a.pdf`, undefined), null, "no project configured");
});

check("storage: only a missing OBJECT reads as missing; a missing bucket or any other answer does not", () => {
  assert.equal(isMissingObjectAnswer(404, { statusCode: "404", code: "NoSuchKey", error: "not_found", message: "Object not found" }), true);
  assert.equal(isMissingObjectAnswer(400, { statusCode: "404", error: "not_found", message: "Object not found" }), true, "older Storage");
  assert.equal(isMissingObjectAnswer(400, { statusCode: "404", error: "Object not found" }), true);
  assert.equal(isMissingObjectAnswer(400, { statusCode: "404", error: "Bucket not found", message: "Bucket not found" }), false);
  assert.equal(isMissingObjectAnswer(404, { statusCode: "404", code: "NoSuchBucket", message: "Bucket not found" }), false);
  assert.equal(isMissingObjectAnswer(400, { statusCode: "400", error: "Invalid key" }), false);
  assert.equal(isMissingObjectAnswer(400, { statusCode: "403", error: "Unauthorized", message: "Object not found" }), false);
  assert.equal(isMissingObjectAnswer(500, { statusCode: "404", message: "Object not found" }), false);
  assert.equal(isMissingObjectAnswer(404, null), false, "no body");
});

console.log(`\nOK: ${passed} checks passed`);
