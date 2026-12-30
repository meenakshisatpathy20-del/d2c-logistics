
-- AlterTable
ALTER TABLE "AgentMessage" ADD COLUMN     "routineKey" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "rtoReasons" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "childDelivered" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "ewayValidUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WalletEntry" ADD COLUMN     "onceKey" TEXT;

-- CreateTable
CREATE TABLE "PaymentEventSeen" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentEventSeen_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentEventSeen_brandId_createdAt_idx" ON "PaymentEventSeen"("brandId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMessage_brandId_routineKey_key" ON "AgentMessage"("brandId", "routineKey");

-- CreateIndex
CREATE UNIQUE INDEX "WalletEntry_onceKey_key" ON "WalletEntry"("onceKey");

