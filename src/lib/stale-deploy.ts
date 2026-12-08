import { unstable_isUnrecognizedActionError } from "next/navigation";

/**
 * Text of a JavaScript or CSS file the browser could not load. The production build is webpack
 * (`next build --webpack`): "Loading chunk 12 failed." and "Loading CSS chunk 12 failed."; `next dev` is Turbopack:
 * "Failed to load chunk /_next/static/chunks/…".
 */
const CHUNK_FAILED = /Loading (CSS )?chunk .+ failed|Failed to load chunk/;

/**
 * Whether an error comes from a tab still running the build from before the last deploy. Production deploys on every
 * merge to `main` and the new build drops the old files: a tab left open then calls a Server Action whose id no
 * longer exists ("Failed to find Server Action") or asks for a JavaScript or CSS file that is gone. Reloading the page
 * is the fix, so the screen says so instead of "something went wrong".
 *
 * Pure and client-safe: the error screens, the root `global-error` and any `catch` around an action use it.
 */
export function isStaleDeployError(error: unknown): boolean {
  if (unstable_isUnrecognizedActionError(error)) return true;
  if (!(error instanceof Error)) return false;
  return error.name === "ChunkLoadError" || CHUNK_FAILED.test(error.message);
}

/**
 * The id Next gives an error thrown on the server (`error.digest`), which matches the server log line. The message
 * itself is never shown: in production it is generic, and in development it may carry details.
 */
export function errorDigest(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error)) return null;
  const { digest } = error as { digest: unknown };
  return typeof digest === "string" && digest !== "" ? digest : null;
}
