import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";
import { mergeTimeline, type TimelineEvent } from "@/lib/obras/timeline";

const PAGE = 30;
export type TimelineRow = TimelineEvent & { userName: string | null };

/** How a status change of an RDO reads in the timeline. */
function moveOf(from: string | null, to: string): "submitted" | "approved" | "returned" | "reopened" | null {
  if (to === "SUBMITTED") return "submitted";
  if (to === "APPROVED") return "approved";
  if (to === "DRAFT") return from === "APPROVED" ? "reopened" : "returned";
  return null;
}

/**
 * The obra's timeline (spec §6), newest first, one page of PAGE before `before` (null = from now). Each source cut in
 * the database brings PAGE + 1, so mergeTimeline can tell there is a next page; the RDO openings come all (one per
 * day at most) and are cut in memory. Null when the obra is not this company's.
 */
export async function listObraTimeline(organizationId: string, obraId: string, before: Date | null) {
  const db = tenantDb(organizationId);
  const obra = await db.obra.findFirst({ where: { id: obraId }, select: { createdAt: true, createdById: true } });
  if (!obra) return null;
  const at = before ? { lt: before } : undefined;
  const rdos = await db.rdo.findMany({
    where: { obraId },
    select: { id: true, number: true, createdAt: true, createdById: true },
  });
  const numberOf = new Map(rdos.map((r) => [r.id, r.number]));
  const [moves, created, resolved, documents] = await Promise.all([
    rdos.length
      ? db.statusTransition.findMany({
          where: { entity: "Rdo", entityId: { in: rdos.map((r) => r.id) }, ...(at ? { createdAt: at } : {}) },
          orderBy: { createdAt: "desc" },
          take: PAGE + 1,
          select: { entityId: true, from: true, to: true, note: true, userId: true, createdAt: true },
        })
      : Promise.resolve([]),
    db.obraOccurrence.findMany({
      where: { obraId, ...(at ? { createdAt: at } : {}) },
      orderBy: { createdAt: "desc" },
      take: PAGE + 1,
      select: { id: true, kind: true, createdAt: true, createdById: true },
    }),
    db.obraOccurrence.findMany({
      where: { obraId, resolvedAt: at ?? { not: null } },
      orderBy: { resolvedAt: "desc" },
      take: PAGE + 1,
      select: { id: true, kind: true, resolvedAt: true, resolvedById: true },
    }),
    db.obraFile.findMany({
      where: { obraId, kind: "DOCUMENT", ...(at ? { createdAt: at } : {}) },
      orderBy: { createdAt: "desc" },
      take: PAGE + 1,
      select: { name: true, createdAt: true, uploadedById: true },
    }),
  ]);

  const lists: TimelineEvent[][] = [
    !before || obra.createdAt < before ? [{ kind: "obra_created", at: obra.createdAt, userId: obra.createdById }] : [],
    rdos
      .filter((r) => !before || r.createdAt < before)
      .map((r) => ({ kind: "rdo_opened" as const, at: r.createdAt, userId: r.createdById, rdoId: r.id, number: r.number })),
    moves.flatMap((m) => {
      const move = moveOf(m.from, m.to);
      return move
        ? [
            {
              kind: "rdo_move" as const,
              at: m.createdAt,
              userId: m.userId,
              rdoId: m.entityId,
              number: numberOf.get(m.entityId) ?? 0,
              move,
              note: m.note,
            },
          ]
        : [];
    }),
    created.map((o) => ({
      kind: "occurrence_created" as const,
      at: o.createdAt,
      userId: o.createdById,
      occurrenceId: o.id,
      occurrenceKind: o.kind,
    })),
    resolved.flatMap((o) =>
      o.resolvedAt
        ? [
            {
              kind: "occurrence_resolved" as const,
              at: o.resolvedAt,
              userId: o.resolvedById,
              occurrenceId: o.id,
              occurrenceKind: o.kind,
            },
          ]
        : [],
    ),
    documents.map((d) => ({ kind: "document" as const, at: d.createdAt, userId: d.uploadedById, name: d.name })),
  ];
  const page = mergeTimeline(lists, PAGE);
  const names = await memberNames(organizationId, page.events.map((e) => e.userId));
  return {
    events: page.events.map((e): TimelineRow => ({ ...e, userName: e.userId ? (names.get(e.userId) ?? null) : null })),
    next: page.next,
  };
}
