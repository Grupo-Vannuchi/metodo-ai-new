"use client";

import { useId, useRef } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Portal } from "@/components/ui/portal";
import { useModal } from "@/components/ui/use-modal";

/**
 * Pick the stage to move an opportunity to: the tap/keyboard alternative to
 * dragging its card (HTML drag-and-drop doesn't answer to a finger, and can't be
 * done from the keyboard). A bottom sheet on a phone, a centered dialog above.
 * Mount it only while moving; it closes through `onClose` or after `onMove`.
 */
export function MoveStageDialog({
  title,
  stages,
  currentStageId,
  onMove,
  onClose,
}: {
  title: string;
  stages: { id: string; name: string }[];
  currentStageId: string;
  onMove: (stageId: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("crm.board");
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModal(true, onClose, panelRef);

  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
        <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={onClose} aria-hidden />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="relative w-full max-w-sm rounded-t-2xl border border-border bg-card p-4 shadow-2xl outline-none motion-safe:animate-dialog-in sm:rounded-2xl"
        >
          <h2 id={titleId} className="text-base font-semibold">
            {t("moveTitle")}
          </h2>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">{title}</p>
          <ul className="mt-3 flex max-h-[60dvh] flex-col gap-1 overflow-y-auto overscroll-contain">
            {stages.map((s, i) => {
              const current = s.id === currentStageId;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={current}
                    aria-current={current ? "step" : undefined}
                    onClick={() => onMove(s.id)}
                    className={cn(
                      "flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition-colors",
                      current ? "cursor-default bg-brand/10" : "hover:bg-muted focus-visible:bg-muted",
                    )}
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-foreground">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    {current ? <span className="shrink-0 text-xs text-muted-foreground">{t("moveCurrent")}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={onClose}
            className="mt-3 h-11 w-full rounded-lg border border-border text-sm transition-colors hover:bg-muted"
          >
            {t("moveCancel")}
          </button>
        </div>
      </div>
    </Portal>
  );
}
