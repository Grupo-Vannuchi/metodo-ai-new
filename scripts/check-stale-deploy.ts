/**
 * Self-check of the "the system was updated" errors (src/lib/stale-deploy.ts): no database, network or `.env`.
 *
 * Covers: the Server Action that no longer exists (Next's real class, as the browser throws it), the JavaScript and
 * CSS files that are gone (webpack in production, Turbopack in dev), the errors that are not a deploy (an ordinary
 * error, the network, a look-alike object, a string), the digest shown on the error screen, and the texts of the
 * error screens in both catalogs.
 *
 * Run: npm run check:stale-deploy
 */
import assert from "node:assert/strict";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { errorDigest, isStaleDeployError } from "../src/lib/stale-deploy";
import pt from "../src/messages/pt.json";
import en from "../src/messages/en.json";

/** An error the way webpack's chunk loader builds it: a plain Error with the name set afterwards. */
function webpackChunkError(message: string): Error {
  const error = new Error(message);
  error.name = "ChunkLoadError";
  return error;
}

const cases: { name: string; fn: () => void }[] = [
  {
    name: "a Server Action that no longer exists is a stale tab",
    fn: () => {
      const error = new UnrecognizedActionError(
        'Server Action "7f3a" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action',
      );
      assert.equal(isStaleDeployError(error), true);
    },
  },
  {
    name: "a JavaScript or CSS file that is gone (webpack) is a stale tab",
    fn: () => {
      assert.equal(isStaleDeployError(webpackChunkError("Loading chunk 812 failed.\n(error: /_next/static/chunks/812.js)")), true);
      assert.equal(isStaleDeployError(webpackChunkError("Loading CSS chunk 31 failed.\n(/_next/static/css/31.css)")), true);
    },
  },
  {
    name: "the name ChunkLoadError alone is enough",
    fn: () => {
      assert.equal(isStaleDeployError(webpackChunkError("timeout")), true);
    },
  },
  {
    name: "the text alone is enough (an Error without the name, and Turbopack in dev)",
    fn: () => {
      assert.equal(isStaleDeployError(new Error("Loading CSS chunk 31 failed.")), true);
      assert.equal(isStaleDeployError(new Error("Failed to load chunk /_next/static/chunks/abc.js from module 42")), true);
    },
  },
  {
    name: "an ordinary error, the network, a look-alike object, a string and nothing are not",
    fn: () => {
      assert.equal(isStaleDeployError(new Error("Algo deu errado")), false);
      assert.equal(isStaleDeployError(new TypeError("Failed to fetch")), false);
      assert.equal(isStaleDeployError({ name: "ChunkLoadError", message: "Loading chunk 1 failed." }), false);
      assert.equal(isStaleDeployError({ name: "UnrecognizedActionError" }), false);
      assert.equal(isStaleDeployError("Loading chunk 1 failed."), false);
      assert.equal(isStaleDeployError(null), false);
      assert.equal(isStaleDeployError(undefined), false);
    },
  },
  {
    name: "the digest is shown only when it is a non-empty text",
    fn: () => {
      assert.equal(errorDigest(Object.assign(new Error("x"), { digest: "2345678901" })), "2345678901");
      assert.equal(errorDigest(new Error("x")), null);
      assert.equal(errorDigest(Object.assign(new Error("x"), { digest: "" })), null);
      assert.equal(errorDigest(Object.assign(new Error("x"), { digest: 42 })), null);
      assert.equal(errorDigest(null), null);
      assert.equal(errorDigest("2345678901"), null);
    },
  },
  {
    name: "the texts of the error screens exist in both catalogs",
    fn: () => {
      const keys = ["staleTitle", "staleBody", "genericTitle", "genericBody", "retry", "reload", "code"];
      assert.deepEqual(Object.keys(pt.errors).sort(), [...keys].sort());
      assert.deepEqual(Object.keys(en.errors).sort(), [...keys].sort());
      assert.match(pt.errors.code, /\{digest\}/);
      assert.match(en.errors.code, /\{digest\}/);
      assert.equal(typeof pt.crm.pipelines.error.stale, "string");
      assert.equal(typeof en.crm.pipelines.error.stale, "string");
    },
  },
];

for (const c of cases) {
  c.fn();
  console.log(`  ✓ ${c.name}`);
}
console.log(`\n✅ Stale deploy: ${cases.length} checks passed.`);
