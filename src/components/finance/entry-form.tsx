"use client";

import { useRef, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { usePrompt } from "@/components/ui/prompt";
import { Link, useRouter } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { createEntry, updateEntry, createFinanceCategory } from "@/app/actions/finance";
import { ActivityField, useObraActivities } from "@/components/obras/activity-field";
import type { ActivityOption } from "@/lib/queries/obra-activities";
import { addDays, brasiliaDay, monthOf } from "@/lib/obras/dates";

type Opt = { id: string; name: string };
type Category = { id: string; name: string; type: "INCOME" | "EXPENSE" };

export type EntryDefaults = {
  type: "INCOME" | "EXPENSE";
  description: string;
  amount: number;
  status: "PENDING" | "SETTLED";
  dueDate: string; // yyyy-mm-dd
  settledAt: string;
  method: string;
  categoryId: string;
  contactId: string;
  companyId: string;
  opportunityId: string;
  obraId: string;
  activityId: string;
  notes: string;
};

const METHODS = ["PIX", "BOLETO", "CARD", "CASH", "TRANSFER", "OTHER"] as const;

const selectCls = cn(
  "h-[42px] w-full rounded-lg border border-border bg-card px-3 text-sm",
  "focus-visible:border-brand focus-visible:outline-none",
);

export function EntryForm({
  mode,
  entryId,
  defaults,
  options,
  obras,
  activities,
  hasCrm = true,
  contractLock,
}: {
  mode: "create" | "edit";
  entryId?: string;
  defaults: EntryDefaults;
  options: {
    contacts: Opt[];
    companies: Opt[];
    opportunities: { id: string; title: string }[];
    categories: Category[];
  };
  /** The obras to link to (server-resolved with the Obras screen, the current one included); absent = no field. */
  obras?: Opt[];
  /** The activities with dates of the entry's obra, the stored one included (with the Obras screen only). */
  activities?: ActivityOption[];
  hasCrm?: boolean;
  /** A contract's receivable (contratos §6): type, amount, due date, obra and activity read-only (not disabled: they
   *  still go in the form). */
  contractLock?: { obraCode: string; href: string | null };
}) {
  const t = useTranslations("finance");
  const router = useRouter();
  const prompt = usePrompt();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [type, setType] = useState(defaults.type);
  const [status, setStatus] = useState(defaults.status);
  const [categoryId, setCategoryId] = useState(defaults.categoryId);
  const [categories, setCategories] = useState(options.categories);
  // The obra is controlled now: changing it clears the activity and asks the new obra's (etapa 4 §1).
  const [obraId, setObraId] = useState(defaults.obraId);
  const [activityId, setActivityId] = useState(defaults.activityId);
  const acts = useObraActivities(defaults.obraId, activities ?? []);
  function pickObra(next: string) {
    setObraId(next);
    setActivityId("");
    acts.load(next);
  }

  const typeCategories = categories.filter((c) => c.type === type);

  // Due-date quick shortcuts write directly to the uncontrolled date input. "Today" is Brasília's: the UTC day is
  // already tomorrow from 21:00 on.
  const dueDateRef = useRef<HTMLInputElement>(null);
  function setDueDate(day: string) {
    if (dueDateRef.current) dueDateRef.current.value = day;
  }
  const DATE_SHORTCUTS: { key: string; make: () => string }[] = [
    { key: "today", make: () => brasiliaDay() },
    { key: "week", make: () => addDays(brasiliaDay(), 7) },
    { key: "month", make: () => addDays(brasiliaDay(), 30) },
    { key: "endOfMonth", make: () => monthOf(brasiliaDay()).last },
  ];

  async function onNewCategory() {
    const name = await prompt({ title: t("newCategory"), placeholder: t("categoryName") });
    if (!name) return;
    const r = await createFinanceCategory(name, type);
    if (r.ok && r.id) {
      setCategories((prev) => [...prev, { id: r.id!, name, type }]);
      setCategoryId(r.id);
    }
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    start(async () => {
      const r = mode === "create" ? await createEntry(fd) : await updateEntry(entryId!, fd);
      if (r.ok) {
        router.push("/app/finance/entries");
        router.refresh();
      } else {
        setError(t(`error.${r.error}`));
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-2xl flex-col gap-5">
      {contractLock ? (
        <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          {t("contractLock", { code: contractLock.obraCode })}{" "}
          {contractLock.href ? (
            <Link href={contractLock.href} className="text-brand hover:underline">
              {t("contractLockLink")}
            </Link>
          ) : null}
        </p>
      ) : null}
      {/* Type toggle */}
      <input type="hidden" name="type" value={type} />
      {contractLock ? (
        <p className="text-sm font-medium">{t(`type.${type}`)}</p>
      ) : (
      <div className="flex gap-2">
        {(["INCOME", "EXPENSE"] as const).map((ty) => (
          <button
            key={ty}
            type="button"
            aria-pressed={type === ty}
            onClick={() => {
              setType(ty);
              setCategoryId("");
            }}
            className={cn(
              "flex-1 rounded-lg border px-4 py-2 text-sm font-medium transition-colors max-md:min-h-11",
              type === ty
                ? ty === "INCOME"
                  ? "border-green-500 bg-green-500/10 text-green-600"
                  : "border-red-500 bg-red-500/10 text-red-600"
                : "border-border text-muted-foreground hover:bg-muted",
            )}
          >
            {t(`type.${ty}`)}
          </button>
        ))}
      </div>
      )}

      <div>
        <Label htmlFor="description">{t("field.description")}</Label>
        <Input id="description" name="description" defaultValue={defaults.description} required maxLength={200} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="amount">{t("field.amount")}</Label>
          {contractLock ? (
            <>
              <Input id="amount" readOnly value={formatBRL(defaults.amount)} />
              <input type="hidden" name="amount" value={defaults.amount.toFixed(2)} />
            </>
          ) : (
            <MoneyInput id="amount" name="amount" defaultValue={defaults.amount} required />
          )}
        </div>
        <div>
          <Label htmlFor="dueDate">{t("field.dueDate")}</Label>
          {contractLock ? (
            <Input id="dueDate" name="dueDate" type="date" readOnly defaultValue={defaults.dueDate} />
          ) : (
          <>
          <Input ref={dueDateRef} id="dueDate" name="dueDate" type="date" defaultValue={defaults.dueDate} required />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {DATE_SHORTCUTS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setDueDate(s.make())}
                className="rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-brand/50 hover:text-brand max-md:min-h-11 max-md:px-3.5"
              >
                {t(`dateShortcut.${s.key}`)}
              </button>
            ))}
          </div>
          </>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="status">{t("field.status")}</Label>
          <select
            id="status"
            name="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as "PENDING" | "SETTLED")}
            className={selectCls}
          >
            <option value="PENDING">{t(`status.PENDING.${type}`)}</option>
            <option value="SETTLED">{t(`status.SETTLED.${type}`)}</option>
          </select>
        </div>
        {status === "SETTLED" ? (
          <div>
            <Label htmlFor="settledAt">{t("field.settledAt")}</Label>
            <Input id="settledAt" name="settledAt" type="date" defaultValue={defaults.settledAt} />
          </div>
        ) : (
          <input type="hidden" name="settledAt" value="" />
        )}
      </div>

      {mode === "create" && status === "PENDING" ? (
        <div>
          <Label htmlFor="installments">{t("field.installments")}</Label>
          <Input id="installments" name="installments" type="number" min="1" max="120" defaultValue="1" className="sm:max-w-40" />
          <p className="mt-1 text-xs text-muted-foreground">{t("installmentsHint")}</p>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <div className="flex items-center justify-between">
            <Label htmlFor="categoryId">{t("field.category")}</Label>
            <button
              type="button"
              onClick={onNewCategory}
              className="inline-flex items-center gap-1 text-xs text-brand hover:underline max-md:-my-3 max-md:min-h-11"
            >
              <Plus className="size-3" />
              {t("newCategory")}
            </button>
          </div>
          <select
            id="categoryId"
            name="categoryId"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className={selectCls}
          >
            <option value="">{t("uncategorized")}</option>
            {typeCategories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="method">{t("field.method")}</Label>
          <select id="method" name="method" defaultValue={defaults.method} className={selectCls}>
            <option value="">{t("noMethod")}</option>
            {METHODS.map((m) => (
              <option key={m} value={m}>{t(`method.${m}`)}</option>
            ))}
          </select>
        </div>
      </div>

      {/* CRM links — only when the CRM module is installed. */}
      {hasCrm ? (
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="contactId">{t("field.contact")}</Label>
          <select id="contactId" name="contactId" defaultValue={defaults.contactId} className={selectCls}>
            <option value="">—</option>
            {options.contacts.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="companyId">{t("field.company")}</Label>
          <select id="companyId" name="companyId" defaultValue={defaults.companyId} className={selectCls}>
            <option value="">—</option>
            {options.companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="opportunityId">{t("field.opportunity")}</Label>
          <select id="opportunityId" name="opportunityId" defaultValue={defaults.opportunityId} className={selectCls}>
            <option value="">—</option>
            {options.opportunities.map((o) => (
              <option key={o.id} value={o.id}>{o.title}</option>
            ))}
          </select>
        </div>
      </div>
      ) : null}

      {/* The obra and its activity — only with the Obras screen; without them the fields are absent and editing keeps both. */}
      {obras ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {contractLock ? (
            <>
              <div>
                <Label htmlFor="obraId-view">{t("field.obra")}</Label>
                <Input id="obraId-view" readOnly value={obras.find((o) => o.id === obraId)?.name ?? "—"} />
                <input type="hidden" name="obraId" value={obraId} />
              </div>
              <div>
                <Label htmlFor="activityId-view">{t("field.activity")}</Label>
                <Input id="activityId-view" readOnly value="—" />
              </div>
            </>
          ) : (
          <div>
            <Label htmlFor="obraId">{t("field.obra")}</Label>
            <select
              id="obraId"
              name="obraId"
              value={obraId}
              onChange={(e) => pickObra(e.target.value)}
              className={selectCls}
            >
              <option value="">—</option>
              {obras.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>
          )}
          {/* Spec §1: the activity field shows when there is an obra. */}
          {obraId && !contractLock ? (
            <ActivityField
              id="activityId"
              label={t("field.activity")}
              obraId={obraId}
              value={activityId}
              state={acts.of(obraId)}
              className={selectCls}
              onChange={setActivityId}
            />
          ) : null}
          {/* Always sent with the obra field: the select may be absent or disabled (loading), and a disabled field is
              not in the form. "" with no obra clears it. */}
          <input type="hidden" name="activityId" value={activityId} />
        </div>
      ) : null}

      <div>
        <Label htmlFor="notes">{t("field.notes")}</Label>
        <Textarea id="notes" name="notes" defaultValue={defaults.notes} rows={3} maxLength={2000} />
      </div>

      {error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
      </div>
    </form>
  );
}
