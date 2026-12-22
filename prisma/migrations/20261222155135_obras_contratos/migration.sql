-- CreateEnum
CREATE TYPE "ObraContractKind" AS ENUM ('DATES', 'MEASUREMENT');

-- CreateEnum
CREATE TYPE "ObraMeasurementStatus" AS ENUM ('DRAFT', 'CLOSED');

-- AlterTable
ALTER TABLE "finance_entries" ADD COLUMN     "obraContractId" TEXT;

-- CreateTable
CREATE TABLE "obra_contracts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "obraId" TEXT NOT NULL,
    "kind" "ObraContractKind" NOT NULL,
    "signedAt" DATE,
    "startDate" DATE,
    "endDate" DATE,
    "originalValue" DECIMAL(14,2) NOT NULL,
    "proposalId" TEXT,
    "paymentDays" INTEGER,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "installmentSeq" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "obra_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obra_contract_amendments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "valueDelta" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "newEndDate" DATE,
    "obraEndUpdated" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "obra_contract_amendments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obra_contract_installments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "amendmentId" TEXT,
    "number" INTEGER NOT NULL,
    "dueDate" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "financeEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "obra_contract_installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obra_measurements" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "cutoffDate" DATE NOT NULL,
    "status" "ObraMeasurementStatus" NOT NULL DEFAULT 'DRAFT',
    "total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "dueDate" DATE,
    "financeEntryId" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "obra_measurements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obra_measurement_lines" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "measurementId" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "share" DECIMAL(14,2) NOT NULL,
    "prevPercent" INTEGER NOT NULL,
    "percent" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "adjusted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "obra_measurement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "obra_contracts_obraId_key" ON "obra_contracts"("obraId");

-- CreateIndex
CREATE UNIQUE INDEX "obra_contracts_proposalId_key" ON "obra_contracts"("proposalId");

-- CreateIndex
CREATE UNIQUE INDEX "obra_contract_amendments_contractId_number_key" ON "obra_contract_amendments"("contractId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "obra_contract_installments_financeEntryId_key" ON "obra_contract_installments"("financeEntryId");

-- CreateIndex
CREATE INDEX "obra_contract_installments_amendmentId_idx" ON "obra_contract_installments"("amendmentId");

-- CreateIndex
CREATE UNIQUE INDEX "obra_contract_installments_contractId_number_key" ON "obra_contract_installments"("contractId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "obra_measurements_financeEntryId_key" ON "obra_measurements"("financeEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "obra_measurements_contractId_number_key" ON "obra_measurements"("contractId", "number");

-- CreateIndex
CREATE INDEX "obra_measurement_lines_organizationId_activityId_idx" ON "obra_measurement_lines"("organizationId", "activityId");

-- CreateIndex
CREATE UNIQUE INDEX "obra_measurement_lines_measurementId_activityId_key" ON "obra_measurement_lines"("measurementId", "activityId");

-- CreateIndex
CREATE INDEX "finance_entries_organizationId_obraContractId_idx" ON "finance_entries"("organizationId", "obraContractId");

-- AddForeignKey
ALTER TABLE "obra_contracts" ADD CONSTRAINT "obra_contracts_obraId_fkey" FOREIGN KEY ("obraId") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_contracts" ADD CONSTRAINT "obra_contracts_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_contract_amendments" ADD CONSTRAINT "obra_contract_amendments_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "obra_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_contract_installments" ADD CONSTRAINT "obra_contract_installments_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "obra_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_contract_installments" ADD CONSTRAINT "obra_contract_installments_amendmentId_fkey" FOREIGN KEY ("amendmentId") REFERENCES "obra_contract_amendments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_measurements" ADD CONSTRAINT "obra_measurements_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "obra_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_measurement_lines" ADD CONSTRAINT "obra_measurement_lines_measurementId_fkey" FOREIGN KEY ("measurementId") REFERENCES "obra_measurements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_measurement_lines" ADD CONSTRAINT "obra_measurement_lines_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "obra_activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
