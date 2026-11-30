"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ArrowRightLeft } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { MoveStageDialog } from "@/components/crm/move-stage-dialog";
import { moveOpportunity } from "@/app/actions/opportunities";
import { updateStage } from "@/app/actions/pipelines";
import { StartChatButton } from "@/components/inbox/start-chat-button";
import { useRealtime } from "@/components/app/realtime-provider";
import { Input } from "@/components/ui/field";
import type { BoardColumn } from "@/lib/queries/crm";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function Board({ columns }: { columns: BoardColumn[] }) {
  const t = useTranslations("crm.board");
  const router = useRouter();
  const [cols, setCols] = useState(columns);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  // Stage being renamed inline (double-click on its name) + the draft value.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  // Card whose "Mover" dialog is open (the tap/keyboard alternative to dragging).
  const [movingId, setMovingId] = useState<string | null>(null);
  const closeMove = useCallback(() => setMovingId(null), []);
  // After a "Mover", the focus goes back to that card's ⇄ in its new column
  // (the card remounts there) and a live region says where it went.
  const focusAfterMove = useRef<string | null>(null);
  const announceSeq = useRef(0);
  const boardRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const [, start] = useTransition();

  // Runs after the commit that unmounts the dialog, so it wins over useModal's
  // focus restore (whose element left with the card's old column).
  useEffect(() => {
    const id = focusAfterMove.current;
    if (!id) return;
    focusAfterMove.current = null;
    boardRef.current?.querySelector<HTMLElement>(`[data-move="${CSS.escape(id)}"]`)?.focus();
  }, [cols]);

  // Adopt fresh server data when the prop changes (after router.refresh
  // reconciles the optimistic move) — the React "derive state from props"
  // pattern, done during render rather than in an effect.
  const [prevColumns, setPrevColumns] = useState(columns);
  if (prevColumns !== columns) {
    setPrevColumns(columns);
    setCols(columns);
  }

  // Live updates from other users — but never yank the board mid-drag.
  useRealtime("crm", () => {
    if (!dragId) router.refresh();
  });

  function findCard(id: string) {
    for (const c of cols) {
      const card = c.cards.find((x) => x.id === id);
      if (card) return { card, fromColumnId: c.id };
    }
    return null;
  }

  function onDrop(toColumnId: string) {
    setOverCol(null);
    const id = dragId;
    setDragId(null);
    if (id) moveCard(id, toColumnId);
  }

  /** Move a card to another stage: optimistic locally, then the server, then reconcile. */
  function moveCard(id: string, toColumnId: string) {
    const found = findCard(id);
    if (!found || found.fromColumnId === toColumnId) {
      // Nothing moves, so nothing to refocus later (it would steal the focus on the next refresh).
      focusAfterMove.current = null;
      return;
    }

    // Optimistic local move.
    setCols((prev) =>
      prev.map((c) => {
        if (c.id === found.fromColumnId) {
          return { ...c, cards: c.cards.filter((x) => x.id !== id) };
        }
        if (c.id === toColumnId) {
          return { ...c, cards: [...c.cards, found.card] };
        }
        return c;
      }),
    );

    start(async () => {
      await moveOpportunity({ opportunityId: id, toStageId: toColumnId });
      router.refresh();
    });
  }

  /** Commit an inline stage rename (optimistic, then reconcile with the server).
   * `probability` is sent unchanged — the action writes both fields, so leaving
   * it out would silently reset the stage's probability to 0. */
  function saveRename(col: BoardColumn) {
    const name = renameValue.trim();
    setRenamingId(null);
    if (!name || name === col.name) return;

    setCols((prev) => prev.map((c) => (c.id === col.id ? { ...c, name } : c)));
    start(async () => {
      await updateStage(col.id, { name, probability: col.probability });
      router.refresh();
    });
  }

  const lastIndex = cols.length - 1;
  const moving = movingId ? findCard(movingId) : null;

  return (
    // Horizontal timeline: a single row of fixed-width stages that scrolls
    // sideways. A numbered rail across the top connects the stages; each stage
    // is a column whose card area scrolls vertically on its own — so the board
    // fills the viewport height and the horizontal scrollbar stays pinned at
    // the bottom (`flex-1 min-h-0` against the page's fixed height). On a phone
    // the page scrolls, so the board takes 70% of the screen, and each swipe
    // snaps to one stage with the next one peeking at the edge.
    <div
      ref={boardRef}
      className="min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden max-md:h-[70dvh] max-md:flex-none md:snap-none"
    >
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {moving ? (
        <MoveStageDialog
          title={moving.card.title}
          stages={cols.map((c) => ({ id: c.id, name: c.name }))}
          currentStageId={moving.fromColumnId}
          onClose={closeMove}
          onMove={(stageId) => {
            focusAfterMove.current = moving.card.id;
            // An invisible char alternates, so two moves to same-named stages still
            // change the text and the screen reader announces the second one.
            announceSeq.current += 1;
            setAnnouncement(
              t("movedTo", { stage: cols.find((c) => c.id === stageId)?.name ?? "" }) +
                (announceSeq.current % 2 ? "​" : ""),
            );
            setMovingId(null);
            moveCard(moving.card.id, stageId);
          }}
        />
      ) : null}
      <div className="flex h-full min-w-max">
        {cols.map((col, i) => {
          const total = col.cards.reduce((sum, c) => sum + c.value, 0);
          return (
            <div key={col.id} className="flex h-full w-72 shrink-0 snap-start flex-col">
              {/* Timeline rail + node (flush between columns = continuous line) */}
              <div className="flex items-center">
                <div className={cn("h-0.5 flex-1 bg-border", i === 0 && "opacity-0")} />
                <span className="flex size-7 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-foreground">
                  {i + 1}
                </span>
                <div className={cn("h-0.5 flex-1 bg-border", i === lastIndex && "opacity-0")} />
              </div>

              <div className="mb-3 mt-2 flex items-center justify-center gap-2 px-2 text-center">
                {renamingId === col.id ? (
                  <form
                    className="w-full"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveRename(col);
                    }}
                  >
                    <Input
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => saveRename(col)}
                      onKeyDown={(e) => e.key === "Escape" && setRenamingId(null)}
                      aria-label={t("renameStage")}
                      className="h-7 px-2 text-center text-sm font-semibold"
                    />
                  </form>
                ) : (
                  <>
                    <span
                      onDoubleClick={() => {
                        setRenameValue(col.name);
                        setRenamingId(col.id);
                      }}
                      title={t("renameStageHint")}
                      className="cursor-text select-none truncate text-sm font-semibold transition-colors hover:text-brand"
                    >
                      {col.name}
                    </span>
                    <span className="shrink-0 rounded-full bg-card px-2 py-0.5 text-xs text-muted-foreground">
                      {col.cards.length}
                    </span>
                  </>
                )}
              </div>

              {/* Tall droppable card area (inset so columns don't touch). */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverCol(col.id);
                }}
                onDragLeave={() => setOverCol((c) => (c === col.id ? null : c))}
                onDrop={() => onDrop(col.id)}
                className={cn(
                  "mx-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-xl border bg-muted/30 p-3 transition-colors",
                  overCol === col.id ? "border-brand bg-brand/5" : "border-border",
                )}
              >
                {col.cards.map((card) => (
                  <div
                    key={card.id}
                    draggable
                    onDragStart={() => setDragId(card.id)}
                    onDragEnd={() => setDragId(null)}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("button, a")) return;
                      router.push(`/app/crm/${card.id}`);
                    }}
                    title={t("openHint")}
                    className={cn(
                      "hover-lift cursor-pointer select-none rounded-lg border bg-card p-3 shadow-sm active:cursor-grabbing",
                      card.status === "ON_HOLD" ? "border-amber-400/70" : "border-border",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        {card.code ? (
                          <p className="text-[11px] font-medium tabular-nums text-muted-foreground">{card.code}</p>
                        ) : null}
                        {/* A real link, so the cards are reachable from the keyboard. */}
                        {/* draggable={false}: dragging from the title moves the card, not the link's URL. */}
                        <Link href={`/app/crm/${card.id}`} draggable={false} className="text-sm font-medium hover:underline">
                          {card.title}
                        </Link>
                        {card.status === "ON_HOLD" ? (
                          <span className="mt-1 inline-flex rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                            {t("onHold")}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center" onPointerDown={(e) => e.stopPropagation()}>
                        {card.contactPhone ? (
                          <StartChatButton
                            phone={card.contactPhone}
                            name={card.contactName ?? undefined}
                            contactId={card.contactId ?? undefined}
                            iconOnly
                          />
                        ) : null}
                        <button
                          type="button"
                          data-move={card.id}
                          onClick={() => setMovingId(card.id)}
                          aria-label={t("moveAria", { title: card.title })}
                          title={t("move")}
                          className="inline-flex items-center justify-center rounded-lg px-1.5 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:size-11"
                        >
                          <ArrowRightLeft className="size-4" />
                        </button>
                      </div>
                    </div>
                    {card.companyName ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">{card.companyName}</p>
                    ) : null}
                    <p className="mt-2 text-sm font-semibold text-brand">{brl.format(card.value)}</p>
                  </div>
                ))}
                {col.cards.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                    {t("emptyColumn")}
                  </p>
                ) : null}
              </div>

              <p className="mx-2 mt-3 px-1 text-xs text-muted-foreground">
                {t("columnTotal", { total: brl.format(total) })}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
