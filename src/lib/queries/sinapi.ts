import "server-only";
import type { SinapiRegime } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";
import { parseCursor, parseSinapiError, progressOf, type SinapiProgress } from "@/lib/sinapi/cursor";
import { isSinapiUf, type SinapiErrorInfo, type SinapiRegimeName, type SinapiUf } from "@/lib/sinapi/layout";

/** The most tables the list shows. The worst case is 27 states × 2 regimes × 12 months = 648 a year, each one a
 *  manual upload; past this, the screen says only the newest are shown. */
export const SINAPI_TABLE_LIST_MAX = 1000;

export type SinapiTableRow = {
  id: string;
  month: Date;
  uf: string;
  regime: SinapiRegime;
  inputCount: number;
  compositionCount: number;
  noCostCount: number;
  createdByName: string | null;
  createdAt: Date;
};

/** The company's ready SINAPI tables, newest month first. A table whose import is still running (`ready` false) is
 *  never listed (spec 2026-12-08 §2, item 5). */
export async function listSinapiTables(organizationId: string): Promise<SinapiTableRow[]> {
  const rows = await tenantDb(organizationId).sinapiTable.findMany({
    where: { ready: true },
    orderBy: [{ month: "desc" }, { uf: "asc" }, { regime: "asc" }],
    take: SINAPI_TABLE_LIST_MAX,
    select: {
      id: true,
      month: true,
      uf: true,
      regime: true,
      inputCount: true,
      compositionCount: true,
      noCostCount: true,
      createdById: true,
      createdAt: true,
    },
  });
  const names = await memberNames(organizationId, rows.map((r) => r.createdById));
  return rows.map(({ createdById, ...r }) => ({
    ...r,
    createdByName: createdById ? (names.get(createdById) ?? null) : null,
  }));
}

export type SinapiUploadState = {
  /** The last upload's choice (BudgetSettings), to come checked. */
  lastUfs: SinapiUf[];
  lastRegimes: SinapiRegimeName[];
  /** The import running in the company, if any (one at a time, plan D3). */
  active: { id: string; createdAt: Date; progress: SinapiProgress | null } | null;
  /** The newest import, when it failed: why. */
  lastFailed: { createdAt: Date; error: SinapiErrorInfo } | null;
};

/** What the upload panel shows. Call `expireAbandonedImports` first, so an abandoned import shows as failed. */
export async function getSinapiUploadState(organizationId: string): Promise<SinapiUploadState> {
  const db = tenantDb(organizationId);
  const [settings, active, newest] = await Promise.all([
    db.budgetSettings.findFirst({ select: { lastUfs: true, lastRegimes: true } }),
    db.sinapiImport.findFirst({
      where: { status: { in: ["UPLOADED", "READING"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, cursor: true },
    }),
    db.sinapiImport.findFirst({ orderBy: { createdAt: "desc" }, select: { status: true, createdAt: true, error: true } }),
  ]);
  return {
    lastUfs: (settings?.lastUfs ?? []).filter(isSinapiUf),
    lastRegimes: settings?.lastRegimes ?? [],
    active: active
      ? { id: active.id, createdAt: active.createdAt, progress: progressOf(parseCursor(active.cursor)) }
      : null,
    lastFailed:
      newest?.status === "FAILED"
        ? { createdAt: newest.createdAt, error: parseSinapiError(newest.error) ?? { code: "abandoned" } }
        : null,
  };
}
