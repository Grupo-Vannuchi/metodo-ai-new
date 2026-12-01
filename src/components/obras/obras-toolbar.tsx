"use client";

import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { OBRA_STATUS_FILTERS, type ObraStatusFilter } from "@/lib/validations/obra";

const selectClass = cn(
  "h-9 rounded-lg border border-border bg-card px-2.5 text-sm max-md:h-11",
  "focus-visible:border-brand focus-visible:outline-none",
);

type Option = { id: string; name: string };
type State = { status: ObraStatusFilter; companyId: string; personId: string; q: string };

/** Status, client and person filters plus search for the obras list; each control keeps the others. */
export function ObrasToolbar({ companies, people, ...current }: State & { companies: Option[]; people: Option[] }) {
  const t = useTranslations("obras");
  const router = useRouter();

  function push(next: Partial<State>) {
    const s = { ...current, ...next };
    const params = new URLSearchParams();
    if (s.status !== "CURRENT") params.set("status", s.status);
    if (s.companyId) params.set("company", s.companyId);
    if (s.personId) params.set("person", s.personId);
    if (s.q.trim()) params.set("q", s.q.trim());
    const qs = params.toString();
    router.push(qs ? `/app/obras?${qs}` : "/app/obras");
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("q");
          push({ q: typeof value === "string" ? value : "" });
        }}
        className="relative max-md:w-full"
      >
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          name="q"
          defaultValue={current.q}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchPlaceholder")}
          className="h-9 w-56 rounded-lg border border-border bg-card py-1.5 pl-8 pr-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11 max-md:w-full"
        />
      </form>

      <select
        aria-label={t("filterStatus")}
        value={current.status}
        onChange={(e) => push({ status: e.target.value as ObraStatusFilter })}
        className={selectClass}
      >
        {OBRA_STATUS_FILTERS.map((s) => (
          <option key={s} value={s}>
            {t(`statusFilter.${s}`)}
          </option>
        ))}
      </select>

      <select
        aria-label={t("filterCompany")}
        value={current.companyId}
        onChange={(e) => push({ companyId: e.target.value })}
        className={selectClass}
      >
        <option value="">{t("filterAllCompanies")}</option>
        {companies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>

      <select
        aria-label={t("filterPerson")}
        value={current.personId}
        onChange={(e) => push({ personId: e.target.value })}
        className={selectClass}
      >
        <option value="">{t("filterAllPeople")}</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
