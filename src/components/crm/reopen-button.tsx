"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { RotateCcw } from "lucide-react";
import { setOpportunityStatus } from "@/app/actions/opportunities";

/** Reopen a closed opportunity — sets it back to OPEN (returns to the board). */
/** `label` names the row ("Reabrir “Título”") where a list repeats the button. */
export function ReopenButton({ id, label }: { id: string; label?: string }) {
  const t = useTranslations("crm.closed");
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await setOpportunityStatus(id, "OPEN");
          if (r.ok) router.refresh();
        })
      }
      aria-label={label}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 max-md:min-h-11 max-md:px-3.5"
    >
      <RotateCcw className="size-3.5" />
      {t("reopen")}
    </button>
  );
}
