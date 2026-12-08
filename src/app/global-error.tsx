"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { errorDigest, isStaleDeployError } from "@/lib/stale-deploy";

/**
 * Own texts, outside `src/messages/`: this file replaces the root layout, so it runs outside the
 * NextIntlClientProvider and loading the whole catalog here would weigh on the browser. Changed one language,
 * change the other (guide 04, i18n parity).
 */
const TEXTS = {
  pt: {
    lang: "pt-BR",
    staleTitle: "O sistema foi atualizado",
    staleBody: "Recarregue a página para continuar.",
    genericTitle: "Algo deu errado ao abrir esta tela.",
    genericBody: "Tente de novo. Se o erro continuar, recarregue a página.",
    retry: "Tentar de novo",
    reload: "Recarregar",
    code: "Código:",
  },
  en: {
    lang: "en",
    staleTitle: "The system was updated",
    staleBody: "Reload the page to continue.",
    genericTitle: "Something went wrong opening this screen.",
    genericBody: "Try again. If the error persists, reload the page.",
    retry: "Try again",
    reload: "Reload",
    code: "Code:",
  },
} as const;

/** Global styles do not reach this document, so the theme follows the system and the styles are inline. */
const CSS = `
  .ge-body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: system-ui, sans-serif; background: #ffffff; color: #171717; }
  .ge-box { display: flex; max-width: 28rem; flex-direction: column; align-items: center; gap: 1rem;
    padding: 2rem; text-align: center; }
  .ge-title { margin: 0; font-size: 1.25rem; font-weight: 600; outline: none; }
  .ge-text { margin: 0; font-size: 0.875rem; color: #525252; }
  .ge-code { margin: 0; font-size: 0.75rem; color: #525252; }
  .ge-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.5rem; }
  .ge-btn { min-height: 2.75rem; padding: 0 1.25rem; border-radius: 0.5rem; font: inherit; font-size: 0.875rem;
    font-weight: 500; cursor: pointer; }
  .ge-primary { border: 0; background: #18375d; color: #ffffff; }
  .ge-outline { border: 1px solid #d4d4d4; background: transparent; color: inherit; }
  @media (prefers-color-scheme: dark) {
    .ge-body { background: #0a0a0a; color: #ededed; }
    .ge-text, .ge-code { color: #a3a3a3; }
    .ge-primary { background: #ededed; color: #0a0a0a; }
    .ge-outline { border-color: #404040; }
  }
`;

/**
 * An error in the root (locale) layout. It renders its own document, in the language of the address ("/en…" is
 * English, the rest Portuguese). A tab left open across a deploy can break right here (a CSS file that is gone), so it
 * tells the same "the system was updated" as the other error screens.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const pathname = usePathname() ?? "";
  const t = pathname === "/en" || pathname.startsWith("/en/") ? TEXTS.en : TEXTS.pt;
  const stale = isStaleDeployError(error);
  const digest = errorDigest(error);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const title = stale ? t.staleTitle : t.genericTitle;

  useEffect(() => {
    console.error(error);
  }, [error]);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <html lang={t.lang}>
      <head>
        <title>{title}</title>
        <style>{CSS}</style>
      </head>
      <body className="ge-body">
        <div role="alert" className="ge-box">
          <h1 ref={titleRef} tabIndex={-1} className="ge-title">
            {title}
          </h1>
          <p className="ge-text">{stale ? t.staleBody : t.genericBody}</p>
          <div className="ge-actions">
            {!stale && (
              <button type="button" className="ge-btn ge-outline" onClick={() => retry()}>
                {t.retry}
              </button>
            )}
            <button type="button" className="ge-btn ge-primary" onClick={() => window.location.reload()}>
              {t.reload}
            </button>
          </div>
          {digest && (
            <p className="ge-code">
              {t.code} {digest}
            </p>
          )}
        </div>
      </body>
    </html>
  );
}
