-- CreateEnum
CREATE TYPE "BudgetVersionStatus" AS ENUM ('DRAFT', 'APPROVED');

-- CreateEnum
CREATE TYPE "BudgetNodeKind" AS ENUM ('GROUP', 'COMPOSITION', 'INPUT', 'FREE');

-- AlterTable
ALTER TABLE "budget_settings" ADD COLUMN     "bdi" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tax" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "budgets" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "seqYear" INTEGER NOT NULL,
    "seqNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "opportunityId" TEXT,
    "companyId" TEXT,
    "contactId" TEXT,
    "clientName" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_versions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "budgetId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "BudgetVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "sinapiTableId" TEXT NOT NULL,
    "bdi" DECIMAL(5,2) NOT NULL,
    "tax" DECIMAL(5,2) NOT NULL,
    "totalCost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "totalPrice" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budget_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_nodes" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "parentId" TEXT,
    "position" INTEGER NOT NULL,
    "depth" INTEGER NOT NULL,
    "kind" "BudgetNodeKind" NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "quantity" DECIMAL(14,3),
    "unitCost" DECIMAL(14,2),
    "noCost" BOOLEAN NOT NULL DEFAULT false,
    "notFound" BOOLEAN NOT NULL DEFAULT false,
    "unitPrice" DECIMAL(14,2),
    "totalCost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "totalPrice" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budget_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_input_prices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budget_input_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "budgets_organizationId_createdAt_idx" ON "budgets"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "budgets_organizationId_code_key" ON "budgets"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "budgets_organizationId_seqYear_seqNumber_key" ON "budgets"("organizationId", "seqYear", "seqNumber");

-- CreateIndex
CREATE INDEX "budget_versions_organizationId_budgetId_idx" ON "budget_versions"("organizationId", "budgetId");

-- CreateIndex
CREATE INDEX "budget_versions_organizationId_sinapiTableId_idx" ON "budget_versions"("organizationId", "sinapiTableId");

-- CreateIndex
CREATE UNIQUE INDEX "budget_versions_budgetId_number_key" ON "budget_versions"("budgetId", "number");

-- CreateIndex
CREATE INDEX "budget_nodes_organizationId_versionId_parentId_position_idx" ON "budget_nodes"("organizationId", "versionId", "parentId", "position");

-- CreateIndex
CREATE INDEX "budget_nodes_versionId_kind_code_idx" ON "budget_nodes"("versionId", "kind", "code");

-- CreateIndex
CREATE INDEX "budget_input_prices_organizationId_versionId_idx" ON "budget_input_prices"("organizationId", "versionId");

-- CreateIndex
CREATE UNIQUE INDEX "budget_input_prices_versionId_code_key" ON "budget_input_prices"("versionId", "code");

-- AddForeignKey
ALTER TABLE "budget_versions" ADD CONSTRAINT "budget_versions_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_versions" ADD CONSTRAINT "budget_versions_sinapiTableId_fkey" FOREIGN KEY ("sinapiTableId") REFERENCES "sinapi_tables"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_nodes" ADD CONSTRAINT "budget_nodes_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "budget_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_nodes" ADD CONSTRAINT "budget_nodes_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "budget_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_input_prices" ADD CONSTRAINT "budget_input_prices_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "budget_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
