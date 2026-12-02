"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useRouter } from "@/i18n/navigation";
import { getOrCreateRdo } from "@/app/actions/rdo";

/**
 * "Today's RDO" and "RDO of another day": both open the day's RDO, creating it when it does not exist yet (the
 * server finds it by obra + day, so pressing twice never makes two). Hidden when the obra is done or archived.
 */
export function RdoNew({ obraId, today, canCreate }: { obraId: string; today: string; canCreate: boolean }) {
  const t = useTranslations("obras.rdo");
  const router = useRouter();
  const [day, setDay] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function open(d?: string) {
    setError(null);
    start(async () => {
      const r = await getOrCreateRdo(obraId, d);
      if (r.ok) router.push(`/app/obras/${obraId}/rdo/${r.id}`);
      else setError(t(`error.${r.error}`));
    });
  }

  if (!canCreate) return <p className="text-sm text-muted-foreground">{t("closedHint")}</p>;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Button type="button" onClick={() => open()} disabled={pending}>
          <ClipboardList className="size-4" />
          {t("today")}
        </Button>
        <div className="flex items-end gap-2">
          <div>
            <label htmlFor="rdo-day" className="mb-1 block text-xs text-muted-foreground">
              {t("otherDay")}
            </label>
            <Input id="rdo-day" type="date" max={today} value={day} onChange={(e) => setDay(e.target.value)} />
          </div>
          <Button type="button" variant="outline" onClick={() => open(day)} disabled={pending || !day}>
            {t("open")}
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </div>
  );
}
