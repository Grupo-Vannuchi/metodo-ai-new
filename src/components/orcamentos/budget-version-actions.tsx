"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import {
  approveVersionAction,
  deleteBudgetAction,
  deleteDraftAction,
  newVersionAction,
  type VersionActionResult,
} from "@/app/actions/budget-versions";
import { isBlocked, type ApprovalBlockers } from "@/lib/budget/rules";

/**
 * The buttons of a budget's versions (plan 7c-3b-1): a new version, approve the draft (OWNER/ADMIN), delete the draft
 * and delete a budget never approved, each with its confirmation; the approval's blockers before the click (D4). The
 * server decides which buttons exist (props); every action checks again.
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
}) {
  const t = useTranslations("orcamentos.versions");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<ApprovalBlockers | null>(null);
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
