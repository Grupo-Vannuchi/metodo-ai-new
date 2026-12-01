import { promises as fs } from "node:fs";
import path from "node:path";
import { getOrgContext } from "@/lib/tenant";
import { resolveLocalMedia } from "@/lib/storage/local-path";

export const runtime = "nodejs";

/**
 * Serves locally-stored chat media in development (the `.media/` fallback used
 * when Vercel Blob isn't configured). Paths are `whatsapp/<orgId>/<file>`, so we
 * require the caller's org to match — media is personal data (LGPD). In
 * production media lives on Blob's CDN and this route is never hit.
 */
const LOCAL_DIR = path.join(process.cwd(), ".media");

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  amr: "audio/amr",
  mp4: "video/mp4",
  "3gp": "video/3gpp",
  pdf: "application/pdf",
};

export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });

  // Expected: whatsapp/<orgId>/<file>, inside the caller's own folder (tenant + no "..").
  const target = resolveLocalMedia(LOCAL_DIR, ctx.organizationId, (await params).path ?? []);
  if (!target.ok) {
    return new Response(target.status === 403 ? "Forbidden" : "Bad request", { status: target.status });
  }
  const file = target.file;

  try {
    const buf = await fs.readFile(file);
    const ext = (path.basename(file).split(".").pop() ?? "").toLowerCase();
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
