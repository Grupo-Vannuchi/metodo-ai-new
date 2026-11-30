"use client";

import { useEffect, type RefObject } from "react";

/**
 * Close a popover (a dropdown, a calendar) on a tap/click outside `rootRef` or
 * on Escape, then return the focus to `returnRef`. Document listeners instead of
 * a `fixed inset-0` backdrop: inside a `.glass*` surface (backdrop-filter) a
 * fixed backdrop is clipped to that surface, so tapping the page wouldn't close.
 * Escape is caught in the capture phase and marked handled, so a popover inside
 * a modal closes alone instead of taking the modal with it (useModal skips a
 * handled Escape).
 */
export function useDismiss(
  open: boolean,
  close: () => void,
  rootRef: RefObject<HTMLElement | null>,
  returnRef?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) close();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      close();
      returnRef?.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, close, rootRef, returnRef]);
}
