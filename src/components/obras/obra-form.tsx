"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import { Search, Loader2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { SearchSelect } from "@/components/ui/search-select";
import { Link, useRouter } from "@/i18n/navigation";
import { onlyDigits, formatCep } from "@/lib/cnpj";
import { formatBRL } from "@/lib/money";
import { createObra, updateObra } from "@/app/actions/obras";
import { lookupCep } from "@/app/actions/address";
import { OBRA_STATUSES, type ObraFormValues } from "@/lib/validations/obra";
import type { ObraFormOptions } from "@/lib/queries/obras";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

/** Create (no `id`) or edit an obra. Only OWNER/ADMIN reach it (the pages check, the actions check again). With
 *  `fromBudget` (plan 7e, D7), the new obra takes its schedule from that approved budget version. */
export function ObraForm({
  id,
  defaults,
  options,
  fromBudget,
  contractLocked,
}: {
  id?: string;
  defaults: ObraFormValues;
  options: ObraFormOptions;
  fromBudget?: { versionId: string; level: number };
  /** The obra has a contract (contratos §4.2): the value is read-only and comes from it. */
  contractLocked?: boolean;
}) {
  const t = useTranslations("obras");
  const router = useRouter();
  const isEdit = Boolean(id);
  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<ObraFormValues>({ defaultValues: defaults });

  const [serverError, setServerError] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState(defaults.companyId);
  const [contactId, setContactId] = useState(defaults.contactId);
  const [contractValue, setContractValue] = useState(defaults.contractValue ?? 0);
  const [cepState, setCepState] = useState<"idle" | "loading" | "done" | "notFound" | "error">("idle");

  async function runCepLookup() {
    const digits = onlyDigits(getValues("zip"));
    if (digits.length !== 8) return;
    setCepState("loading");
    const result = await lookupCep(digits);
    if (!result.ok) {
      setCepState(result.error === "notFound" ? "notFound" : "error");
      return;
    }
    setValue("zip", formatCep(digits));
    // Fill blanks only — never clobber what the user already typed.
    const fill = (field: "street" | "neighborhood" | "city" | "uf", value: string) => {
      if (value && !getValues(field).trim()) setValue(field, value, { shouldDirty: true });
    };
    fill("street", result.data.street);
    fill("neighborhood", result.data.neighborhood);
    fill("city", result.data.city);
    fill("uf", result.data.uf);
    setCepState("done");
  }

  async function onSubmit(values: ObraFormValues) {
    setServerError(null);
    const payload = {
      ...values,
      companyId,
      contactId,
      contractValue: contractValue > 0 ? contractValue : null,
      // The origin goes only on create (updateObra never changes it).
      opportunityId: isEdit ? "" : defaults.opportunityId,
    };
    const result = isEdit
      ? await updateObra(id!, payload)
      : fromBudget
        ? await createObra(payload, fromBudget)
        : await createObra(payload);
    if (result.ok) {
      router.push(fromBudget ? `/app/obras/${result.id}?tab=planejamento` : `/app/obras/${result.id}`);
      router.refresh();
    } else {
      setServerError(t(`error.${result.error}`));
    }
  }

  const memberSelect = (field: "technicalLeadId" | "foremanId") => (
    <select id={field} className={selectClass} {...register(field)}>
      <option value="">{t("form.none")}</option>
      {options.members.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-6" noValidate>
      <fieldset className="rounded-xl border border-border bg-card p-5">
        <legend className="text-sm font-medium">{t("form.sectionMain")}</legend>
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="name">{t("form.name")}</Label>
            <Input
              id="name"
              placeholder={t("form.namePlaceholder")}
              aria-invalid={Boolean(errors.name)}
              {...register("name", { validate: (v) => v.trim().length > 0 || t("form.nameRequired") })}
            />
            {errors.name ? <p className="mt-1 text-xs text-red-500">{errors.name.message}</p> : null}
          </div>
          {isEdit ? (
            <div>
              <Label htmlFor="status">{t("form.status")}</Label>
              <select id="status" className={selectClass} {...register("status")}>
                {OBRA_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">{t("form.archiveHint")}</p>
            </div>
          ) : null}
          <div>
            <Label htmlFor="companyId">{t("form.company")}</Label>
            <SearchSelect id="companyId" options={options.companies} value={companyId} onChange={setCompanyId} />
          </div>
          <div>
            <Label htmlFor="contactId">{t("form.contact")}</Label>
            <SearchSelect id="contactId" options={options.contacts} value={contactId} onChange={setContactId} />
          </div>
          <div>
            <Label htmlFor="technicalLeadId">{t("form.technicalLead")}</Label>
            {memberSelect("technicalLeadId")}
            <p className="mt-1 text-xs text-muted-foreground">{t("form.technicalLeadHint")}</p>
          </div>
          <div>
            <Label htmlFor="foremanId">{t("form.foreman")}</Label>
            {memberSelect("foremanId")}
            <p className="mt-1 text-xs text-muted-foreground">{t("form.foremanHint")}</p>
          </div>
          <div>
            <Label htmlFor="artNumber">{t("form.artNumber")}</Label>
            <Input id="artNumber" {...register("artNumber")} />
            <p className="mt-1 text-xs text-muted-foreground">{t("form.artNumberHint")}</p>
          </div>
          <div>
            <Label htmlFor="contractValue">{t("form.contractValue")}</Label>
            {contractLocked ? (
              <>
                {/* Read-only, not disabled: the payload still carries the value (updateObra compares it). */}
                <Input id="contractValue" readOnly value={formatBRL(contractValue)} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("form.contractLocked")}{" "}
                  <Link href={`/app/obras/${id}?tab=contrato`} className="text-brand hover:underline">
                    {t("form.contractLockedLink")}
                  </Link>
                </p>
              </>
            ) : (
              <>
                <MoneyInput id="contractValue" defaultValue={contractValue} onValueChange={setContractValue} />
                <p className="mt-1 text-xs text-muted-foreground">{t("form.contractValueHint")}</p>
              </>
            )}
          </div>
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-border bg-card p-5">
        <legend className="text-sm font-medium">{t("form.sectionAddress")}</legend>
        <div className="mt-2 grid gap-4 sm:grid-cols-6">
          <div className="sm:col-span-2">
            <Label htmlFor="zip">{t("form.zip")}</Label>
            <div className="relative">
              <Input
                id="zip"
                inputMode="numeric"
                placeholder="00000-000"
                className="pr-10"
                {...register("zip", {
                  onChange: () => setCepState((s) => (s === "idle" ? s : "idle")),
                  onBlur: () => {
                    if (cepState === "idle") void runCepLookup();
                  },
                })}
              />
              <button
                type="button"
                onClick={() => void runCepLookup()}
                disabled={cepState === "loading"}
                title={t("form.cepLookup")}
                aria-label={t("form.cepLookup")}
                className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 max-md:right-0 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
              >
                {cepState === "loading" ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              </button>
            </div>
            {cepState === "done" ? (
              <p className="mt-1 text-xs text-green-600 dark:text-green-400">{t("form.cepFilled")}</p>
            ) : cepState === "notFound" ? (
              <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t("form.cepNotFound")}</p>
            ) : cepState === "error" ? (
              <p className="mt-1 text-xs text-red-500">{t("form.cepError")}</p>
            ) : null}
          </div>
          <div className="sm:col-span-4">
            <Label htmlFor="street">{t("form.street")}</Label>
            <Input id="street" {...register("street")} />
          </div>
          <div className="sm:col-span-1">
            <Label htmlFor="number">{t("form.number")}</Label>
            <Input id="number" {...register("number")} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="complement">{t("form.complement")}</Label>
            <Input id="complement" {...register("complement")} />
          </div>
          <div className="sm:col-span-3">
            <Label htmlFor="neighborhood">{t("form.neighborhood")}</Label>
            <Input id="neighborhood" {...register("neighborhood")} />
          </div>
          <div className="sm:col-span-4">
            <Label htmlFor="city">{t("form.city")}</Label>
            <Input id="city" {...register("city")} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="uf">{t("form.uf")}</Label>
            <Input id="uf" maxLength={2} className="uppercase" {...register("uf")} />
          </div>
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-border bg-card p-5">
        <legend className="text-sm font-medium">{t("form.sectionSchedule")}</legend>
        <div className="mt-2 grid gap-4 sm:grid-cols-4">
          <div>
            <Label htmlFor="startDate">{t("form.startDate")}</Label>
            <Input id="startDate" type="date" {...register("startDate")} />
          </div>
          <div>
            <Label htmlFor="endDate">{t("form.endDate")}</Label>
            <Input id="endDate" type="date" {...register("endDate")} />
          </div>
          <div>
            <Label htmlFor="workStart">{t("form.workStart")}</Label>
            <Input id="workStart" type="time" {...register("workStart")} />
          </div>
          <div>
            <Label htmlFor="workEnd">{t("form.workEnd")}</Label>
            <Input id="workEnd" type="time" {...register("workEnd")} />
          </div>
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-border bg-card p-5">
        <legend className="text-sm font-medium">{t("form.sectionNotes")}</legend>
        <Textarea id="notes" rows={4} className="mt-2" aria-label={t("form.notes")} {...register("notes")} />
      </fieldset>

      {serverError ? (
        <p role="alert" className="text-sm text-red-500">
          {serverError}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Link href={isEdit ? `/app/obras/${id}` : "/app/obras"} className={buttonVariants({ variant: "ghost" })}>
          {t("form.cancel")}
        </Link>
        <Button type="submit" disabled={isSubmitting}>
          {isEdit ? t("form.save") : t("form.create")}
        </Button>
      </div>
    </form>
  );
}
