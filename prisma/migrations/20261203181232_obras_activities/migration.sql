-- CreateTable
CREATE TABLE "obra_activities" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "obraId" TEXT NOT NULL,
    "parentId" TEXT,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE,
    "endDate" DATE,
    "budget" DECIMAL(14,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "obra_activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "obra_activities_organizationId_obraId_idx" ON "obra_activities"("organizationId", "obraId");

-- CreateIndex
CREATE INDEX "obra_activities_organizationId_parentId_idx" ON "obra_activities"("organizationId", "parentId");

-- AddForeignKey
ALTER TABLE "obra_activities" ADD CONSTRAINT "obra_activities_obraId_fkey" FOREIGN KEY ("obraId") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_activities" ADD CONSTRAINT "obra_activities_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "obra_activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
