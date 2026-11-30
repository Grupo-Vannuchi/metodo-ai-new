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
import { Input } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { Portal } from "@/components/ui/portal";
import { useModal } from "@/components/ui/use-modal";

export type PromptOptions = {
  title?: string;
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
};

type PromptFn = (options?: PromptOptions) => Promise<string | null>;

const PromptContext = createContext<PromptFn | null>(null);

/** Imperative text prompt: `const name = await prompt({ title, defaultValue })`.
 * Resolves to the trimmed string, or null if cancelled/empty. */
export function usePrompt(): PromptFn {
  const ctx = useContext(PromptContext);
  if (!ctx) throw new Error("usePrompt must be used within <PromptProvider>");
  return ctx;
}

/** In-app text prompt dialog, styled with the site theme — replaces the
 * browser's native `window.prompt`. Mounted once near the app root. Keyboard
 * (useModal): the focus starts in the field, Escape cancels, Tab stays inside. */
export function PromptProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations("dialog");
  const [options, setOptions] = useState<PromptOptions | null>(null);
  const [value, setValue] = useState("");
  const resolver = useRef<((value: string | null) => void) | null>(null);
  const panelRef = useRef<HTMLFormElement>(null);
  const titleId = useId();
  const labelId = useId();

  const prompt = useCallback<PromptFn>((opts) => {
    setOptions(opts ?? {});
    setValue(opts?.defaultValue ?? "");
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const settle = useCallback((result: string | null) => {
    resolver.current?.(result);
    resolver.current = null;
    setOptions(null);
  }, []);

  const cancel = useCallback(() => settle(null), [settle]);
  useModal(options !== null, cancel, panelRef);

  function submit() {
    const v = value.trim();
    settle(v ? v : null);
  }

  return (
    <PromptContext.Provider value={prompt}>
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
            <form
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={options.title ? titleId : undefined}
              tabIndex={-1}
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
              className="glass-strong relative w-full max-w-sm rounded-2xl border border-white/15 p-6 shadow-2xl outline-none motion-safe:animate-dialog-in"
            >
              {options.title ? (
                <h2 id={titleId} className="text-base font-semibold">
                  {options.title}
                </h2>
              ) : null}
              {options.label ? (
                <label htmlFor={labelId} className="mt-1 block text-sm text-muted-foreground">
                  {options.label}
                </label>
              ) : null}
              <Input
                id={labelId}
                value={value}
                placeholder={options.placeholder}
                aria-label={options.label ? undefined : options.title}
                // The current value comes selected (e.g. the old name), so typing replaces it.
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setValue(e.target.value)}
                className="mt-3"
              />
              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cancel}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {options.cancelLabel ?? t("cancel")}
                </button>
                <button type="submit" className={buttonVariants({ variant: "primary", size: "sm" })}>
                  {options.confirmLabel ?? t("confirm")}
                </button>
              </div>
            </form>
          </div>
        </Portal>
      ) : null}
    </PromptContext.Provider>
  );
}
