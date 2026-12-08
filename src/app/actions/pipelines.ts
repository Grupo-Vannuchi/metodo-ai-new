"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { DEFAULT_STAGES } from "@/lib/default-pipeline";
import { createStageInFunnel, moveStageInFunnel, nextPipelineOrder, PIPELINE_ORDER } from "@/lib/crm/stages";
import {
  pipelineSchema,
  stageSchema,
  type PipelineInput,
  type StageInput,
} from "@/lib/validations/pipeline";

export type PipelineResult =
  | { ok: true; id: string }
  | {
      ok: false;
      error: "unauthorized" | "invalid" | "last_pipeline" | "stage_in_use" | "unknown";
    };

export type SimpleResult = { ok: boolean; error?: string };

function revalidate(): void {
  revalidatePath("/app/crm/pipelines");
  revalidatePath("/app/crm");
}

// --------------------------------------------------------------- Pipelines

export async function createPipeline(input: PipelineInput): Promise<PipelineResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  const parsed = pipelineSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    const count = await db.pipeline.count();
    const pipeline = await db.pipeline.create({
      data: {
        organizationId: ctx.organizationId,
        name: parsed.data.name,
        // The highest + 1, never the count: after a funnel is deleted, the count repeats an order.
        order: await nextPipelineOrder(ctx.organizationId),
        isDefault: count === 0,
      },
    });
    await db.stage.createMany({
      data: DEFAULT_STAGES.map((s, i) => ({
        organizationId: ctx.organizationId,
        pipelineId: pipeline.id,
        name: s.name,
        probability: s.probability,
        order: i,
      })),
    });
    revalidate();
    return { ok: true, id: pipeline.id };
  } catch (error) {
    console.error("Failed to create pipeline", error);
    return { ok: false, error: "unknown" };
  }
}

export async function renamePipeline(
  id: string,
  input: PipelineInput,
): Promise<PipelineResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  const parsed = pipelineSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    const res = await db.pipeline.updateMany({ where: { id }, data: { name: parsed.data.name } });
    if (res.count === 0) return { ok: false, error: "unknown" };
    revalidate();
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to rename pipeline", error);
    return { ok: false, error: "unknown" };
  }
}

export async function setDefaultPipeline(id: string): Promise<SimpleResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  try {
    const db = tenantDb(ctx.organizationId);
    const exists = await db.pipeline.findFirst({ where: { id }, select: { id: true } });
    if (!exists) return { ok: false };
    await db.pipeline.updateMany({ data: { isDefault: false } });
    await db.pipeline.updateMany({ where: { id }, data: { isDefault: true } });
    revalidate();
    return { ok: true };
  } catch (error) {
    console.error("Failed to set default pipeline", error);
    return { ok: false };
  }
}

export async function deletePipeline(id: string): Promise<PipelineResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  try {
    const db = tenantDb(ctx.organizationId);
    const total = await db.pipeline.count();
    if (total <= 1) return { ok: false, error: "last_pipeline" };

    const target = await db.pipeline.findFirst({ where: { id }, select: { id: true, isDefault: true } });
    if (!target) return { ok: false, error: "unknown" };

    // Cascades stages + opportunities (schema onDelete: Cascade).
    await db.pipeline.deleteMany({ where: { id } });

    if (target.isDefault) {
      const next = await db.pipeline.findFirst({ orderBy: PIPELINE_ORDER, select: { id: true } });
      if (next) await db.pipeline.updateMany({ where: { id: next.id }, data: { isDefault: true } });
    }
    revalidate();
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to delete pipeline", error);
    return { ok: false, error: "unknown" };
  }
}

// ----------------------------------------------------------------- Stages

export async function createStage(
  pipelineId: string,
  input: StageInput,
): Promise<PipelineResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  const parsed = stageSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    // At the end of the funnel: the highest order + 1, under the funnel's lock (src/lib/crm/stages.ts).
    const id = await createStageInFunnel(ctx.organizationId, pipelineId, parsed.data);
    if (!id) return { ok: false, error: "invalid" };
    revalidate();
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to create stage", error);
    return { ok: false, error: "unknown" };
  }
}

export async function updateStage(id: string, input: StageInput): Promise<PipelineResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  const parsed = stageSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    const res = await db.stage.updateMany({
      where: { id },
      data: { name: parsed.data.name, probability: parsed.data.probability },
    });
    if (res.count === 0) return { ok: false, error: "unknown" };
    revalidate();
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to update stage", error);
    return { ok: false, error: "unknown" };
  }
}

export async function deleteStage(id: string): Promise<PipelineResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  try {
    const db = tenantDb(ctx.organizationId);
    const inUse = await db.opportunity.count({ where: { stageId: id } });
    if (inUse > 0) return { ok: false, error: "stage_in_use" };
    await db.stage.deleteMany({ where: { id } });
    revalidate();
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to delete stage", error);
    return { ok: false, error: "unknown" };
  }
}

/**
 * Swap a stage with its neighbor in the order shown (up = earlier, down = later). Renumbers the funnel 0..n-1 first, so
 * a funnel left with two stages on the same order is fixed by the first click (src/lib/crm/stages.ts).
 */
export async function moveStage(
  id: string,
  direction: "up" | "down",
): Promise<SimpleResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  try {
    const result = await moveStageInFunnel(ctx.organizationId, id, direction);
    if (result === "not_found") return { ok: false, error: "unknown" };
    revalidate();
    return { ok: true };
  } catch (error) {
    console.error("Failed to move stage", error);
    return { ok: false, error: "unknown" };
  }
}
