"use client";

import { ErrorFallback } from "@/components/error-fallback";

/**
 * An error anywhere under the locale layout that `app/error.tsx` does not catch: login, onboarding and the app layout
 * itself. The `redirect()` and `notFound()` of `requireOrgContext` never land here: Next's boundary rethrows them, so
 * logging out still goes to /login. An error in the locale layout goes to `global-error.tsx`.
 */
export default function LocaleError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 items-center justify-center">
      <ErrorFallback error={error} retry={retry} />
    </main>
  );
}
