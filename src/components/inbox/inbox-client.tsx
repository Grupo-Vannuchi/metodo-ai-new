"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  MessageCircle,
  Search,
  SendHorizontal,
  Paperclip,
  Reply,
  X,
  AlertCircle,
  Info,
  Building2,
  Mail,
  Phone,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  FolderPlus,
  Folder,
  FolderInput,
  ChevronRight,
  ChevronDown,
  MoreVertical,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { formatBrPhone } from "@/lib/phone";
import { Link } from "@/i18n/navigation";
import { Spinner } from "@/components/ui/spinner";
import { useConfirm } from "@/components/ui/confirm";
import { usePrompt } from "@/components/ui/prompt";
import { Avatar } from "@/components/app/avatar";
import { useRealtime } from "@/components/app/realtime-provider";
import { MessageMedia, MEDIA_TYPES } from "@/components/inbox/message-media";
import { QuickReplies } from "@/components/inbox/quick-replies";
import { useModal } from "@/components/ui/use-modal";
import type { QuickReply } from "@/lib/queries/quick-replies";
import {
  markConversationRead,
  sendMessage,
  reactToMessage,
  pinConversation,
  renameConversation,
  deleteConversation,
  moveConversation,
  createConversationFolder,
  renameConversationFolder,
  deleteConversationFolder,
} from "@/app/actions/inbox";

/** Quick-reaction emojis shown on message hover (WhatsApp's default set). */
const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

type Folder = { id: string; name: string };

type Dateish = string | Date | null;

type ContactInfo = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: string | null;
  tags: string[];
  company: { id: string; name: string } | null;
  opportunities?: { id: string; title: string; value: number | null; stage: { name: string } }[];
};

type Conversation = {
  id: string;
  remoteJid: string;
  isGroup: boolean;
  name: string | null;
  customName: string | null;
  lastMessagePreview: string | null;
  lastMessageAt: Dateish;
  unreadCount: number;
  contactId: string | null;
  contactName: string | null;
  pinned: boolean;
  folderId: string | null;
  avatarUrl: string | null;
  avatarChecked: boolean;
};

type Menu = { x: number; y: number; conversationId: string };

type Message = {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  type: string;
  body: string | null;
  senderName?: string | null;
  status: string | null;
  reactions?: { emoji: string; fromMe: boolean; senderName?: string | null }[] | null;
  quotedMessageId?: string | null;
  quotedBody?: string | null;
  quotedSender?: string | null;
  timestamp: string | Date;
  mediaUrl?: string | null;
  mediaMime?: string | null;
  mediaStatus?: string | null;
  mediaName?: string | null;
  mediaDurationSec?: number | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
};

let tempSeq = 0;


const MENU_ITEM =
  "flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-muted focus-visible:bg-muted max-md:py-3";

function displayName(
  c: Pick<Conversation, "name" | "customName" | "remoteJid" | "contactName" | "isGroup">,
): string {
  if (c.customName) return c.customName;
  if (c.contactName) return c.contactName;
  if (c.name) return c.name;
  // Group with no subject resolved yet — a group id isn't a phone number.
  if (c.isGroup) return "Grupo";
  const digits = c.remoteJid.split("@")[0] ?? "";
  return formatBrPhone(digits) || digits;
}

function fmtTime(value: string | Date | null): string {
  if (!value) return "";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function InboxClient({
  initial,
  initialFolders,
  initialSelectedId,
  quickReplies = [],
  hasCrm = true,
}: {
  initial: Conversation[];
  initialFolders: Folder[];
  initialSelectedId?: string | null;
  quickReplies?: QuickReply[];
  hasCrm?: boolean;
}) {
  const t = useTranslations("inbox");
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [conversations, setConversations] = useState<Conversation[]>(initial);
  const [folders, setFolders] = useState<Folder[]>(initialFolders);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [showContact, setShowContact] = useState(false);
  const [contactInfo, setContactInfo] = useState<ContactInfo | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [closedFolders, setClosedFolders] = useState<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  // Auto-scroll: pin to the bottom on open and on new messages (only while the
  // user is near the bottom) — never just because a media bubble finished
  // loading. `nearBottomRef` tracks the user's position via onScroll.
  const nearBottomRef = useRef(true);
  const onThreadScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el) nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }, []);
  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
        nearBottomRef.current = true;
      }
    });
  }, []);

  // Lazily resolve WhatsApp profile pictures for conversations not checked within
  // the server's weekly window. Bounded: most-recent first, capped, concurrency 3.
  const avatarInflight = useRef<Set<string>>(new Set());
  const syncAvatars = useCallback(async (convos: Conversation[]) => {
    const queue = convos
      .filter((c) => !c.avatarChecked && !avatarInflight.current.has(c.id))
      .slice(0, 40);
    if (queue.length === 0) return;
    queue.forEach((c) => avatarInflight.current.add(c.id));
    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        const c = queue[cursor++];
        if (!c) break;
        try {
          const r = await fetch("/api/inbox/avatar/fetch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversationId: c.id }),
          });
          if (r.ok) {
            const { avatarUrl } = (await r.json()) as { avatarUrl: string | null };
            setConversations((prev) =>
              prev.map((x) => (x.id === c.id ? { ...x, avatarUrl, avatarChecked: true } : x)),
            );
          }
        } catch {
          /* ignore */
        } finally {
          avatarInflight.current.delete(c.id);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  }, []);

  // A stored picture URL that fails to load has usually expired (WhatsApp signs
  // them with a deadline). Force one re-fetch per conversation per page load; if
  // that fails too, the Avatar keeps showing the initials.
  const avatarRefreshed = useRef<Set<string>>(new Set());
  const refreshAvatar = useCallback(async (id: string) => {
    if (avatarRefreshed.current.has(id)) return;
    avatarRefreshed.current.add(id);
    try {
      const r = await fetch("/api/inbox/avatar/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: id, force: true }),
      });
      if (r.ok) {
        const { avatarUrl } = (await r.json()) as { avatarUrl: string | null };
        setConversations((prev) =>
          prev.map((x) => (x.id === id ? { ...x, avatarUrl, avatarChecked: true } : x)),
        );
      }
    } catch {
      /* keep the initials */
    }
  }, []);

  const loadConversations = useCallback(async () => {
    try {
      const r = await fetch("/api/inbox/conversations", { cache: "no-store" });
      if (r.ok) {
        const data = (await r.json()) as Conversation[];
        setConversations(data);
        void syncAvatars(data);
      }
    } catch {
      /* keep current on transient failure */
    }
  }, [syncAvatars]);

  const loadFolders = useCallback(async () => {
    try {
      const r = await fetch("/api/inbox/folders", { cache: "no-store" });
      if (r.ok) setFolders(await r.json());
    } catch {
      /* keep current on transient failure */
    }
  }, []);

  // On-demand media: when the open thread has media without stored bytes, fetch
  // only those (the ones the user actually opened) with bounded concurrency,
  // swapping each placeholder for the real media as it resolves. Covers both new
  // (PENDING) and legacy (null status, received before this feature) messages;
  // skips READY (already stored) and FAILED (terminal). In-flight guard +
  // idempotent endpoint prevent re-fetching. Replaces infinite polling.
  const mediaInflight = useRef<Set<string>>(new Set());
  const repairPendingMedia = useCallback(async (msgs: Message[]) => {
    const queue = msgs.filter(
      (m) =>
        MEDIA_TYPES.has(m.type) &&
        !m.mediaUrl &&
        m.mediaStatus !== "FAILED" &&
        !mediaInflight.current.has(m.id),
    );
    if (queue.length === 0) return;
    queue.forEach((m) => mediaInflight.current.add(m.id));
    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        const m = queue[cursor++];
        if (!m) break;
        try {
          const r = await fetch("/api/inbox/media/fetch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ messageId: m.id }),
          });
          if (r.ok) {
            const upd = (await r.json()) as Partial<Message>;
            setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...upd } : x)));
          }
        } catch {
          /* leave PENDING; reopening the thread retries */
        } finally {
          mediaInflight.current.delete(m.id);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  }, []);

  const fetchMessages = useCallback(async () => {
    if (!selectedId) return;
    try {
      const r = await fetch(`/api/inbox/messages?conversationId=${selectedId}`, { cache: "no-store" });
      if (r.ok) {
        const data = (await r.json()) as Message[];
        const wasNearBottom = nearBottomRef.current;
        setMessages(data);
        void repairPendingMedia(data);
        if (wasNearBottom) scrollToBottom();
      }
    } catch {
      /* ignore */
    }
  }, [selectedId, repairPendingMedia, scrollToBottom]);

  // Resolve avatars for the conversations rendered on first paint.
  useEffect(() => {
    void syncAvatars(initial);
  }, [syncAvatars, initial]);

  // Load + mark read when a conversation is opened (inline so setState stays
  // behind the await).
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    const run = async () => {
      try {
        const r = await fetch(`/api/inbox/messages?conversationId=${selectedId}`, { cache: "no-store" });
        if (active && r.ok) {
          const data = (await r.json()) as Message[];
          setMessages(data);
          void repairPendingMedia(data);
          scrollToBottom(); // always pin to bottom when a conversation is opened
        }
      } catch {
        /* ignore */
      }
    };
    void run();
    void markConversationRead(selectedId).then(() => loadConversations());
    return () => {
      active = false;
    };
  }, [selectedId, loadConversations, repairPendingMedia, scrollToBottom]);

  // Pushed live: new inbound messages refresh the list and the open thread.
  useRealtime("inbox", () => {
    void loadConversations();
    void fetchMessages();
  });

  function select(id: string | null) {
    setSelectedId(id);
    setDraft("");
    setSendError(null);
    setShowContact(false);
    setContactInfo(null);
  }

  // Load the contact side panel when opened.
  useEffect(() => {
    const contactId = conversations.find((c) => c.id === selectedId)?.contactId;
    if (!showContact || !contactId) return;
    let active = true;
    (async () => {
      try {
        const r = await fetch(`/api/inbox/contact?contactId=${contactId}`, { cache: "no-store" });
        if (active && r.ok) setContactInfo(await r.json());
      } catch {
        /* ignore */
      }
    })();
    return () => {
      active = false;
    };
  }, [showContact, selectedId, conversations]);

  const selected = conversations.find((c) => c.id === selectedId) ?? null;

  /** Insert a canned reply into the composer, resolving {nome}/{primeiro_nome}
   * against the open conversation. Appends to whatever is already typed. */
  function insertQuickReply(body: string) {
    const name = selected ? displayName(selected) : "";
    const first = name.trim().split(/\s+/)[0] ?? "";
    const rendered = body
      .replace(/\{\s*(nome|name)\s*\}/gi, name)
      .replace(/\{\s*(primeiro[_ ]?nome|first[_ ]?name)\s*\}/gi, first);
    setDraft((prev) => (prev.trim() ? `${prev}\n${rendered}` : rendered));
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  const filtered = search.trim()
    ? conversations.filter((c) => {
        const q = search.trim().toLowerCase();
        return (
          displayName(c).toLowerCase().includes(q) ||
          (c.lastMessagePreview ?? "").toLowerCase().includes(q) ||
          c.remoteJid.toLowerCase().includes(q)
        );
      })
    : conversations;

  const searching = search.trim().length > 0;
  const menuConvo = menu ? conversations.find((c) => c.id === menu.conversationId) ?? null : null;

  function openMenu(e: React.MouseEvent, id: string) {
    e.preventDefault();
    const x = Math.min(e.clientX, window.innerWidth - 244);
    const y = Math.min(e.clientY, window.innerHeight - 360);
    setMenu({ x, y, conversationId: id });
  }

  /** The same menu from the row's "⋯" (tap and keyboard; right-click is mouse-only), kept on screen. */
  function openMenuAt(el: HTMLElement, id: string) {
    const r = el.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.right - 240, window.innerWidth - 248));
    const y = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - 360));
    setMenu({ x, y, conversationId: id });
  }

  // The menu behaves as a small modal: Escape, focus kept inside and returned.
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  useModal(Boolean(menu && menuConvo), closeMenu, menuRef);

  function toggleFolder(id: string) {
    setClosedFolders((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function onPin(c: Conversation) {
    setMenu(null);
    await pinConversation(c.id, !c.pinned);
    void loadConversations();
  }

  async function onRename(c: Conversation) {
    setMenu(null);
    const name = await prompt({
      title: t("renameTitle"),
      defaultValue: c.customName ?? "",
      placeholder: displayName(c),
    });
    if (name === null) return;
    await renameConversation(c.id, name);
    void loadConversations();
  }

  async function onDelete(c: Conversation) {
    setMenu(null);
    const ok = await confirm({
      description: t("deleteConfirm", { name: displayName(c) }),
      confirmLabel: t("delete"),
      variant: "danger",
    });
    if (!ok) return;
    await deleteConversation(c.id);
    if (selectedId === c.id) select(null);
    void loadConversations();
  }

  async function onMove(c: Conversation, folderId: string | null) {
    setMenu(null);
    await moveConversation(c.id, folderId);
    void loadConversations();
  }

  async function onMoveToNew(c: Conversation) {
    setMenu(null);
    const name = await prompt({ title: t("newFolderTitle"), placeholder: t("folderNamePlaceholder") });
    if (!name) return;
    const res = await createConversationFolder(name);
    if (res.ok && res.id) {
      await moveConversation(c.id, res.id);
      void loadFolders();
      void loadConversations();
    }
  }

  async function onNewFolder() {
    const name = await prompt({ title: t("newFolderTitle"), placeholder: t("folderNamePlaceholder") });
    if (!name) return;
    await createConversationFolder(name);
    void loadFolders();
  }

  async function onRenameFolder(f: Folder) {
    const name = await prompt({ title: t("renameFolderTitle"), defaultValue: f.name });
    if (!name) return;
    await renameConversationFolder(f.id, name);
    void loadFolders();
  }

  async function onDeleteFolder(f: Folder) {
    const ok = await confirm({
      description: t("deleteFolderConfirm", { name: f.name }),
      confirmLabel: t("delete"),
      variant: "danger",
    });
    if (!ok) return;
    await deleteConversationFolder(f.id);
    void loadFolders();
    void loadConversations();
  }

  /** A single conversation row in the list (called as a function, not a JSX component). */
  function convItem(c: Conversation) {
    return (
      // The row is a button (open) plus a sibling "⋯" for its menu (a button can't
      // hold another). The menu used to open only on right-click, which a phone
      // (iOS) and the keyboard can't do. On desktop the "⋯" shows on hover/focus.
      <div key={c.id} className="group/conv relative border-b border-border">
      <button
        type="button"
        onClick={() => select(c.id)}
        onContextMenu={(e) => openMenu(e, c.id)}
        className={cn(
          "flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted max-md:pr-14",
          selectedId === c.id ? "bg-muted" : "",
        )}
      >
        <Avatar
          name={displayName(c)}
          src={c.avatarUrl}
          group={c.isGroup}
          className="size-9"
          onError={() => void refreshAvatar(c.id)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1 truncate text-sm font-medium">
              {c.pinned ? <Pin className="size-3 shrink-0 text-brand" /> : null}
              <span className="truncate">{displayName(c)}</span>
            </p>
            <span className="shrink-0 text-xs text-muted-foreground">{fmtTime(c.lastMessageAt)}</span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <p className="truncate text-xs text-muted-foreground">{c.lastMessagePreview ?? ""}</p>
            {c.unreadCount > 0 ? (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-medium text-brand-foreground">
                {c.unreadCount}
              </span>
            ) : null}
          </div>
        </div>
      </button>
      <button
        type="button"
        onClick={(e) => openMenuAt(e.currentTarget, c.id)}
        aria-label={t("conversationActions", { name: displayName(c) })}
        aria-haspopup="dialog"
        aria-expanded={menu?.conversationId === c.id}
        // Transparent (not `invisible`) on a computer until hover or focus: a hidden element can't take the
        // focus back when its menu, or a dialog opened from it, closes.
        className="absolute right-2 top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-lg bg-card/90 text-muted-foreground transition hover:text-foreground md:size-8 md:opacity-0 md:group-focus-within/conv:opacity-100 md:group-hover/conv:opacity-100 md:aria-expanded:opacity-100"
      >
        <MoreVertical className="size-4" />
      </button>
      </div>
    );
  }

  async function onSend(e?: React.FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || !selectedId || sending) return;
    setSendError(null);
    setSending(true);
    setDraft("");
    const replyId = replyTo?.id;
    setReplyTo(null);
    const temp: Message = {
      id: `temp-${++tempSeq}`,
      direction: "OUTBOUND",
      type: "TEXT",
      body,
      status: "PENDING",
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, temp]);

    const r = await sendMessage(selectedId, body, replyId);
    setSending(false);
    if (r.ok) {
      void loadConversations(); // the poll replaces the temp with the persisted message
    } else {
      setMessages((prev) => prev.map((m) => (m.id === temp.id ? { ...m, status: "FAILED" } : m)));
      // Surface the underlying reason (Evolution message / exception) when present,
      // so send failures are diagnosable straight from the screen.
      setSendError(r.detail ? `${t(`sendError.${r.error}`)} — ${r.detail}` : t(`sendError.${r.error}`));
    }
  }

  // Send an image/video/audio/document. The current draft (if any) becomes the
  // caption; the file uploads to storage and goes out through Evolution.
  async function onSendMedia(file: File) {
    if (!selectedId || uploading || sending) return;
    setSendError(null);
    setUploading(true);
    const caption = draft.trim();
    setDraft("");
    try {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("conversationId", selectedId);
      if (caption) fd.set("caption", caption);
      const r = await fetch("/api/inbox/messages/media", { method: "POST", body: fd });
      const data = (await r.json().catch(() => null)) as { ok?: boolean; error?: string; detail?: string } | null;
      if (r.ok && data?.ok) {
        await fetchMessages();
        void loadConversations();
        scrollToBottom();
      } else if (!data || data.error === "uncertain") {
        // No answer from our route (the hosting cut a slow send, or a restart),
        // or Evolution did not answer: the file may have gone out. Say so rather
        // than "try again", and reload in case it did.
        setSendError(data?.detail ? `${t("sendMediaError.uncertain")} — ${data.detail}` : t("sendMediaError.uncertain"));
        void fetchMessages();
      } else {
        const message = t(`sendMediaError.${data.error ?? "send_failed"}`);
        setSendError(data.detail ? `${message} — ${data.detail}` : message);
      }
    } catch {
      // The request may have reached the server before the connection failed.
      setSendError(t("sendMediaError.uncertain"));
      void fetchMessages();
    } finally {
      setUploading(false);
    }
  }

  // React to a message with an emoji (optimistic toggle, then sync).
  async function react(messageId: string, emoji: string) {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        const others = (m.reactions ?? []).filter((r) => !r.fromMe);
        const mine = (m.reactions ?? []).find((r) => r.fromMe);
        return mine?.emoji === emoji
          ? { ...m, reactions: others }
          : { ...m, reactions: [...others, { emoji, fromMe: true }] };
      }),
    );
    const r = await reactToMessage(messageId, emoji);
    if (r.ok) void fetchMessages();
  }

  return (
    <div data-thread-open={selectedId ? "" : undefined} className="glass flex h-full overflow-hidden rounded-2xl border border-border shadow-sm">
      {/* Conversation list */}
      <aside
        className={cn(
          "w-full flex-col border-border md:flex md:w-80 md:shrink-0 md:border-r",
          selectedId ? "hidden md:flex" : "flex",
        )}
      >
        <div className="flex flex-col gap-2 border-b border-border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-semibold">{t("title")}</h1>
            <button
              type="button"
              onClick={onNewFolder}
              title={t("newFolder")}
              aria-label={t("newFolder")}
              className="inline-flex items-center justify-center rounded-lg p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:size-11"
            >
              <FolderPlus className="size-4" />
            </button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("search")}
              className="w-full rounded-lg border border-border bg-card py-1.5 pl-8 pr-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:py-2.5"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {conversations.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
          ) : searching ? (
            filtered.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">{t("noResults")}</p>
            ) : (
              filtered.map(convItem)
            )
          ) : (
            <>
              {filtered.filter((c) => !c.folderId).map(convItem)}
              {folders.map((f) => {
                const items = filtered.filter((c) => c.folderId === f.id);
                const isClosed = closedFolders.has(f.id);
                return (
                  <div key={f.id}>
                    <div
                      onContextMenu={(e) => {
                        e.preventDefault();
                        void onRenameFolder(f);
                      }}
                      className="flex items-center gap-1.5 border-b border-border bg-muted/30 px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => toggleFolder(f.id)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-muted-foreground max-md:min-h-11"
                      >
                        {isClosed ? (
                          <ChevronRight className="size-3.5 shrink-0" />
                        ) : (
                          <ChevronDown className="size-3.5 shrink-0" />
                        )}
                        <Folder className="size-3.5 shrink-0" />
                        <span className="truncate">{f.name}</span>
                        <span className="text-muted-foreground/70">({items.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRenameFolder(f)}
                        title={t("renameFolder")}
                        aria-label={t("renameFolder")}
                        className="inline-flex items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground max-md:size-11"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteFolder(f)}
                        title={t("deleteFolder")}
                        aria-label={t("deleteFolder")}
                        className="inline-flex items-center justify-center rounded p-0.5 text-muted-foreground hover:text-red-600 max-md:size-11"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                    {!isClosed ? items.map(convItem) : null}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </aside>

      {/* Thread */}
      <section
        className={cn(
          "min-w-0 flex-1 flex-col",
          selectedId ? "flex" : "hidden md:flex",
          showContact && "hidden lg:flex" // Hide thread on medium screens if contact panel is open
        )}
      >
        {selected ? (
          <>
            <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => select(null)}
                  className="-ml-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground md:hidden"
                  aria-label={t("back")}
                >
                  <ArrowLeft className="size-5" />
                </button>
                <Avatar
                  name={displayName(selected)}
                  src={selected.avatarUrl}
                  group={selected.isGroup}
                  className="size-9"
                  onError={() => void refreshAvatar(selected.id)}
                />
                <div className="min-w-0">
                  <p className="truncate font-medium">{displayName(selected)}</p>
                  {selected.contactId ? (
                    <Link
                      href={`/app/contacts/${selected.contactId}`}
                      className="text-xs text-brand hover:underline"
                    >
                      {t("viewContact")}
                    </Link>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-muted-foreground">
                {selected.contactId ? (
                  <button
                    type="button"
                    onClick={() => setShowContact((v) => !v)}
                    title={t("contactInfo")}
                    aria-label={t("contactInfo")}
                    className={cn(
                      "inline-flex items-center justify-center rounded-lg p-1 transition-colors hover:bg-muted hover:text-foreground max-md:size-11",
                      showContact ? "text-brand" : "",
                    )}
                  >
                    <Info className="size-4" />
                  </button>
                ) : null}
              </div>
            </header>

            <div
              ref={scrollRef}
              onScroll={onThreadScroll}
              className="flex flex-1 flex-col gap-2 overflow-y-auto bg-muted/20 p-4"
            >
              {messages.length === 0 ? (
                <p className="m-auto text-sm text-muted-foreground">{t("noMessages")}</p>
              ) : (
                messages.map((m) => {
                  const out = m.direction === "OUTBOUND";
                  const failed = m.status === "FAILED";
                  const isMedia = MEDIA_TYPES.has(m.type);
                  const bare = m.type === "STICKER"; // stickers render without bubble chrome
                  const reactions = m.reactions ?? [];
                  return (
                    <div
                      key={m.id}
                      // Focusable by a tap or click (not by Tab, so a long thread isn't
                      // hundreds of tab stops), which shows the reply/react bar through
                      // focus-within below; before, it only appeared on mouse hover.
                      tabIndex={-1}
                      className={cn(
                        "group/msg flex max-w-[75%] flex-col gap-1 rounded-2xl",
                        out ? "items-end self-end" : "items-start self-start",
                      )}
                    >
                      <div className="relative">
                        <div
                          className={cn(
                            "text-sm",
                            bare
                              ? null
                              : cn(
                                  "rounded-2xl px-3 py-2 shadow-sm",
                                  out
                                    ? failed
                                      ? "border border-red-300 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300"
                                      : "bg-brand text-brand-foreground"
                                    : "bg-card",
                                ),
                          )}
                        >
                          {selected?.isGroup && !out && m.senderName ? (
                            <p className="mb-0.5 text-xs font-semibold text-brand">{m.senderName}</p>
                          ) : null}
                          {m.quotedBody ? (
                            <div
                              className={cn(
                                "mb-1 rounded-md border-l-2 px-2 py-1 text-xs",
                                out ? "border-brand-foreground/50 bg-black/10" : "border-brand/60 bg-muted",
                              )}
                            >
                              {m.quotedSender ? <p className="font-semibold">{m.quotedSender}</p> : null}
                              <p className="line-clamp-2 opacity-80">{m.quotedBody}</p>
                            </div>
                          ) : null}
                          {isMedia ? <MessageMedia m={m} out={out} /> : null}
                          {isMedia ? (
                            m.body ? (
                              <p className="mt-1 whitespace-pre-wrap break-words">{m.body}</p>
                            ) : null
                          ) : (
                            <p className="whitespace-pre-wrap break-words">{m.body ?? ""}</p>
                          )}
                          <span
                            className={cn(
                              "mt-1 flex items-center justify-end gap-1 text-[10px]",
                              out && !failed && !bare ? "text-brand-foreground/70" : "text-muted-foreground",
                            )}
                          >
                            {fmtTime(m.timestamp)}
                            {failed ? <AlertCircle className="size-3 text-red-500" /> : null}
                            {out && !failed && m.status === "READ" ? <CheckCheck className="size-3" /> : null}
                            {out && !failed && m.status === "DELIVERED" ? <CheckCheck className="size-3 opacity-70" /> : null}
                            {out && !failed && (m.status === "SENT" || m.status === "PENDING") ? <Check className="size-3 opacity-70" /> : null}
                          </span>
                        </div>

                        {/* Emoji reaction picker — appears on hover. */}
                        <div
                          className={cn(
                            "absolute -top-7 z-10 hidden items-center gap-0.5 rounded-full border border-border bg-card px-1 py-0.5 shadow-md group-focus-within/msg:flex group-hover/msg:flex max-md:-top-11",
                            out ? "right-0" : "left-0",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTo(m);
                              composerRef.current?.focus();
                            }}
                            aria-label={t("reply")}
                            title={t("reply")}
                            className="inline-flex items-center justify-center rounded-full px-0.5 text-muted-foreground transition-colors hover:text-foreground max-md:size-9"
                          >
                            <Reply className="size-4" />
                          </button>
                          {QUICK_EMOJIS.map((e) => {
                            const active = reactions.some((r) => r.fromMe && r.emoji === e);
                            return (
                              <button
                                key={e}
                                type="button"
                                onClick={() => void react(m.id, e)}
                                aria-label={e}
                                className={cn(
                                  "inline-flex items-center justify-center rounded-full px-0.5 text-base leading-none transition-transform hover:scale-125 max-md:size-9 max-md:text-lg",
                                  active && "scale-110",
                                )}
                              >
                                {e}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {reactions.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            const mine = reactions.find((r) => r.fromMe);
                            if (mine) void react(m.id, mine.emoji);
                          }}
                          title={t("reactionsHint")}
                          className="flex items-center gap-0.5 rounded-full border border-border bg-card px-1.5 py-0.5 text-xs shadow-sm"
                        >
                          {reactions.map((r, i) => (
                            <span key={i}>{r.emoji}</span>
                          ))}
                        </button>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>

            {replyTo ? (
              <div className="flex items-center gap-2 border-t border-border bg-muted/30 px-3 pt-2">
                <div className="min-w-0 flex-1 rounded-md border-l-2 border-brand px-2 py-1 text-xs">
                  <p className="font-semibold text-brand">{t("replyingTo")}</p>
                  <p className="truncate text-muted-foreground">{replyTo.body || t("mediaAttachment")}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  aria-label={t("cancelReply")}
                  className="inline-flex shrink-0 items-center justify-center rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground max-md:size-11"
                >
                  <X className="size-4" />
                </button>
              </div>
            ) : null}

            <form onSubmit={onSend} className={cn("flex items-end gap-2 p-3", replyTo ? null : "border-t border-border")}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void onSendMedia(f);
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || sending}
                aria-label={t("attach")}
                title={t("attach")}
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 max-md:size-11"
              >
                {uploading ? <Spinner className="size-4" /> : <Paperclip className="size-4" />}
              </button>
              <QuickReplies replies={quickReplies} onPick={insertQuickReply} />
              <textarea
                ref={composerRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void onSend();
                  }
                }}
                rows={1}
                placeholder={t("composerPlaceholder")}
                className="max-h-32 min-h-10 flex-1 resize-none max-md:min-h-11 rounded-lg border border-border bg-card px-3 py-2 text-sm focus-visible:border-brand focus-visible:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label={t("send")}
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-50 max-md:size-11"
              >
                {sending ? <Spinner className="size-4" /> : <SendHorizontal className="size-4" />}
              </button>
            </form>
            {sendError ? (
              <p role="alert" className="px-4 pb-2 text-xs text-red-500">{sendError}</p>
            ) : null}
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
            <MessageCircle className="size-8" />
            <p className="text-sm">{t("selectConversation")}</p>
          </div>
        )}
      </section>

      {/* CRM Context Right Sidebar */}
      {showContact && contactInfo ? (
        <aside className="w-full flex-col border-border md:w-80 md:shrink-0 md:border-l lg:flex">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="font-semibold">{t("contactInfo")}</h2>
            <button
              type="button"
              onClick={() => setShowContact(false)}
              aria-label={t("back")}
              className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:hidden"
            >
              <ArrowLeft className="size-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <div className="flex items-center justify-between gap-2 mb-4">
              <span className="font-medium text-lg truncate">{contactInfo.name ?? (selected ? displayName(selected) : "")}</span>
              <Link href={`/app/contacts/${contactInfo.id}`} className="shrink-0 text-xs text-brand hover:underline">
                {t("viewContact")}
              </Link>
            </div>
            
            <div className="flex flex-col gap-2 text-sm text-muted-foreground mb-6">
              {contactInfo.company?.name ? (
                <p className="flex items-center gap-2">
                  <Building2 className="size-4 shrink-0" />
                  <span className="truncate">{contactInfo.company.name}</span>
                </p>
              ) : null}
              {contactInfo.phone ? (
                <p className="flex items-center gap-2">
                  <Phone className="size-4 shrink-0" />
                  {contactInfo.phone}
                </p>
              ) : null}
              {contactInfo.email ? (
                <p className="flex items-center gap-2">
                  <Mail className="size-4 shrink-0" />
                  <span className="truncate">{contactInfo.email}</span>
                </p>
              ) : null}
              {contactInfo.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1 mt-1">
                  {contactInfo.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-muted px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {hasCrm ? (
            <div className="mt-8">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-sm">Oportunidades Ativas</h3>
                <Link
                  href={`/app/crm/new?contactId=${contactInfo.id}${contactInfo.company?.id ? `&companyId=${contactInfo.company.id}` : ""}`}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  + Nova
                </Link>
              </div>

              {contactInfo.opportunities && contactInfo.opportunities.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {contactInfo.opportunities.map((opp) => (
                    <div key={opp.id} className="rounded-lg border border-border bg-muted/20 p-3">
                      <p className="font-medium text-sm truncate">{opp.title}</p>
                      <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                        <span className="rounded-full bg-muted px-2 py-0.5">{opp.stage.name}</span>
                        {opp.value !== null ? (
                          <span className="font-medium text-foreground">
                            {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(opp.value)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground italic">Nenhuma oportunidade em andamento.</p>
              )}
            </div>
            ) : null}
          </div>
        </aside>
      ) : null}

      {/* Right-click context menu for a conversation */}
      {menu && menuConvo
        ? createPortal(
            // Portal to <body> so `position: fixed` is anchored to the viewport
            // (clientX/clientY), immune to any transformed/filtered ancestor. One
            // wrapper holds the backdrop and the menu, so useModal's inert spares both.
            <div className="fixed inset-0 z-50">
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={closeMenu}
            onContextMenu={(e) => {
              e.preventDefault();
              closeMenu();
            }}
            className="absolute inset-0 cursor-default"
          />
          <div
            ref={menuRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("conversationActions", { name: displayName(menuConvo) })}
            tabIndex={-1}
            // Never past the bottom of the screen, even if the menu grows: it scrolls instead.
            style={{ left: menu.x, top: menu.y, maxHeight: `calc(100dvh - ${menu.y + 8}px)` }}
            className="absolute w-60 overflow-y-auto overscroll-contain rounded-xl border border-border bg-card py-1 text-sm shadow-xl outline-none motion-safe:animate-dialog-in"
          >
            <button type="button" onClick={() => void onPin(menuConvo)} className={MENU_ITEM}>
              {menuConvo.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
              {menuConvo.pinned ? t("unpin") : t("pin")}
            </button>
            <button type="button" onClick={() => void onRename(menuConvo)} className={MENU_ITEM}>
              <Pencil className="size-4" />
              {t("rename")}
            </button>

            <div className="my-1 border-t border-border" />
            <p className="px-3 py-1 text-xs font-medium text-muted-foreground">{t("moveTo")}</p>
            <div className="max-h-40 overflow-y-auto">
              {menuConvo.folderId ? (
                <button type="button" onClick={() => void onMove(menuConvo, null)} className={MENU_ITEM}>
                  <FolderInput className="size-4" />
                  {t("noFolder")}
                </button>
              ) : null}
              {folders
                .filter((f) => f.id !== menuConvo.folderId)
                .map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => void onMove(menuConvo, f.id)}
                    className={MENU_ITEM}
                  >
                    <Folder className="size-4 shrink-0" />
                    <span className="truncate">{f.name}</span>
                  </button>
                ))}
              <button type="button" onClick={() => void onMoveToNew(menuConvo)} className={MENU_ITEM}>
                <FolderPlus className="size-4" />
                {t("newFolderMove")}
              </button>
            </div>

            <div className="my-1 border-t border-border" />
            <button
              type="button"
              onClick={() => void onDelete(menuConvo)}
              className={cn(MENU_ITEM, "text-red-600")}
            >
              <Trash2 className="size-4" />
              {t("delete")}
            </button>
          </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
