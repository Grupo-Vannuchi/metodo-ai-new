import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { isAllowedMediaHost } from "@/lib/downloader";
import { safeFetch } from "@/lib/net/safe-fetch";

export const dynamic = "force-dynamic";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/** The largest video the proxy streams. */
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;

/**
 * Download proxy: streams a resolved media URL back to the browser as an
 * attachment. Module-gated + host-allowlisted (anti-SSRF). Streaming from the
 * server keeps the same IP that resolved the (often IP-signed) URL. The
 * allowlist holds on EVERY redirect, not just the first URL, and the address
 * must be public (safeFetch).
 */
export async function GET(req: Request): Promise<Response> {
  const ctx = await getOrgContext();
  // The Downloader screen and its module (canUseScreen covers both), like the page and resolveDownload.
  if (!ctx || !canUseScreen(ctx, "downloader")) return new Response("Forbidden", { status: 403 });

  const { searchParams } = new URL(req.url);
  const u = searchParams.get("u");
  const name = (searchParams.get("name") || "video").replace(/[^\w.\-]+/g, "_").slice(0, 80) || "video";
  if (!u || !isAllowedMediaHost(u)) return new Response("Invalid URL", { status: 400 });

  let upstream: Response;
  try {
    upstream = await safeFetch(u, {
      headers: { "User-Agent": UA },
      allowHost: (host) => isAllowedMediaHost(`https://${host}/`),
      // A video may take minutes: the 30 s are for the headers; the body only can't go silent.
      streaming: true,
      timeoutMs: 30_000,
      maxBytes: MAX_VIDEO_BYTES,
    });
  } catch {
    return new Response("Upstream error", { status: 502 });
  }
  if (!upstream.ok || !upstream.body) return new Response("Upstream error", { status: 502 });

  const headers = new Headers({
    "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "no-store",
  });
  const len = upstream.headers.get("content-length");
  if (len) headers.set("Content-Length", len);

  return new Response(upstream.body, { status: 200, headers });
}
