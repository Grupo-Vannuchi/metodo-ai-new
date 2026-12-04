import { z } from "zod";
import { ACTIVITY_BUDGET_MAX, ACTIVITY_NAME_MAX, SCHEDULE_CELL_MAX, isScheduleDay } from "@/lib/obras/schedule";

const day = z
  .string()
  .trim()
  .refine((s) => s === "" || isScheduleDay(s))
  .optional();

/**
 * An item of the schedule (spec etapa 2 §1): both dates or none (none = a group, or an item waiting for dates), the
 * end not before the start, the value only with dates. Whether this item may have dates (a group may not; an activity
 * keeps them) is checked by the action, which knows the item.
 */
export const activitySchema = z
  .object({
    name: z.string().trim().min(1).max(ACTIVITY_NAME_MAX),
    startDate: day,
    endDate: day,
    budget: z.number().min(0).max(ACTIVITY_BUDGET_MAX).nullable().optional(),
  })
  .refine((v) => !v.startDate === !v.endDate, { path: ["endDate"] })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { path: ["endDate"] })
  .refine((v) => v.budget == null || Boolean(v.startDate), { path: ["budget"] });

export type ActivityInput = z.input<typeof activitySchema>;

/**
 * The cells the browser sends to importSchedule, already projected to the five columns the import reads
 * (projectScheduleRows): a cap on the shape only; parseScheduleRows judges the content.
 */
export const scheduleRowsSchema = z
  .array(z.array(z.union([z.string().max(SCHEDULE_CELL_MAX), z.number(), z.null()])).max(5))
  .max(2000);
