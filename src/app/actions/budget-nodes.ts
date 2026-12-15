"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import {
  addFreeItem,
  addGroup,
  addService,
  deleteNode,
  moveNode,
  updateNode,
  type NodeResult,
} from "@/lib/budget/nodes";
import { resetInputPrice, setInputPrice } from "@/lib/budget/input-prices";
import { searchSinapi, type SinapiHit } from "@/lib/queries/budget-search";
import {
  freeItemSchema,
  groupSchema,
  inputCodeSchema,
  inputPriceSchema,
  moveSchema,
  nodeEditSchema,
  serviceSchema,
  type FreeItemInput,
  type GroupInput,
  type InputPriceInput,
  type NodeEditInput,
  type ServiceInput,
} from "@/lib/budget/rules";

export type NodeActionResult = NodeResult | { ok: false; error: "unauthorized" | "unknown" };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page).
 *  Building the draft is for whoever has the screen (spec §1). */
async function member(): Promise<{ organizationId: string; userId: string } | null> {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "orcamentos") ? { organizationId: ctx.organizationId, userId: ctx.userId } : null;
}

/** The gate, the ids and the version, then the write. The rules are in nodes.ts, on the company's version: budgetId
 *  only names the page to revalidate. */
async function run(
  budgetId: unknown,
  versionId: unknown,
  expectedVersion: unknown,
  write: (organizationId: string, versionId: string, expectedVersion: number, userId: string) => Promise<NodeResult>,
): Promise<NodeActionResult> {
  const m = await member();
  if (!m) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId) || !isId(versionId)) return { ok: false, error: "not_found" };
  if (!isVersion(expectedVersion)) return { ok: false, error: "invalid" };
  try {
    const r = await write(m.organizationId, versionId, expectedVersion, m.userId);
    if (r.ok) revalidatePath(`/app/orcamentos/${budgetId}`);
    return r;
  } catch (error) {
    console.error("[orcamentos] node write failed", versionId, error);
    return { ok: false, error: "unknown" };
  }
}

export async function addGroupAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  input: GroupInput,
): Promise<NodeActionResult> {
  const parsed = groupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => addGroup(org, v, e, parsed.data));
}

/** The client sends only the kind, the code, the quantity and the parent (plan 7c-2, P7). */
export async function addServiceAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  input: ServiceInput,
): Promise<NodeActionResult> {
  const parsed = serviceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => addService(org, v, e, parsed.data));
}

export async function addFreeItemAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  input: FreeItemInput,
): Promise<NodeActionResult> {
  const parsed = freeItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => addFreeItem(org, v, e, parsed.data));
}

export async function updateNodeAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  input: NodeEditInput,
): Promise<NodeActionResult> {
  const parsed = nodeEditSchema.safeParse(input);
  if (!parsed.success || !isId(nodeId)) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => updateNode(org, v, e, nodeId, parsed.data));
}

export async function moveNodeAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  direction: "up" | "down",
): Promise<NodeActionResult> {
  const parsed = moveSchema.safeParse(direction);
  if (!parsed.success || !isId(nodeId)) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => moveNode(org, v, e, nodeId, parsed.data));
}

export async function deleteNodeAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
): Promise<NodeActionResult> {
  if (!isId(nodeId)) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => deleteNode(org, v, e, nodeId));
}

/** Adjusts an input's price in the draft (spec §3; plan 7c-3a, D4): only the lines that use it are repriced. */
export async function setInputPriceAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  input: InputPriceInput,
): Promise<NodeActionResult> {
  const parsed = inputPriceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e, userId) => setInputPrice(org, userId, v, e, parsed.data));
}

/** Back to the Caixa's price (plan 7c-3a, D4). */
export async function resetInputPriceAction(
  budgetId: string,
  versionId: string,
  expectedVersion: number,
  code: string,
): Promise<NodeActionResult> {
  const parsed = inputCodeSchema.safeParse({ code });
  if (!parsed.success) return { ok: false, error: "invalid" };
  return run(budgetId, versionId, expectedVersion, (org, v, e) => resetInputPrice(org, v, e, parsed.data.code));
}

/** The search of the version's table (plan 7c-2, P5): the table and the month come from the company's version, on
 *  the server. null when refused or failed; the screen shows "nada encontrado". */
export async function searchSinapiAction(
  versionId: string,
  term: string,
  kind: "COMPOSITION" | "INPUT" | null,
): Promise<SinapiHit[] | null> {
  const m = await member();
  if (!m || !isId(versionId) || typeof term !== "string") return null;
  if (kind !== null && kind !== "COMPOSITION" && kind !== "INPUT") return null;
  try {
    return await searchSinapi(m.organizationId, versionId, term, kind);
  } catch (error) {
    console.error("[orcamentos] search failed", versionId, error);
    return null;
  }
}
