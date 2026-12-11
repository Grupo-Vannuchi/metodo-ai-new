-- CreateEnum
CREATE TYPE "SinapiRegime" AS ENUM ('ONERADO', 'DESONERADO');

-- CreateEnum
CREATE TYPE "SinapiImportStatus" AS ENUM ('UPLOADED', 'READING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "SinapiItemKind" AS ENUM ('INPUT', 'COMPOSITION');

-- CreateTable
CREATE TABLE "sinapi_imports" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE,
    "ufs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "regimes" "SinapiRegime"[] DEFAULT ARRAY[]::"SinapiRegime"[],
    "status" "SinapiImportStatus" NOT NULL DEFAULT 'UPLOADED',
    "fileRef" TEXT,
    "cursor" JSONB,
    "error" JSONB,
    "lastSliceAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sinapi_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_items" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "kind" "SinapiItemKind" NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "group" TEXT,
    "importId" TEXT NOT NULL,

    CONSTRAINT "sinapi_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_recipe_lines" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "compositionCode" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "SinapiItemKind" NOT NULL,
    "itemCode" TEXT NOT NULL,
    "coefficient" DECIMAL(18,7) NOT NULL,
    "importId" TEXT NOT NULL,

    CONSTRAINT "sinapi_recipe_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_tables" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "uf" TEXT NOT NULL,
    "regime" "SinapiRegime" NOT NULL,
    "importId" TEXT NOT NULL,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "inputCount" INTEGER NOT NULL DEFAULT 0,
    "compositionCount" INTEGER NOT NULL DEFAULT 0,
    "noCostCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sinapi_tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_prices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "kind" "SinapiItemKind" NOT NULL,
    "code" TEXT NOT NULL,
    "value" DECIMAL(14,2),

    CONSTRAINT "sinapi_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_settings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "lastUfs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastRegimes" "SinapiRegime"[] DEFAULT ARRAY[]::"SinapiRegime"[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budget_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sinapi_imports_organizationId_status_idx" ON "sinapi_imports"("organizationId", "status");

-- CreateIndex
CREATE INDEX "sinapi_imports_organizationId_month_idx" ON "sinapi_imports"("organizationId", "month");

-- CreateIndex
CREATE INDEX "sinapi_items_organizationId_importId_idx" ON "sinapi_items"("organizationId", "importId");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_items_organizationId_month_kind_code_key" ON "sinapi_items"("organizationId", "month", "kind", "code");

-- CreateIndex
CREATE INDEX "sinapi_recipe_lines_organizationId_importId_idx" ON "sinapi_recipe_lines"("organizationId", "importId");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_recipe_lines_organizationId_month_compositionCode_po_key" ON "sinapi_recipe_lines"("organizationId", "month", "compositionCode", "position");

-- CreateIndex
CREATE INDEX "sinapi_tables_organizationId_importId_idx" ON "sinapi_tables"("organizationId", "importId");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_tables_organizationId_month_uf_regime_key" ON "sinapi_tables"("organizationId", "month", "uf", "regime");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_prices_tableId_kind_code_key" ON "sinapi_prices"("tableId", "kind", "code");

-- CreateIndex
CREATE UNIQUE INDEX "budget_settings_organizationId_key" ON "budget_settings"("organizationId");

-- AddForeignKey
ALTER TABLE "sinapi_prices" ADD CONSTRAINT "sinapi_prices_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "sinapi_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
