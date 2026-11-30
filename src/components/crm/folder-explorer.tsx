"use client";

import { useRef, useState, useTransition } from "react";
import {
  Pencil,
  Trash2,
  FolderPlus,
  Folder,
  FolderOpen,
  Check,
  X,
  Inbox,
  LayoutGrid,
  List,
  ListChecks,
} from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { useSessionState } from "@/lib/use-session-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { applyFolderDrop, type FolderColumn } from "@/lib/crm/contact-folders-core";

export type { FolderColumn };

/** Small icon buttons on a folder tile: 44px on a phone. */
const TILE_ICON_BTN =
  "inline-flex shrink-0 items-center justify-center rounded-md p-1 text-muted-foreground hover:text-foreground max-md:size-11";
/** The grid / list toggle: 44px on a phone. */
const VIEW_BTN = "inline-flex items-center justify-center rounded-md p-1.5 transition-colors max-md:size-11";

export type ExplorerLabels = {
  newFolder: string;
  folderName: string;
  addFolder: string;
  cancel: string;
  viewGrid: string;
  viewList: string;
  unfiled: string;
  openHint: string;
  emptyFolder: string;
  renameFolder: string;
  deleteFolder: string;
  confirmDeleteFolder: string;
  save: string;
  dragHint: string;
  /** Shown after `dragHint` when the explorer supports `onAddItems`. */
  copyHint?: string;
  folderCount: (count: number) => string;
  /** Selection mode (the tap/keyboard alternative to the mouse's rubber band and drag). */
  select: string;
  selectAll: string;
  selectNone: string;
  /** Shown instead of `openHint` on a phone, where one tap opens a folder. */
  tapToOpen: string;
};

type RenderItemsArgs<T> = {
  items: T[];
  view: "grid" | "list";
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  /** Which items are currently selected (for highlighting). With the mouse the
   *  selection is drawn with the marquee; in selection mode (`selecting`) each
   *  item shows a checkbox and a tap on it calls `onToggle` instead of opening. */
  selected: Set<string>;
  selecting: boolean;
  onToggle: (id: string) => void;
};

/** Context handed to the bulk-action bar shown while a selection is active. */
export type BulkContext = {
  ids: string[];
  /** Folders in this explorer (excluding "unfiled"), for a move-to-folder menu. */
  folders: { id: string; name: string }[];
  /** The folder that is open (`null` = "unfiled"): where a move takes items from. */
  openFolderId: string | null;
  clear: () => void;
};

/**
 * Reusable Windows/planner-style folder explorer: folder tiles (icon + name +
 * count, double-click to open, drag an item onto a tile to move it) plus the
 * opened folder's contents below. The entity supplies the item rendering
 * (`renderItems`) and the folder mutations; this owns the shell + drag state.
 * Used by Contacts, Companies, and any future entity with folders.
 *
 * Every folder starts closed; the open one and the grid/list choice are then
 * remembered for the session under `storageKey`, so coming back to the screen
 * lands you where you left off instead of resetting.
 */
export function FolderExplorer<T extends { id: string }>({
  storageKey,
  columns,
  labels,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveItems,
  onAddItems,
  renderItems,
  renderBulkBar,
  renderOpenFolderActions,
}: {
  /** Distinguishes this explorer's session memory (e.g. "contacts"). */
  storageKey: string;
  columns: FolderColumn<T>[];
  labels: ExplorerLabels;
  onCreateFolder: (name: string) => Promise<unknown> | void;
  onRenameFolder: (id: string, name: string) => Promise<unknown> | void;
  onDeleteFolder: (id: string) => Promise<unknown> | void;
  /** Move one or many items to a folder (`null` = unfiled) in a single call;
   *  `fromFolderId` is the folder they are taken from (the open one). */
  onMoveItems: (itemIds: string[], folderId: string | null, fromFolderId: string | null) => Promise<unknown> | void;
  /** Optional: add items to a folder while keeping them where they are. When
   *  present, dropping with Ctrl held calls this instead of `onMoveItems`. */
  onAddItems?: (itemIds: string[], folderId: string) => Promise<unknown> | void;
  renderItems: (args: RenderItemsArgs<T>) => React.ReactNode;
  /** Optional bulk-action bar, shown while items are selected. */
  renderBulkBar?: (ctx: BulkContext) => React.ReactNode;
  /** Optional actions for the folder that is open (e.g. a button that takes all its items), at the right of its header. Return null for none. */
  renderOpenFolderActions?: (column: FolderColumn<T>) => React.ReactNode;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [cols, setCols] = useState(columns);
  const [view, setView] = useSessionState<"grid" | "list">(`explorer:${storageKey}:view`, "grid");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overTile, setOverTile] = useState<string | null>(null);
  // `undefined` = no folder open (closed); `null` = the "unfiled" folder is open;
  // a string = that folder is open. Double-click toggles open/closed. Starts
  // closed, then the session's last open folder (if any) is restored on mount.
  const [openId, setOpenId] = useSessionState<string | null | undefined>(
    `explorer:${storageKey}:open`,
    undefined,
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Multi-select within the open folder (for bulk actions).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Selection mode: checkboxes on the items, for touch and keyboard (the marquee is mouse-only).
  const [selecting, setSelecting] = useState(false);
  // How the last press on a folder tile was made (for the double click, a MouseEvent, and for
  // clicks that aren't PointerEvents): a mouse click selects the tile and a double click opens
  // it; a tap or the keyboard opens it right away.
  const lastPointer = useRef("mouse");
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [, start] = useTransition();

  // Adopt fresh server data after refresh (derive state from props).
  const [prev, setPrev] = useState(columns);
  if (prev !== columns) {
    setPrev(columns);
    setCols(columns);
  }

  // A selection only makes sense within the folder that's open, so switching
  // folders (or closing) clears it — acting on hidden items would surprise.
  const [prevOpen, setPrevOpen] = useState(openId);
  if (prevOpen !== openId) {
    setPrevOpen(openId);
    if (selected.size) setSelected(new Set());
    if (selecting) setSelecting(false);
  }

  const keyOf = (id: string | null) => id ?? "__root__";
  const root = cols.find((c) => c.id === null) ?? { id: null, name: "", items: [] as T[] };
  const folders = cols.filter((c) => c.id !== null);
  // When closed (openId === undefined) nothing is shown below the tiles.
  const openCol = openId === undefined ? undefined : cols.find((c) => c.id === openId) ?? undefined;
  const folderActions = openCol && renderOpenFolderActions ? renderOpenFolderActions(openCol) : null;

  const clearSelection = () => setSelected(new Set());
  const folderItemIds = openCol ? openCol.items.map((i) => i.id) : [];
  // Drop ids that vanished after a refresh (deleted/moved out) so the bar count
  // stays honest.
  const selectedIds = folderItemIds.filter((id) => selected.has(id));
  const allSelected = folderItemIds.length > 0 && selectedIds.length === folderItemIds.length;

  function toggleItem(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const toggleOpen = (id: string | null) => setOpenId((cur) => (cur === id ? undefined : id));

  // ── Marquee (rubber-band) selection ───────────────────────────────────────
  // Drag a box over the open folder's items to select them — no per-item click
  // needed. Starts only on empty space (not on an item/control), so it never
  // fights an item's own drag-to-folder.
  const sectionRef = useRef<HTMLElement>(null);
  const marqueeBase = useRef<Set<string>>(new Set());
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  function hitTest(box: { x: number; y: number; w: number; h: number }): string[] {
    const section = sectionRef.current;
    if (!section) return [];
    const sr = section.getBoundingClientRect();
    const hits: string[] = [];
    section.querySelectorAll<HTMLElement>("[data-select-id]").forEach((el) => {
      const r = el.getBoundingClientRect();
      const x0 = r.left - sr.left;
      const y0 = r.top - sr.top;
      if (x0 < box.x + box.w && x0 + r.width > box.x && y0 < box.y + box.h && y0 + r.height > box.y) {
        const id = el.getAttribute("data-select-id");
        if (id) hits.push(id);
      }
    });
    return hits;
  }

  function onMarqueeDown(e: React.MouseEvent) {
    // Left button only, on empty space, and only when bulk actions are enabled.
    if (e.button !== 0 || !renderBulkBar) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-select-id], button, a, input, select, label")) return;
    const section = sectionRef.current;
    if (!section) return;
    const sr = section.getBoundingClientRect();
    const anchor = { x: e.clientX - sr.left, y: e.clientY - sr.top };
    marqueeBase.current = e.shiftKey ? new Set(selected) : new Set();
    if (!e.shiftKey) setSelected(new Set());

    const onMove = (ev: MouseEvent) => {
      const rect = section.getBoundingClientRect();
      const cx = ev.clientX - rect.left;
      const cy = ev.clientY - rect.top;
      const box = {
        x: Math.min(anchor.x, cx),
        y: Math.min(anchor.y, cy),
        w: Math.abs(cx - anchor.x),
        h: Math.abs(cy - anchor.y),
      };
      setMarquee(box);
      setSelected(new Set([...marqueeBase.current, ...hitTest(box)]));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setMarquee(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function onDrop(toId: string | null, ctrl: boolean) {
    setOverTile(null);
    const draggedId = dragId;
    setDragId(null);
    if (!draggedId) return;

    // Dragging a selected item moves the WHOLE selection; dragging an unselected
    // one moves just it (and clears any stale selection).
    const ids = selected.has(draggedId) ? [...selectedIds] : [draggedId];

    clearSelection();
    // Items are taken from the open folder; applyFolderDrop returns the same
    // array when nothing changes, so there is no server call to make.
    if (openId === undefined) return;
    // Ctrl keeps the items in the open folder too ("add"); only where the
    // entity supports it, and never onto "unfiled" (that is not a folder).
    const mode = onAddItems && ctrl && toId !== null ? "add" : "move";
    const next = applyFolderDrop(cols, ids, openId, toId, mode);
    if (next === cols) return;
    setCols(next);
    start(async () => {
      if (mode === "add") await onAddItems!(ids, toId!);
      else await onMoveItems(ids, toId, openId);
      router.refresh();
    });
  }

  function createFolder() {
    const name = newName.trim();
    if (!name) return;
    setNewName("");
    setAdding(false);
    start(async () => {
      await onCreateFolder(name);
      router.refresh();
    });
  }

  function rename(id: string) {
    const name = renameValue.trim();
    setRenaming(null);
    if (!name) return;
    start(async () => {
      await onRenameFolder(id, name);
      router.refresh();
    });
  }

  async function del(id: string) {
    if (!(await confirm({ description: labels.confirmDeleteFolder, confirmLabel: labels.deleteFolder, variant: "danger" }))) return;
    if (openId === id) setOpenId(undefined);
    start(async () => {
      await onDeleteFolder(id);
      router.refresh();
    });
  }

  const renderTile = ({ id, name, count, canManage }: { id: string | null; name: string; count: number; canManage: boolean }) => {
    const isOpen = openId === id;
    const isSelected = selectedId === id;
    const isOver = overTile === keyOf(id);
    const Icon = id === null ? (isOpen ? FolderOpen : Inbox) : isOpen ? FolderOpen : Folder;
    return (
      <div
        key={keyOf(id)}
        onDragOver={(e) => {
          e.preventDefault();
          // "Copy" only where Ctrl really adds: a real folder other than the open one.
          e.dataTransfer.dropEffect = onAddItems && e.ctrlKey && id !== null && id !== openId ? "copy" : "move";
          setOverTile(keyOf(id));
        }}
        onDragLeave={() => setOverTile((c) => (c === keyOf(id) ? null : c))}
        onDrop={(e) => onDrop(id, e.ctrlKey)}
        className={cn(
          "group relative flex select-none flex-col rounded-xl border text-center transition-all hover:-translate-y-0.5 hover:shadow-md",
          isOpen ? "border-brand bg-brand/5 shadow-sm" : isSelected ? "border-brand/50 bg-muted/50" : "border-border bg-card",
          isOver && "border-brand ring-2 ring-brand",
        )}
      >
        {id !== null && renaming === id ? (
          <form
            className="flex w-full items-center gap-1 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              rename(id);
            }}
          >
            <Input autoFocus value={renameValue} onChange={(e) => setRenameValue(e.target.value)} aria-label={labels.folderName} className="h-8" />
            <button type="submit" className={TILE_ICON_BTN} aria-label={labels.save}>
              <Check className="size-4" />
            </button>
            <button type="button" onClick={() => setRenaming(null)} className={TILE_ICON_BTN} aria-label={labels.cancel}>
              <X className="size-4" />
            </button>
          </form>
        ) : (
          <>
            {/* A real button: a mouse click selects and a double click opens (as before); a tap,
                Enter, Space or an assistive technology's click opens. */}
            <button
              type="button"
              aria-expanded={isOpen}
              onPointerDown={(e) => {
                lastPointer.current = e.pointerType;
              }}
              onClick={(e) => {
                // The click's own pointer type: "mouse", "touch", "pen", or "" from the keyboard and
                // synthetic clicks. Where a click isn't a PointerEvent (older Safari), the last pointerdown.
                const pt = (e.nativeEvent as PointerEvent).pointerType ?? lastPointer.current;
                if (e.detail === 0 || pt !== "mouse") toggleOpen(id);
                setSelectedId(id);
              }}
              onDoubleClick={() => {
                // Toggle: double-clicking an already-open folder closes it.
                if (lastPointer.current === "mouse") toggleOpen(id);
              }}
              title={labels.openHint}
              className="flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <Icon className={cn("size-10 shrink-0", isOpen ? "text-brand" : id === null ? "text-muted-foreground" : "text-brand/80")} />
              <span className="w-full truncate text-sm font-medium">{name}</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{labels.folderCount(count)}</span>
            </button>
            {canManage ? (
              // Top right on hover or focus on a computer; always shown, under the name, on a phone.
              <div className="absolute right-1 top-1 flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:static max-md:-mt-3 max-md:justify-center max-md:pb-2 max-md:opacity-100">
                <button
                  type="button"
                  onClick={() => {
                    setRenaming(id);
                    setRenameValue(name);
                  }}
                  className={cn(TILE_ICON_BTN, "hover:bg-muted")}
                  aria-label={labels.renameFolder}
                >
                  <Pencil className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => del(id!)}
                  className={cn(TILE_ICON_BTN, "hover:bg-muted hover:text-red-600")}
                  aria-label={labels.deleteFolder}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar: new folder + view toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {adding ? (
          <form
            className="flex items-center gap-2 max-md:w-full"
            onSubmit={(e) => {
              e.preventDefault();
              createFolder();
            }}
          >
            <Input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={labels.folderName}
              aria-label={labels.folderName}
              className="h-9 w-48 max-md:w-auto max-md:min-w-0 max-md:flex-1"
            />
            <Button type="submit" size="sm">{labels.addFolder}</Button>
            <button
              type="button"
              onClick={() => { setAdding(false); setNewName(""); }}
              className="text-sm text-muted-foreground hover:text-foreground max-md:min-h-11 max-md:px-1"
            >
              {labels.cancel}
            </button>
          </form>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <FolderPlus className="size-4" />
            {labels.newFolder}
          </Button>
        )}

        <div className="flex items-center rounded-lg border border-border p-0.5">
          <button
            type="button"
            onClick={() => setView("grid")}
            title={labels.viewGrid}
            aria-label={labels.viewGrid}
            aria-pressed={view === "grid"}
            className={cn(VIEW_BTN, view === "grid" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <LayoutGrid className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => setView("list")}
            title={labels.viewList}
            aria-label={labels.viewList}
            aria-pressed={view === "list"}
            className={cn(VIEW_BTN, view === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <List className="size-4" />
          </button>
        </div>
      </div>

      {/* Explorer: folder tiles */}
      <div className="stagger-children grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(11rem,1fr))]">
        {renderTile({ id: null, name: labels.unfiled, count: root.items.length, canManage: false })}
        {folders.map((col) => renderTile({ id: col.id, name: col.name, count: col.items.length, canManage: true }))}
      </div>

      {/* Content of the opened folder — nothing shown when all are closed. */}
      {openCol ? (
        <section
          ref={sectionRef}
          onMouseDown={onMarqueeDown}
          onDragOver={(e) => {
            e.preventDefault();
            setOverTile(keyOf(openCol.id));
          }}
          onDragLeave={() => setOverTile((c) => (c === keyOf(openCol.id) ? null : c))}
          onDrop={(e) => onDrop(openCol.id, e.ctrlKey)}
          className={cn(
            "glass relative rounded-xl border p-4 shadow-sm transition-colors",
            marquee && "select-none",
            overTile === keyOf(openCol.id) ? "border-brand" : "border-border",
          )}
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {openCol.id === null ? <Inbox className="size-4 text-muted-foreground" /> : <FolderOpen className="size-4 text-brand" />}
            <h2 className="text-sm font-semibold">{openCol.id === null ? labels.unfiled : openCol.name}</h2>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{labels.folderCount(openCol.items.length)}</span>
            {renderBulkBar && openCol.items.length > 0 ? (
              <span className="ml-1 hidden text-xs text-muted-foreground sm:inline">
                {labels.dragHint}
                {onAddItems && labels.copyHint ? ` · ${labels.copyHint}` : ""}
              </span>
            ) : null}
            {(renderBulkBar && openCol.items.length > 0) || folderActions ? (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {renderBulkBar && openCol.items.length > 0 ? (
                  <>
                    {selecting ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setSelected(allSelected ? new Set() : new Set(folderItemIds))}
                      >
                        {allSelected ? labels.selectNone : labels.selectAll}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant={selecting ? "primary" : "outline"}
                      aria-pressed={selecting}
                      onClick={() => {
                        if (selecting) setSelected(new Set());
                        setSelecting(!selecting);
                      }}
                    >
                      <ListChecks className="size-4" />
                      {labels.select}
                    </Button>
                  </>
                ) : null}
                {folderActions}
              </div>
            ) : null}
          </div>

          {/* The rubber-band rectangle. */}
          {marquee ? (
            <div
              aria-hidden
              className="pointer-events-none absolute z-10 rounded-sm border border-brand bg-brand/10"
              style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
            />
          ) : null}

          {/* Bulk-action bar — only while a selection is active. */}
          {renderBulkBar && selectedIds.length > 0 ? (
            <div className="mb-3">
              {renderBulkBar({
                ids: selectedIds,
                folders: folders.map((f) => ({ id: f.id as string, name: f.name })),
                openFolderId: openCol.id,
                clear: clearSelection,
              })}
            </div>
          ) : null}

          {openCol.items.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">{labels.emptyFolder}</p>
          ) : (
            renderItems({
              items: openCol.items,
              view,
              onDragStart: setDragId,
              onDragEnd: () => setDragId(null),
              selected,
              selecting,
              onToggle: toggleItem,
            })
          )}
        </section>
      ) : (
        <p className="rounded-xl border border-dashed border-border px-3 py-10 text-center text-sm text-muted-foreground">
          <span className="max-md:hidden">{labels.openHint}</span>
          <span className="md:hidden">{labels.tapToOpen}</span>
        </p>
      )}
    </div>
  );
}
