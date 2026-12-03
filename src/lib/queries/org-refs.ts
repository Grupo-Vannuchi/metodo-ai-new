import "server-only";
import { tenantDb } from "@/lib/tenant-db";

/** The models a form may link by id. Each one is in TENANT_MODELS, so findFirst on tenantDb filters by company. */
export type OrgRefModel = "contact" | "company" | "opportunity" | "financeCategory" | "obra";

/** The id, only when it is a row of this company; another company's, missing or empty → null. */
export async function ownRef(
  organizationId: string,
  model: OrgRefModel,
  id: string | null | undefined,
): Promise<string | null> {
  const value = id?.trim();
  if (!value) return null;
  const db = tenantDb(organizationId);
  const where = { id: value };
  const select = { id: true } as const;
  const found =
    model === "contact"
      ? await db.contact.findFirst({ where, select })
      : model === "company"
        ? await db.company.findFirst({ where, select })
        : model === "opportunity"
          ? await db.opportunity.findFirst({ where, select })
          : model === "financeCategory"
            ? await db.financeCategory.findFirst({ where, select })
            : await db.obra.findFirst({ where, select });
  return found?.id ?? null;
}

/**
 * The edit rule without a FormData (an action that receives JSON uses it with `Object.hasOwn(input, key)`):
 * absent → keep `current` (a screen that does not show the field must not erase it); present and empty → null
 * (cleared on purpose); equal to the current → kept without a lookup; another id → ownRef.
 */
export async function editedValue(
  organizationId: string,
  model: OrgRefModel,
  present: boolean,
  raw: unknown,
  current: string | null,
): Promise<string | null> {
  if (!present) return current;
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  // The value already stored passes as it is, without a lookup: it was checked when it was saved, and an old link
  // whose record is gone must not turn into null just because the screen sent it back.
  if (value === current) return current;
  return ownRef(organizationId, model, value);
}

/** A link field of an EDIT form: the edit rule of `editedValue`, with "present" meaning the key is in the form. */
export async function editedLink(
  organizationId: string,
  model: OrgRefModel,
  formData: FormData,
  key: string,
  current: string | null,
): Promise<string | null> {
  return editedValue(organizationId, model, formData.has(key), formData.get(key), current);
}
