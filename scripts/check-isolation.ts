/**
 * Tenant isolation check (PLANO.md §5/§12).
 *
 * Creates two organizations with one member each, then asserts that:
 *   1. A query scoped by `organizationId` returns ONLY that org's members.
 *   2. A cross-tenant membership lookup (orgB + userA) returns null.
 *   3. A guarded update `where: { id, organizationId }` from the wrong org
 *      affects 0 rows (the pattern every business write must follow).
 *
 * Before any of that, the schema guard: every model with an `organizationId` field is in TENANT_MODELS (the
 * models tenantDb filters, src/lib/tenant-models.ts) or in NOT_TENANT_SCOPED with a reason, and every name in those
 * lists is a model of the schema. The cases below build their filters by hand and never go through tenantDb, so
 * without this guard a model dropped from the list (FinanceCategory, from 22/06 to 03/12/2026) went unnoticed.
 *
 * Run: npm run check:isolation   (requires the local Postgres up)
 * Exits non-zero on any failed assertion. Cleans up its own data.
 */
import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import { NOT_TENANT_SCOPED, TENANT_MODELS } from "../src/lib/tenant-models";

// `engineType = "client"` (schema.prisma) drops the Rust engine, so every
// PrismaClient needs an explicit driver adapter — same as src/lib/prisma.ts.
const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:isolation", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(`ISOLATION FAILED: ${message}`);
  console.log(`  ✓ ${message}`);
}

/** The schema guard (see the header): no model with an organizationId outside both lists, no unknown name in them. */
function checkTenantModels() {
  const models = Prisma.dmmf.datamodel.models;
  const names = new Set(models.map((m) => m.name));
  const withOrg = models.filter((m) => m.fields.some((f) => f.name === "organizationId")).map((m) => m.name);
  const outside = withOrg.filter((m) => !TENANT_MODELS.has(m) && !Object.hasOwn(NOT_TENANT_SCOPED, m));
  assert(
    outside.length === 0,
    `every model with organizationId is tenant-scoped or a listed exception${outside.length ? ` — missing: ${outside.join(", ")}` : ""}`,
  );
  const unknown = [...TENANT_MODELS, ...Object.keys(NOT_TENANT_SCOPED)].filter((m) => !names.has(m));
  assert(unknown.length === 0, `every listed model exists in the schema${unknown.length ? ` — unknown: ${unknown.join(", ")}` : ""}`);
  const both = Object.keys(NOT_TENANT_SCOPED).filter((m) => TENANT_MODELS.has(m));
  assert(both.length === 0, `no model is both tenant-scoped and an exception${both.length ? ` — ${both.join(", ")}` : ""}`);
}

async function main() {
  checkTenantModels();
  const stamp = Date.now();
  const created = { orgs: [] as string[], users: [] as string[] };

  try {
    const orgA = await prisma.organization.create({
      data: { name: `ISO-A-${stamp}`, slug: `iso-a-${stamp}` },
    });
    const orgB = await prisma.organization.create({
      data: { name: `ISO-B-${stamp}`, slug: `iso-b-${stamp}` },
    });
    created.orgs.push(orgA.id, orgB.id);

    const userA = await prisma.user.create({
      data: { name: "A", email: `iso-a-${stamp}@test.local`, passwordHash: "x" },
    });
    const userB = await prisma.user.create({
      data: { name: "B", email: `iso-b-${stamp}@test.local`, passwordHash: "x" },
    });
    created.users.push(userA.id, userB.id);

    await prisma.membership.create({
      data: { organizationId: orgA.id, userId: userA.id, role: "OWNER" },
    });
    await prisma.membership.create({
      data: { organizationId: orgB.id, userId: userB.id, role: "OWNER" },
    });

    // 1) Scoped read returns only the tenant's own members.
    const membersA = await prisma.membership.findMany({
      where: { organizationId: orgA.id },
      include: { user: true },
    });
    assert(
      membersA.length === 1 && membersA[0].user.id === userA.id,
      "scoped read on org A returns only user A",
    );

    // 2) Cross-tenant membership lookup is null (userA is not in orgB).
    const cross = await prisma.membership.findUnique({
      where: {
        organizationId_userId: { organizationId: orgB.id, userId: userA.id },
      },
    });
    assert(cross === null, "cross-tenant membership lookup (orgB + userA) is null");

    // 3) Guarded update from the wrong org affects 0 rows.
    const wrongOrgUpdate = await prisma.organization.updateMany({
      where: { id: orgB.id, /* pretend acting tenant */ slug: orgA.slug },
      data: { name: "HACKED" },
    });
    assert(
      wrongOrgUpdate.count === 0,
      "guarded update with mismatched tenant filter affects 0 rows",
    );

    // 4) CRM data is tenant-scoped too: a company created in org A is invisible
    //    to a query scoped to org B, and a cross-tenant guarded delete is a no-op.
    const companyA = await prisma.company.create({
      data: { organizationId: orgA.id, name: `ISO-CO-A-${stamp}` },
    });
    await prisma.company.create({
      data: { organizationId: orgB.id, name: `ISO-CO-B-${stamp}` },
    });
    const companiesB = await prisma.company.findMany({
      where: { organizationId: orgB.id, name: { startsWith: "ISO-CO-" } },
    });
    assert(
      companiesB.length === 1 && companiesB[0].name.endsWith("-B-" + stamp),
      "company list scoped to org B excludes org A's company",
    );
    const wrongDelete = await prisma.company.deleteMany({
      where: { id: companyA.id, organizationId: orgB.id },
    });
    assert(
      wrongDelete.count === 0,
      "deleting org A's company with org B filter affects 0 rows",
    );

    // 5) Integration connections are tenant-scoped too.
    await prisma.integrationConnection.create({
      data: {
        organizationId: orgA.id,
        provider: "EVOLUTION",
        label: `ISO-CONN-A-${stamp}`,
        credentialsEnc: "iv:tag:data",
      },
    });
    const connsB = await prisma.integrationConnection.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      connsB.length === 0,
      "connection list scoped to org B excludes org A's connection",
    );

    // 6) Campaigns are tenant-scoped too.
    await prisma.campaign.create({
      data: {
        organizationId: orgA.id,
        name: `ISO-CAMP-A-${stamp}`,
        channel: "EMAIL",
        createdById: userA.id,
      },
    });
    const campsB = await prisma.campaign.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      campsB.length === 0,
      "campaign list scoped to org B excludes org A's campaign",
    );

    // 7) Extraction (prospecting) jobs are tenant-scoped too.
    await prisma.extractionJob.create({
      data: { organizationId: orgA.id, createdById: userA.id },
    });
    const jobsB = await prisma.extractionJob.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      jobsB.length === 0,
      "extraction list scoped to org B excludes org A's job",
    );

    // 8) Inbox conversations are tenant-scoped too.
    await prisma.conversation.create({
      data: { organizationId: orgA.id, connectionId: `iso-conn-${stamp}`, remoteJid: `iso-${stamp}@s.whatsapp.net` },
    });
    const convosB = await prisma.conversation.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      convosB.length === 0,
      "conversation list scoped to org B excludes org A's conversation",
    );

    // 9) Mass e-mail broadcasts and their recipients are tenant-scoped too.
    const broadcastA = await prisma.emailBroadcast.create({
      data: {
        organizationId: orgA.id,
        subject: `ISO-EB-A-${stamp}`,
        html: "<p>x</p>",
        createdById: userA.id,
      },
    });
    await prisma.emailBroadcastRecipient.create({
      data: {
        organizationId: orgA.id,
        broadcastId: broadcastA.id,
        email: `iso-${stamp}@example.com`,
        batchNo: 0,
      },
    });
    const broadcastsB = await prisma.emailBroadcast.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      broadcastsB.length === 0,
      "email broadcast list scoped to org B excludes org A's broadcast",
    );
    const recipientsB = await prisma.emailBroadcastRecipient.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      recipientsB.length === 0,
      "email recipient list scoped to org B excludes org A's recipient",
    );

    // 10) The suppression list is per org: an address blocked in A is still
    // free in B (the unique key is [organizationId, email]).
    const blockedEmail = `iso-block-${stamp}@example.com`;
    await prisma.emailSuppression.create({
      data: { organizationId: orgA.id, email: blockedEmail, reason: "UNSUBSCRIBED" },
    });
    const blockedInB = await prisma.emailSuppression.findMany({
      where: { organizationId: orgB.id, email: blockedEmail },
    });
    assert(
      blockedInB.length === 0,
      "an address suppressed in org A is not suppressed in org B",
    );

    // 11) Sender domains are per org, and a domain belongs to ONE org (unique).
    const senderDomain = `iso-${stamp}.example.com`;
    await prisma.emailSenderDomain.create({
      data: { organizationId: orgA.id, domain: senderDomain },
    });
    const domainsB = await prisma.emailSenderDomain.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      domainsB.length === 0,
      "sender domain list scoped to org B excludes org A's domain",
    );
    let duplicateRejected = false;
    try {
      await prisma.emailSenderDomain.create({
        data: { organizationId: orgB.id, domain: senderDomain },
      });
    } catch {
      duplicateRejected = true;
    }
    assert(duplicateRejected, "the same sender domain cannot be assigned to a second org");

    // 12) Task board columns are per org.
    await prisma.taskBoardColumn.create({
      data: { organizationId: orgA.id, name: "ISO", order: 0, isEntrance: true },
    });
    const columnsB = await prisma.taskBoardColumn.findMany({
      where: { organizationId: orgB.id },
    });
    assert(columnsB.length === 0, "task board columns scoped to org B exclude org A's column");

    // 13) E-mail signatures are per org.
    await prisma.emailSignature.create({
      data: { organizationId: orgA.id, name: "ISO", kind: "TEXT", html: "<p>A</p>" },
    });
    const signaturesB = await prisma.emailSignature.findMany({
      where: { organizationId: orgB.id },
    });
    assert(signaturesB.length === 0, "e-mail signatures scoped to org B exclude org A's signature");

    // 14) Microsoft sending accounts are per org.
    await prisma.emailSenderAccount.create({
      data: {
        organizationId: orgA.id,
        provider: "MICROSOFT",
        email: "iso@a.test",
        accountKind: "work",
        credentials: "x",
        connectedById: "iso",
      },
    });
    const accountsB = await prisma.emailSenderAccount.findMany({
      where: { organizationId: orgB.id },
    });
    assert(accountsB.length === 0, "e-mail sender accounts scoped to org B exclude org A's account");

    // 15) One sending account per provider per org: A has a Microsoft (from 14),
    // a Google and an SMTP account side by side, a second Google or SMTP one is
    // refused, and B still sees none of them.
    const googleAccountA = await prisma.emailSenderAccount.create({
      data: {
        organizationId: orgA.id,
        provider: "GOOGLE",
        email: "iso@a.test",
        accountKind: "work",
        credentials: "x",
        connectedById: "iso",
      },
    });
    const smtpAccountA = await prisma.emailSenderAccount.create({
      data: {
        organizationId: orgA.id,
        provider: "SMTP",
        email: "iso@a.test",
        accountKind: "smtp",
        credentials: "x",
        connectedById: "iso",
        hourlyLimit: 100,
        dailyLimit: 500,
      },
    });
    const providersA = await prisma.emailSenderAccount.findMany({
      where: { organizationId: orgA.id },
      select: { provider: true },
    });
    assert(
      providersA.map((a) => a.provider).sort().join(",") === "GOOGLE,MICROSOFT,SMTP",
      "org A holds one Microsoft, one Google and one SMTP sending account at once",
    );
    const accountsBAfterSmtp = await prisma.emailSenderAccount.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      accountsBAfterSmtp.length === 0,
      "e-mail sender accounts scoped to org B stay empty with Microsoft, Google and SMTP in org A",
    );
    const googleLookup = await prisma.emailSenderAccount.findFirst({
      where: { organizationId: orgA.id, provider: "GOOGLE" },
      select: { id: true, provider: true },
    });
    assert(
      googleLookup?.id === googleAccountA.id && googleLookup.provider === "GOOGLE",
      "the sender account lookup by provider GOOGLE returns the Google account",
    );
    let secondGoogleCode: string | undefined;
    try {
      await prisma.emailSenderAccount.create({
        data: {
          organizationId: orgA.id,
          provider: "GOOGLE",
          email: "iso2@a.test",
          accountKind: "work",
          credentials: "x",
          connectedById: "iso",
        },
      });
    } catch (error) {
      secondGoogleCode = (error as { code?: string }).code;
    }
    assert(secondGoogleCode === "P2002", "a second Google sending account in the same org is refused (P2002)");
    const smtpLookup = await prisma.emailSenderAccount.findFirst({
      where: { organizationId: orgA.id, provider: "SMTP" },
      select: { id: true, provider: true, hourlyLimit: true, dailyLimit: true },
    });
    assert(
      smtpLookup?.id === smtpAccountA.id &&
        smtpLookup.provider === "SMTP" &&
        smtpLookup.hourlyLimit === 100 &&
        smtpLookup.dailyLimit === 500,
      "the sender account lookup by provider SMTP returns the SMTP account with both limits",
    );
    const limitsOfOthers = await prisma.emailSenderAccount.findMany({
      where: { organizationId: orgA.id, provider: { in: ["MICROSOFT", "GOOGLE"] } },
      select: { hourlyLimit: true, dailyLimit: true },
    });
    assert(
      limitsOfOthers.length === 2 && limitsOfOthers.every((a) => a.hourlyLimit === null && a.dailyLimit === null),
      "the Microsoft and Google accounts keep the SMTP-only limits empty",
    );
    let secondSmtpCode: string | undefined;
    try {
      await prisma.emailSenderAccount.create({
        data: {
          organizationId: orgA.id,
          provider: "SMTP",
          email: "iso2@a.test",
          accountKind: "smtp",
          credentials: "x",
          connectedById: "iso",
        },
      });
    } catch (error) {
      secondSmtpCode = (error as { code?: string }).code;
    }
    assert(secondSmtpCode === "P2002", "a second SMTP sending account in the same org is refused (P2002)");

    // 16) WhatsApp group-add runs and their items are per org, and a contact
    // enters a run only once (the unique key is [runId, contactId]).
    const groupRunA = await prisma.whatsappGroupAddRun.create({
      data: {
        organizationId: orgA.id,
        connectionId: `iso-conn-${stamp}`,
        senderKey: `iso-sender-${stamp}`,
        createdById: userA.id,
        groupJid: `iso-${stamp}@g.us`,
        groupName: `ISO-GRP-A-${stamp}`,
        inviteText: "x",
      },
    });
    await prisma.whatsappGroupAddItem.create({
      data: {
        organizationId: orgA.id,
        runId: groupRunA.id,
        contactId: `iso-contact-${stamp}`,
        contactName: `ISO-CT-A-${stamp}`,
        position: 0,
        senderKey: `iso-sender-${stamp}`,
      },
    });
    const groupRunsB = await prisma.whatsappGroupAddRun.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      groupRunsB.length === 0,
      "group-add run list scoped to org B excludes org A's run",
    );
    const groupItemsB = await prisma.whatsappGroupAddItem.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      groupItemsB.length === 0,
      "group-add item list scoped to org B excludes org A's item",
    );
    let secondItemCode: string | undefined;
    try {
      await prisma.whatsappGroupAddItem.create({
        data: {
          organizationId: orgA.id,
          runId: groupRunA.id,
          contactId: `iso-contact-${stamp}`,
          contactName: `ISO-CT-A2-${stamp}`,
          position: 1,
          senderKey: `iso-sender-${stamp}`,
        },
      });
    } catch (error) {
      secondItemCode = (error as { code?: string }).code;
    }
    assert(
      secondItemCode === "P2002",
      "the same contact twice in one group-add run is refused (P2002)",
    );

    // 17) Contact-folder links are per org, and a contact sits in a folder once.
    const folderA = await prisma.contactFolder.create({
      data: { organizationId: orgA.id, name: `ISO-FOLDER-A-${stamp}` },
    });
    const folderB = await prisma.contactFolder.create({
      data: { organizationId: orgB.id, name: `ISO-FOLDER-B-${stamp}` },
    });
    const contactA = await prisma.contact.create({
      data: { organizationId: orgA.id, name: `ISO-CT-A-${stamp}` },
    });
    const contactB = await prisma.contact.create({
      data: { organizationId: orgB.id, name: `ISO-CT-B-${stamp}` },
    });
    const linkA = await prisma.contactFolderLink.create({
      data: { organizationId: orgA.id, contactId: contactA.id, folderId: folderA.id },
    });
    await prisma.contactFolderLink.create({
      data: { organizationId: orgB.id, contactId: contactB.id, folderId: folderB.id },
    });
    const linksOfA = await prisma.contactFolderLink.findMany({
      where: { organizationId: orgA.id },
    });
    assert(
      linksOfA.length === 1 && linksOfA[0].id === linkA.id,
      "a contact-folder link read scoped by org A returns only org A's link",
    );
    const wrongLinkUpdate = await prisma.contactFolderLink.updateMany({
      where: { id: linkA.id, organizationId: orgB.id },
      data: { folderId: folderB.id },
    });
    assert(
      wrongLinkUpdate.count === 0,
      "a contact-folder link updateMany with the wrong org affects 0 rows",
    );
    const wrongLinkDelete = await prisma.contactFolderLink.deleteMany({
      where: { id: linkA.id, organizationId: orgB.id },
    });
    assert(
      wrongLinkDelete.count === 0,
      "a contact-folder link deleteMany with the wrong org affects 0 rows",
    );
    let duplicateLinkCode: string | undefined;
    try {
      await prisma.contactFolderLink.create({
        data: { organizationId: orgA.id, contactId: contactA.id, folderId: folderA.id },
      });
    } catch (error) {
      duplicateLinkCode = (error as { code?: string }).code;
    }
    assert(duplicateLinkCode === "P2002", "the same contact twice in one folder is refused (P2002)");

    // 18) Official WhatsApp (Cloud API) conversations are tenant-scoped too.
    const cloudNumber = await prisma.whatsappCloudNumber.create({
      data: {
        organizationId: orgA.id,
        ownerId: userA.id,
        phoneNumberId: `iso-pn-${stamp}`,
        wabaId: `iso-waba-${stamp}`,
        accessTokenEnc: "iso-not-a-token",
      },
    });
    await prisma.whatsappCloudConversation.create({
      data: { organizationId: orgA.id, numberId: cloudNumber.id, waId: `iso${stamp}` },
    });
    const cloudConvosB = await prisma.whatsappCloudConversation.findMany({
      where: { organizationId: orgB.id },
    });
    assert(
      cloudConvosB.length === 0,
      "official WhatsApp conversation list scoped to org B excludes org A's",
    );

    // 19) Obras and their files are tenant-scoped too; the same code may exist in two companies.
    const obraA = await prisma.obra.create({
      data: { organizationId: orgA.id, code: "0001/26", name: `ISO-OBRA-A-${stamp}` },
    });
    await prisma.obra.create({
      data: { organizationId: orgB.id, code: "0001/26", name: `ISO-OBRA-B-${stamp}` },
    });
    await prisma.obraFile.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        kind: "DOCUMENT",
        name: "a.pdf",
        mime: "application/pdf",
        size: 1,
        url: "private:iso/a.pdf",
      },
    });
    const obrasB = await prisma.obra.findMany({ where: { organizationId: orgB.id } });
    assert(
      obrasB.length === 1 && obrasB[0].name === `ISO-OBRA-B-${stamp}`,
      "obra list scoped to org B excludes org A's obra (same code in both)",
    );
    const obraFilesB = await prisma.obraFile.findMany({ where: { organizationId: orgB.id } });
    assert(obraFilesB.length === 0, "obra file list scoped to org B excludes org A's file");
    const wrongObraUpdate = await prisma.obra.updateMany({
      where: { id: obraA.id, organizationId: orgB.id },
      data: { name: "HACKED" },
    });
    assert(wrongObraUpdate.count === 0, "updating org A's obra with org B filter affects 0 rows");

    // 20) RDOs, their lines and the status history are tenant-scoped too.
    const rdoA = await prisma.rdo.create({
      data: { organizationId: orgA.id, obraId: obraA.id, number: 1, date: new Date("2026-12-01T00:00:00Z") },
    });
    await prisma.rdoLabor.create({ data: { organizationId: orgA.id, rdoId: rdoA.id, role: "Pedreiro", quantity: 3 } });
    await prisma.rdoEquipment.create({
      data: { organizationId: orgA.id, rdoId: rdoA.id, name: "Betoneira", quantity: 1 },
    });
    await prisma.statusTransition.create({
      data: { organizationId: orgA.id, entity: "Rdo", entityId: rdoA.id, from: "DRAFT", to: "SUBMITTED" },
    });
    const rdoCounts: [string, number][] = [
      ["RDO", await prisma.rdo.count({ where: { organizationId: orgB.id } })],
      ["RDO labor", await prisma.rdoLabor.count({ where: { organizationId: orgB.id } })],
      ["RDO equipment", await prisma.rdoEquipment.count({ where: { organizationId: orgB.id } })],
      ["status transition", await prisma.statusTransition.count({ where: { organizationId: orgB.id } })],
    ];
    for (const [label, count] of rdoCounts) {
      assert(count === 0, `${label} list scoped to org B excludes org A's rows`);
    }
    const wrongRdo = await prisma.rdo.updateMany({
      where: { id: rdoA.id, organizationId: orgB.id },
      data: { status: "APPROVED" },
    });
    assert(wrongRdo.count === 0, "approving org A's RDO with org B filter affects 0 rows");

    // 21) An RDO photo is tenant-scoped, and a removal with org B's filter touches nothing.
    const photoA = await prisma.obraFile.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        rdoId: rdoA.id,
        kind: "PHOTO",
        name: "f.jpg",
        mime: "image/jpeg",
        size: 1,
        url: "private:iso/f.jpg",
      },
    });
    const photosB = await prisma.obraFile.count({ where: { organizationId: orgB.id, kind: "PHOTO" } });
    assert(photosB === 0, "RDO photo list scoped to org B excludes org A's photo");
    const wrongRemoval = await prisma.obraFile.updateMany({
      where: { id: photoA.id, organizationId: orgB.id },
      data: { deletedAt: new Date() },
    });
    assert(wrongRemoval.count === 0, "removing org A's photo with org B filter affects 0 rows");

    // 22) Occurrences are tenant-scoped, and so are their photos.
    const occA = await prisma.obraOccurrence.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        date: new Date("2026-12-01T00:00:00Z"),
        kind: "WEATHER",
        description: "Chuva",
      },
    });
    await prisma.obraFile.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        occurrenceId: occA.id,
        kind: "PHOTO",
        name: "o.jpg",
        mime: "image/jpeg",
        size: 1,
        url: "private:iso/o.jpg",
      },
    });
    const occB = await prisma.obraOccurrence.count({ where: { organizationId: orgB.id } });
    assert(occB === 0, "occurrence list scoped to org B excludes org A's occurrence");
    const wrongResolve = await prisma.obraOccurrence.updateMany({
      where: { id: occA.id, organizationId: orgB.id },
      data: { resolvedAt: new Date() },
    });
    assert(wrongResolve.count === 0, "resolving org A's occurrence with org B filter affects 0 rows");

    // 23) A task, an entry and a purchase linked to org A's obra: the obra's numbers with org B's filter count nothing.
    await prisma.task.create({ data: { organizationId: orgA.id, title: `ISO-TASK-${stamp}`, obraId: obraA.id } });
    await prisma.financeEntry.create({
      data: {
        organizationId: orgA.id,
        type: "EXPENSE",
        description: `ISO-ENTRY-${stamp}`,
        amount: 10,
        dueDate: new Date("2026-12-01T00:00:00Z"),
        obraId: obraA.id,
      },
    });
    await prisma.purchaseOrder.create({ data: { organizationId: orgA.id, obraId: obraA.id } });
    const obraLinksB: [string, number][] = [
      ["task", await prisma.task.count({ where: { organizationId: orgB.id, obraId: obraA.id } })],
      ["finance entry", await prisma.financeEntry.count({ where: { organizationId: orgB.id, obraId: obraA.id } })],
      ["purchase order", await prisma.purchaseOrder.count({ where: { organizationId: orgB.id, obraId: obraA.id } })],
    ];
    for (const [label, count] of obraLinksB) {
      assert(count === 0, `${label} rows of org A's obra counted with org B filter: 0`);
    }

    // 24) The schedule of an obra (etapa 2 §5) is tenant-scoped.
    const actA = await prisma.obraActivity.create({
      data: { organizationId: orgA.id, obraId: obraA.id, position: 1, name: "Fundação" },
    });
    const leafA = await prisma.obraActivity.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        parentId: actA.id,
        position: 1,
        name: "Estacas",
        startDate: new Date("2026-12-01T00:00:00Z"),
        endDate: new Date("2026-12-05T00:00:00Z"),
        budget: 10,
      },
    });
    const activitiesB = await prisma.obraActivity.count({ where: { organizationId: orgB.id } });
    assert(activitiesB === 0, "schedule items scoped to org B exclude org A's");
    const wrongActivity = await prisma.obraActivity.updateMany({
      where: { id: actA.id, organizationId: orgB.id },
      data: { name: "x" },
    });
    assert(wrongActivity.count === 0, "editing org A's schedule item with org B filter affects 0 rows");

    // 25) The progress lines of an RDO (etapa 2 §2) are tenant-scoped.
    await prisma.rdoProgress.create({
      data: { organizationId: orgA.id, rdoId: rdoA.id, activityId: leafA.id, percent: 40 },
    });
    const progressB = await prisma.rdoProgress.count({ where: { organizationId: orgB.id } });
    assert(progressB === 0, "RDO progress lines scoped to org B exclude org A's");
    const wrongProgress = await prisma.rdoProgress.updateMany({
      where: { rdoId: rdoA.id, organizationId: orgB.id },
      data: { percent: 100 },
    });
    assert(wrongProgress.count === 0, "changing org A's RDO progress with org B filter affects 0 rows");

    // 26) The purchase approval policy (etapa 3 §3) is tenant-scoped: one per company, invisible to another.
    await prisma.purchaseApprovalPolicy.create({
      data: { organizationId: orgA.id, limit: 1000, managerIds: [userA.id], directorIds: [] },
    });
    const policyB = await prisma.purchaseApprovalPolicy.count({ where: { organizationId: orgB.id } });
    assert(policyB === 0, "approval policy scoped to org B excludes org A's");
    const wrongPolicy = await prisma.purchaseApprovalPolicy.updateMany({
      where: { organizationId: orgB.id },
      data: { limit: 1 },
    });
    assert(wrongPolicy.count === 0, "changing the approval policy with org B filter affects 0 rows");

    // 27) Purchase requests (etapa 3 §1) and their lines are tenant-scoped.
    const requestA = await prisma.purchaseRequest.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        activityId: leafA.id,
        code: "0001/26",
        title: "Cimento",
        items: {
          create: [
            { organizationId: orgA.id, position: 1, description: "Cimento CP-II", quantity: 10, unit: "saco" },
          ],
        },
      },
      select: { id: true },
    });
    const requestsB = await prisma.purchaseRequest.count({ where: { organizationId: orgB.id } });
    assert(requestsB === 0, "purchase requests scoped to org B exclude org A's");
    const requestItemsB = await prisma.purchaseRequestItem.count({ where: { organizationId: orgB.id } });
    assert(requestItemsB === 0, "purchase request lines scoped to org B exclude org A's");
    const wrongRequest = await prisma.purchaseRequest.updateMany({
      where: { id: requestA.id, organizationId: orgB.id },
      data: { title: "x" },
    });
    assert(wrongRequest.count === 0, "editing org A's purchase request with org B filter affects 0 rows");
    const wrongRequestItems = await prisma.purchaseRequestItem.updateMany({
      where: { requestId: requestA.id, organizationId: orgB.id },
      data: { description: "x" },
    });
    assert(wrongRequestItems.count === 0, "editing org A's purchase request lines with org B filter affects 0 rows");

    // 28) The SINAPI tables (Orçamentos 7b) are tenant-scoped: the same month, state and regime may exist in two
    // companies, and a price is filtered by its own organizationId, not only through its table.
    const sinapiMonth = new Date("2026-10-01T00:00:00Z");
    const sinapiImportA = await prisma.sinapiImport.create({
      data: { organizationId: orgA.id, month: sinapiMonth, ufs: ["SP"], regimes: ["ONERADO"], status: "READY" },
    });
    const sinapiImportB = await prisma.sinapiImport.create({
      data: { organizationId: orgB.id, month: sinapiMonth, ufs: ["SP"], regimes: ["ONERADO"], status: "READY" },
    });
    const sinapiTableA = await prisma.sinapiTable.create({
      data: {
        organizationId: orgA.id,
        month: sinapiMonth,
        uf: "SP",
        regime: "ONERADO",
        importId: sinapiImportA.id,
        ready: true,
      },
    });
    await prisma.sinapiTable.create({
      data: {
        organizationId: orgB.id,
        month: sinapiMonth,
        uf: "SP",
        regime: "ONERADO",
        importId: sinapiImportB.id,
        ready: true,
      },
    });
    await prisma.sinapiPrice.create({
      data: { organizationId: orgA.id, tableId: sinapiTableA.id, kind: "INPUT", code: "00001", value: "10.00" },
    });
    await prisma.sinapiItem.create({
      data: {
        organizationId: orgA.id,
        month: sinapiMonth,
        kind: "INPUT",
        code: "00001",
        description: "ISO",
        unit: "UN",
        importId: sinapiImportA.id,
      },
    });
    await prisma.sinapiRecipeLine.create({
      data: {
        organizationId: orgA.id,
        month: sinapiMonth,
        compositionCode: "90000",
        position: 1,
        kind: "INPUT",
        itemCode: "00001",
        coefficient: "1.2345678",
        importId: sinapiImportA.id,
      },
    });
    await prisma.budgetSettings.create({
      data: { organizationId: orgA.id, lastUfs: ["SP"], lastRegimes: ["ONERADO"] },
    });
    const sinapiTablesB = await prisma.sinapiTable.findMany({ where: { organizationId: orgB.id } });
    assert(
      sinapiTablesB.length === 1 && sinapiTablesB[0].importId === sinapiImportB.id,
      "SINAPI table list scoped to org B excludes org A's (same month, state and regime)",
    );
    const sinapiPricesWithB = await prisma.sinapiPrice.findMany({
      where: { organizationId: orgB.id, tableId: sinapiTableA.id },
    });
    assert(sinapiPricesWithB.length === 0, "org A's SINAPI prices read with org B filter return nothing");
    const [sinapiItemsB, sinapiRecipeB, sinapiImportsB, budgetSettingsB] = await Promise.all([
      prisma.sinapiItem.count({ where: { organizationId: orgB.id, month: sinapiMonth } }),
      prisma.sinapiRecipeLine.count({ where: { organizationId: orgB.id, month: sinapiMonth } }),
      prisma.sinapiImport.count({ where: { organizationId: orgB.id } }),
      prisma.budgetSettings.count({ where: { organizationId: orgB.id } }),
    ]);
    assert(
      sinapiItemsB === 0 && sinapiRecipeB === 0 && sinapiImportsB === 1 && budgetSettingsB === 0,
      "SINAPI catalog, recipes, imports and settings scoped to org B exclude org A's",
    );
    const wrongSinapiUpdate = await prisma.sinapiTable.updateMany({
      where: { id: sinapiTableA.id, organizationId: orgB.id },
      data: { ready: false },
    });
    assert(wrongSinapiUpdate.count === 0, "updating org A's SINAPI table with org B filter affects 0 rows");

    // 29) The budgets (Orçamentos 7c) are tenant-scoped: the budget, its versions, its lines and its adjusted prices,
    // and the same code may exist in two companies. A budget's CRM link is resolved only inside the company, as
    // createBudget and the budget page do (plan 7c-1, D5): org A's company and contact looked up with org B's filter
    // are not found.
    const budgetA = await prisma.budget.create({
      data: { organizationId: orgA.id, code: "0001/26", seqYear: 2026, seqNumber: 1, title: "Casa térrea" },
    });
    await prisma.budget.create({
      data: { organizationId: orgB.id, code: "0001/26", seqYear: 2026, seqNumber: 1, title: "Galpão" },
    });
    const budgetVersionA = await prisma.budgetVersion.create({
      data: {
        organizationId: orgA.id,
        budgetId: budgetA.id,
        number: 1,
        sinapiTableId: sinapiTableA.id,
        bdi: "25.00",
        tax: "8.65",
      },
    });
    const budgetGroupA = await prisma.budgetNode.create({
      data: { organizationId: orgA.id, versionId: budgetVersionA.id, position: 1, depth: 1, kind: "GROUP", name: "Fundação" },
    });
    await prisma.budgetNode.create({
      data: {
        organizationId: orgA.id,
        versionId: budgetVersionA.id,
        parentId: budgetGroupA.id,
        position: 1,
        depth: 2,
        kind: "FREE",
        name: "Projeto estrutural",
        unit: "un",
        quantity: "1.000",
        unitCost: "1500.00",
      },
    });
    await prisma.budgetInputPrice.create({
      data: { organizationId: orgA.id, versionId: budgetVersionA.id, code: "00001", price: "12.00" },
    });
    const [budgetsB, budgetVersionsB, budgetNodesB, budgetInputPricesB] = await Promise.all([
      prisma.budget.findMany({ where: { organizationId: orgB.id } }),
      prisma.budgetVersion.count({ where: { organizationId: orgB.id } }),
      prisma.budgetNode.count({ where: { organizationId: orgB.id } }),
      prisma.budgetInputPrice.count({ where: { organizationId: orgB.id } }),
    ]);
    assert(
      budgetsB.length === 1 &&
        budgetsB[0].title === "Galpão" &&
        budgetVersionsB === 0 &&
        budgetNodesB === 0 &&
        budgetInputPricesB === 0,
      "budgets, versions, lines and adjusted prices scoped to org B exclude org A's",
    );
    const wrongBudgetVersion = await prisma.budgetVersion.updateMany({
      where: { id: budgetVersionA.id, organizationId: orgB.id },
      data: { version: { increment: 1 } },
    });
    assert(wrongBudgetVersion.count === 0, "editing org A's budget version with org B filter affects 0 rows");
    const [companyAForB, contactAForB] = await Promise.all([
      prisma.company.findFirst({ where: { id: companyA.id, organizationId: orgB.id }, select: { id: true } }),
      prisma.contact.findFirst({ where: { id: contactA.id, organizationId: orgB.id }, select: { id: true } }),
    ]);
    assert(
      companyAForB === null && contactAForB === null,
      "a budget's CRM link to org A's company or contact does not resolve for org B",
    );

    // 30) The client's contract (Obras etapa 5) is tenant-scoped: the contract, its amendments, installments,
    // measurements and their lines.
    const contractA = await prisma.obraContract.create({
      data: { organizationId: orgA.id, obraId: obraA.id, kind: "DATES", originalValue: "1000.00" },
    });
    const amendmentA = await prisma.obraContractAmendment.create({
      data: {
        organizationId: orgA.id,
        contractId: contractA.id,
        number: 1,
        date: new Date("2026-12-10T00:00:00Z"),
        reason: "Prazo",
      },
    });
    await prisma.obraContractInstallment.create({
      data: {
        organizationId: orgA.id,
        contractId: contractA.id,
        amendmentId: amendmentA.id,
        number: 1,
        dueDate: new Date("2026-12-20T00:00:00Z"),
        amount: "1000.00",
      },
    });
    const measurementA = await prisma.obraMeasurement.create({
      data: { organizationId: orgA.id, contractId: contractA.id, number: 1, cutoffDate: new Date("2026-12-15T00:00:00Z") },
    });
    await prisma.obraMeasurementLine.create({
      data: {
        organizationId: orgA.id,
        measurementId: measurementA.id,
        activityId: leafA.id,
        share: "1000.00",
        prevPercent: 0,
        percent: 40,
        amount: "400.00",
      },
    });
    const contractRowsB = await Promise.all([
      prisma.obraContract.count({ where: { organizationId: orgB.id } }),
      prisma.obraContractAmendment.count({ where: { organizationId: orgB.id } }),
      prisma.obraContractInstallment.count({ where: { organizationId: orgB.id } }),
      prisma.obraMeasurement.count({ where: { organizationId: orgB.id } }),
      prisma.obraMeasurementLine.count({ where: { organizationId: orgB.id } }),
    ]);
    assert(
      contractRowsB.every((n) => n === 0),
      "contracts, amendments, installments, measurements and lines scoped to org B exclude org A's",
    );
    const wrongContract = await prisma.obraContract.updateMany({
      where: { id: contractA.id, organizationId: orgB.id },
      data: { version: { increment: 1 } },
    });
    assert(wrongContract.count === 0, "editing org A's contract with org B filter affects 0 rows");
    const wrongInstallments = await prisma.obraContractInstallment.updateMany({
      where: { contractId: contractA.id, organizationId: orgB.id },
      data: { amount: "1.00" },
    });
    assert(wrongInstallments.count === 0, "editing org A's installments with org B filter affects 0 rows");

    // 31) A receivable of org A's contract is not counted with org B's filter (obraContractId is only the id).
    await prisma.financeEntry.create({
      data: {
        organizationId: orgA.id,
        type: "INCOME",
        description: "Contrato da obra 0001/26 · parcela 1",
        amount: "1000.00",
        dueDate: new Date("2026-12-20T00:00:00Z"),
        obraId: obraA.id,
        obraContractId: contractA.id,
      },
    });
    const contractEntriesB = await prisma.financeEntry.count({
      where: { organizationId: orgB.id, obraContractId: contractA.id },
    });
    assert(contractEntriesB === 0, "org A's contract receivables counted with org B filter: 0");

    console.log("\n✅ Tenant isolation: all checks passed.");
  } finally {
    // Cleanup. Companies/connections carry organizationId (no FK cascade from
    // org), so remove them explicitly before the orgs.
    await prisma.statusTransition.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // Budgets (case 29) before the SINAPI tables: budget_versions.sinapiTableId → sinapi_tables is RESTRICT. The lines
    // and the adjusted prices go with their version, and the versions with their budget (onDelete: Cascade).
    // The obras keep their place below; their link to a budget version (plan 7e, RESTRICT) is released first.
    await prisma.obra.updateMany({ where: { organizationId: { in: created.orgs } }, data: { budgetVersionId: null } });
    await prisma.budget.deleteMany({ where: { organizationId: { in: created.orgs } } });
    // SINAPI (case 28): the prices first (they would go with their table, onDelete: Cascade); the rest has no FK.
    await prisma.sinapiPrice.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiTable.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiRecipeLine.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiItem.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiImport.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.budgetSettings.deleteMany({ where: { organizationId: { in: created.orgs } } });
    // Photos first: obra_files.rdoId → rdos is RESTRICT.
    await prisma.obraFile.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // Then the occurrences and the RDOs (RDO lines and progress go with their RDO, onDelete: Cascade).
    await prisma.obraOccurrence.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.rdo.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // The rows linked to an obra (case 23): only the id, no FK, so any order works.
    await prisma.task.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.financeEntry.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.purchaseApprovalPolicy.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.purchaseOrder.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // After the purchases (purchase_order_items.requestItemId → request lines is RESTRICT) and before the obra and the
    // schedule (the request points at both, RESTRICT); its lines go with it (onDelete: Cascade).
    await prisma.purchaseRequest.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // The client's contracts before the schedule and the obra (Obras 8a): a contract holds its obra and a measurement
    // line its activity (both RESTRICT); amendments, installments, measurements and lines go in cascade.
    await prisma.obraContract.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // The schedule: one deleteMany of the whole tree passes the RESTRICT parent link; the link is cut first anyway,
    // as defense (as importSchedule does).
    await prisma.obraActivity.updateMany({
      where: { organizationId: { in: created.orgs } },
      data: { parentId: null },
    });
    await prisma.obraActivity.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.obra.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // Cascades to whatsapp_cloud_conversations (and their messages).
    await prisma.whatsappCloudNumber.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // Group-add items go with their run (onDelete: Cascade).
    await prisma.whatsappGroupAddRun.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.emailSignature.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.taskBoardColumn.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.emailSenderDomain.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.emailSuppression.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.emailSenderAccount.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    // Recipients go with their broadcast (onDelete: Cascade).
    await prisma.emailBroadcast.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.conversation.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.extractionJob.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.campaign.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.integrationConnection.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.contactFolderLink.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.contact.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.contactFolder.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.company.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.membership.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.organization.deleteMany({ where: { id: { in: created.orgs } } });
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
