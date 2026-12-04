import { z } from "zod";

const emptyToUndef = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);
const ids = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((a) => [...new Set(a)]);

/** The approval policy (etapa 3 §3): the limit in reals (cents, above 0, fits Decimal(14,2)) and up to 20 per list. */
export const approvalPolicySchema = z.object({
  limit: z.preprocess(
    emptyToUndef,
    z.coerce
      .number()
      .finite()
      .transform((n) => Math.round(n * 100) / 100)
      .pipe(z.number().positive().max(999_999_999_999.99)),
  ),
  managerIds: ids.default([]),
  directorIds: ids.default([]),
});

export type ApprovalPolicyInput = z.infer<typeof approvalPolicySchema>;
