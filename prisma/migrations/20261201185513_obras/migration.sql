-- CreateEnum
CREATE TYPE "ObraStatus" AS ENUM ('ACTIVE', 'PAUSED', 'DONE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ObraFileKind" AS ENUM ('DOCUMENT', 'PHOTO');

-- CreateTable
CREATE TABLE "obras" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "ObraStatus" NOT NULL DEFAULT 'ACTIVE',
    "companyId" TEXT,
    "contactId" TEXT,
    "technicalLeadId" TEXT,
    "foremanId" TEXT,
    "artNumber" TEXT,
    "zip" TEXT,
    "street" TEXT,
    "number" TEXT,
    "complement" TEXT,
    "neighborhood" TEXT,
    "city" TEXT,
    "uf" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "startDate" DATE,
    "endDate" DATE,
    "workStart" TEXT,
    "workEnd" TEXT,
    "contractValue" DECIMAL(14,2),
    "notes" TEXT,
    "opportunityId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "obras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obra_files" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "obraId" TEXT NOT NULL,
    "rdoId" TEXT,
    "occurrenceId" TEXT,
    "kind" "ObraFileKind" NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "obra_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "obras_organizationId_status_idx" ON "obras"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "obras_organizationId_code_key" ON "obras"("organizationId", "code");

-- CreateIndex
CREATE INDEX "obra_files_organizationId_obraId_idx" ON "obra_files"("organizationId", "obraId");

-- CreateIndex
CREATE INDEX "obra_files_organizationId_rdoId_idx" ON "obra_files"("organizationId", "rdoId");

-- AddForeignKey
ALTER TABLE "obra_files" ADD CONSTRAINT "obra_files_obraId_fkey" FOREIGN KEY ("obraId") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
