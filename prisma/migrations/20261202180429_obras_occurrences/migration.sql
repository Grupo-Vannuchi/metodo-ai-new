-- CreateEnum
CREATE TYPE "ObraOccurrenceKind" AS ENUM ('WEATHER', 'NONCONFORMITY', 'ACCIDENT', 'OTHER');

-- CreateTable
CREATE TABLE "obra_occurrences" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "obraId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" "ObraOccurrenceKind" NOT NULL,
    "description" TEXT NOT NULL,
    "impactsSchedule" BOOLEAN NOT NULL DEFAULT false,
    "impactDays" INTEGER,
    "impactsCost" BOOLEAN NOT NULL DEFAULT false,
    "impactValue" DECIMAL(14,2),
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "obra_occurrences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "obra_occurrences_organizationId_obraId_date_idx" ON "obra_occurrences"("organizationId", "obraId", "date");

-- AddForeignKey
ALTER TABLE "obra_occurrences" ADD CONSTRAINT "obra_occurrences_obraId_fkey" FOREIGN KEY ("obraId") REFERENCES "obras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obra_files" ADD CONSTRAINT "obra_files_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "obra_occurrences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
