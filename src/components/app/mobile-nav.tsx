"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { LogOut, Menu, Settings, Store, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { Logo } from "@/components/layout/logo";
import { AppNav } from "@/components/app/app-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { Portal } from "@/components/ui/portal";
import { useModal } from "@/components/ui/use-modal";

const iconButton =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

/**
 * Hamburger + slide-in drawer with the app navigation, for small screens. The
 * drawer is portaled to <body>: inside the glass header (backdrop-filter) a
 * fixed overlay would be clipped to the header's 60 px. On a phone the header
 * only has room for 44 px targets for menu, search and bell, so Loja,
 * Configurações, theme and Sair live in the drawer's footer.
 */
export function MobileNav({
  allowedScreens,
  logoutAction,
}: {
  allowedScreens: string[];
  logoutAction: (formData: FormData) => void | Promise<void>;
}) {
  const t = useTranslations("app.nav");
  const pathname = usePathname();
  // Open for the page it was opened on, so navigating closes it (no effect needed).
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const close = useCallback(() => setOpenOn(null), []);
  const panelRef = useRef<HTMLElement>(null);
  const panelId = useId();
  useModal(open, close, panelRef);

  // The drawer is md:hidden: a tablet turned to landscape (≥ 768 px) would hide
  // it while it still holds the focus, so it closes instead.
  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 768px)");
    const onChange = () => {
      if (wide.matches) close();
    };
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, [open, close]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpenOn(pathname)}
        aria-label={t("menu")}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className={iconButton}
      >
        <Menu className="size-5" />
      </button>

      {open ? (
        <Portal>
          <div className="fixed inset-0 z-50 md:hidden">
            <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={close} aria-hidden />
            <aside
              id={panelId}
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label={t("menuDialog")}
              tabIndex={-1}
              className="sidebar-brand absolute left-0 top-0 flex h-full w-72 max-w-[85vw] flex-col gap-4 border-r border-border bg-card p-4 shadow-xl outline-none"
            >
              <div className="flex items-center justify-between pl-1">
                <Logo onDark />
                <button type="button" onClick={close} aria-label={t("close")} className={iconButton}>
                  <X className="size-5" />
                </button>
              </div>
              {/* Tapping a link navigates and closes the drawer; the group headers
                  (buttons that fold a group) don't. Only the list scrolls, so the
                  footer below stays in reach; overscroll-contain stops iOS's bounce
                  from dragging the page. */}
              <div
                onClick={(e) => {
                  if ((e.target as Element).closest("a")) close();
                }}
                className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1"
              >
                <AppNav allowedScreens={allowedScreens} />
              </div>
              <div className="flex shrink-0 items-center gap-1 border-t border-border pt-3">
                <Link
                  href="/app/loja"
                  onClick={close}
                  className="inline-flex h-11 flex-1 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Store className="size-5" />
                  {t("loja")}
                </Link>
                <Link href="/app/settings" onClick={close} aria-label={t("settings")} title={t("settings")} className={iconButton}>
                  <Settings className="size-5" />
                </Link>
                <ThemeToggle className="size-11" />
                <form action={logoutAction}>
                  <button type="submit" aria-label={t("signOut")} title={t("signOut")} className={iconButton}>
                    <LogOut className="size-5" />
                  </button>
                </form>
              </div>
            </aside>
          </div>
        </Portal>
      ) : null}
    </>
  );
}
