-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "deliveryCodeAbove" DECIMAL(12,2) NOT NULL DEFAULT 5000;

-- AlterTable
ALTER TABLE "ReturnRequest" ADD COLUMN     "exchangeFor" TEXT,
ADD COLUMN     "exchangeShipmentId" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'RETURN';

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "deliveryCode" TEXT;

-- CreateTable
CREATE TABLE "DeliveryRating" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,
    "calledFirst" BOOLEAN,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryRating_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryRating_shipmentId_key" ON "DeliveryRating"("shipmentId");

-- CreateIndex
CREATE INDEX "DeliveryRating_brandId_courierCode_createdAt_idx" ON "DeliveryRating"("brandId", "courierCode", "createdAt");

-- AddForeignKey
ALTER TABLE "DeliveryRating" ADD CONSTRAINT "DeliveryRating_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

