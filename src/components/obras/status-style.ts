import type { ScheduleSituation } from "@/lib/obras/schedule";
import type { RequestSituation } from "@/lib/supplies/purchase-request";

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

/** Pill colors of a schedule line's situation (spec etapa 2 §1): late in red, done in green, on time discreet. */
export const SCHEDULE_SITUATION_STYLE: Record<ScheduleSituation, string> = {
  done: "bg-green-500/10 text-green-600",
  late: "bg-red-500/10 text-red-600",
  onTime: "bg-muted text-muted-foreground",
  noDates: "bg-amber-500/10 text-amber-600",
};

/** Pill colors of a purchase request's situation (etapa 3 §1): waiting in amber, done in green, refused in red. */
export const REQUEST_SITUATION_STYLE: Record<RequestSituation, string> = {
  OPEN: "bg-amber-500/10 text-amber-600",
  IN_PURCHASE: "bg-sky-500/10 text-sky-600",
  FULFILLED: "bg-green-500/10 text-green-600",
  REFUSED: "bg-red-500/10 text-red-600",
  CLOSED: "bg-brand/10 text-brand",
  CANCELED: "bg-muted text-muted-foreground",
};
