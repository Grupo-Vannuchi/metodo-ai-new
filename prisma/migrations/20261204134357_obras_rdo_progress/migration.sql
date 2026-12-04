-- CreateTable
CREATE TABLE "rdo_progress" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rdoId" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "percent" INTEGER NOT NULL,

    CONSTRAINT "rdo_progress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rdo_progress_organizationId_activityId_idx" ON "rdo_progress"("organizationId", "activityId");

-- CreateIndex
CREATE UNIQUE INDEX "rdo_progress_rdoId_activityId_key" ON "rdo_progress"("rdoId", "activityId");

-- AddForeignKey
ALTER TABLE "rdo_progress" ADD CONSTRAINT "rdo_progress_rdoId_fkey" FOREIGN KEY ("rdoId") REFERENCES "rdos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rdo_progress" ADD CONSTRAINT "rdo_progress_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "obra_activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
