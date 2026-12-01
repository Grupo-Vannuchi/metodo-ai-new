import { isCronAuthorized, cronUnauthorized } from "@/lib/cron-auth";
import { countPendingPrivate, moveAllToPrivate } from "@/lib/storage/move-to-private";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One-off maintenance (spec 2026-12-01-anexos-privados): moves the attachments uploaded before 01/12/2026 from the
 * public bucket to private storage. MANUAL, ONCE, NEVER SCHEDULED; it leaves in the next PR. GET only counts;
 * POST with ?confirm=1 moves (without it, 400, so a stray curl changes nothing). Both need the CRON_SECRET.
 * The answer carries only numbers.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return cronUnauthorized();
  return Response.json({ ok: true, dryRun: true, ...(await countPendingPrivate()) });
}

export async function POST(req: Request) {
  if (!isCronAuthorized(req)) return cronUnauthorized();
  if (new URL(req.url).searchParams.get("confirm") !== "1") {
    return Response.json({ ok: false, error: "confirm_required" }, { status: 400 });
  }
  return Response.json({ ok: true, ...(await moveAllToPrivate()) });
}
