/**
 * Writes the synthetic SINAPI workbook (scripts/lib/sinapi-fixture.ts) to a file, for the screen test. Every number
 * and text in it is invented. Refuses a path inside the repository, so the file is never committed by accident.
 *
 * Run: npx --no-install tsx --tsconfig scripts/tsconfig.server.json scripts/sinapi-fixture.ts <out.xlsx> [MM/AAAA]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { buildSinapiFixture } from "./lib/sinapi-fixture";

async function main() {
  const [out, month] = process.argv.slice(2);
  if (!out || !out.endsWith(".xlsx")) throw new Error("usage: sinapi-fixture.ts <out.xlsx> [MM/AAAA]");
  const repo = path.resolve(__dirname, "..");
  const target = path.resolve(out);
  if (target === repo || target.startsWith(repo + path.sep)) throw new Error("write it outside the repository");
  if (month !== undefined && !/^\d{2}\/\d{4}$/.test(month)) throw new Error("month: MM/AAAA");
  writeFileSync(target, await buildSinapiFixture(month ? { month } : {}));
  console.log(`synthetic SINAPI workbook written: ${target}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
