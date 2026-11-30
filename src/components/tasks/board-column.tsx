"use client";

import { useCallback, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, ArrowRight, CircleCheck, MoreHorizontal, Pencil, Star, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { COLUMN_NAME_MAX, type BoardColumn } from "@/lib/tasks/board-core";
import type { TaskRow } from "@/lib/queries/tasks";
import { BoardCard } from "@/components/tasks/board-card";
import { useDismiss } from "@/components/ui/use-dismiss";

type Props = {
  column: BoardColumn;
  cards: TaskRow[];
  columns: BoardColumn[];
  isFirst: boolean;
  isLast: boolean;
  dragId: string | null;
  /** A dragged card is over this column (where it would go if dropped now). */
  dropTarget: boolean;
  onDragStartCard: (id: string) => void;
  onDragEndCard: () => void;
  onDragOverBody: (e: React.DragEvent<HTMLDivElement>) => void;
  onDropBody: () => void;
  onRename: (name: string) => void;
  onShift: (direction: "left" | "right") => void;
  onMakeEntrance: () => void;
  onDelete: () => void;
  onToggleDone: (id: string, done: boolean) => void;
  onDeleteCard: (task: TaskRow) => void;
  onMoveCardTo: (taskId: string, columnId: string) => void;
};

/** One kanban column: title (click to rename), entrance star, card count, the
 * "⋯" menu, and the drop zone with its cards (already in display order). */
export function BoardColumnView(props: Props) {
  const { column, cards, columns, isFirst, isLast, dragId, dropTarget } = props;
  const t = useTranslations("tasks");
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const cancelled = useRef(false);

  // Close the menu on a tap or click outside, or Escape (the focus goes back to "⋯").
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useDismiss(menuOpen, closeMenu, menuRef, menuButtonRef);

  function startEditing() {
    setMenuOpen(false);
    setEditing(true);
  }

  function finishEditing(value: string) {
    setEditing(false);
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    props.onRename(value);
  }

  const item =
    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent max-md:py-3";

  return (
    <div className="flex h-full w-72 shrink-0 snap-start flex-col">
      <div className="mb-3 flex items-center gap-2 px-1">
        {editing ? (
          <input
            autoFocus
            defaultValue={column.name}
            maxLength={COLUMN_NAME_MAX}
            aria-label={t("board.columnName")}
            onBlur={(e) => finishEditing(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                cancelled.current = true;
                e.currentTarget.blur();
              }
            }}
            className="min-w-0 flex-1 rounded-md border border-brand bg-card px-2 py-0.5 text-sm font-semibold outline-none max-md:min-h-11"
          />
        ) : (
          <button
            type="button"
            onClick={startEditing}
            title={t("board.rename")}
            className="min-w-0 truncate text-left text-sm font-semibold transition-colors hover:text-brand max-md:min-h-11 max-md:min-w-11"
          >
            {column.name}
          </button>
        )}
        {column.isEntrance ? (
          <span title={t("board.entrance")} className="shrink-0">
            <Star className="size-3.5 fill-amber-400 text-amber-400" aria-label={t("board.entrance")} />
          </span>
        ) : null}
        {column.isDone ? (
          <span title={t("board.doneColumn")} className="shrink-0">
            <CircleCheck className="size-3.5 text-emerald-600" aria-label={t("board.doneColumn")} />
          </span>
        ) : null}
        <span className="ml-auto rounded-full bg-card px-2 py-0.5 text-xs text-muted-foreground">{cards.length}</span>
        <div ref={menuRef} className="relative">
          {/* A disclosure of plain buttons (not role="menu", which promises arrow keys). */}
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={t("board.columnMenu")}
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
          >
            <MoreHorizontal className="size-4" />
          </button>
          {menuOpen ? (
            <div id={menuId} className="absolute right-0 top-full z-20 mt-1 w-60 rounded-lg border border-border bg-card p-1 shadow-lg">
              <button type="button" className={item} onClick={startEditing}>
                <Pencil className="size-4" />
                {t("board.rename")}
              </button>
              <button
                type="button"
                className={item}
                disabled={column.isEntrance || column.isDone}
                title={column.isDone ? t("board.doneColumnLocked") : undefined}
                onClick={() => {
                  setMenuOpen(false);
                  props.onMakeEntrance();
                }}
              >
                <Star className="size-4" />
                {t("board.setEntrance")}
              </button>
              <button
                type="button"
                className={item}
                disabled={isFirst}
                onClick={() => {
                  setMenuOpen(false);
                  props.onShift("left");
                }}
              >
                <ArrowLeft className="size-4" />
                {t("board.moveLeft")}
              </button>
              <button
                type="button"
                className={item}
                disabled={isLast}
                onClick={() => {
                  setMenuOpen(false);
                  props.onShift("right");
                }}
              >
                <ArrowRight className="size-4" />
                {t("board.moveRight")}
              </button>
              <button
                type="button"
                className={cn(item, "text-red-600")}
                disabled={column.isEntrance || column.isDone}
                title={
                  column.isEntrance
                    ? t("board.entranceCantDelete")
                    : column.isDone
                      ? t("board.doneColumnLocked")
                      : undefined
                }
                onClick={() => {
                  setMenuOpen(false);
                  props.onDelete();
                }}
              >
                <Trash2 className="size-4" />
                {t("board.deleteColumn")}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div
        data-column-body
        onDragOver={props.onDragOverBody}
        onDrop={(e) => {
          e.preventDefault();
          props.onDropBody();
        }}
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-xl border bg-muted/30 p-2 transition-colors",
          dropTarget ? "border-brand bg-brand/5" : "border-border",
        )}
      >
        {cards.map((task) => (
          <BoardCard
            key={task.id}
            task={task}
            columnId={column.id}
            columns={columns}
            dragging={dragId === task.id}
            onDragStart={props.onDragStartCard}
            onDragEnd={props.onDragEndCard}
            onToggleDone={props.onToggleDone}
            onDelete={props.onDeleteCard}
            onMoveTo={props.onMoveCardTo}
          />
        ))}
        {cards.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
            {t("board.empty")}
          </p>
        ) : null}
      </div>
    </div>
  );
}
