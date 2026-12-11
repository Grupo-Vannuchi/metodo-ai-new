/**
 * Guard for the programs that write test or demo data to the database: check:isolation,
 * check:crm-matches, the check:*:db ones, check:mcp:e2e, check:automation:e2e, the wa-cloud-webhook
 * simulator and the seed (prisma/seed.ts). They only run against a local Postgres, the Docker one or the
 * CI service, never against Supabase. Reads only the host of DATABASE_URL, never the whole URL (it holds
 * the password). The other e2e checks carry the same guard in their own files.
 */
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"];

/**
 * The same guard for the Redis of the limiters (src/lib/ratelimit.ts): a check that runs app code which
 * counts a limit (the sign-up brakes, the platform e-mail) would write its test keys to the Redis in
 * UPSTASH_REDIS_REST_URL. No Redis (fail-open, nothing written) or a local one are fine; any other host is
 * refused. Reads only the host of the URL (the token is a separate variable).
 */
export function assertLocalRedis(script: string): void {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  if (!url) return;
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.includes(host)) {
    throw new Error(
      `${script} counts rate limits: it only runs without Redis or against a local one (UPSTASH_REDIS_REST_URL points at ${host}).`,
    );
  }
}

export function assertLocalDatabase(
  script: string,
  connectionString: string | undefined,
): asserts connectionString is string {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const host = new URL(connectionString).hostname;
  if (!LOCAL_HOSTS.includes(host)) {
    throw new Error(
      `${script} writes test or demo data: it only runs against a local Postgres (DATABASE_URL points at ${host}).`,
    );
  }
}

/**
 * The same guard for the private files: a check that stores a file through putPrivate (src/lib/storage/blob.ts)
 * would send it to Supabase Storage or Vercel Blob when they are configured. Only the local disk
 * (`.media-private/`) is accepted. Reads only whether the variables exist, never their values.
 */
export function assertLocalStorage(script: string): void {
  for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "BLOB_READ_WRITE_TOKEN"]) {
    if (process.env[name]) {
      throw new Error(`${script} stores test files: it only runs with the local disk storage (${name} is set).`);
    }
  }
}
