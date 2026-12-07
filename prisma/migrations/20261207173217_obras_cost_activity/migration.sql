-- AlterTable
ALTER TABLE "finance_entries" ADD COLUMN     "activityId" TEXT;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "activityId" TEXT;

-- CreateIndex
CREATE INDEX "finance_entries_organizationId_activityId_idx" ON "finance_entries"("organizationId", "activityId");

-- CreateIndex
CREATE INDEX "purchase_orders_organizationId_activityId_idx" ON "purchase_orders"("organizationId", "activityId");


-- Backfill (etapa 4 §6): a purchase generated from a request with an activity gets that activity (one request per
-- purchase: "Gerar compra" always creates a new one; lines from requests of two activities, which never happens, stay
-- without), while the purchase is still of the request's obra; then the expense posted from it, while the expense is
-- still of the purchase's obra. A canceled purchase lost its request links when canceled and stays without.
WITH src AS (
  SELECT poi."purchaseOrderId" AS id, poi."organizationId" AS org,
         min(pr."activityId") AS act, count(DISTINCT pr."activityId") AS n, min(pr."obraId") AS obra
  FROM "purchase_order_items" poi
  JOIN "purchase_request_items" pri ON pri."id" = poi."requestItemId" AND pri."organizationId" = poi."organizationId"
  JOIN "purchase_requests" pr ON pr."id" = pri."requestId" AND pr."organizationId" = pri."organizationId"
  WHERE pr."activityId" IS NOT NULL
  GROUP BY poi."purchaseOrderId", poi."organizationId"
)
UPDATE "purchase_orders" po
SET "activityId" = src.act
FROM src
WHERE po."id" = src.id AND po."organizationId" = src.org AND src.n = 1 AND po."obraId" = src.obra
  AND po."activityId" IS NULL;

UPDATE "finance_entries" fe
SET "activityId" = po."activityId"
FROM "purchase_orders" po
WHERE fe."purchaseOrderId" = po."id" AND fe."organizationId" = po."organizationId"
  AND po."activityId" IS NOT NULL AND fe."activityId" IS NULL AND fe."obraId" = po."obraId";
