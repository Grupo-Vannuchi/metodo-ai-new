"use client";

import { useEffect, useRef } from "react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * The tabs of the obra page. On a phone the row scrolls sideways, and a tab opened by a link (Tarefas, Documentos)
 * would start hidden off the edge: the active one is scrolled into view when it changes.
 */
export function ObraTabs({
  tabs,
  active,
  label,
}: {
  tabs: { key: string; href: string; label: string }[];
  active: string;
  label: string;
}) {
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active]);

  return (
    <nav ref={navRef} className="flex gap-1 overflow-x-auto border-b border-border" aria-label={label}>
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={active === tab.key ? "page" : undefined}
          className={cn(
            "-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium max-md:py-3",
            active === tab.key
              ? "border-brand text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
