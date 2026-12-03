import "server-only";
import type { ObraOccurrenceKind } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";
import { dateToDay } from "@/lib/obras/dates";
import type { OccurrenceFormValues } from "@/lib/validations/occurrence";
import type { RdoPhoto } from "@/lib/obras/photo-rules";

export type OccurrenceRow = {
  id: string;
  date: Date;
  kind: ObraOccurrenceKind;
  description: string;
  impactDays: number | null;
  impactValue: number | null;
  resolvedAt: Date | null;
  photoCount: number;
  createdByName: string | null;
};

/** The occurrences of an obra: the open ones first, then the newest day first. */
export async function listOccurrences(organizationId: string, obraId: string): Promise<OccurrenceRow[]> {
  const rows = await tenantDb(organizationId).obraOccurrence.findMany({
    where: { obraId },
    orderBy: [{ resolvedAt: { sort: "desc", nulls: "first" } }, { date: "desc" }, { createdAt: "desc" }],
    take: 500,
    select: {
      id: true,
      date: true,
      kind: true,
      description: true,
      impactDays: true,
      impactValue: true,
      resolvedAt: true,
      createdById: true,
      _count: { select: { photos: { where: { organizationId, kind: "PHOTO", deletedAt: null } } } },
    },
  });
  const names = await memberNames(organizationId, rows.map((r) => r.createdById));
  return rows.map((r) => ({
    id: r.id,
    date: r.date,
    kind: r.kind,
    description: r.description,
    impactDays: r.impactDays,
    impactValue: r.impactValue == null ? null : Number(r.impactValue),
    resolvedAt: r.resolvedAt,
    photoCount: r._count.photos,
    createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
  }));
}

/** One occurrence of an obra, as its page needs it. Null when not this company's or not this obra's. */
export async function getOccurrence(organizationId: string, obraId: string, id: string) {
  const occ = await tenantDb(organizationId).obraOccurrence.findFirst({
    where: { id, obraId },
    include: { obra: { select: { id: true, code: true, name: true } } },
  });
  if (!occ) return null;
  const names = await memberNames(organizationId, [occ.createdById, occ.resolvedById]);
  const values: OccurrenceFormValues = {
    date: dateToDay(occ.date),
    kind: occ.kind,
    description: occ.description,
    impactsSchedule: occ.impactsSchedule,
    impactDays: occ.impactDays,
    impactsCost: occ.impactsCost,
    impactValue: occ.impactValue == null ? null : Number(occ.impactValue),
  };
  return {
    id: occ.id,
    obra: occ.obra,
    values,
    resolvedAt: occ.resolvedAt,
    createdById: occ.createdById,
    createdByName: occ.createdById ? (names.get(occ.createdById) ?? null) : null,
    resolvedByName: occ.resolvedById ? (names.get(occ.resolvedById) ?? null) : null,
  };
}
export type OccurrenceView = NonNullable<Awaited<ReturnType<typeof getOccurrence>>>;

/** Open occurrences of an obra (the Geral panel, spec §4). */
export function openOccurrenceCount(organizationId: string, obraId: string): Promise<number> {
  return tenantDb(organizationId).obraOccurrence.count({ where: { obraId, resolvedAt: null } });
}

/** The active photos of an occurrence, oldest first (never the `private:` reference). */
export async function listOccurrencePhotos(organizationId: string, obraId: string, id: string): Promise<RdoPhoto[]> {
  const rows = await tenantDb(organizationId).obraFile.findMany({
    where: { obraId, occurrenceId: id, kind: "PHOTO", deletedAt: null },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: { id: true, name: true, takenAt: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, takenAt: r.takenAt?.toISOString() ?? null }));
}
