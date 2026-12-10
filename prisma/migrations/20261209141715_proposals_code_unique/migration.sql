-- Proposals: the (company, year, number) index becomes unique, as the second net under the lock of
-- takeProposalNumber (src/lib/crm/proposal-code.ts). Rows with a NULL seqYear never collide.

-- DropIndex
DROP INDEX "proposals_organizationId_seqYear_seqNumber_idx";

-- CreateIndex
CREATE UNIQUE INDEX "proposals_organizationId_seqYear_seqNumber_key" ON "proposals"("organizationId", "seqYear", "seqNumber");
