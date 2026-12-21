"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { generateProposalAction } from "@/app/actions/budget-proposal";
import type { CrmLinkKind } from "@/lib/budget/proposal";
import type { ProposalLevel } from "@/lib/budget/proposal-lines";

/** The levels in the order the select shows them. Here and not imported: proposal-lines.ts brings the budget engine
 *  (and @prisma/client) into the client bundle. The type keeps them the server's. */
const LEVELS: readonly ProposalLevel[] = ["STAGE", "SUBSTAGE", "SERVICE"];

/**
 * "Gerar proposta" on an approved version (spec §4, plan 7d): the level (Serviços by default, D8), a confirmation, and
 * the proposal's page. With the proposal there, "Abrir proposta" instead. A proposal generated without one of the
 * budget's CRM links (removed from the CRM) stays on this page with the notice and a link: the notice lives here, out of
 * the `proposal` branch, so it survives the page coming back with "Abrir proposta".
 */
export function BudgetProposalButton({
  versionId,
  number,
  proposal,
}: {
  versionId: string;
  number: number;
  /** The version's proposal, when it has one. */
  proposal: { id: string; code: string | null } | null;
}) {
  const t = useTranslations("orcamentos.proposal");
  const locale = useLocale();
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [level, setLevel] = useState<ProposalLevel>("SERVICE");
  const [error, setError] = useState<string | null>(null);
  const [dropped, setDropped] = useState<{ id: string; code: string | null; links: CrmLinkKind[] } | null>(null);

  async function generate() {
    // The level's label in lower case inside the sentence ("por serviços"; the auditor's note on Task 4).
    const levelText = t(`levels.${level}`).toLocaleLowerCase(locale);
    const ok = await confirm({ description: t("confirm", { number, level: levelText }), confirmLabel: t("generate") });
    if (!ok) return;
    setError(null);
    setDropped(null);
    start(async () => {
      const r = await generateProposalAction(versionId, level);
      if (!r.ok) {
        setError(t(`error.${r.error}`));
        return;
      }
      // The action's revalidatePath already swaps the button for "Abrir proposta": no push while the notice shows.
      if (r.dropped.length > 0) {
        setDropped({ id: r.proposalId, code: r.code, links: r.dropped });
        return;
      }
      router.push(`/app/proposals/${r.proposalId}`);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {proposal ? (
        <Link href={`/app/proposals/${proposal.id}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-fit")}>
          {t("open", { code: proposal.code ?? "" })}
        </Link>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor={`proposal-level-${versionId}`}>{t("level")}</Label>
            <select
              id={`proposal-level-${versionId}`}
              value={level}
              onChange={(e) => setLevel(e.target.value as ProposalLevel)}
              className="h-9 rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11"
            >
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {t(`levels.${l}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" size="sm" disabled={pending} onClick={generate}>
            {t("generate")}
          </Button>
        </div>
      )}
      {dropped ? (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40">
          <p>{t("dropped", { code: dropped.code ?? "", links: dropped.links.map((k) => t(`droppedLink.${k}`)).join(", ") })}</p>
          <Link href={`/app/proposals/${dropped.id}`} className="text-brand hover:underline">
            {t("goTo")}
          </Link>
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
