"use client";

import { ErrorFallback } from "@/components/error-fallback";

/**
 * An error in a screen of the app. It renders inside the AppShell (an `error.tsx` does not wrap the layout of its own
 * segment), so the side menu stays and the person can go to another screen. An error in the app layout itself goes to
 * `[locale]/error.tsx`.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorFallback error={error} retry={retry} />;
}
