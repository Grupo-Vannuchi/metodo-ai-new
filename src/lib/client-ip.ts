import "server-only";
import { isIP } from "node:net";
import { headers } from "next/headers";

/**
 * The visitor's IP as the Hostinger CDN hands it to the app: `X-Real-IP`, else
 * the LAST entry of `X-Forwarded-For` (the address that connected to the CDN;
 * earlier entries are written by the client and can be forged). Next.js only
 * fills `X-Forwarded-For` when it is missing (the socket address, `::1` in dev).
 * Null when neither header holds a valid IP.
 *
 * Trust ends at the CDN: a request sent straight to the server's address can
 * carry any value. So a limit keyed by this is a brake on abuse, never an
 * identity, and it always comes with a ceiling that doesn't depend on the IP.
 */
export function clientIpFrom(h: Pick<Headers, "get">): string | null {
  const real = h.get("x-real-ip")?.trim();
  if (real && isIP(real)) return real;
  const last = h.get("x-forwarded-for")?.split(",").pop()?.trim();
  if (last && isIP(last)) return last;
  return null;
}

/** `clientIpFrom` for the current request (server actions and route handlers). */
export async function clientIp(): Promise<string | null> {
  return clientIpFrom(await headers());
}

let lastNoIpWarn = 0;

/**
 * `clientIp()` for a per-IP limit. Without an IP that limit is off, which would
 * otherwise go unnoticed (say, the CDN stops sending the headers), so it says so
 * in the log at most once a minute, never with the header values.
 */
export async function clientIpForLimit(scope: string): Promise<string | null> {
  const ip = await clientIp();
  if (!ip && Date.now() - lastNoIpWarn > 60_000) {
    lastNoIpWarn = Date.now();
    console.warn(`[client-ip] ${scope}: no visitor IP in X-Real-IP / X-Forwarded-For, the per-IP limit is off`);
  }
  return ip;
}

/**
 * The key a per-IP limit counts under. IPv4 as is. IPv6 by its /64 network,
 * because one connection usually gets a whole /64 and could rotate addresses
 * inside it at will. An IPv4-mapped IPv6 (`::ffff:1.2.3.4`) counts as the IPv4.
 */
export function ipLimitKey(ip: string): string {
  const v = isIP(ip);
  if (v === 4) return ip;
  if (v !== 6) return ip;
  const lower = ip.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  const groups = expandIpv6(lower);
  return groups ? `${groups.slice(0, 4).join(":")}::/64` : lower;
}

/** The 8 hextets of an IPv6 address, or null for forms this doesn't expand (embedded IPv4). */
function expandIpv6(ip: string): string[] | null {
  if (ip.includes(".")) return null;
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined && tail ? tail.split(":") : [];
  const missing = 8 - h.length - t.length;
  if (missing < 0 || (tail === undefined && missing !== 0)) return null;
  return [...h, ...Array(missing).fill("0"), ...t].map((g) => g.replace(/^0+(?=.)/, ""));
}
