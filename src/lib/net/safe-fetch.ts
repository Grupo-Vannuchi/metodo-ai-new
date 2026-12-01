import "server-only";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import { isIP } from "node:net";
import { Readable, Transform } from "node:stream";
import zlib from "node:zlib";
import { env } from "@/lib/env";
import { isBlockedSmtpAddress } from "@/lib/email-broadcast/smtp/address";

/**
 * `fetch` for addresses someone typed: a company's own Evolution server, an
 * automation's webhook, an Instagram link, a prospect's website. Without care,
 * any of them is a way into the platform's own network (loopback, private
 * ranges, the cloud metadata address): server-side request forgery.
 *
 * - Every hop's host is resolved and EVERY address it resolves to must be
 *   public (the same ranges the SMTP accounts refuse, src/lib/email-broadcast/
 *   smtp/address.ts, IPv4-mapped IPv6 and NAT64 included); an IP typed in the
 *   URL is judged the same way.
 * - The connection goes to the address that was checked (a custom `lookup`), so
 *   a name that answers "public" to the check and "private" to the connection
 *   (DNS rebinding) gets nowhere.
 * - Redirects are followed by hand, up to `maxRedirects`, and each new location
 *   goes through the same checks (and `allowHost`, when given). A 303, or a
 *   301/302 to a POST, continues as a GET without the body, like a browser.
 * - `timeoutMs` is the deadline for the WHOLE call, every hop and the body
 *   included, like `fetch` with `AbortSignal.timeout`. A media stream that may
 *   take long (`streaming: true`, the downloader) only bounds the wait for the
 *   headers. Either way the body must keep flowing (no 30 s of silence) and stay
 *   under `maxBytes` (counted after decompression); past either, it errors out.
 * - Only http and https.
 *
 * Outside production, loopback (127.0.0.0/8, ::1) is allowed by default, as the
 * WhatsApp dev guard does (src/lib/whatsapp/dev-guard.ts): local tests run fake
 * servers there. Other private ranges stay refused everywhere.
 *
 * Returns a standard Response (the body streams), or throws a SafeFetchError.
 * Covered by `npm run check:safe-fetch`.
 */

export type SafeFetchErrorCode =
  | "bad_url"
  | "blocked_host"
  | "host_not_found"
  | "host_not_allowed"
  | "too_many_redirects"
  | "timeout"
  | "too_large"
  | "network";

export class SafeFetchError extends Error {
  constructor(
    readonly code: SafeFetchErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "SafeFetchError";
  }
}

export type SafeFetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  /** Deadline for the whole call, body included (default 15 s); with `streaming`, only until the headers. */
  timeoutMs?: number;
  /** A long download read as a stream: `timeoutMs` stops at the headers, the body only has the idle limit. */
  streaming?: boolean;
  /** Largest body, after decompression (default 10 MB). */
  maxBytes?: number;
  /** Redirects to follow, each one checked again (default 5; 0 = return the 3xx as is). */
  maxRedirects?: number;
  /** An extra rule for every hop's host (e.g. the downloader's media hosts). */
  allowHost?: (hostname: string) => boolean;
  /** Allow 127.0.0.0/8 and ::1. Default: outside production only. */
  allowLoopback?: boolean;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;
const IDLE_MS = 30_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function isLoopback(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return ip.startsWith("127.");
  if (v === 6) {
    const lower = ip.toLowerCase();
    return lower === "::1" || /^::ffff:127\./.test(lower);
  }
  return false;
}

/** Whether a request may connect to this IP. */
export function isAllowedAddress(ip: string, allowLoopback: boolean): boolean {
  if (allowLoopback && isLoopback(ip)) return true;
  return !isBlockedSmtpAddress(ip);
}

/** The host as `net` sees it: without the brackets of an IPv6 literal. */
function bareHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "");
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** A `lookup` for http.request that only ever hands out a checked, public address. */
function guardedLookup(allowLoopback: boolean) {
  return (hostname: string, options: dns.LookupOptions, callback: LookupCallback) => {
    dns.lookup(hostname, { all: true }, (err, addresses) => {
      // The SafeFetchError as it is: its `code` is what callers read (a DNS errno code would override it).
      if (err) return callback(new SafeFetchError("host_not_found"), "");
      // One internal address is enough to refuse the name: it could be steered there.
      if (addresses.length === 0 || addresses.some((a) => !isAllowedAddress(a.address, allowLoopback))) {
        return callback(new SafeFetchError("blocked_host"), "");
      }
      const chosen = addresses.find((a) => a.family === 4) ?? addresses[0];
      // Node asks for `all` when it races IPv4 and IPv6 (autoSelectFamily): answer in the shape it asked for.
      if (options?.all) return callback(null, [chosen]);
      return callback(null, chosen.address, chosen.family);
    });
  };
}

/** Counts the body and errors out past the limit. */
function byteLimit(maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      seen += chunk.length;
      if (seen > maxBytes) return done(new SafeFetchError("too_large"));
      done(null, chunk);
    },
  });
}

function decoderFor(encoding: string | undefined): Transform | null {
  switch ((encoding ?? "").trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return zlib.createGunzip();
    case "deflate":
      return zlib.createInflate();
    case "br":
      return zlib.createBrotliDecompress();
    default:
      return null;
  }
}

function checkUrl(url: URL, init: SafeFetchInit, allowLoopback: boolean): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new SafeFetchError("bad_url", "protocol");
  const host = bareHost(url);
  if (!host) throw new SafeFetchError("bad_url", "host");
  if (init.allowHost && !init.allowHost(host.toLowerCase())) throw new SafeFetchError("host_not_allowed");
  // An IP in the URL never goes through `lookup` (net connects to it directly): judge it here.
  if (isIP(host) && !isAllowedAddress(host, allowLoopback)) throw new SafeFetchError("blocked_host");
}

function once(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | Buffer | undefined,
  deadline: AbortSignal,
  allowLoopback: boolean,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(url, {
      method,
      headers: body !== undefined ? { ...headers, "content-length": String(Buffer.byteLength(body)) } : headers,
      lookup: guardedLookup(allowLoopback) as unknown as typeof dns.lookup,
    });
    // Until this hop's headers; safeFetch takes the deadline over for the body.
    if (deadline.aborted) return reject(new SafeFetchError("timeout"));
    const onTimeout = () => req.destroy(new SafeFetchError("timeout"));
    deadline.addEventListener("abort", onTimeout, { once: true });
    req.on("response", (res) => {
      deadline.removeEventListener("abort", onTimeout);
      resolve(res);
    });
    req.on("error", (e) => {
      deadline.removeEventListener("abort", onTimeout);
      reject(e instanceof SafeFetchError ? e : new SafeFetchError("network", e.message));
    });
    if (body !== undefined) req.write(body);
    req.end();
  });
}

export async function safeFetch(rawUrl: string | URL, init: SafeFetchInit = {}): Promise<Response> {
  const allowLoopback = init.allowLoopback ?? env.NODE_ENV !== "production";
  const timeoutMs = init.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = init.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = init.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  // One deadline for the call. An AbortSignal timer, like fetch's callers used, so the checks that watch the
  // timeouts of the Evolution calls see them.
  const deadline = AbortSignal.timeout(timeoutMs);

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeFetchError("bad_url");
  }
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body;
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = v;

  for (let hop = 0; ; hop++) {
    checkUrl(url, init, allowLoopback);
    const res = await once(url, method, headers, body, deadline, allowLoopback);
    const status = res.statusCode ?? 0;
    const location = res.headers.location;

    if (REDIRECTS.has(status) && location && maxRedirects > 0) {
      res.resume(); // drop the redirect's own body
      if (hop >= maxRedirects) throw new SafeFetchError("too_many_redirects");
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        throw new SafeFetchError("bad_url", "location");
      }
      if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
        method = "GET";
        body = undefined;
        delete headers["content-type"];
      }
      // Credentials don't follow the request to another host.
      if (next.host !== url.host) {
        delete headers.authorization;
        delete headers.apikey;
        delete headers.cookie;
      }
      url = next;
      continue;
    }

    // The body: decompressed when the server compressed it, capped, and never silent for long.
    const decoder = decoderFor(res.headers["content-encoding"] as string | undefined);
    let stream: NodeJS.ReadableStream = res;
    if (decoder) stream = res.pipe(decoder);
    const limited = stream.pipe(byteLimit(maxBytes));
    res.setTimeout(IDLE_MS, () => res.destroy(new SafeFetchError("timeout", "body")));
    res.on("error", (e) => limited.destroy(e));
    decoder?.on("error", (e) => limited.destroy(e));
    // Over the size cap (or any error downstream), let go of the socket at once, not after the idle limit.
    limited.on("error", () => res.destroy());
    // The deadline also covers the body, unless this is a long stream.
    if (!init.streaming) {
      const onBodyTimeout = () => res.destroy(new SafeFetchError("timeout"));
      if (deadline.aborted) onBodyTimeout();
      else {
        deadline.addEventListener("abort", onBodyTimeout, { once: true });
        const release = () => deadline.removeEventListener("abort", onBodyTimeout);
        limited.on("end", release);
        limited.on("close", release);
      }
    }

    const outHeaders = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (v === undefined) continue;
      // A decoded body no longer matches the server's encoding and length.
      if (decoder && (k === "content-encoding" || k === "content-length")) continue;
      outHeaders.set(k, Array.isArray(v) ? v.join(", ") : v);
    }
    const noBody = status === 204 || status === 205 || status === 304 || method === "HEAD";
    if (noBody) res.resume();
    const response = new Response(noBody ? null : (Readable.toWeb(limited as Readable) as ReadableStream<Uint8Array>), {
      status: status >= 200 && status <= 599 ? status : 502,
      statusText: res.statusMessage,
      headers: outHeaders,
    });
    // Where the request ended up, after the redirects.
    Object.defineProperty(response, "url", { value: url.toString() });
    return response;
  }
}
