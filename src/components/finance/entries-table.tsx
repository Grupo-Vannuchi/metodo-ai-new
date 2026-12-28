"use client";

import { useState, useTransition } from "react";
import { Pencil, Trash2, Check, Undo2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { formatBRL } from "@/lib/money";
import { formatDay } from "@/lib/obras/dates";
import { deleteEntry, settleEntry } from "@/app/actions/finance";
import type { EntryRow } from "@/lib/queries/finance";

type TypeTab = "ALL" | "INCOME" | "EXPENSE";
type StatusTab = "ALL" | "PENDING" | "SETTLED";

/**
 * `canObras`: the contract tag links to the obra's Contrato tab (server-resolved, the obras screen). The due day is
 * stored as UTC midnight: formatDay reads it in UTC, so a browser in Brasília doesn't show the day before.
 */
export function EntriesTable({ rows, canObras }: { rows: EntryRow[]; canObras: boolean }) {
  const t = useTranslations("finance");
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [typeTab, setTypeTab] = useState<TypeTab>("ALL");
  const [statusTab, setStatusTab] = useState<StatusTab>("ALL");

  const filtered = rows.filter(
    (r) => (typeTab === "ALL" || r.type === typeTab) && (statusTab === "ALL" || r.status === statusTab),
  );

  // Totals for the current filter — a live read of what's on screen.
  const totalIncome = filtered.reduce((s, r) => (r.type === "INCOME" ? s + r.amount : s), 0);
  const totalExpense = filtered.reduce((s, r) => (r.type === "EXPENSE" ? s + r.amount : s), 0);
  const net = totalIncome - totalExpense;

  function onSettle(r: EntryRow) {
    start(async () => {
      await settleEntry(r.id, r.status !== "SETTLED");
      router.refresh();
    });
  }

  async function onDelete(r0: EntryRow) {
    if (!(await confirm({ description: t("deleteConfirm", { d: r0.description }), confirmLabel: t("delete"), variant: "danger" })))
      return;
    start(async () => {
      const r = await deleteEntry(r0.id);
      if (!r.ok) toast(t(`error.${r.error}`), { variant: "error" });
      router.refresh();
    });
  }

  const tab = (active: boolean) =>
    cn(
      "rounded-lg px-3 py-1.5 text-sm transition-colors max-md:min-h-11",
      active ? "bg-brand/10 font-medium text-brand" : "text-muted-foreground hover:bg-muted",
    );

  // The row's actions, named after the entry (a list of "Excluir" says nothing to a screen reader).
  const actions = (r: EntryRow) => (
    <div className="flex items-center justify-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => onSettle(r)}
        title={r.status === "SETTLED" ? t("reopen") : t("settle")}
        aria-label={r.status === "SETTLED" ? t("reopenAria", { d: r.description }) : t("settleAria", { d: r.description })}
        className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
      >
        {r.status === "SETTLED" ? <Undo2 className="size-4" /> : <Check className="size-4" />}
      </button>
      <Link
        href={`/app/finance/entries/${r.id}`}
        aria-label={t("editAria", { d: r.description })}
        className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
      >
        <Pencil className="size-4" />
      </Link>
      {/* A contract's receivable is deleted only by its contract (contratos §6): no delete here. */}
      {!r.contract ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => onDelete(r)}
          aria-label={t("deleteAria", { d: r.description })}
          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-50 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
        >
          <Trash2 className="size-4" />
        </button>
      ) : null}
    </div>
  );

  // The contract's tag (contratos §6), after the description in both views; a link to the tab with the obras screen.
  const contractTag = (r: EntryRow) =>
    r.contract ? (
      canObras ? (
        <Link
          href={`/app/obras/${r.contract.obraId}?tab=contrato`}
          aria-label={t("contractTagAria", { code: r.contract.obraCode })}
          className="mt-0.5 inline-flex rounded-full bg-brand/10 px-2 py-0.5 text-xs text-brand hover:underline"
        >
          {t("contractTag")}
        </Link>
      ) : (
        <span className="mt-0.5 inline-flex rounded-full bg-brand/10 px-2 py-0.5 text-xs text-brand">
          {t("contractTag")}
        </span>
      )
    ) : null;

  const statusChip = (r: EntryRow) => (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-xs",
        r.status === "SETTLED" ? "bg-green-500/10 text-green-600" : "bg-amber-500/10 text-amber-600",
      )}
    >
      {t(`status.${r.status}.${r.type}`)}
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" className={tab(typeTab === "ALL")} aria-pressed={typeTab === "ALL"} onClick={() => setTypeTab("ALL")}>{t("filter.all")}</button>
          <button type="button" className={tab(typeTab === "INCOME")} aria-pressed={typeTab === "INCOME"} onClick={() => setTypeTab("INCOME")}>{t("nav.income")}</button>
          <button type="button" className={tab(typeTab === "EXPENSE")} aria-pressed={typeTab === "EXPENSE"} onClick={() => setTypeTab("EXPENSE")}>{t("nav.expense")}</button>
          <span aria-hidden className="mx-1 h-5 w-px bg-border" />
          <button type="button" className={tab(statusTab === "ALL")} aria-pressed={statusTab === "ALL"} onClick={() => setStatusTab("ALL")}>{t("filter.allStatus")}</button>
          <button type="button" className={tab(statusTab === "PENDING")} aria-pressed={statusTab === "PENDING"} onClick={() => setStatusTab("PENDING")}>{t("filter.pending")}</button>
          <button type="button" className={tab(statusTab === "SETTLED")} aria-pressed={statusTab === "SETTLED"} onClick={() => setStatusTab("SETTLED")}>{t("filter.settled")}</button>
        </div>
        <Link href="/app/finance/entries/new" className={buttonVariants({ size: "sm" })}>
          <Plus className="size-4" />
          {t("newEntry")}
        </Link>
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
        {/* Live totals for the filtered set. */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{t("totals.income")}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-green-600">+ {formatBRL(totalIncome)}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{t("totals.expense")}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-red-600">− {formatBRL(totalExpense)}</p>
          </div>
          <div className="rounded-xl border border-brand/30 bg-brand/5 p-4">
            <p className="text-xs text-muted-foreground">{t("totals.net")}</p>
            <p className={cn("mt-0.5 text-lg font-bold tabular-nums", net >= 0 ? "text-green-600" : "text-red-600")}>
              {net >= 0 ? "+" : "−"} {formatBRL(Math.abs(net))}
            </p>
          </div>
        </div>

        {/* Phone: one card per entry (the table's amount and actions were off screen). */}
        <ul className="flex flex-col gap-2 md:hidden">
          {filtered.map((r) => {
            const income = r.type === "INCOME";
            const sub = [r.categoryName, r.contactName ?? r.companyName].filter(Boolean).join(" · ");
            return (
              <li key={r.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">{r.description}</p>
                    {contractTag(r)}
                    {sub ? <p className="text-xs text-muted-foreground">{sub}</p> : null}
                  </div>
                  <p className={cn("shrink-0 whitespace-nowrap font-semibold tabular-nums", income ? "text-green-600" : "text-red-600")}>
                    {income ? "+" : "−"} {formatBRL(r.amount)}
                  </p>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <span className="tabular-nums">{formatDay(r.dueDate)}</span>
                    {statusChip(r)}
                  </div>
                  {actions(r)}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="overflow-x-auto rounded-xl border border-border bg-card max-md:hidden">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">{t("col.dueDate")}</th>
                <th className="px-4 py-3 font-medium">{t("col.description")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("col.amount")}</th>
                <th className="px-4 py-3 font-medium">{t("col.status")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const income = r.type === "INCOME";
                const sub = [r.categoryName, r.contactName ?? r.companyName].filter(Boolean).join(" · ");
                return (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDay(r.dueDate)}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{r.description}</p>
                      {contractTag(r)}
                      {sub ? <p className="text-xs text-muted-foreground">{sub}</p> : null}
                    </td>
                    <td className={cn("whitespace-nowrap px-4 py-3 text-right font-semibold", income ? "text-green-600" : "text-red-600")}>
                      {income ? "+" : "−"} {formatBRL(r.amount)}
                    </td>
                    <td className="px-4 py-3">{statusChip(r)}</td>
                    <td className="px-4 py-3">{actions(r)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
