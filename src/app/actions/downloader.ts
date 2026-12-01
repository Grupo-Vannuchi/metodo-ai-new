"use server";

import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { resolveMedia, type ResolveResult } from "@/lib/downloader";

/** Resolve a social media link into downloadable file(s). Module-gated. */
export async function resolveDownload(url: string): Promise<ResolveResult> {
  const ctx = await getOrgContext();
  // The screen and its module (canUseScreen covers both), like downloader/page.tsx.
  if (!ctx || !canUseScreen(ctx, "downloader")) return { ok: false, error: "failed" };
  if (typeof url !== "string" || url.trim().length < 8) return { ok: false, error: "invalid_url" };
  return resolveMedia(url);
}
