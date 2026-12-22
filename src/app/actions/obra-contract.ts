"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole, type OrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { hasFeatureByModules, hasModule } from "@/config/modules";
import { audit } from "@/lib/audit";
import type { AuditAction } from "@/config/audit";
import {
  createContract,
  deleteContract,
  postContractEntries,
  updateContract,
  type ContractActor,
  type ContractError,
  type ContractResult,
} from "@/lib/obras/contract";

export type ContractActionResult = { ok: true } | { ok: false; error: ContractError | "unauthorized" | "forbidden" | "unknown" };

/**
 * The contract's writes (spec contratos §5.2): the obras screen with its module (guide 04: an action is callable by its
 * id), then OWNER/ADMIN. Finance (hasFeatureByModules, as the Finance actions) and the CRM come from the company's
 * modules, resolved here, never from the client. The obra and its status are checked inside, under the lock.
 */
async function run(
  obraId: unknown,
  action: AuditAction,
  write: (organizationId: string, actor: ContractActor) => Promise<ContractResult>,
): Promise<ContractActionResult> {
  const ctx: OrgContext | null = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { ok: false, error: "unauthorized" };
  if (!hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };
  const actor: ContractActor = {
    userId: ctx.userId,
    finance: hasFeatureByModules(ctx.modules, "finance"),
    crm: hasModule(ctx.modules, "crm"),
  };
  try {
    const r = await write(ctx.organizationId, actor);
    if (r.ok && typeof obraId === "string") {
      await audit(ctx, { action, entity: "ObraContract", meta: { obraId } });
      revalidatePath(`/app/obras/${obraId}`);
      revalidatePath("/app/finance");
    }
    return r;
  } catch (error) {
    console.error("[obras] contract write failed", action, error);
    return { ok: false, error: "unknown" };
  }
}

export async function createContractAction(obraId: unknown, input: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.created", (org, actor) => createContract(org, obraId, input, actor));
}

export async function updateContractAction(obraId: unknown, input: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.updated", (org, actor) => updateContract(org, obraId, input, actor));
}

export async function deleteContractAction(obraId: unknown, version: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.deleted", (org) => deleteContract(org, obraId, version));
}

export async function postContractEntriesAction(obraId: unknown, version: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.posted", (org, actor) => postContractEntries(org, obraId, version, actor));
}
