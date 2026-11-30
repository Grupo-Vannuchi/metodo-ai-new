"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

type Entry = {
  panel: HTMLElement;
  /** The <body> child holding the panel (a <Portal>'s overlay). */
  root: Element;
  close: RefObject<() => void>;
  previous: HTMLElement | null;
};

/**
 * Every open modal, the topmost last. Only the top one handles Escape and Tab;
 * the page scroll stays locked and the rest of <body> stays `inert` until the
 * stack is empty, so a confirm opened over a dialog (or closed out of order)
 * can't leave the page stuck.
 */
const stack: Entry[] = [];
const inertByUs = new Set<Element>();
let savedOverflow: string | null = null;

function focusables(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

/** Make the page match the stack: scroll lock, and `inert` on everything but the top modal. */
function sync() {
  const top = stack[stack.length - 1];
  if (top && savedOverflow === null) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  } else if (!top && savedOverflow !== null) {
    document.body.style.overflow = savedOverflow;
    savedOverflow = null;
  }
  // VoiceOver's swipe ignores aria-modal; inert really takes the page out of reach.
  for (const el of inertByUs) {
    if (!top || el === top.root) {
      el.removeAttribute("inert");
      inertByUs.delete(el);
    }
  }
  if (!top) return;
  for (const child of document.body.children) {
    if (child === top.root || child.hasAttribute("inert") || child.tagName === "SCRIPT") continue;
    // Live regions (route announcer, toasts) keep speaking while a modal is open.
    if (child.tagName === "NEXT-ROUTE-ANNOUNCER" || child.matches("[aria-live]")) continue;
    child.setAttribute("inert", "");
    inertByUs.add(child);
  }
}

function onKeyDown(e: KeyboardEvent) {
  const top = stack[stack.length - 1];
  // A popover inside the modal (useDismiss) already handled this Escape; and a
  // key that is part of an IME composition isn't ours.
  if (!top || e.defaultPrevented || e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    top.close.current();
    return;
  }
  if (e.key !== "Tab") return;
  const list = focusables(top.panel);
  if (list.length === 0) {
    e.preventDefault();
    top.panel.focus();
    return;
  }
  const first = list[0];
  const last = list[list.length - 1];
  const active = document.activeElement;
  const outside = !top.panel.contains(active);
  if (e.shiftKey && (active === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || outside)) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * Accessible modal behavior for an open overlay whose panel is `ref` (render
 * the overlay through <Portal>): Escape closes; Tab and Shift+Tab cycle inside
 * the panel; on open the focus moves to the element marked `data-autofocus`,
 * else the first focusable one (or the panel), and on close it returns to
 * whatever had it before, or to the page's content if that element is gone;
 * while open, the page doesn't scroll and the rest of <body> is inert.
 * Stacks: only the topmost modal reacts.
 */
export function useModal(open: boolean, onClose: () => void, ref: RefObject<HTMLElement | null>) {
  // Latest onClose without re-running the effect (which would steal the focus back).
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const panel = ref.current;
    if (!panel) return;
    let root: Element = panel;
    while (root.parentElement && root.parentElement !== document.body) root = root.parentElement;
    const entry: Entry = {
      panel,
      root,
      close: closeRef,
      previous: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    };
    if (stack.length === 0) document.addEventListener("keydown", onKeyDown);
    stack.push(entry);
    sync();
    // `data-autofocus` picks the starting element (e.g. a confirm's main button); else the first focusable.
    (panel.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(panel)[0] ?? panel).focus();

    return () => {
      const wasTop = stack[stack.length - 1] === entry;
      stack.splice(stack.indexOf(entry), 1);
      if (stack.length === 0) document.removeEventListener("keydown", onKeyDown);
      sync();
      if (!wasTop) return;
      const back = entry.previous?.isConnected ? entry.previous : null;
      back?.focus();
      // Gone, or no longer focusable (hidden meanwhile): the page's content, never <body>.
      if (!back || document.activeElement !== back) document.getElementById("conteudo")?.focus();
    };
  }, [open, ref]);
}
