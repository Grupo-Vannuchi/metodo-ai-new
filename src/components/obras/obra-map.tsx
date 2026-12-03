"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { osmEmbedUrl, osmLinkUrl } from "@/lib/obras/geo";

/**
 * The obra on the map (spec §7). The OpenStreetMap iframe loads only on click: it sends OSM the viewer's IP and the
 * point, and the obra may be a private client's home. No referrer, so our URL stays here.
 */
export function ObraMap({ lat, lng }: { lat: number; lng: number }) {
  const t = useTranslations("obras.map");
  const [shown, setShown] = useState(false);
  const p = { lat, lng };
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        {shown ? null : (
          <Button type="button" variant="outline" onClick={() => setShown(true)}>
            <MapPin className="size-4" />
            {t("show")}
          </Button>
        )}
        <a
          href={osmLinkUrl(p)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sm text-brand hover:underline max-md:min-h-11"
        >
          <ExternalLink className="size-4" />
          {t("open")}
        </a>
      </div>
      {shown ? (
        <iframe
          title={t("frameTitle")}
          src={osmEmbedUrl(p)}
          className="h-72 w-full rounded-lg border border-border"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      ) : (
        <p className="text-xs text-muted-foreground">{t("hint")}</p>
      )}
    </div>
  );
}
