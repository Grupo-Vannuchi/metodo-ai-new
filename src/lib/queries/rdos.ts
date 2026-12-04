import "server-only";
import type { Prisma, RdoStatus } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";
import { scheduleLabels } from "@/lib/queries/obra-activities";
import { dateToDay, dayToDate } from "@/lib/obras/dates";
import { labelProgress, type ProgressLabel } from "@/lib/obras/progress";
import type { RdoFormValues } from "@/lib/validations/rdo";
import { RDO_PHOTOS_MAX, type RdoPhoto } from "@/lib/obras/photo-rules";
import { RDO_PERIOD_MAX_DAYS } from "@/lib/obras/rdo-period";

export type RdoRow = {
  id: string;
  number: number;
  date: Date;
  status: RdoStatus;
  laborTotal: number;
  createdByName: string | null;
};

const sum = (lines: { quantity: number }[]) => lines.reduce((s, l) => s + l.quantity, 0);

type RdoWithLines = Prisma.RdoGetPayload<{
  include: { labor: true; equipment: true; progress: { select: { activityId: true; percent: true } } };
}>;

/** The form values of an RDO row with its lines (the editor and the PDFs read the same shape); progress already labeled. */
function rdoValues(rdo: RdoWithLines, progress: ProgressLabel[]): RdoFormValues {
  return {
    date: dateToDay(rdo.date),
    weatherMorning: rdo.weatherMorning,
    weatherAfternoon: rdo.weatherAfternoon,
    weatherNight: rdo.weatherNight,
    workableMorning: rdo.workableMorning,
    workableAfternoon: rdo.workableAfternoon,
    workableNight: rdo.workableNight,
    workStart: rdo.workStart ?? "",
    workEnd: rdo.workEnd ?? "",
    productiveHours: rdo.productiveHours == null ? null : Number(rdo.productiveHours),
    activitiesDone: rdo.activitiesDone ?? "",
    activitiesStopped: rdo.activitiesStopped ?? "",
    materialsReceived: rdo.materialsReceived ?? "",
    materialsUsed: rdo.materialsUsed ?? "",
    visits: rdo.visits ?? "",
    comments: rdo.comments ?? "",
    labor: rdo.labor.map((l) => ({
      supplierId: l.supplierId ?? "",
      companyName: l.companyName ?? "",
      role: l.role,
      quantity: l.quantity,
    })),
    equipment: rdo.equipment.map((e) => ({
      assetId: e.assetId ?? "",
      name: e.name,
      quantity: e.quantity,
      hours: e.hours == null ? null : Number(e.hours),
    })),
    progress: progress.map((p) => ({ activityId: p.activityId, percent: p.percent })),
  };
}

/** The RDOs of an obra, newest day first. */
export async function listRdos(organizationId: string, obraId: string): Promise<RdoRow[]> {
  const rows = await tenantDb(organizationId).rdo.findMany({
    where: { obraId },
    orderBy: { date: "desc" },
    take: 400,
    select: {
      id: true,
      number: true,
      date: true,
      status: true,
      createdById: true,
      labor: { select: { quantity: true } },
    },
  });
  const names = await memberNames(organizationId, rows.map((r) => r.createdById));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    date: r.date,
    status: r.status,
    laborTotal: sum(r.labor),
    createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
  }));
}

/** One RDO of an obra, as the editor needs it (the history without the snapshot). Null when not this company's. */
export async function getRdoView(organizationId: string, obraId: string, rdoId: string) {
  const db = tenantDb(organizationId);
  const rdo = await db.rdo.findFirst({
    where: { id: rdoId, obraId },
    include: {
      labor: { where: { organizationId }, orderBy: { id: "asc" } },
      equipment: { where: { organizationId }, orderBy: { id: "asc" } },
      progress: { where: { organizationId }, select: { activityId: true, percent: true } },
      obra: { select: { id: true, code: true, name: true, status: true } },
    },
  });
  if (!rdo) return null;
  const history = await db.statusTransition.findMany({
    where: { entity: "Rdo", entityId: rdoId },
    orderBy: { createdAt: "asc" },
    select: { id: true, from: true, to: true, userId: true, note: true, createdAt: true },
  });
  const names = await memberNames(organizationId, [rdo.createdById, rdo.approvedById, ...history.map((h) => h.userId)]);
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);

  // Spec §2: today's code and name, in the schedule's order (the RDO stores only the activity's id).
  const progress = labelProgress(
    rdo.progress,
    rdo.progress.length > 0 ? await scheduleLabels(db, organizationId, rdo.obraId) : null,
  );
  const values = rdoValues(rdo, progress);

  return {
    id: rdo.id,
    obraId: rdo.obraId,
    number: rdo.number,
    status: rdo.status,
    version: rdo.version,
    submittedAt: rdo.submittedAt,
    approvedAt: rdo.approvedAt,
    createdById: rdo.createdById,
    createdByName: name(rdo.createdById),
    approvedByName: name(rdo.approvedById),
    obra: rdo.obra,
    values,
    progress,
    history: history.map((h) => ({
      id: h.id,
      from: h.from,
      to: h.to,
      note: h.note,
      createdAt: h.createdAt,
      userName: name(h.userId),
    })),
  };
}
export type RdoView = NonNullable<Awaited<ReturnType<typeof getRdoView>>>;

/** The active photos of an RDO, oldest first (never the `private:` reference). */
export async function listRdoPhotos(organizationId: string, obraId: string, rdoId: string): Promise<RdoPhoto[]> {
  const rows = await tenantDb(organizationId).obraFile.findMany({
    where: { obraId, rdoId, kind: "PHOTO", deletedAt: null },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { id: true, name: true, takenAt: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, takenAt: r.takenAt?.toISOString() ?? null }));
}

/**
 * The period PDF (spec §3): the obra's SUBMITTED and APPROVED RDOs between two Brasília days, oldest first, with the
 * "sent by" line, and the first `photosPerRdo` photos of each (0 = none) plus how many stayed out. Drafts only counted.
 * The labor, equipment and progress lines carry their own organizationId filter: tenantDb only filters the top level.
 */
export async function getRdoPeriod(organizationId: string, obraId: string, from: string, to: string, photosPerRdo: number) {
  const db = tenantDb(organizationId);
  const date = { gte: dayToDate(from), lte: dayToDate(to) };
  const [rows, drafts] = await Promise.all([
    db.rdo.findMany({
      where: { obraId, date, status: { in: ["SUBMITTED", "APPROVED"] } },
      orderBy: { date: "asc" },
      take: RDO_PERIOD_MAX_DAYS,
      include: {
        labor: { where: { organizationId }, orderBy: { id: "asc" } },
        equipment: { where: { organizationId }, orderBy: { id: "asc" } },
        progress: { where: { organizationId }, select: { activityId: true, percent: true } },
      },
    }),
    db.rdo.count({ where: { obraId, date, status: "DRAFT" } }),
  ]);
  const ids = rows.map((r) => r.id);
  const [sent, photos] = await Promise.all([
    ids.length
      ? db.statusTransition.findMany({
          where: { entity: "Rdo", entityId: { in: ids }, to: "SUBMITTED" },
          orderBy: { createdAt: "asc" },
          select: { entityId: true, to: true, userId: true, createdAt: true },
        })
      : [],
    ids.length && photosPerRdo > 0
      ? db.obraFile.findMany({
          where: { obraId, rdoId: { in: ids }, kind: "PHOTO", deletedAt: null },
          orderBy: { createdAt: "asc" },
          take: ids.length * RDO_PHOTOS_MAX,
          select: { id: true, name: true, takenAt: true, rdoId: true },
        })
      : [],
  ]);
  const names = await memberNames(organizationId, [...rows.map((r) => r.approvedById), ...sent.map((s) => s.userId)]);
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const labels = rows.some((r) => r.progress.length > 0) ? await scheduleLabels(db, organizationId, obraId) : null;
  const items = rows.map((r) => {
    const mine = photos.filter((p) => p.rdoId === r.id);
    const progress = labelProgress(r.progress, labels);
    return {
      rdo: {
        number: r.number,
        status: r.status,
        values: rdoValues(r, progress),
        progress,
        approvedAt: r.approvedAt,
        approvedByName: name(r.approvedById),
        history: sent
          .filter((s) => s.entityId === r.id)
          .map((s) => ({ to: s.to, createdAt: s.createdAt, userName: name(s.userId) })),
      },
      photos: mine.slice(0, photosPerRdo).map((p) => ({ id: p.id, name: p.name, takenAt: p.takenAt?.toISOString() ?? null })),
      morePhotos: Math.max(0, mine.length - photosPerRdo),
    };
  });
  return { items, drafts };
}

/** The RDO numbers of the obra's Geral panel (spec §4). */
export async function obraRdoStats(organizationId: string, obraId: string) {
  const db = tenantDb(organizationId);
  const [total, awaiting, last7] = await Promise.all([
    db.rdo.count({ where: { obraId } }),
    db.rdo.count({ where: { obraId, status: "SUBMITTED" } }),
    db.rdo.findMany({
      where: { obraId },
      orderBy: { date: "desc" },
      take: 7,
      select: { date: true, labor: { select: { quantity: true } } },
    }),
  ]);
  const sums = last7.map((r) => sum(r.labor));
  return {
    total,
    awaiting,
    lastDate: last7[0]?.date ?? null,
    lastLabor: sums.length > 0 ? sums[0] : null,
    avgLabor7: sums.length > 0 ? Math.round((sums.reduce((a, b) => a + b, 0) / sums.length) * 10) / 10 : null,
  };
}

/**
 * Suppliers and assets to pick in the RDO, only for who has the "supplies" screen (the server decides and passes
 * it as a prop). Without it, the editor takes a free company name and a free equipment name.
 */
export async function rdoOptions(organizationId: string, canSupplies: boolean) {
  if (!canSupplies) return { suppliers: [], assets: [] };
  const db = tenantDb(organizationId);
  const [suppliers, assets] = await Promise.all([
    db.supplier.findMany({ orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true } }),
    db.asset.findMany({ orderBy: { name: "asc" }, take: 1000, select: { id: true, name: true } }),
  ]);
  return { suppliers, assets };
}
export type RdoOptions = Awaited<ReturnType<typeof rdoOptions>>;
