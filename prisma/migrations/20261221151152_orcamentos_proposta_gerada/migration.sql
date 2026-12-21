-- AlterTable
ALTER TABLE "proposal_items" ADD COLUMN     "unit" TEXT,
ALTER COLUMN "quantity" SET DATA TYPE DECIMAL(15,3);

-- AlterTable
ALTER TABLE "proposals" ADD COLUMN     "budgetVersionId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "proposals_budgetVersionId_key" ON "proposals"("budgetVersionId");

-- AddForeignKey
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_budgetVersionId_fkey" FOREIGN KEY ("budgetVersionId") REFERENCES "budget_versions"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
