/**
 * Every page of /app checks its own screen BEFORE reading data. Pure: reads the source files, no database, network
 * or `.env`.
 *
 * Why: a layout does not decide whether the page renders. Next renders the page in parallel with the layout, so a
 * page that reads data before (or without) its own check sends that data in the RSC payload even when the layout
 * redirects; and on a client navigation the layout may not run at all. Proven on 02/12/2026 (a MEMBER restricted
 * from "finance" read /app/finance/entries). See src/lib/page-guards.ts and guide 04.
 *
 * Rules, for every top-level folder of src/app/[locale]/app:
 *  1. Coverage. If the folder's layout.tsx checks a screen (`guardArea(ctx, "x"` or `requireScreen(ctx, "s"`), every
 *     page.tsx and nested layout.tsx under it makes the SAME call. A folder without such a layout needs the check in
 *     each page, unless it is in NO_SCREEN (with the reason).
 *  2. Order. Before the guard, the default export may only await params, searchParams, requireOrgContext and
 *     getTranslations, and may not mention anything imported from the data layer (queries, prisma, tenantDb,
 *     actions) — not even a call without `await`, which would run in parallel with the guard.
 *
 * Run: npm run check:page-guards
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const APP = path.join(process.cwd(), "src", "app", "[locale]", "app");

/** Folders with no gateable screen of their own, and why. */
const NO_SCREEN: Record<string, string> = {
  loja: "the module store: every member sees it; managing is OWNER/ADMIN inside the actions",
  my: "the member's own items (always allowed); it reads only what is assigned to the user",
  settings: "role-gated per page (hasRole), not by access template",
};
// The dashboard (app/page.tsx, outside any folder) is not checked here: it picks its content with canUseScreen
// itself (the CRM view or the modules home).

const DATA_MODULE = /^@\/(lib\/queries(\/|$)|lib\/prisma$|lib\/tenant-db$|app\/actions\/)/;
const ALLOWED_AWAIT = [
  /^await\s+params\b/,
  /^await\s+searchParams\b/,
  /^await\s+props\.(params|searchParams)\b/,
  /^await\s+requireOrgContext\(/,
  /^await\s+getTranslations\(/,
];

type Guard = { kind: "guardArea" | "requireScreen"; key: string };

function guardOf(src: string): Guard | null {
  const a = /\bguardArea\(\s*ctx\s*,\s*"([a-zA-Z]+)"/.exec(src);
  if (a) return { kind: "guardArea", key: a[1] };
  const s = /\brequireScreen\(\s*ctx\s*,\s*"([a-zA-Z]+)"/.exec(src);
  if (s) return { kind: "requireScreen", key: s[1] };
  return null;
}

/** Identifiers imported from the data layer. */
function dataIdentifiers(src: string): string[] {
  const ids: string[] = [];
  for (const m of src.matchAll(/import\s+(type\s+)?([^;]+?)\s+from\s+"([^"]+)"/g)) {
    if (m[1] || !DATA_MODULE.test(m[3])) continue;
    const clause = m[2];
    const named = /\{([^}]*)\}/.exec(clause);
    if (named) {
      for (const part of named[1].split(",")) {
        const p = part.trim();
        if (!p || p.startsWith("type ")) continue;
        ids.push((p.split(/\s+as\s+/)[1] ?? p).trim());
      }
    }
    const def = clause.replace(/\{[^}]*\}/, "").replace(/,/g, "").trim();
    if (def && !def.startsWith("*")) ids.push(def);
    const ns = /\*\s+as\s+(\w+)/.exec(clause);
    if (ns) ids.push(ns[1]);
  }
  return ids;
}

/** Problems with the ORDER of a file whose guard is `guard`; [] when fine. */
export function orderProblems(src: string, guard: Guard): string[] {
  const start = src.search(/export\s+default\s+(async\s+)?function/);
  if (start < 0) return ["no `export default function`"];
  const call = guard.kind === "guardArea" ? `guardArea(ctx, "${guard.key}"` : `requireScreen(ctx, "${guard.key}"`;
  const at = src.indexOf(call, start);
  if (at < 0) return [`the guard ${call}…) is not inside the default export`];
  // Up to the guard call, without the `await` of the call itself.
  const before = src.slice(start, at).replace(/await\s*$/, "");
  const problems: string[] = [];
  for (const m of before.matchAll(/await\s+[^;\n]*/g)) {
    if (!ALLOWED_AWAIT.some((re) => re.test(m[0]))) problems.push(`awaits before the guard: \`${m[0].trim().slice(0, 60)}\``);
  }
  for (const id of dataIdentifiers(src)) {
    if (new RegExp(`\\b${id}\\b`).test(before)) problems.push(`uses \`${id}\` (data layer) before the guard`);
  }
  return problems;
}

function walk(dir: string, name: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) walk(p, name, out);
    else if (e === name) out.push(p);
  }
  return out;
}

function selfTest() {
  const g: Guard = { kind: "guardArea", key: "finance" };
  const head = 'import { listX } from "@/lib/queries/finance";\nimport { tenantDb } from "@/lib/tenant-db";\n';
  const ok = `${head}export default async function P({ params }) {\n const locale = resolveLocale((await params).locale);\n const ctx = await requireOrgContext(locale);\n await guardArea(ctx, "finance", locale);\n const rows = await listX(ctx.organizationId);\n}`;
  const lateGuard = `${head}export default async function P({ params }) {\n const ctx = await requireOrgContext(locale);\n const [rows] = await Promise.all([listX(ctx.organizationId)]);\n await guardArea(ctx, "finance", locale);\n}`;
  const parallel = `${head}export default async function P({ params }) {\n const ctx = await requireOrgContext(locale);\n const pending = listX(ctx.organizationId);\n await guardArea(ctx, "finance", locale);\n await pending;\n}`;
  const rawDb = `${head}export default async function P({ params }) {\n const ctx = await requireOrgContext(locale);\n const n = tenantDb(ctx.organizationId);\n await guardArea(ctx, "finance", locale);\n}`;
  const missing = `${head}export default async function P() {\n const ctx = await requireOrgContext(locale);\n}`;
  const fails: string[] = [];
  if (orderProblems(ok, g).length) fails.push("a good page was refused");
  if (!orderProblems(lateGuard, g).length) fails.push("a guard after Promise.all passed");
  if (!orderProblems(parallel, g).length) fails.push("a query started before the guard passed");
  if (!orderProblems(rawDb, g).length) fails.push("tenantDb before the guard passed");
  if (!orderProblems(missing, g).length) fails.push("a page without the guard passed");
  if (fails.length) {
    console.error(`❌ self-test of the checker: ${fails.join("; ")}`);
    process.exit(1);
  }
  console.log("  ✓ self-test: good page passes; late guard, parallel query, tenantDb first and missing guard are caught");
}

function main() {
  selfTest();
  const problems: string[] = [];
  let pages = 0;
  const rel = (p: string) => path.relative(process.cwd(), p).replace(/\\/g, "/");

  for (const folder of readdirSync(APP).sort()) {
    const dir = path.join(APP, folder);
    if (!statSync(dir).isDirectory()) continue;
    const layoutPath = path.join(dir, "layout.tsx");
    const layoutGuard = existsSync(layoutPath) ? guardOf(readFileSync(layoutPath, "utf8")) : null;
    if (layoutGuard) {
      for (const p of orderProblems(readFileSync(layoutPath, "utf8"), layoutGuard)) problems.push(`${rel(layoutPath)}: ${p}`);
    }
    for (const file of [...walk(dir, "page.tsx"), ...walk(dir, "layout.tsx").filter((l) => l !== layoutPath)]) {
      if (file.endsWith("page.tsx")) pages++;
      const src = readFileSync(file, "utf8");
      const own = guardOf(src);
      if (layoutGuard) {
        if (!own || own.kind !== layoutGuard.kind || own.key !== layoutGuard.key) {
          const want = layoutGuard.kind === "guardArea" ? `guardArea(ctx, "${layoutGuard.key}", locale)` : `requireScreen(ctx, "${layoutGuard.key}", locale)`;
          problems.push(`${rel(file)}: must call ${want}, like its layout`);
          continue;
        }
      } else if (!own) {
        if (folder in NO_SCREEN) continue;
        problems.push(`${rel(file)}: no screen check (add guardArea/requireScreen, or list the folder in NO_SCREEN with the reason)`);
        continue;
      }
      for (const p of orderProblems(src, own)) problems.push(`${rel(file)}: ${p}`);
    }
  }
  if (problems.length) {
    console.error(`\n❌ ${problems.length} problema(s) de guarda nas páginas:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`  ✓ ${pages} pages: each area's pages call the same guard as its layout, before any data read`);
  console.log("\n✅ Page guards: all checks passed.");
}

main();
