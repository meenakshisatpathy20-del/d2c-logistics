-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "weightExtra" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "ReturnRequest" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "courierCode" TEXT,
    "reverseAwb" TEXT,
    "condition" TEXT,
    "refundAmount" DECIMAL(12,2),
    "refundRef" TEXT,
    "decidedBy" TEXT,
    "rejectReason" TEXT,
    "decidedAt" TIMESTAMP(3),
    "pickedUpAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReturnRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReturnRequest_shipmentId_key" ON "ReturnRequest"("shipmentId");

-- CreateIndex
CREATE INDEX "ReturnRequest_brandId_status_idx" ON "ReturnRequest"("brandId", "status");

-- AddForeignKey
ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
