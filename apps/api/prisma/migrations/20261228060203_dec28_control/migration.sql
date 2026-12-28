-- AlterTable
ALTER TABLE "RedFlag" ADD COLUMN     "ackAt" TIMESTAMP(3),
ADD COLUMN     "incidentId" TEXT,
ADD COLUMN     "reviewAt" TIMESTAMP(3),
ADD COLUMN     "verdict" TEXT,
ADD COLUMN     "verdictBy" TEXT,
ADD COLUMN     "verdictNote" TEXT;

-- CreateTable
CREATE TABLE "CourierHealth" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "check" TEXT NOT NULL,
    "breaches" INTEGER NOT NULL DEFAULT 0,
    "value" DOUBLE PRECISION,
    "normal" DOUBLE PRECISION,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "alertedAt" TIMESTAMP(3),

    CONSTRAINT "CourierHealth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourierDowntime" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "courierCode" TEXT,
    "from" TIMESTAMP(3) NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourierDowntime_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CourierRetry" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "awb" TEXT NOT NULL,
    "tries" INTEGER NOT NULL DEFAULT 1,
    "nextAt" TIMESTAMP(3) NOT NULL,
    "lastError" TEXT NOT NULL,
    "doneAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourierRetry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CourierHealth_brandId_courierCode_check_key" ON "CourierHealth"("brandId", "courierCode", "check");

-- CreateIndex
CREATE INDEX "CourierDowntime_brandId_until_idx" ON "CourierDowntime"("brandId", "until");

-- CreateIndex
CREATE INDEX "CourierRetry_brandId_doneAt_nextAt_idx" ON "CourierRetry"("brandId", "doneAt", "nextAt");

-- CreateIndex
CREATE INDEX "CourierRetry_brandId_courierCode_kind_awb_idx" ON "CourierRetry"("brandId", "courierCode", "kind", "awb");

-- CreateIndex
CREATE INDEX "RedFlag_incidentId_idx" ON "RedFlag"("incidentId");

