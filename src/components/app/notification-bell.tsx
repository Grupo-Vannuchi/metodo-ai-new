"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Bell, Clock, CheckSquare, AlertTriangle, Wallet, MessageCircle, UserPlus, Paperclip, Megaphone, AtSign, Smile, Volume2, VolumeX, AlarmClock, ClipboardCheck, Undo2, RotateCcw, CheckCircle2, ClipboardList, Ban, Archive } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { clearNotifications, markNotificationRead } from "@/app/actions/notifications";
import { useRealtime } from "@/components/app/realtime-provider";
import { SOUND_MUTED_KEY } from "@/components/app/notification-sound";
import { useDismiss } from "@/components/ui/use-dismiss";

type Item = {
  id: string;
  type: string;
  data: { count?: number; actor?: string; name?: string; title?: string; attachmentType?: string; emoji?: string } | null;
  link: string | null;
  createdAt: string;
};
type Payload = { total: number; items: Item[] };

const ICONS: Record<string, typeof Bell> = {
  TASK_OVERDUE: Clock,
  TASK_TODAY: CheckSquare,
  TASK_REMINDER: AlarmClock,
  OPP_STALE: AlertTriangle,
  FINANCE_OVERDUE: Wallet,
  INBOX_UNREAD: MessageCircle,
  TASK_ASSIGNED: UserPlus,
  OPP_ASSIGNED: UserPlus,
  TEAM_ATTACHMENT: Paperclip,
  FEED_POST: Megaphone,
  FEED_MENTION: AtSign,
  FEED_REACTION: Smile,
  FEED_COMMENT: MessageCircle,
  RDO_SUBMITTED: ClipboardCheck,
  RDO_RETURNED: Undo2,
  RDO_REOPENED: RotateCcw,
  PURCHASE_SUBMITTED: ClipboardCheck,
  PURCHASE_TO_DIRECTOR: ClipboardCheck,
  PURCHASE_APPROVED: CheckCircle2,
  PURCHASE_RETURNED: Undo2,
  PURCHASE_REQUEST_NEW: ClipboardList,
  PURCHASE_REQUEST_FULFILLED: CheckCircle2,
  PURCHASE_REQUEST_REFUSED: Ban,
  PURCHASE_REQUEST_CLOSED: Archive,
};
const ASSIGN_TYPES = new Set([
  "TASK_ASSIGNED",
  "OPP_ASSIGNED",
  "TEAM_ATTACHMENT",
  "FEED_POST",
  "FEED_MENTION",
  "FEED_REACTION",
  "FEED_COMMENT",
  "RDO_SUBMITTED",
  "RDO_RETURNED",
  "RDO_REOPENED",
  "PURCHASE_SUBMITTED",
  "PURCHASE_TO_DIRECTOR",
  "PURCHASE_APPROVED",
  "PURCHASE_RETURNED",
  "PURCHASE_REQUEST_NEW",
  "PURCHASE_REQUEST_FULFILLED",
  "PURCHASE_REQUEST_REFUSED",
  "PURCHASE_REQUEST_CLOSED",
]);

/** Notification bell: polls the persisted notifications and localizes each one
 * from its `type` + `data` payload. Each edge anchors the dropdown differently. */
export function NotificationBell({
  className,
  align = "right",
}: {
  className?: string;
  /** "left" opens toward the right (narrow sidebar); "right" toward the left (mobile bar). */
  align?: "left" | "right";
}) {
  const t = useTranslations("notifications");
  const [a, setA] = useState<Payload | null>(null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  // Close on a tap/click outside the bell and its list, or on Escape (useDismiss:
  // inside the glass phone header a fixed backdrop would be clipped to the header).
  const closeList = useCallback(() => setOpen(false), []);
  useDismiss(open, closeList, rootRef, buttonRef);
  // Sound mute toggle (only rendered inside the open dropdown, so reading
  // localStorage in the lazy initializer can't cause a hydration mismatch).
  const [muted, setMuted] = useState(() => typeof window !== "undefined" && localStorage.getItem(SOUND_MUTED_KEY) === "1");

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    try {
      localStorage.setItem(SOUND_MUTED_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/notifications", { cache: "no-store" });
      if (r.ok) setA(await r.json());
    } catch {
      /* ignore */
    }
  }, []);

  // Initial load (inline so the setState stays clearly behind the await).
  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const r = await fetch("/api/notifications", { cache: "no-store" });
        if (active && r.ok) setA(await r.json());
      } catch {
        /* ignore */
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, []);

  // Pushed live by the realtime stream (no polling).
  useRealtime("notifications", load);

  const total = a?.total ?? 0;
  const items = a?.items ?? [];

  function handleClear() {
    setA((prev) => (prev ? { total: 0, items: [] } : null));
    void clearNotifications();
  }

  function handleOpenItem(id: string) {
    setOpen(false);
    setA((prev) => (prev ? { total: Math.max(0, prev.total - 1), items: prev.items.filter((i) => i.id !== id) } : null));
    void markNotificationRead(id);
  }

  return (
    // Static on phones, so the list anchors to the header (relative z-30) and spans
    // its width instead of hanging off the bell and past the screen's left edge.
    <div ref={rootRef} className="relative max-md:static">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t("title")}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className={cn("relative rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", className)}
      >
        <Bell className="size-5" />
        {total > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-brand-foreground">
            {total > 99 ? "99+" : total}
          </span>
        ) : null}
      </button>

      {open ? (
        <>
          <div
            id={listId}
            className={cn(
              "glass-strong absolute z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border shadow-2xl motion-safe:animate-dialog-in",
              // Opaque on phones: over the page's hero the frosted list let the text behind show through.
              "max-md:inset-x-2 max-md:top-full max-md:mt-1 max-md:w-auto max-md:max-w-none max-md:bg-card",
              align === "left" ? "md:left-0" : "md:right-0",
            )}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="text-sm font-semibold">{t("title")}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  title={muted ? t("unmute") : t("mute")}
                  aria-label={muted ? t("unmute") : t("mute")}
                  className="text-muted-foreground transition-colors hover:text-foreground"
                >
                  {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                </button>
                {items.length > 0 ? (
                  <button type="button" onClick={handleClear} className="text-xs text-muted-foreground hover:text-foreground hover:underline">
                    {t("clear")}
                  </button>
                ) : null}
              </div>
            </div>
            {items.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto py-1">
                {items.map((item) => {
                  const Icon = ICONS[item.type] ?? Bell;
                  const isAssign = ASSIGN_TYPES.has(item.type);
                  const label = t(`kind.${item.type}`, {
                    count: item.data?.count ?? 0,
                    actor: item.data?.actor ?? "",
                    // HR_TIMEOFF_REQUEST: "{actor} solicitou ausência para {name}".
                    name: item.data?.name ?? "",
                    entity: item.data?.attachmentType ? t(`entity.${item.data.attachmentType}`) : "",
                    emoji: item.data?.emoji ?? "",
                  });
                  const body = (
                    <>
                      <Icon className={cn("mt-0.5 size-4 shrink-0", isAssign ? "text-brand" : "text-muted-foreground")} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{label}</span>
                        {isAssign && item.data?.title ? (
                          <span className="block truncate text-xs text-muted-foreground">{item.data.title}</span>
                        ) : null}
                      </span>
                    </>
                  );
                  return (
                    <li key={item.id}>
                      {item.link ? (
                        <Link
                          href={item.link}
                          onClick={() => handleOpenItem(item.id)}
                          className="flex items-start gap-3 px-4 py-2 text-sm transition-colors hover:bg-muted"
                        >
                          {body}
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleOpenItem(item.id)}
                          className="flex w-full items-start gap-3 px-4 py-2 text-left text-sm transition-colors hover:bg-muted"
                        >
                          {body}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
