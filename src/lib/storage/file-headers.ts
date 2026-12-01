import { servedContentType } from "@/lib/storage/content-type";

/**
 * Pure helpers for serving a private file (src/lib/storage/serve.ts) and for reading the pathname out of a legacy
 * public URL (the one-off move, src/lib/storage/move-to-private.ts). Pure: the check script imports it.
 */

/** Types the browser may show in a tab: PDF and the raster images uploads accept. */
const INLINE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

/** `inline`/`attachment` with the original name: an ASCII fallback plus the UTF-8 form (RFC 6266 / 5987). */
export function contentDisposition(name: string, kind: "inline" | "attachment"): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "documento";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * Headers for a private file. The type goes through servedContentType (a page-like type becomes a download);
 * inline only for PDF and images, and only when the route asks for it. The PDF shown inline carries just
 * `frame-ancestors 'self'`: with `default-src` or `sandbox`, some Chrome versions show the PDF viewer blocked, and
 * the PDF viewers never give the file's script access to our origin. Everything else is sandboxed.
 */
export function privateFileHeaders(file: { name: string; mime: string; inline: boolean }): Record<string, string> {
  const type = servedContentType(file.mime);
  const base = type.split(";")[0].trim().toLowerCase();
  const inline = file.inline && INLINE_TYPES.has(base);
  return {
    "Content-Type": type,
    "Content-Disposition": contentDisposition(file.name, inline ? "inline" : "attachment"),
    "Content-Security-Policy":
      inline && base === "application/pdf" ? "frame-ancestors 'self'" : "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
}

/**
 * Whether a Supabase Storage error answer means "this object does not exist" (vs. anything else, a missing
 * BUCKET included). Newer versions answer 404 with `code: "NoSuchKey"`; older ones 400 with
 * `statusCode: "404"` and "Object not found". A missing or renamed bucket says "Bucket not found" with the same
 * statusCode, and must NOT read as a missing file: the e-mail sender would fall back to the public copy in silence.
 */
export function isMissingObjectAnswer(
  status: number,
  body: { statusCode?: string; code?: string; error?: string; message?: string } | null,
): boolean {
  if (!body || (status !== 404 && !(status === 400 && body.statusCode === "404"))) return false;
  if (/bucket/i.test(`${body.code ?? ""} ${body.error ?? ""} ${body.message ?? ""}`)) return false;
  return body.code === "NoSuchKey" || /^object not found$/i.test(body.message ?? "") || /^object not found$/i.test(body.error ?? "");
}

const PUBLIC_MEDIA_PATH = "/storage/v1/object/public/media/";
const LOCAL_MEDIA_PREFIX = "/api/media/";

/**
 * The pathname inside the public `media` bucket that a legacy row URL points to, or null. Only this project's
 * public URL (the exact origin of SUPABASE_URL, compared as text) or the local media route. The URL is never
 * parsed or decoded: `new URL` would resolve "%2E%2E" and ".." before any check. Keys the app writes are
 * `[\w.-]` names, so any "%", "?", "#" or "\" is refused, and so is a "..", "." or empty segment.
 */
export function legacyMediaPathname(url: string, supabaseUrl: string | undefined): string | null {
  let raw: string;
  if (url.startsWith(LOCAL_MEDIA_PREFIX)) {
    raw = url.slice(LOCAL_MEDIA_PREFIX.length);
  } else {
    if (!supabaseUrl) return null;
    let origin: string;
    try {
      origin = new URL(supabaseUrl).origin;
    } catch {
      return null;
    }
    const prefix = `${origin}${PUBLIC_MEDIA_PATH}`;
    if (!url.startsWith(prefix)) return null;
    raw = url.slice(prefix.length);
  }
  if (!raw || /[%?#\\]/.test(raw) || raw.startsWith("/")) return null;
  if (raw.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return raw;
}
