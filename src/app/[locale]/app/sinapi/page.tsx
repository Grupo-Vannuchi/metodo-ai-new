import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { listSinapiTables, SINAPI_TABLE_LIST_MAX } from "@/lib/queries/sinapi";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("pt-BR");
const day = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** "Tabelas SINAPI": the company's ready tables (spec 2026-12-08 §2, "O que se guarda"). The upload arrives in
 *  7b-2; the "used by N budgets" column, in 7c. */
export default async function SinapiPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "sinapi", locale);
  const t = await getTranslations("sinapi");
  const tables = await listSinapiTables(ctx.organizationId);

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {tables.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
          {/* Phone: one card per table. */}
          <ul className="flex flex-col gap-2 md:hidden">
            {tables.map((r) => (
              <li key={r.id} className="rounded-xl border border-border bg-card p-4">
                <p className="font-medium">
                  {r.uf} · <span className="tabular-nums">{formatSinapiMonth(r.month)}</span> · {t(`regime.${r.regime}`)}
                </p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {t("col.inputs")}: {count(r.inputCount)} · {t("col.compositions")}: {count(r.compositionCount)} ·{" "}
                  {t("col.noCost")}: {count(r.noCostCount)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.createdByName ?? "—"} · {day(r.createdAt)}
                </p>
              </li>
            ))}
          </ul>

          <div className="overflow-x-auto rounded-xl border border-border bg-card max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">{t("col.uf")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.month")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.regime")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.inputs")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.compositions")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.noCost")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.createdBy")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.createdAt")}</th>
                </tr>
              </thead>
              <tbody>
                {tables.map((r) => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className="px-5 py-3 font-medium">{r.uf}</td>
                    <td className="px-5 py-3 tabular-nums">{formatSinapiMonth(r.month)}</td>
                    <td className="px-5 py-3">{t(`regime.${r.regime}`)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.inputCount)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.compositionCount)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.noCostCount)}</td>
                    <td className="px-5 py-3">{r.createdByName ?? "—"}</td>
                    <td className="px-5 py-3 tabular-nums">{day(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {tables.length === SINAPI_TABLE_LIST_MAX ? (
            <p className="text-xs text-muted-foreground">{t("truncated", { n: count(SINAPI_TABLE_LIST_MAX) })}</p>
          ) : null}
        </>
      )}
    </>
  );
}
