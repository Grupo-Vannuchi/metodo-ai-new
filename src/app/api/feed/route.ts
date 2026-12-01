import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { listFeed } from "@/lib/queries/feed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The team feed (last 24h), refetched live by the feed page. */
export async function GET() {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  // The feed list polled by the feed page: the "feed" screen, like the page and its actions.
  if (!canUseScreen(ctx, "feed")) return new Response("Forbidden", { status: 403 });
  const posts = await listFeed(ctx.organizationId, ctx.userId);
  return Response.json(posts);
}
