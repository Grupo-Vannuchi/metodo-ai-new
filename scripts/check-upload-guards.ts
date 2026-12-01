/**
 * Self-check for the guards around received files and bodies, all pure: no database, network or `.env`.
 *
 * Covers: the type a stored file is served with (src/lib/storage/content-type.ts): a type the browser would
 * render as a page (HTML, XHTML, SVG, XML, script, XSL, multipart) becomes a download, with any casing and
 * parameters, while media and documents keep their type and parameters; the declared-size refusal of an upload
 * (src/lib/http/upload-size.ts); the capped body read of a signed webhook (src/lib/http/body.ts), also without
 * Content-Length; and the local media path (src/lib/storage/local-path.ts): another company is 403, and "..",
 * ".", empty and slashed segments can't leave the company's folder.
 *
 * Run: npm run check:upload-guards
 */
import assert from "node:assert/strict";
import path from "node:path";
import { servedContentType } from "../src/lib/storage/content-type";
import { declaredTooLarge, MULTIPART_OVERHEAD } from "../src/lib/http/upload-size";
import { readBodyCapped } from "../src/lib/http/body";
import { resolveLocalMedia } from "../src/lib/storage/local-path";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const DOWNLOAD = "application/octet-stream";

function chunkedRequest(chunks: number[]): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const n of chunks) controller.enqueue(new Uint8Array(n));
      controller.close();
    },
  });
  // No Content-Length: the stream is the only measure.
  return new Request("http://local.test/hook", { method: "POST", body, duplex: "half" } as RequestInit);
}

async function main() {
  await check("a type the browser renders as a page is stored as a download", () => {
    for (const t of [
      "text/html",
      "TEXT/HTML; charset=utf-8",
      " text/html ",
      "application/xhtml+xml",
      "image/svg+xml",
      "text/xml",
      "application/xml",
      "application/javascript",
      "text/javascript",
      "application/ecmascript",
      "text/xsl",
      "application/rss+xml",
      "text/xml-external-parsed-entity",
      "multipart/related; boundary=x",
    ]) {
      assert.equal(servedContentType(t), DOWNLOAD, t);
    }
  });

  await check("an empty or malformed type is a download too", () => {
    for (const t of ["", "   ", "html", "nonsense", "text/", "/html", null, undefined]) assert.equal(servedContentType(t), DOWNLOAD, String(t));
  });

  await check("media and documents keep their type, parameters included", () => {
    for (const t of [
      "image/jpeg",
      "image/png",
      "audio/ogg; codecs=opus",
      "video/mp4",
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/zip",
      "text/plain; charset=utf-8",
      "application/json",
    ]) {
      assert.equal(servedContentType(t), t, t);
    }
  });

  await check("an upload is refused by its declared size, with room for the multipart envelope", () => {
    const req = (len?: string) =>
      new Request("http://local.test/up", { method: "POST", headers: len === undefined ? {} : { "content-length": len } });
    const max = 10 * 1024 * 1024;
    assert.equal(declaredTooLarge(req(String(max + MULTIPART_OVERHEAD + 1)), max), true, "over the ceiling");
    assert.equal(declaredTooLarge(req(String(max + MULTIPART_OVERHEAD)), max), false, "exactly at the ceiling");
    assert.equal(declaredTooLarge(req(String(max)), max), false, "the file size itself");
    assert.equal(declaredTooLarge(req(), max), false, "no header: the route's file.size check decides");
    assert.equal(declaredTooLarge(req("abc"), max), false, "garbage header: the same");
  });

  await check("a signed webhook body is read with a ceiling, declared or not", async () => {
    const declared = (n: number) =>
      new Request("http://local.test/hook", { method: "POST", body: new Uint8Array(n), headers: { "content-length": String(n) } });
    assert.equal((await readBodyCapped(declared(100), 100))?.byteLength, 100, "at the ceiling");
    assert.equal(await readBodyCapped(declared(101), 100), null, "declared over the ceiling");
    assert.equal((await readBodyCapped(chunkedRequest([40, 40]), 100))?.byteLength, 80, "chunked, under");
    assert.equal(await readBodyCapped(chunkedRequest([60, 60]), 100), null, "chunked, cut while reading");
    assert.equal((await readBodyCapped(new Request("http://local.test/hook", { method: "POST" }), 100))?.byteLength, 0, "no body");
  });

  await check("local media stays in the caller's company folder", () => {
    const base = path.resolve("/tmp/check-media");
    const org = "org_a";
    const ok = resolveLocalMedia(base, org, ["whatsapp", org, "foto.jpg"]);
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.file, path.join(base, "whatsapp", org, "foto.jpg"));
    const nested = resolveLocalMedia(base, org, ["whatsapp", org, "cloud", "x.ogg"]);
    assert.equal(nested.ok, true, "subfolder of the company");

    assert.deepEqual(resolveLocalMedia(base, org, ["whatsapp", "org_b", "x.jpg"]), { ok: false, status: 403 }, "another company");
    assert.deepEqual(resolveLocalMedia(base, org, ["inbox", org, "x.jpg"]), { ok: false, status: 403 }, "another area");
    for (const rest of [[".."], ["..", "org_b", "x.jpg"], ["."], [""], ["a/../../org_b/x.jpg"], ["a\\..\\..\\org_b\\x.jpg"], []]) {
      assert.deepEqual(resolveLocalMedia(base, org, ["whatsapp", org, ...rest]), { ok: false, status: 400 }, JSON.stringify(rest));
    }
  });

  console.log(`\nOK: ${passed} checks passed`);
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
