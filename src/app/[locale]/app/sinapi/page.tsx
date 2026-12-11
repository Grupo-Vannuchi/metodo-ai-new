import { getTranslations } from "next-intl/server";
import { hasRole, requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { getSinapiUploadState, listSinapiTables, SINAPI_TABLE_LIST_MAX } from "@/lib/queries/sinapi";
import { expireAbandonedImports } from "@/lib/sinapi/import";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { SinapiUpload } from "@/components/sinapi/sinapi-upload";
import { DeleteTableButton } from "@/components/sinapi/delete-table-button";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("pt-BR");
const day = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const when = (d: Date) =>
  d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** "Tabelas SINAPI": the company's ready tables (spec 2026-12-08 §2, "O que se guarda"); for OWNER/ADMIN, the upload
 *  panel and the delete button (7b-2). The "used by N budgets" column arrives in 7c. */
export default async function SinapiPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "sinapi", locale);
  const t = await getTranslations("sinapi");
  const admin = hasRole(ctx.role, "ADMIN");
  // The abandonment without a cron (spec §2): checked when the screen opens, before anything is read.
  await expireAbandonedImports(ctx.organizationId);
  const [tables, upload] = await Promise.all([
    listSinapiTables(ctx.organizationId),
    admin ? getSinapiUploadState(ctx.organizationId) : null,
  ]);
  const label = (r: (typeof tables)[number]) => `${r.uf} · ${formatSinapiMonth(r.month)} · ${t(`regime.${r.regime}`)}`;
  const active = upload?.active
    ? { id: upload.active.id, at: when(upload.active.createdAt), progress: upload.active.progress }
    : null;
  const lastFailed = upload?.lastFailed ? { at: when(upload.lastFailed.createdAt), error: upload.lastFailed.error } : null;

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {upload ? (
        <SinapiUpload
          lastUfs={upload.lastUfs}
          lastRegimes={upload.lastRegimes}
          active={active}
          lastFailed={lastFailed}
        />
      ) : null}

      {tables.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
          {/* Phone: one card per table. */}
          <ul className="flex flex-col gap-2 md:hidden">
            {tables.map((r) => (
              <li key={r.id} className="flex items-start gap-2 rounded-xl border border-border bg-card p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {r.uf} · <span className="tabular-nums">{formatSinapiMonth(r.month)}</span> ·{" "}
                    {t(`regime.${r.regime}`)}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {t("col.inputs")}: {count(r.inputCount)} · {t("col.compositions")}: {count(r.compositionCount)} ·{" "}
                    {t("col.noCost")}: {count(r.noCostCount)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {r.createdByName ?? "—"} · {day(r.createdAt)}
                  </p>
                </div>
                {admin ? <DeleteTableButton id={r.id} label={label(r)} /> : null}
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
                  {admin ? (
                    <th className="px-5 py-3">
                      <span className="sr-only">{t("col.actions")}</span>
                    </th>
                  ) : null}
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
                    {admin ? (
                      <td className="px-3 py-1 text-right">
                        <DeleteTableButton id={r.id} label={label(r)} />
                      </td>
                    ) : null}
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
