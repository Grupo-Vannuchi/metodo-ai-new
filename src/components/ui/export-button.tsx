"use client";

import { useCallback, useId, useRef, useState } from "react";
import { Download, FileText, FileSpreadsheet, FileType } from "lucide-react";
import { useDismiss } from "@/components/ui/use-dismiss";

/**
 * Reusable "Export" dropdown: PDF / Excel / Word. Downloads from `endpoint`
 * with `params` + the chosen `format`. Used across the inbox and CRM lists.
 *
 * On a phone the list opens across the row of buttons it sits in (the nearest
 * positioned ancestor, which the page makes `relative`), so it stays on screen
 * wherever the button wrapped to.
 */
export function ExportButton({
  endpoint,
  params = {},
  label,
}: {
  endpoint: string;
  params?: Record<string, string>;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const close = useCallback(() => setOpen(false), []);
  // Tap or click outside, or Escape, closes (the focus goes back to the button).
  useDismiss(open, close, ref, buttonRef);

  function download(format: "pdf" | "xlsx" | "doc") {
    const sp = new URLSearchParams({ ...params, format });
    const a = document.createElement("a");
    a.href = `${endpoint}?${sp.toString()}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setOpen(false);
    // The chosen item goes away with the list: keep the focus on the button.
    buttonRef.current?.focus();
  }

  return (
    <div ref={ref} className="relative max-md:static">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className="inline-flex h-[42px] items-center gap-2 whitespace-nowrap rounded-lg border border-border bg-card px-3 text-sm font-medium text-muted-foreground shadow-sm transition-colors hover:text-foreground max-md:h-11"
      >
        <Download className="size-4" />
        {label}
      </button>

      {open ? (
        <div
          id={listId}
          className="absolute right-0 z-20 mt-2 w-44 rounded-xl border border-border bg-card p-1.5 shadow-lg max-md:inset-x-0 max-md:w-auto"
        >
          <Item icon={FileText} label="PDF" onClick={() => download("pdf")} />
          <Item icon={FileSpreadsheet} label="Excel" onClick={() => download("xlsx")} />
          <Item icon={FileType} label="Word" onClick={() => download("doc")} />
        </div>
      ) : null}
    </div>
  );
}

function Item({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof FileText;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted max-md:py-3"
    >
      <Icon className="size-4 text-muted-foreground" />
      {label}
    </button>
  );
}
