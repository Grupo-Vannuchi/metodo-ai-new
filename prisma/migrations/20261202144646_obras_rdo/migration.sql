-- CreateEnum
CREATE TYPE "RdoStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED');

-- CreateEnum
CREATE TYPE "RdoWeather" AS ENUM ('CLEAR', 'CLOUDY', 'RAIN', 'STORM');

-- CreateTable
CREATE TABLE "rdos" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "obraId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "status" "RdoStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "weatherMorning" "RdoWeather",
    "weatherAfternoon" "RdoWeather",
    "weatherNight" "RdoWeather",
    "workableMorning" BOOLEAN,
    "workableAfternoon" BOOLEAN,
    "workableNight" BOOLEAN,
    "workStart" TEXT,
    "workEnd" TEXT,
    "productiveHours" DECIMAL(5,2),
    "activitiesDone" TEXT,
    "activitiesStopped" TEXT,
    "materialsReceived" TEXT,
    "materialsUsed" TEXT,
    "visits" TEXT,
    "comments" TEXT,
    "createdById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rdos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rdo_labor" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rdoId" TEXT NOT NULL,
    "supplierId" TEXT,
    "companyName" TEXT,
    "role" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "rdo_labor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rdo_equipment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rdoId" TEXT NOT NULL,
    "assetId" TEXT,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "hours" DECIMAL(5,2),

    CONSTRAINT "rdo_equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_transitions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "from" TEXT,
    "to" TEXT NOT NULL,
    "userId" TEXT,
    "note" TEXT,
    "snapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "status_transitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rdos_organizationId_obraId_date_idx" ON "rdos"("organizationId", "obraId", "date");

-- CreateIndex
CREATE INDEX "rdos_organizationId_status_idx" ON "rdos"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rdos_obraId_number_key" ON "rdos"("obraId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "rdos_obraId_date_key" ON "rdos"("obraId", "date");

-- CreateIndex
CREATE INDEX "rdo_labor_organizationId_rdoId_idx" ON "rdo_labor"("organizationId", "rdoId");

-- CreateIndex
CREATE INDEX "rdo_equipment_organizationId_rdoId_idx" ON "rdo_equipment"("organizationId", "rdoId");

-- CreateIndex
CREATE INDEX "status_transitions_organizationId_entity_entityId_createdAt_idx" ON "status_transitions"("organizationId", "entity", "entityId", "createdAt");

-- AddForeignKey
ALTER TABLE "rdos" ADD CONSTRAINT "rdos_obraId_fkey" FOREIGN KEY ("obraId") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rdo_labor" ADD CONSTRAINT "rdo_labor_rdoId_fkey" FOREIGN KEY ("rdoId") REFERENCES "rdos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rdo_equipment" ADD CONSTRAINT "rdo_equipment_rdoId_fkey" FOREIGN KEY ("rdoId") REFERENCES "rdos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
