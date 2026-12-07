-- CreateEnum
CREATE TYPE "PurchaseRequestStatus" AS ENUM ('OPEN', 'REFUSED', 'CLOSED', 'CANCELED');

-- AlterTable
ALTER TABLE "purchase_order_items" ADD COLUMN     "requestItemId" TEXT;

-- CreateTable
CREATE TABLE "purchase_requests" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "obraId" TEXT NOT NULL,
    "activityId" TEXT,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "neededBy" DATE,
    "notes" TEXT,
    "status" "PurchaseRequestStatus" NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_request_items" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit" TEXT,

    CONSTRAINT "purchase_request_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_requests_organizationId_obraId_idx" ON "purchase_requests"("organizationId", "obraId");

-- CreateIndex
CREATE INDEX "purchase_requests_organizationId_status_idx" ON "purchase_requests"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_requests_organizationId_code_key" ON "purchase_requests"("organizationId", "code");

-- CreateIndex
CREATE INDEX "purchase_request_items_organizationId_requestId_idx" ON "purchase_request_items"("organizationId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_items_requestItemId_key" ON "purchase_order_items"("requestItemId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_organizationId_code_key" ON "purchase_orders"("organizationId", "code");

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_requestItemId_fkey" FOREIGN KEY ("requestItemId") REFERENCES "purchase_request_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_obraId_fkey" FOREIGN KEY ("obraId") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "obra_activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_request_items" ADD CONSTRAINT "purchase_request_items_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "purchase_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

