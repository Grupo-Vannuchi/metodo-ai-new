import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import { canAccessScreen } from "@/lib/access";
import { hasModule } from "@/config/modules";
import { listPipelinesWithStages } from "@/lib/queries/pipelines";
import { productServiceOptions } from "@/lib/queries/crm";
import { isGroupAddEnabled } from "@/lib/whatsapp/group-add/pilot";
import { getContactsBoard } from "@/lib/queries/contact-folders";
import { findContactDuplicates } from "@/lib/queries/duplicates";
import { ContactsGrid } from "@/components/crm/contacts-grid";
import { CsvImport } from "@/components/crm/csv-import";
import { DuplicatesModal } from "@/components/crm/duplicates-modal";
import { ExportButton } from "@/components/ui/export-button";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function ContactsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "contacts", locale);
  const t = await getTranslations("crm.contacts");

  // "Enviar ao funil" opens opportunities, so only a member who sees the funnel gets it (the action checks it again).
  const canSendToFunnel = canAccessScreen(ctx, "crm");
  const [{ columns }, dupes, pipelines, products] = await Promise.all([
    getContactsBoard(ctx.organizationId),
    findContactDuplicates(ctx.organizationId),
    canSendToFunnel ? listPipelinesWithStages(ctx.organizationId) : null,
    canSendToFunnel ? productServiceOptions(ctx.organizationId) : null,
  ]);
  const funnel = pipelines && products ? { pipelines, products } : null;
  // "Adicionar a grupo do WhatsApp" sends from the member's number of Conversas, so it needs the Atendimento module (the
  // layout already gates the screen and the CRM), and the organization on the pilot list (WHATSAPP_GROUP_ADD_ORG_IDS).
  // Resolved here and sent down as a prop; the actions check both again.
  const canAddToGroup = hasModule(ctx.modules, "inbox") && isGroupAddEnabled(ctx.organizationId);

  return (
    <div className="flex flex-col gap-6">
      {/* On a phone the buttons go below the title and wrap; the row is the anchor of Export's list. */}
      <div className="flex items-center justify-between gap-3 max-md:flex-col max-md:items-stretch">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-2 max-md:relative max-md:flex-wrap">
          {dupes.length > 0 ? <DuplicatesModal entity="contacts" groups={dupes} /> : null}
          <CsvImport entity="contacts" />
          <ExportButton endpoint="/api/crm/export" params={{ entity: "contacts" }} label={t("export")} />
          <Link href="/app/contacts/new" className={buttonVariants()}>
            <Plus className="size-4" />
            {t("new")}
          </Link>
        </div>
      </div>

      <ContactsGrid columns={columns} canAddToGroup={canAddToGroup} funnel={funnel} />
    </div>
  );
}
