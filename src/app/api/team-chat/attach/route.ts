import type { NextRequest } from "next/server";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { attachKindsFor } from "@/lib/team-chat/attach-access";
import { searchAttachables, type AttachKind } from "@/lib/queries/team-chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS: AttachKind[] = ["TASK", "CONTACT", "COMPANY", "OPP", "LEAD"];

/**
 * Search the org's entities for the attachment picker of the team chat (Conversas) and of the feed. The caller
 * needs one of those two screens, and each kind needs its own screen (attachKindsFor, the same list the pages offer).
 */
export async function GET(req: NextRequest) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "inbox") && !canUseScreen(ctx, "feed")) return new Response("Forbidden", { status: 403 });

  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") as AttachKind | null;
  if (!type || !KINDS.includes(type)) return new Response("Bad request", { status: 400 });
  if (!attachKindsFor(ctx).includes(type)) return new Response("Forbidden", { status: 403 });

  const results = await searchAttachables(ctx.organizationId, type, searchParams.get("q") ?? "");
  return Response.json(results);
}
