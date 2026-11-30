"use client";

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { Portal } from "@/components/ui/portal";
import { useModal } from "@/components/ui/use-modal";
import { cn } from "@/lib/utils";

export type ConfirmOptions = {
  /** Optional bold heading. When omitted, the description is the main text. */
  title?: string;
  /** The question / explanation shown to the user. */
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger" paints the confirm button red (destructive actions). */
  variant?: "default" | "danger";
};

type ConfirmFn = (options?: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/** Imperative confirm: `if (await confirm({ description, variant: "danger" }))`. */
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used within <ConfirmProvider>");
  return ctx;
}

/**
 * In-app confirmation dialog, styled with the site theme — replaces the
 * browser's native `window.confirm`. Mounted once near the app root; any client
 * component calls `useConfirm()` and awaits the boolean result.
 *
 * Keyboard (useModal): Escape cancels, Tab stays inside, and the focus starts on
 * "Cancel" for a destructive action (on the main button otherwise), so Enter
 * activates the focused button — there's no global Enter, which used to confirm
 * even with the focus on "Cancel".
 */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations("dialog");
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();

  const confirm = useCallback<ConfirmFn>((opts) => {
    setOptions(opts ?? {});
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const settle = useCallback((result: boolean) => {
    resolver.current?.(result);
    resolver.current = null;
    setOptions(null);
  }, []);

  const cancel = useCallback(() => settle(false), [settle]);
  useModal(options !== null, cancel, panelRef);

  const danger = options?.variant === "danger";

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {options ? (
        <Portal>
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              onClick={cancel}
              className="absolute inset-0 cursor-default bg-black/50 backdrop-blur-sm motion-safe:animate-overlay-in"
            />
            <div
              ref={panelRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={options.title ? titleId : undefined}
              aria-describedby={options.description ? descId : undefined}
              tabIndex={-1}
              className="glass-strong relative w-full max-w-sm rounded-2xl border border-white/15 p-6 shadow-2xl outline-none motion-safe:animate-dialog-in"
            >
              {options.title ? (
                <h2 id={titleId} className="text-base font-semibold">
                  {options.title}
                </h2>
              ) : null}
              {options.description ? (
                <p
                  id={descId}
                  className={cn(
                    "text-sm",
                    options.title ? "mt-1 text-muted-foreground" : "text-foreground",
                  )}
                >
                  {options.description}
                </p>
              ) : null}
              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cancel}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {options.cancelLabel ?? t("cancel")}
                </button>
                <button
                  type="button"
                  data-autofocus={danger ? undefined : ""}
                  onClick={() => settle(true)}
                  className={buttonVariants({ variant: danger ? "danger" : "primary", size: "sm" })}
                >
                  {options.confirmLabel ?? t("confirm")}
                </button>
              </div>
            </div>
          </div>
        </Portal>
      ) : null}
    </ConfirmContext.Provider>
  );
}
