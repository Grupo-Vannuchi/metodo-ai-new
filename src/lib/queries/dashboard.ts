import "server-only";
import { prisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant-db";
import { STAGE_ORDER } from "@/lib/crm/stages";
import type { DashboardFunnel } from "@/lib/queries/insights";

/** Pie-chart breakdowns the user can pick on the dashboard. Which ones a given
 * member gets is `availablePieModels` (src/lib/dashboard-access.ts). */
export const PIE_MODELS = [
  "opps_by_stage",
  "value_by_stage",
  "opps_by_status",
  "opps_by_owner",
  "contacts_by_source",
  "tasks_by_priority",
] as const;
export const PIE_FINANCE_MODELS = ["finance_by_type"] as const;

export type PieModel = (typeof PIE_MODELS)[number] | (typeof PIE_FINANCE_MODELS)[number];

/** The pies of opportunities: the ones the dashboard's funnel filters. */
const FUNNEL_MODELS = new Set<PieModel>(["opps_by_stage", "value_by_stage", "opps_by_status", "opps_by_owner"]);

/** Slices with a color of their own; the rest fold into PIE_OTHER (gray). */
export const PIE_SLOTS = 7;
/** The key of the folded slice ("Outros"). */
export const PIE_OTHER = "__other__";

/** One slice: `key` is either a resolved display name (stage/owner/source) or a
 * raw enum value (status/priority/type) that the client localizes. `slot` is its
 * color (0..PIE_SLOTS-1), null for PIE_OTHER. */
export type PieSlice = { key: string; value: number; slot: number | null };

/** A slice before finalize: `order` is the entity's canonical place (the stage
 * order, the enum order, the member's place by name), which picks its color. */
type RawSlice = { key: string; value: number; order: number };

/**
 * Merge slices that share a key, drop empties, sort by value descending, keep the
 * PIE_SLOTS largest and fold the rest into PIE_OTHER — on the server, so the
 * chart never cycles colors. The color follows the entity, not its rank: when
 * every slice shown has a canonical order below PIE_SLOTS (and no two share
 * one), that order is its color, so it keeps it whatever the filter; otherwise
 * the colors go 0..n-1 by canonical order among the slices shown.
 */
export function finalizePie(slices: RawSlice[]): PieSlice[] {
  const merged = new Map<string, { value: number; order: number }>();
  for (const s of slices) {
    if (!(s.value > 0)) continue;
    const m = merged.get(s.key);
    if (m) {
      m.value += s.value;
      m.order = Math.min(m.order, s.order);
    } else {
      merged.set(s.key, { value: s.value, order: s.order });
    }
  }
  const all = [...merged.entries()]
    .map(([key, m]) => ({ key, ...m }))
    .sort((a, b) => b.value - a.value || a.order - b.order);
  const shown = all.slice(0, PIE_SLOTS);
  const rest = all.slice(PIE_SLOTS);

  const direct =
    shown.every((s) => s.order < PIE_SLOTS) && new Set(shown.map((s) => s.order)).size === shown.length;
  const byOrder = [...shown].sort((a, b) => a.order - b.order);
  const slotOf = new Map(byOrder.map((s, i) => [s.key, direct ? s.order : i]));

  const out: PieSlice[] = shown.map((s) => ({ key: s.key, value: s.value, slot: slotOf.get(s.key) ?? null }));
  if (rest.length > 0) out.push({ key: PIE_OTHER, value: rest.reduce((a, s) => a + s.value, 0), slot: null });
  return out;
}

const STATUS_ORDER = ["OPEN", "ON_HOLD", "WON", "LOST", "CANCELED", "DECLINED"];
const PRIORITY_ORDER = ["LOW", "MEDIUM", "HIGH"];
const FINANCE_ORDER = ["INCOME", "EXPENSE"];
const enumOrder = (list: string[], value: string) => {
  const i = list.indexOf(value);
  return i < 0 ? list.length : i;
};

/**
 * A dashboard pie for the resolved funnel (resolveDashboardFunnel): the pies of
 * opportunities count that funnel's only, or every funnel's in "Geral"; the
 * others (contacts, tasks, finance) are the company's. In "Geral" with several
 * funnels, a stage is "Funil · Estágio", so same-named stages of two funnels stay
 * apart.
 */
export async function dashboardPie(
  organizationId: string,
  model: PieModel,
  funnel: DashboardFunnel,
): Promise<PieSlice[]> {
  const db = tenantDb(organizationId);
  const scope = FUNNEL_MODELS.has(model) && funnel.pipelineId ? { pipelineId: funnel.pipelineId } : {};

  switch (model) {
    case "opps_by_stage":
    case "value_by_stage": {
      const [groups, stages] = await Promise.all([
        model === "opps_by_stage"
          ? db.opportunity
              .groupBy({ by: ["stageId"], where: { ...scope, status: "OPEN" }, _count: { _all: true } })
              .then((gs) => gs.map((g) => ({ stageId: g.stageId, value: g._count._all })))
          : db.opportunity
              .groupBy({ by: ["stageId"], where: { ...scope, status: "OPEN" }, _sum: { value: true } })
              .then((gs) => gs.map((g) => ({ stageId: g.stageId, value: Number(g._sum.value ?? 0) }))),
        db.stage.findMany({ where: scope, orderBy: STAGE_ORDER, select: { id: true, name: true, pipelineId: true } }),
      ]);
      // The canonical order: the funnels in their order, each with its stages in theirs.
      const funnelIndex = new Map(funnel.pipelines.map((p, i) => [p.id, i]));
      const funnelName = new Map(funnel.pipelines.map((p) => [p.id, p.name]));
      const ordered = [...stages].sort(
        (a, b) => (funnelIndex.get(a.pipelineId) ?? 0) - (funnelIndex.get(b.pipelineId) ?? 0),
      );
      const prefixed = !funnel.pipelineId && funnel.pipelines.length > 1;
      const byId = new Map(
        ordered.map((s, i) => [
          s.id,
          { key: prefixed ? `${funnelName.get(s.pipelineId) ?? "—"} · ${s.name}` : s.name, order: i },
        ]),
      );
      return finalizePie(
        groups.map((g) => {
          const s = byId.get(g.stageId);
          return { key: s?.key ?? "—", value: g.value, order: s?.order ?? ordered.length };
        }),
      );
    }
    case "opps_by_status": {
      const groups = await db.opportunity.groupBy({ by: ["status"], where: scope, _count: { _all: true } });
      return finalizePie(
        groups.map((g) => ({ key: g.status, value: g._count._all, order: enumOrder(STATUS_ORDER, g.status) })),
      );
    }
    case "opps_by_owner": {
      const [groups, members] = await Promise.all([
        db.opportunity.groupBy({ by: ["ownerId"], where: { ...scope, status: "OPEN" }, _count: { _all: true } }),
        // Membership is not a tenant model: raw prisma, with the organizationId.
        prisma.membership.findMany({ where: { organizationId }, select: { user: { select: { id: true, name: true } } } }),
      ]);
      // A member's color is their place by name in the company, whatever the funnel.
      const roster = members.map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
      const names = new Map(roster.map((u) => [u.id, u.name]));
      const place = new Map(roster.map((u, i) => [u.id, i]));
      const former = groups.map((g) => g.ownerId).filter((id): id is string => Boolean(id) && !names.has(id!));
      if (former.length > 0) {
        const users = await prisma.user.findMany({ where: { id: { in: former } }, select: { id: true, name: true } });
        for (const u of users) names.set(u.id, u.name);
      }
      return finalizePie(
        groups.map((g) =>
          g.ownerId
            ? { key: names.get(g.ownerId) ?? "—", value: g._count._all, order: place.get(g.ownerId) ?? roster.length }
            : { key: "__none__", value: g._count._all, order: roster.length + 1 },
        ),
      );
    }
    case "contacts_by_source": {
      const groups = await db.contact.groupBy({ by: ["source"], _count: { _all: true } });
      const sources = groups
        .map((g) => g.source)
        .filter((x): x is string => Boolean(x))
        .sort((a, b) => a.localeCompare(b, "pt-BR"));
      return finalizePie(
        groups.map((g) => ({
          key: g.source || "__none__",
          value: g._count._all,
          order: g.source ? sources.indexOf(g.source) : sources.length,
        })),
      );
    }
    case "tasks_by_priority": {
      const groups = await db.task.groupBy({ by: ["priority"], where: { doneAt: null }, _count: { _all: true } });
      return finalizePie(
        groups.map((g) => ({ key: g.priority, value: g._count._all, order: enumOrder(PRIORITY_ORDER, g.priority) })),
      );
    }
    case "finance_by_type": {
      const groups = await db.financeEntry.groupBy({ by: ["type"], _sum: { amount: true } });
      return finalizePie(
        groups.map((g) => ({
          key: g.type,
          value: Number(g._sum.amount ?? 0),
          order: enumOrder(FINANCE_ORDER, g.type),
        })),
      );
    }
    default:
      return [];
  }
}
