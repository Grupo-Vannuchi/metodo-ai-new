import "server-only";
import type { Prisma } from "@prisma/client";

/**
 * The three locks of the SINAPI import (plan D8). All are transaction locks (`pg_advisory_xact_lock`): they end with
 * the transaction that took them. Order, so nobody waits in a circle: slice (only tried, never waited) → month →
 * the import's row (the `updateMany` that claims it). The cleanup of a failed import and the deletion of a table take
 * only month → row. The upload takes only its own.
 */
type LockTx = Pick<Prisma.TransactionClient, "$queryRaw">;

/** One slice at a time in the whole server (spec 2026-12-08 §2), only to bound the memory of the process. */
export const SINAPI_SLICE_LOCK = "sinapi_slice";

/** True when this transaction got the slice lock; false means another slice is running ("aguarde"). */
export async function tryLockSinapiSlice(tx: LockTx): Promise<boolean> {
  const rows = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${SINAPI_SLICE_LOCK})) AS locked`;
  return rows[0]?.locked === true;
}

/** The company + month ("AAAA-MM"): every slice of an import of that month, the cleanup of a failed import and the
 *  deletion of a table take it, in the same transaction as their writes. */
export async function lockSinapiMonth(tx: LockTx, organizationId: string, month: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`sinapi_month:${organizationId}:${month}`}))`;
}

/** The company's uploads: "no import running" and the creation, one at a time (plan D3). */
export async function lockSinapiUpload(tx: LockTx, organizationId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`sinapi_upload:${organizationId}`}))`;
}
