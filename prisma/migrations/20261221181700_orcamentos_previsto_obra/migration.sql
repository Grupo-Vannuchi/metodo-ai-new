-- AlterTable
ALTER TABLE "obras" ADD COLUMN     "budgetVersionId" TEXT;

-- CreateIndex
CREATE INDEX "obras_budgetVersionId_idx" ON "obras"("budgetVersionId");

-- AddForeignKey
ALTER TABLE "obras" ADD CONSTRAINT "obras_budgetVersionId_fkey" FOREIGN KEY ("budgetVersionId") REFERENCES "budget_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
