"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea, FieldError } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { SearchSelect } from "@/components/ui/search-select";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { initialValueState, valueFromProduct, valueFromTyping, type ValueState } from "@/lib/crm/value-from-product";
import { useConfirm } from "@/components/ui/confirm";
import { updateOpportunity, deleteOpportunity } from "@/app/actions/opportunities";
import { useRegisterAssistantForm } from "@/components/app/assistant/form-store";
import type { FormBridge } from "@/lib/assistant/form-bridge";
import { PipelineStageFields, type PipelineOption } from "@/components/crm/pipeline-stage-fields";
import { needsOutcomeReason, type OpportunityStatusValue } from "@/lib/crm/opportunity-status";

type Option = { id: string; name: string };
type ProductOption = { id: string; name: string; kind: "PRODUCT" | "SERVICE"; price: number | null };

type Values = {
  title: string;
  value: string;
  stageId: string;
  status: OpportunityStatusValue;
  companyId: string;
  contactId: string;
  productServiceId: string;
  ownerId: string;
  expectedCloseDate: string;
  notes: string;
  outcomeReason: string;
};

const selectCls = cn(
  "w-full rounded-lg border border-border bg-card px-4 py-2.5 text-sm",
  "focus-visible:border-brand focus-visible:outline-none",
);

export function OpportunityForm({
  id,
  defaultValues,
  pipelines,
  companies,
  contacts,
  members,
  productServices,
  isMemberRole,
}: {
  id: string;
  defaultValues: Values;
  pipelines: PipelineOption[];
  companies: Option[];
  contacts: Option[];
  members: Option[];
  productServices: ProductOption[];
  isMemberRole?: boolean;
}) {
  const t = useTranslations("crm.opportunity");
  const tv = useTranslations("validation");
  const router = useRouter();
  const confirm = useConfirm();
  const [serverError, setServerError] = useState<string | null>(null);
  const [deleting, startDelete] = useTransition();

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ defaultValues });

  // Who owns the Valor (value-from-product.ts): a saved value above 0 is the person's; a 0 is filled by the product.
  // The key restarts the uncontrolled MoneyInput with the new value (the restart never calls onValueChange).
  const savedValue = Number(defaultValues.value) || 0;
  const valueOwner = useRef<ValueState>(initialValueState(savedValue));
  const [valueShown, setValueShown] = useState({ key: 0, value: savedValue });
  function applyProductPrice(price: number | null) {
    const prev = valueOwner.current;
    const next = valueFromProduct(prev, price);
    valueOwner.current = next;
    if (next.value !== prev.value) {
      setValue("value", next.value > 0 ? String(next.value) : "0");
      setValueShown((s) => ({ key: s.key + 1, value: next.value }));
    }
  }

  const status = watch("status");
  const stageId = watch("stageId");
  const companyId = watch("companyId");
  const contactId = watch("contactId");
  const ownerId = watch("ownerId");
  const productServiceId = watch("productServiceId");
  const needsReason = needsOutcomeReason(status);

  // Let the AI copilot pre-fill this form for review (it never saves). Money is
  // left out — the MoneyInput display is uncontrolled and wouldn't reflect it.
  const bridge = useMemo<FormBridge>(
    () => ({
      key: `opportunity:${id}`,
      title: "Oportunidade",
      fields: [
        { name: "title", label: "Título", type: "text" },
        { name: "notes", label: "Notas / contexto", type: "textarea" },
        { name: "expectedCloseDate", label: "Previsão de fechamento", type: "date" },
        {
          name: "stageId",
          label: "Etapa do funil",
          type: "select",
          options: pipelines.flatMap((p) =>
            p.stages.map((s) => ({ value: s.id, label: `${p.name} › ${s.name}` })),
          ),
        },
        {
          name: "status",
          label: "Status",
          type: "select",
          options: [
            { value: "OPEN", label: "Aberta" },
            { value: "ON_HOLD", label: "Em espera" },
            { value: "WON", label: "Ganha" },
            { value: "LOST", label: "Perdida" },
            { value: "CANCELED", label: "Cancelada" },
            { value: "DECLINED", label: "Declinada" },
          ],
        },
      ],
      apply: (values) => {
        const set = setValue as unknown as (
          name: keyof Values,
          value: string,
          opts: { shouldDirty: boolean; shouldTouch: boolean },
        ) => void;
        for (const [k, v] of Object.entries(values)) {
          set(k as keyof Values, v, { shouldDirty: true, shouldTouch: true });
        }
      },
    }),
    [id, pipelines, setValue],
  );
  useRegisterAssistantForm(bridge);

  async function onSubmit(values: Values) {
    setServerError(null);
    const result = await updateOpportunity(id, {
      title: values.title.trim(),
      value: Number(values.value || 0),
      stageId: values.stageId,
      status: values.status,
      companyId: values.companyId,
      contactId: values.contactId,
      productServiceId: values.productServiceId,
      ownerId: values.ownerId,
      expectedCloseDate: values.expectedCloseDate,
      notes: values.notes,
      outcomeReason: values.outcomeReason,
    });
    if (result.ok) {
      router.push(`/app/crm/${id}`); // back to the read-only view
      router.refresh();
    } else {
      setServerError(t(`error.${result.error}`));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-6" noValidate>
      <fieldset className="rounded-xl border border-border bg-card p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="title">{t("title")}</Label>
            <Input id="title" aria-invalid={Boolean(errors.title)} {...register("title", { required: tv("required") })} />
            <FieldError>{errors.title?.message}</FieldError>
          </div>
          <PipelineStageFields
            pipelines={pipelines}
            stageId={stageId}
            onStageChange={(next) => setValue("stageId", next, { shouldDirty: true })}
            pipelineLabel={t("pipeline")}
            stageLabel={t("stage")}
            selectClassName={selectCls}
          />
          <div>
            <Label htmlFor="value">{t("value")}</Label>
            <MoneyInput
              key={valueShown.key}
              id="value"
              defaultValue={valueShown.value}
              onValueChange={(n) => {
                setValue("value", String(n));
                valueOwner.current = valueFromTyping(n);
              }}
            />
            <input type="hidden" {...register("value")} />
          </div>
          <div>
            <Label htmlFor="status">{t("status")}</Label>
            <select id="status" className={selectCls} {...register("status")}>
              <option value="OPEN">{t("statusOPEN")}</option>
              <option value="ON_HOLD">{t("statusON_HOLD")}</option>
              <option value="WON">{t("statusWON")}</option>
              <option value="LOST">{t("statusLOST")}</option>
              <option value="CANCELED">{t("statusCANCELED")}</option>
              <option value="DECLINED">{t("statusDECLINED")}</option>
            </select>
          </div>
          {needsReason ? (
            <div className="sm:col-span-2">
              <Label htmlFor="outcomeReason">{t("outcomeReason")}</Label>
              <Input
                id="outcomeReason"
                aria-invalid={Boolean(errors.outcomeReason)}
                {...register("outcomeReason", { required: tv("required") })}
              />
              <FieldError>{errors.outcomeReason?.message}</FieldError>
            </div>
          ) : null}
          <div>
            <Label htmlFor="companyId">{t("company")}</Label>
            <SearchSelect
              id="companyId"
              options={companies}
              value={companyId}
              onChange={(next) => setValue("companyId", next, { shouldDirty: true })}
            />
          </div>
          <div>
            <Label htmlFor="contactId">{t("contact")}</Label>
            <SearchSelect
              id="contactId"
              options={contacts}
              value={contactId}
              onChange={(next) => setValue("contactId", next, { shouldDirty: true })}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-border bg-card p-5">
        <legend className="text-sm font-medium">{t("details")}</legend>
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="ownerId">{t("owner")}</Label>
            <SearchSelect
              id="ownerId"
              options={members}
              value={ownerId}
              onChange={(next) => setValue("ownerId", next, { shouldDirty: true })}
              clearable={!isMemberRole}
            />
          </div>
          <div>
            <Label htmlFor="productServiceId">{t("productService")}</Label>
            <SearchSelect
              id="productServiceId"
              options={productServices}
              value={productServiceId}
              onChange={(next) => {
                setValue("productServiceId", next, { shouldDirty: true });
                applyProductPrice(productServices.find((p) => p.id === next)?.price ?? null);
              }}
            />
          </div>
          <div>
            <Label htmlFor="expectedCloseDate">{t("expectedCloseDate")}</Label>
            <Input id="expectedCloseDate" type="date" {...register("expectedCloseDate")} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="notes">{t("notes")}</Label>
            <Textarea id="notes" rows={3} {...register("notes")} />
          </div>
        </div>
      </fieldset>

      {serverError ? <p role="alert" className="text-sm text-red-500">{serverError}</p> : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? t("saving") : t("save")}
        </Button>
        <Link
          href={`/app/crm/${id}`}
          className="inline-flex h-13 items-center px-4 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          {t("cancel")}
        </Link>
        <button
          type="button"
          disabled={deleting}
          onClick={async () => {
            if (!(await confirm({ description: t("confirmDelete"), confirmLabel: t("delete"), variant: "danger" }))) return;
            startDelete(async () => {
              await deleteOpportunity(id);
              router.push("/app/crm");
              router.refresh();
            });
          }}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-50"
        >
          <Trash2 className="size-4" />
          {t("delete")}
        </button>
      </div>
    </form>
  );
}
