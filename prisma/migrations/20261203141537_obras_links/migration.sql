-- AlterTable
ALTER TABLE "finance_entries" ADD COLUMN     "obraId" TEXT;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "obraId" TEXT;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "obraId" TEXT;

-- CreateIndex
CREATE INDEX "finance_entries_organizationId_obraId_idx" ON "finance_entries"("organizationId", "obraId");

-- CreateIndex
CREATE INDEX "purchase_orders_organizationId_obraId_idx" ON "purchase_orders"("organizationId", "obraId");

-- CreateIndex
CREATE INDEX "tasks_organizationId_obraId_idx" ON "tasks"("organizationId", "obraId");
