import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";

/**
 * The order of a funnel's stages and of the funnels (bug of 08/12/2026). Kept out of the "use server" file so it never
 * becomes a public server action and a local check can run it (scripts/check-stages-db.ts).
 *
 * Before, a stage (and a funnel) was created with `order = count`: after one in the middle was deleted, the next took
 * an order that already existed. Two stages on the same order broke the arrows (`order lt/gt` skipped the twin or swapped
 * with the wrong one) and could swap places between two reads. Now:
 * - every read breaks the tie by creation, then id (`STAGE_ORDER`, `PIPELINE_ORDER`), so the screen, the board and the
 *   reports show the same order;
 * - a new one takes the highest + 1;
 * - a move renumbers the funnel 0..n-1 in the order shown and swaps the two, which also fixes a funnel left with twins
 *   (no migration).
 * Creating and moving a stage take the funnel's lock, so a creation never takes an order a move is rewriting.
 */

/** The order a funnel's stages are shown in: `order`, then creation, then id (a tie never swaps between reads). */
export const STAGE_ORDER: Prisma.StageOrderByWithRelationInput[] = [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }];

/** The order the funnels are shown in, with the same tie-break. */
export const PIPELINE_ORDER: Prisma.PipelineOrderByWithRelationInput[] = [
  { order: "asc" },
  { createdAt: "asc" },
  { id: "asc" },
];

const funnelLockKey = (organizationId: string, pipelineId: string) => `stage_order:${organizationId}:${pipelineId}`;

/** The order of a new funnel: the highest of the company + 1 (never the count). */
export async function nextPipelineOrder(organizationId: string): Promise<number> {
  const max = await tenantDb(organizationId).pipeline.aggregate({ where: { organizationId }, _max: { order: true } });
  return (max._max.order ?? -1) + 1;
}

/** A stage at the end of a funnel of this company; `null` when the funnel is not of it. */
export async function createStageInFunnel(
  organizationId: string,
  pipelineId: string,
  data: { name: string; probability: number },
): Promise<string | null> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    const pipeline = await tx.pipeline.findFirst({ where: { id: pipelineId, organizationId }, select: { id: true } });
    if (!pipeline) return null;
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${funnelLockKey(organizationId, pipelineId)}))`;
    const max = await tx.stage.aggregate({ where: { organizationId, pipelineId }, _max: { order: true } });
    const stage = await tx.stage.create({
      data: { organizationId, pipelineId, name: data.name, probability: data.probability, order: (max._max.order ?? -1) + 1 },
      select: { id: true },
    });
    return stage.id;
  });
}

/**
 * Move a stage one place up or down in the order shown. Renumbers the whole funnel 0..n-1 first, so a funnel with twins
 * is fixed by the first click. "edge": already first (up) or last (down); "not_found": not a stage of this company.
 */
export async function moveStageInFunnel(
  organizationId: string,
  id: string,
  direction: "up" | "down",
): Promise<"moved" | "edge" | "not_found"> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    const stage = await tx.stage.findFirst({ where: { id, organizationId }, select: { pipelineId: true } });
    if (!stage) return "not_found";
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${funnelLockKey(organizationId, stage.pipelineId)}))`;
    const list = await tx.stage.findMany({
      where: { organizationId, pipelineId: stage.pipelineId },
      orderBy: STAGE_ORDER,
      select: { id: true, order: true },
    });
    const from = list.findIndex((s) => s.id === id);
    const to = direction === "up" ? from - 1 : from + 1;
    const moved = from >= 0 && to >= 0 && to < list.length;
    const next = [...list];
    if (moved) [next[from], next[to]] = [next[to], next[from]];
    for (const [position, s] of next.entries()) {
      if (s.order !== position) {
        await tx.stage.updateMany({ where: { id: s.id, organizationId }, data: { order: position } });
      }
    }
    return moved ? "moved" : "edge";
  });
}
