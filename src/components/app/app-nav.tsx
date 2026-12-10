"use client";

import { useCallback, useEffect, useState } from "react";
import {
  LayoutDashboard,
  Star,
  Megaphone,
  KanbanSquare,
  FileText,
  CheckSquare,
  Radar,
  Send,
  Mail,
  MessageCircle,
  BadgeCheck,
  Building2,
  Contact,
  Wallet,
  UsersRound,
  Workflow,
  Target,
  Boxes,
  HardHat,
  Calculator,
  Sheet,
  Download,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { useRealtime } from "@/components/app/realtime-provider";

type NavKey =
  | "dashboard"
  | "my"
  | "feed"
  | "crm"
  | "proposals"
  | "tasks"
  | "prospecting"
  | "campaigns"
  | "email"
  | "inbox"
  | "inboxOficial"
  | "companies"
  | "contacts"
  | "connections"
  | "finance"
  | "hr"
  | "automations"
  | "goals"
  | "supplies"
  | "supplyItems"
  | "supplyPurchases"
  | "supplyStock"
  | "supplyAssets"
  | "supplyMaintenance"
  | "supplyClientEquipment"
  | "supplyRegistries"
  | "suppliers"
  | "obras"
  | "orcamentos"
  | "sinapi"
  | "downloader"
  | "loja"
  | "settings";
type Item = { href: string; key: NavKey; icon: typeof LayoutDashboard };
type GroupKey = "general" | "crm" | "comms" | "finance" | "hr" | "supplies" | "obras" | "orcamentos" | "system";
type Group = { key: GroupKey; items: Item[] };

/** Nav items grouped into collapsible sections. */
const GROUPS: Group[] = [
  {
    key: "general",
    items: [
      { href: "/app", key: "dashboard", icon: LayoutDashboard },
      { href: "/app/my", key: "my", icon: Star },
      { href: "/app/feed", key: "feed", icon: Megaphone },
      { href: "/app/downloader", key: "downloader", icon: Download },
    ],
  },
  {
    key: "crm",
    items: [
      { href: "/app/crm", key: "crm", icon: KanbanSquare },
      { href: "/app/proposals", key: "proposals", icon: FileText },
      { href: "/app/contacts", key: "contacts", icon: Contact },
      { href: "/app/companies", key: "companies", icon: Building2 },
      { href: "/app/tasks", key: "tasks", icon: CheckSquare },
      { href: "/app/goals", key: "goals", icon: Target },
      { href: "/app/automations", key: "automations", icon: Workflow },
    ],
  },
  {
    key: "comms",
    items: [
      { href: "/app/inbox", key: "inbox", icon: MessageCircle },
      { href: "/app/inbox-oficial", key: "inboxOficial", icon: BadgeCheck },
      { href: "/app/campaigns", key: "campaigns", icon: Send },
      { href: "/app/email", key: "email", icon: Mail },
      { href: "/app/prospecting", key: "prospecting", icon: Radar },
    ],
  },
  {
    key: "finance",
    items: [{ href: "/app/finance", key: "finance", icon: Wallet }],
  },
  {
    key: "hr",
    items: [{ href: "/app/hr", key: "hr", icon: UsersRound }],
  },
  {
    // The Supplies module is a single workspace: one entry, tabs inside it.
    key: "supplies",
    items: [{ href: "/app/supplies", key: "supplies", icon: Boxes }],
  },
  {
    key: "obras",
    items: [{ href: "/app/obras", key: "obras", icon: HardHat }],
  },
  {
    key: "orcamentos",
    items: [
      { href: "/app/orcamentos", key: "orcamentos", icon: Calculator },
      { href: "/app/sinapi", key: "sinapi", icon: Sheet },
    ],
  },
];

/** Screens always shown in the sidebar (core, not gated by access templates).
 *  Settings + Loja live in the top bar now, not the sidebar. */
const ALWAYS_SHOWN: NavKey[] = ["dashboard"];

export function AppNav({ allowedScreens, collapsed = false }: { allowedScreens: string[]; collapsed?: boolean }) {
  const t = useTranslations("app.nav");
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  const [closed, setClosed] = useState<Set<GroupKey>>(new Set());

  const canShow = (key: NavKey) =>
    ALWAYS_SHOWN.includes(key) ||
    allowedScreens.includes(key) ||
    // Automations + goals act on the CRM funnel — show wherever the CRM is allowed.
    ((key === "automations" || key === "goals") && allowedScreens.includes("crm")) ||
    // "Meus itens" is the personal Tasks hub — show it with the Tasks module.
    (key === "my" && allowedScreens.includes("tasks"));
  // Match whole segments: "/app/inbox" must not light up on "/app/inbox-oficial".
  const isActive = (href: string) =>
    href === "/app" ? pathname === "/app" : pathname === href || pathname.startsWith(`${href}/`);

  // Live unread badge for the inbox item — pushed by the realtime stream.
  const loadUnread = useCallback(async () => {
    if (!allowedScreens.includes("inbox")) return;
    try {
      const r = await fetch("/api/inbox/unread", { cache: "no-store" });
      if (r.ok) setUnread((await r.json()).count ?? 0);
    } catch {
      /* ignore */
    }
  }, [allowedScreens]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!allowedScreens.includes("inbox")) return;
      try {
        const r = await fetch("/api/inbox/unread", { cache: "no-store" });
        if (active && r.ok) setUnread((await r.json()).count ?? 0);
      } catch {
        /* ignore */
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [allowedScreens]);

  useRealtime("inbox", loadUnread);

  function toggleGroup(key: GroupKey) {
    setClosed((prev) => {
      const n = new Set(prev);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }

  // Collapsed: a flat rail of icon-only links (no group headers), with tooltips.
  if (collapsed) {
    const items = GROUPS.flatMap((g) => g.items).filter((i) => canShow(i.key));
    return (
      <nav className="flex flex-col items-center gap-1">
        {items.map(({ href, key, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            title={t(key)}
            aria-label={t(key)}
            className={cn(
              "relative flex size-10 items-center justify-center rounded-lg transition-colors",
              isActive(href) ? "bg-brand/10 text-brand" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-5" />
            {key === "inbox" && unread > 0 ? (
              <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-brand ring-2 ring-card" />
            ) : null}
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <nav className="flex flex-col gap-1">
      {GROUPS.map((group) => {
        const items = group.items.filter((i) => canShow(i.key));
        if (items.length === 0) return null;
        const isClosed = closed.has(group.key);
        const hasActive = items.some((i) => isActive(i.href));
        return (
          <div key={group.key} className="flex flex-col gap-0.5">
            <button
              type="button"
              onClick={() => toggleGroup(group.key)}
              aria-expanded={!isClosed}
              className={cn(
                "flex items-center gap-1 px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide transition-colors hover:text-foreground max-md:min-h-11 max-md:w-full max-md:pt-2",
                isClosed && hasActive ? "text-brand" : "text-muted-foreground/60",
              )}
            >
              {isClosed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
              <span>{t(`group.${group.key}`)}</span>
            </button>
            {!isClosed
              ? items.map(({ href, key, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                      isActive(href)
                        ? "bg-brand/10 font-medium text-brand"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                    <span className="flex-1">{t(key)}</span>
                    {key === "inbox" && unread > 0 ? (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-medium text-brand-foreground">
                        {unread > 99 ? "99+" : unread}
                      </span>
                    ) : null}
                  </Link>
                ))
              : null}
          </div>
        );
      })}
    </nav>
  );
}
