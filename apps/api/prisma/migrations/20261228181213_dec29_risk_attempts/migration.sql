-- AlterTable
ALTER TABLE "DeliveryRating" ADD COLUMN     "recommend" INTEGER;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "addressMissing" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "addressScore" INTEGER,
ADD COLUMN     "altAddress" TEXT,
ADD COLUMN     "deliverySlot" TEXT;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "disputedAttempts" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "KpiTarget" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "target" DOUBLE PRECISION NOT NULL,
    "ownerName" TEXT,
    "setBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KpiTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandSurvey" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "note" TEXT,
    "month" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandSurvey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KpiTarget_brandId_key_key" ON "KpiTarget"("brandId", "key");

-- CreateIndex
CREATE INDEX "BrandSurvey_brandId_createdAt_idx" ON "BrandSurvey"("brandId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BrandSurvey_userId_month_key" ON "BrandSurvey"("userId", "month");

