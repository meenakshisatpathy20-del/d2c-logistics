-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "billing" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "platformFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "walletBalance" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "rtoCondition" TEXT,
ADD COLUMN     "rtoNote" TEXT,
ADD COLUMN     "rtoReceivedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "WalletEntry" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "balanceAfter" DECIMAL(12,2) NOT NULL,
    "shipmentId" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CodPayout" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WalletEntry_brandId_createdAt_idx" ON "WalletEntry"("brandId", "createdAt");

-- CreateIndex
CREATE INDEX "WalletEntry_shipmentId_idx" ON "WalletEntry"("shipmentId");

-- CreateIndex
CREATE INDEX "CodPayout_brandId_createdAt_idx" ON "CodPayout"("brandId", "createdAt");
