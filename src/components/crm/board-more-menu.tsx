"use client";

import { useCallback, useId, useRef, useState } from "react";
import { Archive, MoreHorizontal, Package, Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useDismiss } from "@/components/ui/use-dismiss";

/**
 * Phone-only "⋯" for the funnel page's secondary links (closed deals, products,
 * manage funnels), which on desktop sit as buttons beside "Nova oportunidade".
 * Four stacked full-width buttons pushed the board below the fold at 360 px.
 */
export function BoardMoreMenu() {
  const t = useTranslations("crm.board");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef, buttonRef);

  const item =
    "flex h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-muted focus-visible:bg-muted";

  return (
    <div ref={rootRef} className="relative md:hidden">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t("moreActions")}
        title={t("moreActions")}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className="inline-flex size-11 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <MoreHorizontal className="size-5" />
      </button>
      {open ? (
        <div
          id={listId}
          className="absolute right-0 z-40 mt-2 flex w-60 flex-col rounded-xl border border-border bg-card p-1 shadow-2xl motion-safe:animate-dialog-in"
        >
          <Link href="/app/crm/closed" onClick={close} className={item}>
            <Archive className="size-4 text-muted-foreground" />
            {t("closedLink")}
          </Link>
          <Link href="/app/crm/products" onClick={close} className={item}>
            <Package className="size-4 text-muted-foreground" />
            {t("productsLink")}
          </Link>
          <Link href="/app/crm/pipelines" onClick={close} className={item}>
            <Settings2 className="size-4 text-muted-foreground" />
            {t("managePipelines")}
          </Link>
        </div>
      ) : null}
    </div>
  );
}
