"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const noop = () => () => {};

/**
 * Renders its children into `document.body`, outside any ancestor that would
 * trap a `position: fixed` overlay: an ancestor with `backdrop-filter` or
 * `transform` (the `.glass*` surfaces) becomes the containing block of fixed
 * descendants and clips them to its own box. Client-only: renders nothing on
 * the server and during hydration.
 */
export function Portal({ children }: { children: ReactNode }) {
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  return mounted ? createPortal(children, document.body) : null;
}
