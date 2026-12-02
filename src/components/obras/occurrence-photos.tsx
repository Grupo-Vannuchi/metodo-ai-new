"use client";

import { PhotoGrid } from "@/components/obras/photo-grid";
import { removeOccurrencePhoto } from "@/app/actions/occurrences";
import type { RdoPhoto } from "@/lib/obras/photo-rules";

/** The photos of an occurrence: the generic grid with its upload route and removal. */
export function OccurrencePhotos({
  obraId,
  occurrenceId,
  initial,
  max,
}: {
  obraId: string;
  occurrenceId: string;
  initial: RdoPhoto[];
  max: number;
}) {
  return (
    <PhotoGrid
      obraId={obraId}
      uploadUrl={`/api/obras/${obraId}/occurrences/${occurrenceId}/photos`}
      initial={initial}
      editable
      max={max}
      remove={removeOccurrencePhoto}
    />
  );
}
