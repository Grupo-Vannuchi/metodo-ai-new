"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import {
  approveVersionAction,
  changeTableAction,
  deleteBudgetAction,
  deleteDraftAction,
  newVersionAction,
  type VersionActionResult,
} from "@/app/actions/budget-versions";
import { isBlocked, type ApprovalBlockers, type TableNotice } from "@/lib/budget/rules";

/**
 * The buttons of a budget's versions (plan 7c-3b-1): a new version, approve the draft (OWNER/ADMIN), delete the draft
 * and delete a budget never approved, each with its confirmation; the approval's blockers before the click (D4). The
 * server decides which buttons exist (props); every action checks again. And "Atualizar para outro mês" (plan
 * 7c-3b-2, D8): the notice after it lives here, in a component with no key, so it survives the new version a change
 * without a draft makes (D7; the auditor's A5).
 */
export function BudgetVersionActions({
  budgetId,
  code,
  draft,
  canNew,
  canApprove,
  canDeleteDraft,
  canDeleteBudget,
  blockers,
  tables,
  canChangeTable,
  nextNumber,
}: {
  budgetId: string;
  code: string;
  /** The open draft, when the screen shows it. */
  draft: { id: string; number: number; version: number } | null;
  canNew: boolean;
  canApprove: boolean;
  canDeleteDraft: boolean;
  canDeleteBudget: boolean;
  /** The draft's blockers, when the screen shows it. */
  blockers: ApprovalBlockers | null;
  /** The company's ready tables, but the one of the version shown (plan 7c-3b-2, D8). */
  tables: { id: string; label: string }[];
  /** The draft or, without one, the last approved version is shown (never an old ?versao=N). */
  canChangeTable: boolean;
  /** The number a new draft would take (the change without a draft). */
  nextNumber: number;
}) {
  const t = useTranslations("orcamentos.versions");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<ApprovalBlockers | null>(null);
  const [tableId, setTableId] = useState("");
  // The notice speaks of one draft (its number): a client navigation to ?versao=N keeps this component mounted, so it
  // shows only while that draft is the version shown (the local proof of 7c-3b-2).
  const [notice, setNotice] = useState<{ table: string; number: number; notice: TableNotice } | null>(null);
  // After a change the list loses the new current table: fall back to the first one still offered.
  const target = tables.find((x) => x.id === tableId) ?? tables[0] ?? null;
  const base = `/app/orcamentos/${budgetId}`;
  const shown = refused ?? blockers;
  const blocked = shown !== null && isBlocked(shown);

  function run(write: () => Promise<VersionActionResult>, next?: string) {
    setError(null);
    setRefused(null);
    start(async () => {
      const r = await write();
      if (r.ok) {
        // The action's revalidatePath already sends this page back updated (Next: "Updates the UI immediately"); a
        // push or a refresh to the same URL would render it again, 5,000 lines included. Push only to another URL.
        if (next && (next !== pathname || search.toString() !== "")) router.push(next);
        return;
      }
      if (r.error === "blocked" && "blockers" in r) setRefused(r.blockers);
      setError(t(`error.${r.error}`));
      if (["conflict", "blocked", "has_draft", "no_draft"].includes(r.error)) router.refresh();
    });
  }

  async function approve() {
    if (!draft) return;
    const ok = await confirm({ description: t("approveConfirm", { number: draft.number }), confirmLabel: t("approve", { number: draft.number }) });
    if (ok) run(() => approveVersionAction(budgetId, draft.id, draft.version));
  }
  async function removeDraft() {
    if (!draft) return;
    const ok = await confirm({ description: t("deleteDraftConfirm", { number: draft.number }), confirmLabel: t("deleteDraft"), variant: "danger" });
    if (ok) run(() => deleteDraftAction(budgetId, draft.id, draft.version), base);
  }
  async function changeMonth() {
    if (!target) return;
    const ok = await confirm({
      description: draft
        ? t("changeConfirm", { table: target.label })
        : t("changeConfirmNew", { table: target.label, number: nextNumber }),
      confirmLabel: t("change"),
    });
    if (!ok) return;
    setError(null);
    setRefused(null);
    setNotice(null);
    start(async () => {
      const r = await changeTableAction(budgetId, target.id, draft ? draft.version : null);
      // The action's revalidatePath sends this page back updated: no push, no refresh (the 760eb31 pattern).
      if (r.ok) {
        setNotice({ table: target.label, number: r.number, notice: r.notice });
        return;
      }
      setError(t(`error.${r.error}`));
      if (["conflict", "has_draft", "no_draft"].includes(r.error)) router.refresh();
    });
  }
  async function removeBudget() {
    const ok = await confirm({ description: t("deleteBudgetConfirm", { code }), confirmLabel: t("deleteBudget"), variant: "danger" });
    if (ok) run(() => deleteBudgetAction(budgetId), "/app/orcamentos");
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {canNew ? (
          <Button type="button" size="sm" disabled={pending} onClick={() => run(() => newVersionAction(budgetId), base)}>
            {t("new")}
          </Button>
        ) : null}
        {canApprove && draft ? (
          <Button type="button" size="sm" disabled={pending || blocked} onClick={approve}>
            {t("approve", { number: draft.number })}
          </Button>
        ) : null}
        {canDeleteDraft && draft ? (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={removeDraft}>
            {t("deleteDraft")}
          </Button>
        ) : null}
        {canDeleteBudget ? (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={removeBudget}>
            {t("deleteBudget")}
          </Button>
        ) : null}
      </div>
      {canChangeTable && target ? (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="budget-change-table">{t("changeTable")}</Label>
            <select
              id="budget-change-table"
              value={target.id}
              onChange={(e) => setTableId(e.target.value)}
              className="h-9 rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11"
            >
              {tables.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={changeMonth}>
            {t("change")}
          </Button>
        </div>
      ) : null}
      {notice && draft?.number === notice.number ? (
        <div role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium">{t("notice.title", { table: notice.table })}</p>
          <ul className="mt-1 list-disc pl-5">
            {notice.notice.kept.length > 0 ? <li>{t("notice.kept", { codes: notice.notice.kept.join(", ") })}</li> : null}
            {notice.notice.removed.length > 0 ? <li>{t("notice.removed", { codes: notice.notice.removed.join(", ") })}</li> : null}
            {notice.notice.notFound > 0 ? (
              <li>
                {t("notice.notFound", { n: notice.notice.notFound, codes: notice.notice.notFoundCodes.join(", ") })}
                {notice.notice.notFoundDistinct > notice.notice.notFoundCodes.length ? (
                  <> {t("notice.more", { m: notice.notice.notFoundDistinct - notice.notice.notFoundCodes.length })}</>
                ) : null}
              </li>
            ) : null}
            {notice.notice.kept.length + notice.notice.removed.length + notice.notice.notFound === 0 ? (
              <li>{t("notice.allFound")}</li>
            ) : null}
          </ul>
        </div>
      ) : null}
      {draft && shown && blocked ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40">
          <p className="font-medium">{t("blocked.title")}</p>
          <ul className="mt-1 list-disc pl-5">
            {shown.noService ? <li>{t("blocked.noService")}</li> : null}
            {shown.noCost > 0 ? <li>{t("blocked.noCost", { n: shown.noCost })}</li> : null}
            {shown.notFound > 0 ? <li>{t("blocked.notFound", { n: shown.notFound })}</li> : null}
            {shown.freeZero > 0 ? <li>{t("blocked.freeZero", { n: shown.freeZero })}</li> : null}
            {shown.empty ? (
              <li>
                {t("blocked.empty", { name: shown.empty.first })}
                {shown.empty.count > 1 ? <> {t("blocked.emptyMore", { n: shown.empty.count })}</> : null}
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
