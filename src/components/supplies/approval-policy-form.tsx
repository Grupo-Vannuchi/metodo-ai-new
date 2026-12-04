"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useNotify } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { savePurchaseApprovalPolicy } from "@/app/actions/purchase-approvals";
import type { ApprovalSettings, SupplyMember } from "@/lib/queries/purchase-approvals";

function PeopleList({
  legend,
  people,
  chosen,
  onToggle,
  disabled,
  fixed,
}: {
  legend: string;
  people: SupplyMember[];
  chosen: Set<string>;
  onToggle: (id: string) => void;
  disabled: boolean;
  /** Shown checked and locked (the owner, always on the board). */
  fixed?: { name: string; note: string } | null;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {fixed ? (
        <label className="flex items-center gap-2 text-sm text-muted-foreground max-md:min-h-11">
          <input type="checkbox" checked disabled className="size-4" />
          {fixed.name} · {fixed.note}
        </label>
      ) : null}
      {people.map((p) => (
        <label key={p.userId} className="flex items-center gap-2 text-sm max-md:min-h-11">
          <input
            type="checkbox"
            className="size-4"
            checked={chosen.has(p.userId)}
            disabled={disabled}
            onChange={() => onToggle(p.userId)}
          />
          {p.name}
        </label>
      ))}
    </fieldset>
  );
}

/** The company's approval policy (etapa 3 §3). Read-only for whoever is not OWNER/ADMIN; the action checks again. */
export function ApprovalPolicyForm({ members, policy, canEdit }: ApprovalSettings & { canEdit: boolean }) {
  const t = useTranslations("supplies.approvals");
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotify();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(policy ? String(policy.limit) : "");
  const [managers, setManagers] = useState(() => new Set(policy?.managerIds ?? []));
  const [directors, setDirectors] = useState(() => new Set(policy?.directorIds ?? []));

  // The owner already approves everything as the board: shown locked there, never offered as a manager.
  const owner = members.find((m) => m.role === "OWNER") ?? null;
  const others = members.filter((m) => m.role !== "OWNER");
  const toggle = (set: Set<string>, put: (s: Set<string>) => void) => (id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    put(next);
  };

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await savePurchaseApprovalPolicy({ limit, managerIds: [...managers], directorIds: [...directors] });
      if (res.ok) {
        notify("saved");
        router.refresh();
      } else {
        setError(t(res.error === "invalid" ? "invalid" : res.error === "conflict" ? "conflict" : "saveError"));
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-2xl flex-col gap-5">
      {!policy ? (
        <p data-policy="none" className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
          {t("noPolicy")}
        </p>
      ) : null}
      {!canEdit ? <p className="text-sm text-muted-foreground">{t("readOnly")}</p> : null}
      <div>
        <Label htmlFor="limit">{t("limit")}</Label>
        <Input
          id="limit"
          type="number"
          step="0.01"
          min="0.01"
          inputMode="decimal"
          className="max-w-48"
          value={limit}
          disabled={!canEdit}
          onChange={(e) => setLimit(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted-foreground">{t("limitHint")}</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <PeopleList
          legend={t("managers")}
          people={others}
          chosen={managers}
          onToggle={toggle(managers, setManagers)}
          disabled={!canEdit}
        />
        <PeopleList
          legend={t("directors")}
          people={others}
          chosen={directors}
          onToggle={toggle(directors, setDirectors)}
          disabled={!canEdit}
          fixed={owner ? { name: owner.name, note: t("ownerAlways") } : null}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t("onlyWithScreen")}</p>
      {policy?.updatedByName ? (
        <p className="text-xs text-muted-foreground">
          {t("updated", {
            when: new Date(policy.updatedAt).toLocaleString(locale, { timeZone: "America/Sao_Paulo" }),
            name: policy.updatedByName,
          })}
        </p>
      ) : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {canEdit ? (
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? t("saving") : t("save")}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
