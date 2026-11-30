# Versão mobile — Fase 0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a gaveta do menu e o sino passam a cobrir a página no celular, com comportamento de janela acessível,
área de toque de 44 px, altura real da tela, margens menores e o "Pular para o conteúdo".

**Architecture:** dois utilitários novos em `components/ui` (`<Portal>` e `useModal`), usados pela gaveta.
O cabeçalho do celular ganha seu próprio contexto de empilhamento (`relative z-30`). O sino fecha por
`pointerdown` no documento e, no celular, ancora a lista no cabeçalho.

**Tech Stack:** Next.js 16 (App Router), React 19, Tailwind v4, next-intl.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-11-30-mobile-fase-0-design.md`.
- O computador (≥ `md`, 768 px) não muda, exceto o "Pular para o conteúdo", invisível até receber foco.
- Paridade de i18n: toda chave nova entra em `pt.json` e `en.json` (3688 → 3690).
- Não há testes unitários de componente no repo. Cada tarefa é validada por typecheck/lint e pelo Chrome de
  automação a 360×780, no servidor local, com o usuário de teste de `scratchpad/mobile-sessao.ts`.
- Antes do commit final: `npm run typecheck && npm run lint && npm run build && npm run check:isolation && npm run check:node`.

---

### Task 1: `<Portal>` e `useModal`

**Files:**
- Create: `src/components/ui/portal.tsx`
- Create: `src/components/ui/use-modal.ts`

**Interfaces:**
- Produces: `Portal({ children }: { children: ReactNode }): ReactPortal | null`;
  `useModal(open: boolean, onClose: () => void, ref: RefObject<HTMLElement | null>): void`.

- [ ] **Step 1: criar `portal.tsx`**

```tsx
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
```

- [ ] **Step 2: criar `use-modal.ts`**

```ts
"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal behavior for an open overlay whose panel is `ref`:
 * Escape closes; Tab and Shift+Tab cycle inside the panel; on open the focus
 * moves to the first focusable element (or the panel), and on close it returns
 * to whatever had it before; the page behind doesn't scroll while it's open.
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
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusables = () =>
      [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);

    (focusables()[0] ?? panel).focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        panel!.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      const outside = !panel!.contains(active);
      if (e.shiftKey && (active === first || outside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || outside)) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [open, ref]);
}
```

- [ ] **Step 3: typecheck**

Run: `npm run typecheck`. Expected: sem erros.

### Task 2: gaveta do menu e cabeçalho do celular

**Files:**
- Modify: `src/components/app/mobile-nav.tsx` (inteiro)
- Modify: `src/components/app/app-shell.tsx:55,84-106,129`
- Modify: `src/app/globals.css` (classe `.app-viewport`)
- Modify: `src/messages/pt.json`, `src/messages/en.json` (`app.nav.menuDialog`, `app.nav.skipToContent`)

**Interfaces:**
- Consumes: `Portal`, `useModal` (Task 1).
- Produces: `MobileNav({ allowedScreens, logoutAction }: { allowedScreens: string[]; logoutAction: (formData: FormData) => void | Promise<void> })`.

- [ ] **Step 1: reescrever `mobile-nav.tsx`**

```tsx
"use client";

import { useCallback, useId, useRef, useState } from "react";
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
              className="sidebar-brand absolute left-0 top-0 flex h-full w-72 max-w-[85vw] flex-col gap-4 overflow-y-auto border-r border-border bg-card p-4 shadow-xl outline-none"
            >
              <div className="flex items-center justify-between pl-1">
                <Logo onDark />
                <button type="button" onClick={close} aria-label={t("close")} className={iconButton}>
                  <X className="size-5" />
                </button>
              </div>
              {/* Tapping any link navigates and closes the drawer. */}
              <div onClick={close}>
                <AppNav allowedScreens={allowedScreens} />
              </div>
              <div className="mt-auto flex items-center gap-1 border-t border-border pt-3">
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
```

- [ ] **Step 2: `app-shell.tsx`**

Linha 55: `h-screen` → `app-viewport`.

Cabeçalho do celular (linhas 85-106), trocado por:

```tsx
        <header className="glass-strong relative z-30 flex items-center justify-between border-b border-border px-2 py-2 md:hidden">
          <div className="flex min-w-0 items-center gap-1">
            <MobileNav allowedScreens={navScreens} logoutAction={logout.bind(null, locale)} />
            <Logo className="text-lg" />
          </div>
          <div className="flex items-center">
            <SearchTrigger variant="icon" className="inline-flex size-11 items-center justify-center p-0" />
            <NotificationBell className="inline-flex size-11 items-center justify-center p-0" />
          </div>
        </header>
```

Como primeiro filho do quadro `app-viewport`, antes da barra lateral, vai o link de pular. Ele precisa ser o
primeiro item focável da página: no computador, a barra lateral vem antes do conteúdo. As classes de espaçamento
ficam só em `focus:`, para que, escondido, ele meça 1×1.

```tsx
      <a
        href="#conteudo"
        className="sr-only rounded-lg bg-brand text-sm font-medium text-brand-foreground focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:px-4 focus:py-2"
      >
        {t("skipToContent")}
      </a>
```

Na gaveta, só a lista de telas rola (`min-h-0 flex-1 overflow-y-auto`), e o rodapé fica fixo embaixo
(`shrink-0`). No sino, a lista é opaca no celular (`max-md:bg-card`): sobre o cartão de boas-vindas, o vidro
deixava vazar o texto de trás.

`<main>` (linha 129):

```tsx
        <main id="conteudo" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none sm:p-6 lg:p-8">
```

Imports: `LogOut`, `Store` e `Settings` saem de `lucide-react` se o cabeçalho do computador não os usar (ele usa
`Store` e `Settings`; `LogOut` sai).

- [ ] **Step 3: `globals.css`**, junto das utilidades (`@layer utilities` ou `@utility`, como o arquivo já usa):

```css
  /* Full visible height on phones: 100dvh excludes the browser's address bar
     (100vh doesn't, which hid the bottom of the page); 100vh is the fallback. */
  .app-viewport {
    height: 100vh;
    height: 100dvh;
  }
```

- [ ] **Step 4: i18n.** Em `app.nav`, nos dois arquivos:
  - pt: `"menuDialog": "Menu de navegação"`, `"skipToContent": "Pular para o conteúdo"`;
  - en: `"menuDialog": "Navigation menu"`, `"skipToContent": "Skip to content"`.

  Conferir a paridade (3690).

- [ ] **Step 5: verificar no Chrome de automação (360×780)**
  - ao abrir o ☰, a camada `[role=dialog]` mede 288×780 e o fundo escuro, 360×780;
  - Tab circula dentro da gaveta, Esc fecha e o foco volta ao ☰;
  - tocar num link navega e fecha;
  - os botões do cabeçalho medem 44×44;
  - o primeiro Tab da página mostra "Pular para o conteúdo", e o Enter leva o foco ao `<main>`;
  - a 1280 px, o cabeçalho do computador não muda.
  - Prints: `depois-01-painel.png`, `depois-02-menu-aberto.png`.

### Task 3: sino

**Files:**
- Modify: `src/components/app/notification-bell.tsx:3,15,57-58,116-140,167-172`

- [ ] **Step 1: fechar por fora e com Esc, e ARIA.** Um `ref` no contêiner e um efeito que, enquanto está aberto,
  escuta `pointerdown` e `keydown` no documento:

```tsx
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Close on a tap/click outside the bell and its list, or on Escape. A document
  // listener instead of a fixed backdrop: inside the glass mobile header a fixed
  // backdrop is clipped to the header and the rest of the page wouldn't close it.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);
```

  - O botão ganha `ref={buttonRef}`, `aria-expanded={open}` e `aria-haspopup="true"`.
  - O `<button aria-hidden … className="fixed inset-0 z-40" />` sai.
  - O contêiner passa a `ref={rootRef} className="relative max-md:static"`, para que no celular a lista se ancore
    no cabeçalho (`relative z-30`).

- [ ] **Step 2: posição no celular.** As classes da lista ganham
  `max-md:inset-x-2 max-md:top-full max-md:mt-1 max-md:w-auto max-md:max-w-none`, e o `left-0`/`right-0` do
  `align` passa a valer só em `md:`.

- [ ] **Step 3: texto do pedido de férias.** O tipo `Item.data` ganha `name?: string`, e o `t()` de `kind.*` ganha
  `name: item.data?.name ?? ""`.

- [ ] **Step 4: verificar no Chrome de automação (360×780)**
  - a lista fica entre x = 8 e x = 352, logo abaixo do cabeçalho;
  - `elementFromPoint` no meio da lista devolve a própria lista;
  - o texto dos avisos de férias aparece ("Ana solicitou ausência para Ana");
  - tocar fora e o Esc fecham.
  - Print: `depois-03-sino-aberto.png`.

### Task 4: documentação, checagens e PR

- [ ] **Step 1:** CLAUDE.md e guia 04: contagem de chaves 3688 → 3690.
- [ ] **Step 2:** guia 02 (mapa do código): `components/ui/portal.tsx` e `use-modal.ts`, com a regra "camada
  `fixed` dentro de `.glass*` precisa de `<Portal>`".
- [ ] **Step 3:** as cinco checagens.
- [ ] **Step 4:** commit `[UI] - Conserta a gaveta e o sino no celular e prepara a base mobile`, push, PR e o
  auditor.
