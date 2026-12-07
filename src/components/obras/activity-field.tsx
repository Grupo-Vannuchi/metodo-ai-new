"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Label } from "@/components/ui/field";
import { obraActivityOptions } from "@/app/actions/obra-activity-options";
import type { ActivityOption } from "@/lib/queries/obra-activities";

type ActivityState = ActivityOption[] | "loading" | "error";

/**
 * The activities of each obra a form showed (etapa 4 §1): the initial obra's come from the page (the stored activity
 * among them); another obra's are asked once, when it is picked (again only after an error). No setState inside an
 * effect: the obra's onChange calls `load`.
 */
export function useObraActivities(initialObraId: string, initial: ActivityOption[]) {
  const [byObra, setByObra] = useState<Record<string, ActivityState>>(() =>
    initialObraId ? { [initialObraId]: initial } : {},
  );
  function load(obraId: string) {
    if (!obraId) return;
    const known = byObra[obraId];
    if (known !== undefined && known !== "error") return;
    setByObra((m) => ({ ...m, [obraId]: "loading" }));
    obraActivityOptions(obraId).then(
      (res) => setByObra((m) => ({ ...m, [obraId]: res.ok ? res.options : "error" })),
      () => setByObra((m) => ({ ...m, [obraId]: "error" })),
    );
  }
  return { of: (obraId: string): ActivityState | undefined => (obraId ? byObra[obraId] : undefined), load };
}

/** The "Atividade" select, right after "Obra": only with an obra; "—" = none. The caller sends the value. */
export function ActivityField({
  id,
  label,
  obraId,
  value,
  state,
  disabled = false,
  className,
  onChange,
}: {
  id: string;
  label: string;
  obraId: string;
  value: string;
  state: ActivityState | undefined;
  disabled?: boolean;
  className: string;
  onChange: (activityId: string) => void;
}) {
  const t = useTranslations("obras.activityField");
  const options = Array.isArray(state) ? state : [];
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={className}
        value={value}
        disabled={disabled || !obraId || state === "loading"}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">—</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {obraId && state === "loading" ? <p className="mt-1 text-xs text-muted-foreground">{t("loading")}</p> : null}
      {obraId && state === "error" ? <p className="mt-1 text-xs text-red-600">{t("error")}</p> : null}
      {obraId && Array.isArray(state) && state.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("empty")}</p>
      ) : null}
    </div>
  );
}
