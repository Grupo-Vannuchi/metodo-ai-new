"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { parseRdoPeriod, RDO_PERIOD_MAX_DAYS, RDO_PERIOD_PHOTOS } from "@/lib/obras/rdo-period";

/**
 * The period PDF (spec §3): a plain GET form to the document route, opened in another tab. The browser checks the
 * period first so a wrong one never opens a bare 400; the route checks it again.
 */
export function RdoPeriodPdf({ obraId, from, to, today }: { obraId: string; from: string; to: string; today: string }) {
  const t = useTranslations("obras.rdoPeriod");
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const [photos, setPhotos] = useState(false);
  const [invalid, setInvalid] = useState(false);

  return (
    <form
      action={`/api/obras/${obraId}/rdo/document`}
      method="get"
      target="_blank"
      onSubmit={(e) => {
        const ok = parseRdoPeriod(start, end) !== null;
        setInvalid(!ok);
        if (!ok) e.preventDefault();
      }}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <h2 className="text-sm font-semibold">{t("title")}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="rdo-period-from" className="text-xs font-normal text-muted-foreground">
            {t("from")}
          </Label>
          <Input
            id="rdo-period-from"
            name="from"
            type="date"
            max={today}
            value={start}
            onChange={(e) => setStart(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor="rdo-period-to" className="text-xs font-normal text-muted-foreground">
            {t("to")}
          </Label>
          <Input
            id="rdo-period-to"
            name="to"
            type="date"
            max={today}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            required
          />
        </div>
        <label className="flex items-center gap-2 text-sm max-md:min-h-11">
          <input
            type="checkbox"
            name="fotos"
            value="1"
            checked={photos}
            onChange={(e) => setPhotos(e.target.checked)}
            className="size-4"
          />
          {t("photos", { max: RDO_PERIOD_PHOTOS })}
        </label>
        <input type="hidden" name="format" value="pdf" />
        <Button type="submit" variant="outline">
          <FileDown className="size-4" />
          {t("submit")}
        </Button>
      </div>
      {invalid ? (
        <p role="alert" className="text-sm text-red-500">
          {t("invalid", { max: RDO_PERIOD_MAX_DAYS })}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{t("hint")}</p>
      )}
    </form>
  );
}
