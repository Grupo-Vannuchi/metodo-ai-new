import "server-only";
import { tenantDb } from "@/lib/tenant-db";

export type CrmLinkKind = "opportunity" | "company" | "contact";

export type BudgetLinks = { opportunityId: string | null; companyId: string | null; contactId: string | null; clientName: string | null };

/** The budget's CRM links that still exist (spec §3: a removed one goes out with the notice, never an error) and the
 *  client as the "Nova proposta" from an opportunity fills it: without a company or a contact on the budget, the
 *  opportunity's; without any link, the typed name. A removed company or contact counts as dropped only when the
 *  proposal ends without one (the opportunity's may take its place). */
export async function crmClient(organizationId: string, b: BudgetLinks) {
  const db = tenantDb(organizationId);
  const party = { select: { id: true, name: true, email: true, phone: true } } as const;
  const [opp, company, contact] = await Promise.all([
    b.opportunityId
      ? db.opportunity.findFirst({ where: { id: b.opportunityId }, select: { id: true, company: party, contact: party } })
      : null,
    b.companyId ? db.company.findFirst({ where: { id: b.companyId }, ...party }) : null,
    b.contactId ? db.contact.findFirst({ where: { id: b.contactId }, ...party }) : null,
  ]);
  const c = company ?? opp?.company ?? null;
  const p = contact ?? opp?.contact ?? null;
  const dropped: CrmLinkKind[] = [];
  if (b.opportunityId && !opp) dropped.push("opportunity");
  if (b.companyId && !c) dropped.push("company");
  if (b.contactId && !p) dropped.push("contact");
  return {
    dropped,
    client: {
      opportunityId: opp?.id ?? null,
      companyId: c?.id ?? null,
      contactId: p?.id ?? null,
      clientCompany: c?.name ?? null,
      clientName: p?.name ?? b.clientName ?? null,
      clientEmail: p?.email ?? c?.email ?? null,
      clientPhone: p?.phone ?? c?.phone ?? null,
    },
  };
}
