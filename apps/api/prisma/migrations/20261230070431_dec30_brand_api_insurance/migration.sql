-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "apiKeyCreatedAt" TIMESTAMP(3),
ADD COLUMN     "apiKeyHash" TEXT,
ADD COLUMN     "apiKeyPrefix" TEXT,
ADD COLUMN     "brandColor" TEXT,
ADD COLUMN     "logoUrl" TEXT;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "insuranceFee" DECIMAL(12,2),
ADD COLUMN     "insured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "insuredValue" DECIMAL(12,2);

-- CreateIndex
CREATE UNIQUE INDEX "Brand_apiKeyHash_key" ON "Brand"("apiKeyHash");

-- CreateTable
CREATE TABLE "BrandLead" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "ordersMonth" INTEGER,
    "codShare" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "contactedAt" TIMESTAMP(3),

    CONSTRAINT "BrandLead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BrandLead_phone_createdAt_idx" ON "BrandLead"("phone", "createdAt");

