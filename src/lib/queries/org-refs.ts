import "server-only";
import { tenantDb } from "@/lib/tenant-db";

/** The models a form may link by id. Each one is in TENANT_MODELS, so findFirst on tenantDb filters by company. */
export type OrgRefModel = "contact" | "company" | "opportunity" | "financeCategory";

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
          : await db.financeCategory.findFirst({ where, select });
  return found?.id ?? null;
}

/**
 * A link field of an EDIT form: absent from the form → keep `current` (a screen that does not show the field must
 * not erase it); present and empty → null (cleared on purpose); present with an id → ownRef.
 */
export async function editedLink(
  organizationId: string,
  model: OrgRefModel,
  formData: FormData,
  key: string,
  current: string | null,
): Promise<string | null> {
  if (!formData.has(key)) return current;
  const raw = formData.get(key);
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  // The value already stored passes as it is, without a lookup: it was checked when it was saved, and an old link
  // whose record is gone must not turn into null just because the screen sent it back.
  if (value === current) return current;
  return ownRef(organizationId, model, value);
}
