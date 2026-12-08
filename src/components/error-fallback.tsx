"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { errorDigest, isStaleDeployError } from "@/lib/stale-deploy";
import { cn } from "@/lib/utils";

/**
 * The screen of the `error.tsx` boundaries (inside the locale layout, so the messages are there; the root
 * `global-error.tsx` has its own). A tab left open across a deploy gets "the system was updated" and a reload; any
 * other error gets "try again" (`retry` re-fetches and re-renders the segment) and the reload. Only the digest is
 * shown, to match the server log, never the message.
 *
 * The block is an alert and its title takes the focus, so a screen reader announces it.
 */
export function ErrorFallback({
  error,
  retry,
  className,
}: {
  error: unknown;
  retry: () => void;
  className?: string;
}) {
  const t = useTranslations("errors");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const stale = isStaleDeployError(error);
  const digest = errorDigest(error);

  useEffect(() => {
    console.error(error);
  }, [error]);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <div
      role="alert"
      className={cn("mx-auto flex w-full max-w-md flex-col items-center gap-4 px-6 py-16 text-center", className)}
    >
      <h1 ref={titleRef} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">
        {stale ? t("staleTitle") : t("genericTitle")}
      </h1>
      <p className="text-sm text-muted-foreground">{stale ? t("staleBody") : t("genericBody")}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {!stale && (
          <Button type="button" variant="outline" size="sm" className="bg-card" onClick={() => retry()}>
            {t("retry")}
          </Button>
        )}
        <Button type="button" size="sm" onClick={() => window.location.reload()}>
          {t("reload")}
        </Button>
      </div>
      {digest && <p className="text-xs text-muted-foreground">{t("code", { digest })}</p>}
    </div>
  );
}
