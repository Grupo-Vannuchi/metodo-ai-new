"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { FolderInput, FolderMinus, FolderPlus, Kanban, Tag, Trash2, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Action bar shown by the folder explorer while items are selected. Presentational:
 * the parent grid supplies the async handlers (which run the bulk server action,
 * refresh, and clear the selection). Delete goes through the grid's undo flow (a
 * grace period + "Undo" toast), so there's no confirm here. `onTag` is optional —
 * companies don't have tags — and so is `onAddToGroup`, which only contacts have
 * (and only where the Atendimento module is installed): it opens the dialog that
 * adds the selection to a WhatsApp group. `onSendToFunnel`, contacts only and only
 * for who sees the funnel, opens the one that makes them opportunities.
 */
export function BulkBar({
  count,
  folders,
  onMove,
  onAdd,
  onRemoveFromFolder,
  openFolderId = null,
  onTag,
  onAddToGroup,
  onSendToFunnel,
  onDelete,
  onClear,
}: {
  count: number;
  folders: { id: string; name: string }[];
  onMove: (folderId: string | null) => Promise<unknown>;
  /** Contacts only: add to a folder, keeping the current ones. */
  onAdd?: (folderId: string) => Promise<unknown>;
  /** Contacts only, and only inside a real folder: take out of the open one. */
  onRemoveFromFolder?: () => Promise<unknown>;
  /** The open folder, left out of the "add to" list. */
  openFolderId?: string | null;
  onTag?: (tag: string) => Promise<unknown>;
  onAddToGroup?: () => void;
  onSendToFunnel?: () => void;
  onDelete: () => Promise<unknown>;
  onClear: () => void;
}) {
  const t = useTranslations("crm.bulk");
  const [pending, start] = useTransition();
  const [tag, setTag] = useState("");
  const [taggingOpen, setTaggingOpen] = useState(false);
  // Where "Adicionar à pasta…" can put the selection: every folder but the open one.
  const addTargets = folders.filter((f) => f.id !== openFolderId);

  function move(folderId: string | null) {
    start(async () => {
      await onMove(folderId);
    });
  }

  function add(folderId: string) {
    if (!onAdd) return;
    start(async () => {
      await onAdd(folderId);
    });
  }

  function removeFromFolder() {
    if (!onRemoveFromFolder) return;
    start(async () => {
      await onRemoveFromFolder();
    });
  }

  function addTag() {
    const value = tag.trim();
    if (!value || !onTag) return;
    setTag("");
    setTaggingOpen(false);
    start(async () => {
      await onTag(value);
    });
  }

  function del() {
    start(async () => {
      await onDelete();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand/40 bg-brand/5 px-3 py-2">
      <span className="text-sm font-medium">{t("selected", { count })}</span>

      <div className="mx-1 h-5 w-px bg-border" />

      {/* Move to folder. The empty value moves to "unfiled" (null). */}
      <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <FolderInput className="size-4" />
        <select
          value=""
          disabled={pending}
          onChange={(e) => move(e.target.value || null)}
          className="h-8 max-w-40 rounded-md border border-border bg-card px-2 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11"
        >
          <option value="" disabled>
            {t("moveTo")}
          </option>
          <option value="">{t("unfiled")}</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>

      {/* Hidden when no folder is left to add to (only the open one, or none). */}
      {onAdd && addTargets.length > 0 ? (
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <FolderPlus className="size-4" />
          <select
            value=""
            disabled={pending}
            onChange={(e) => {
              const id = e.target.value;
              if (id) add(id);
            }}
            className="h-8 max-w-40 rounded-md border border-border bg-card px-2 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11"
          >
            <option value="" disabled>
              {t("addTo")}
            </option>
            {addTargets.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {onRemoveFromFolder ? (
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={removeFromFolder}>
          <FolderMinus className="size-4" />
          {t("removeFromFolder")}
        </Button>
      ) : null}

      {onTag ? (
        taggingOpen ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              addTag();
            }}
          >
            <input
              autoFocus
              value={tag}
              disabled={pending}
              onChange={(e) => setTag(e.target.value)}
              onBlur={() => (tag.trim() ? addTag() : setTaggingOpen(false))}
              placeholder={t("tagPlaceholder")}
              className="h-8 w-32 rounded-md border border-border bg-card px-2 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11"
            />
            <Button type="submit" size="sm" variant="outline" disabled={pending}>
              {t("addTag")}
            </Button>
          </form>
        ) : (
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setTaggingOpen(true)}>
            <Tag className="size-4" />
            {t("tag")}
          </Button>
        )
      ) : null}

      {onAddToGroup ? (
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onAddToGroup}>
          <Users className="size-4" />
          {t("addToGroup")}
        </Button>
      ) : null}

      {onSendToFunnel ? (
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onSendToFunnel}>
          <Kanban className="size-4" />
          {t("sendToFunnel")}
        </Button>
      ) : null}

      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={del} className="text-red-600 hover:text-red-700">
        <Trash2 className="size-4" />
        {t("delete")}
      </Button>

      <button
        type="button"
        onClick={onClear}
        disabled={pending}
        aria-label={t("clear")}
        title={t("clear")}
        className="ml-auto rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
