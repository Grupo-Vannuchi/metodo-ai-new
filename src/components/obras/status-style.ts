/** Pill colors of the obra status (list and record). */
export const OBRA_STATUS_STYLE: Record<string, string> = {
  ACTIVE: "bg-green-500/10 text-green-600",
  PAUSED: "bg-amber-500/10 text-amber-600",
  DONE: "bg-brand/10 text-brand",
  ARCHIVED: "bg-muted text-muted-foreground",
};

/** Pill colors of the RDO status (list, record and editor). */
export const RDO_STATUS_STYLE: Record<string, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  SUBMITTED: "bg-amber-500/10 text-amber-600",
  APPROVED: "bg-green-500/10 text-green-600",
};

export const OCCURRENCE_KIND_STYLE: Record<string, string> = {
  WEATHER: "bg-sky-500/10 text-sky-600",
  NONCONFORMITY: "bg-amber-500/10 text-amber-600",
  ACCIDENT: "bg-red-500/10 text-red-600",
  OTHER: "bg-muted text-muted-foreground",
};

/**
 * Pill colors of a schedule line's situation. Only "noDates" shows in the 4a: late and on time need the progress
 * (spec etapa 2 §1: late = ended before today AND below 100%), so they arrive with it in the 4b.
 */
export const SCHEDULE_SITUATION_STYLE: Partial<Record<string, string>> = {
  noDates: "bg-amber-500/10 text-amber-600",
};
