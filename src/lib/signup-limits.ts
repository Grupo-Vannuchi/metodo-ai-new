import "server-only";
import { makeRateLimiter } from "@/lib/ratelimit";
import { ipLimitKey } from "@/lib/client-ip";

/**
 * Sign-up brakes, shared by every way an account is born: the sign-up form
 * (src/app/actions/auth.ts) and the first sign-in through Google or Microsoft
 * (src/lib/oauth/session.ts). Each new account gets a company, a funnel and,
 * on the form, an e-mail from our domain, so: at most SIGNUP_PER_IP per visitor
 * IP, and at most SIGNUP_ALL accounts created per hour across the whole site,
 * which holds even for someone who rotates IPs. Both let the request through
 * when Redis is off (local dev) or down (src/lib/ratelimit.ts).
 */
const SIGNUP_PER_IP = 10;
const SIGNUP_ALL = 30;
const HOUR = 3600;

/**
 * Counts one attempt against the visitor's IP (from `clientIpForLimit`, read by the caller: the request is
 * theirs); false = this IP is over its hourly limit. No IP (local dev, a script) = no per-IP limit.
 */
export async function signupIpAllowed(ip: string | null): Promise<boolean> {
  const perIp = makeRateLimiter("signup-ip", SIGNUP_PER_IP, HOUR);
  return !(perIp && ip && !(await perIp.limit(ipLimitKey(ip))).success);
}

/**
 * Counts one account about to be created against the site-wide ceiling. Called
 * right before creating it, so junk attempts can't use up the slots of real
 * sign-ups. false = the site is over its hourly limit.
 */
export async function signupSlotAllowed(): Promise<boolean> {
  const everyone = makeRateLimiter("signup-all", SIGNUP_ALL, HOUR);
  return !(everyone && !(await everyone.limit("all")).success);
}
