-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "errorCode" TEXT,
ADD COLUMN     "gateway" TEXT;

-- CreateIndex
CREATE INDEX "Payment_brandId_gateway_paidAt_idx" ON "Payment"("brandId", "gateway", "paidAt");
