import "server-only";
import { readPrivate } from "@/lib/storage/blob";
import { privateFileHeaders } from "@/lib/storage/file-headers";

/**
 * Send a private file (a `private:` reference) as the response, after the route checked session, company and
 * screen. 404 when the reference is not private or the file is gone: never a redirect to a stored URL (guide 05).
 */
export async function privateFileResponse(
  ref: string,
  file: { name: string; mime: string; inline: boolean },
): Promise<Response> {
  const stored = await readPrivate(ref);
  if (!stored) return new Response("Not found", { status: 404 });
  return new Response(stored.body, { headers: privateFileHeaders(file) });
}
