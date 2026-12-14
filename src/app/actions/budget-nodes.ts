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
import { searchSinapi, type SinapiHit } from "@/lib/queries/budget-search";
import {
  freeItemSchema,
  groupSchema,
  moveSchema,
  nodeEditSchema,
  serviceSchema,
  type FreeItemInput,
  type GroupInput,
  type NodeEditInput,
  type ServiceInput,
} from "@/lib/budget/rules";

export type NodeActionResult = NodeResult | { ok: false; error: "unauthorized" | "unknown" };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page).
 *  Building the draft is for whoever has the screen (spec §1). */
async function organization(): Promise<string | null> {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "orcamentos") ? ctx.organizationId : null;
}

/** The gate, the ids and the version, then the write. The rules are in nodes.ts, on the company's version: budgetId
 *  only names the page to revalidate. */
async function run(
  budgetId: unknown,
  versionId: unknown,
  expectedVersion: unknown,
  write: (organizationId: string, versionId: string, expectedVersion: number) => Promise<NodeResult>,
): Promise<NodeActionResult> {
  const org = await organization();
  if (!org) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId) || !isId(versionId)) return { ok: false, error: "not_found" };
  if (!isVersion(expectedVersion)) return { ok: false, error: "invalid" };
  try {
    const r = await write(org, versionId, expectedVersion);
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

/** The search of the version's table (plan 7c-2, P5): the table and the month come from the company's version, on
 *  the server. null when refused or failed; the screen shows "nada encontrado". */
export async function searchSinapiAction(
  versionId: string,
  term: string,
  kind: "COMPOSITION" | "INPUT" | null,
): Promise<SinapiHit[] | null> {
  const org = await organization();
  if (!org || !isId(versionId) || typeof term !== "string") return null;
  if (kind !== null && kind !== "COMPOSITION" && kind !== "INPUT") return null;
  try {
    return await searchSinapi(org, versionId, term, kind);
  } catch (error) {
    console.error("[orcamentos] search failed", versionId, error);
    return null;
  }
}
