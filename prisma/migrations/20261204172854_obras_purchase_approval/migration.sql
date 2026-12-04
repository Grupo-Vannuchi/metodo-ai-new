-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'PENDING_MANAGER';
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'PENDING_DIRECTOR';

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "purchase_approval_policies" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "limit" DECIMAL(14,2) NOT NULL,
    "managerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "directorIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_approval_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_approval_policies_organizationId_key" ON "purchase_approval_policies"("organizationId");
