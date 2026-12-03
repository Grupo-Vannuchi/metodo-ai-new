"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { Link, useRouter } from "@/i18n/navigation";
import { createOccurrence, updateOccurrence } from "@/app/actions/occurrences";
import { OCCURRENCE_KINDS, type OccurrenceFormValues } from "@/lib/validations/occurrence";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

/**
 * Register or edit an occurrence (spec §6). A new one opens its page, where the photos go (they need its id). An edit
 * tells `onSaved` when a save starts (false) and when it went through (true): the "saved" notice lives outside this
 * form, because the refresh after a save brings new values and remounts it (see OccurrenceEdit).
 */
export function OccurrenceForm({
  obraId,
  id,
  defaults,
  today,
  onSaved,
}: {
  obraId: string;
  id?: string;
  defaults: OccurrenceFormValues;
  today: string;
  onSaved?: (saved: boolean) => void;
}) {
  const t = useTranslations("obras.occurrences");
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const [impactValue, setImpactValue] = useState(defaults.impactValue ?? 0);
  const {
    register,
    handleSubmit,
    control,
    formState: { isSubmitting, errors },
  } = useForm<OccurrenceFormValues>({ defaultValues: defaults });
  const impactsSchedule = useWatch({ control, name: "impactsSchedule" });
  const impactsCost = useWatch({ control, name: "impactsCost" });

  async function onSubmit(values: OccurrenceFormValues) {
    setServerError(null);
    onSaved?.(false);
    const payload = {
      ...values,
      impactDays: values.impactsSchedule ? Number(values.impactDays) || null : null,
      impactValue: values.impactsCost ? (impactValue > 0 ? impactValue : null) : null,
    };
    const result = id ? await updateOccurrence(id, payload) : await createOccurrence(obraId, payload);
    if (!result.ok) {
      setServerError(t(`error.${result.error}`));
      return;
    }
    if (id) {
      onSaved?.(true);
      router.refresh();
    } else {
      router.push(`/app/obras/${obraId}/occurrences/${result.id}`);
    }
  }

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="occ-date">{t("date")}</Label>
          <Input id="occ-date" type="date" max={today} {...register("date", { required: true })} />
        </div>
        <div>
          <Label htmlFor="occ-kind">{t("kindLabel")}</Label>
          <select id="occ-kind" className={selectClass} {...register("kind")}>
            {OCCURRENCE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kind.${k}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="occ-description">{t("description")}</Label>
          <Textarea
            id="occ-description"
            rows={4}
            aria-invalid={Boolean(errors.description)}
            {...register("description", { validate: (v) => v.trim().length > 0 || t("descriptionRequired") })}
          />
          <p className="mt-1 text-xs text-muted-foreground">{t("hint")}</p>
          {errors.description ? <p className="mt-1 text-xs text-red-500">{errors.description.message}</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register("impactsSchedule")} />
            {t("impactsSchedule")}
          </label>
          {impactsSchedule ? (
            <div>
              <Label htmlFor="occ-days">{t("impactDays")}</Label>
              <Input
                id="occ-days"
                type="number"
                min={1}
                max={3650}
                {...register("impactDays", { valueAsNumber: true })}
              />
            </div>
          ) : null}
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register("impactsCost")} />
            {t("impactsCost")}
          </label>
          {impactsCost ? (
            <div>
              <Label htmlFor="occ-value">{t("impactValue")}</Label>
              <MoneyInput id="occ-value" defaultValue={impactValue} onValueChange={setImpactValue} />
            </div>
          ) : null}
        </div>
      </div>
      {serverError ? (
        <p role="alert" className="text-sm text-red-500">
          {serverError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {id ? t("save") : t("create")}
        </Button>
        <Link href={`/app/obras/${obraId}?tab=ocorrencias`} className={buttonVariants({ variant: "ghost" })}>
          {t("back")}
        </Link>
      </div>
    </form>
  );
}

/**
 * The edit form of an occurrence's page. It remounts only when the saved content changes (a save, here or by someone
 * else): resolving or adding a photo also touches updatedAt, and must not throw away what is being typed. The
 * "saved" notice stays here, outside what remounts, so it survives the refresh that follows the save.
 */
export function OccurrenceEdit({
  obraId,
  id,
  defaults,
  today,
}: {
  obraId: string;
  id: string;
  defaults: OccurrenceFormValues;
  today: string;
}) {
  const t = useTranslations("obras.occurrences");
  const [saved, setSaved] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <OccurrenceForm
        key={JSON.stringify(defaults)}
        obraId={obraId}
        id={id}
        defaults={defaults}
        today={today}
        onSaved={setSaved}
      />
      {saved ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("saved")}
        </p>
      ) : null}
    </div>
  );
}
