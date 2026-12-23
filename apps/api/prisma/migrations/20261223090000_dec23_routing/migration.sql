-- Bookings continue on a small grace credit when the wallet is short.
ALTER TABLE "Brand" ADD COLUMN "graceCredit" DECIMAL(12,2) NOT NULL DEFAULT 1000;

-- Pin codes a courier has stopped serving for now, shared by every brand.
CREATE TABLE "CourierEmbargo" (
    "id" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "pincode" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CourierEmbargo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourierEmbargo_courierCode_pincode_key" ON "CourierEmbargo"("courierCode", "pincode");
CREATE INDEX "CourierEmbargo_pincode_idx" ON "CourierEmbargo"("pincode");

-- Contract rate cards per courier, zone and weight slab.
CREATE TABLE "RateSlab" (
    "id" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "upToGrams" INTEGER NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "RateSlab_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RateSlab_courierCode_zone_upToGrams_key" ON "RateSlab"("courierCode", "zone", "upToGrams");

-- Number masking: a delivery number on labels, and the calls made through it.
ALTER TABLE "Brand" ADD COLUMN "callRelay" TEXT;
CREATE TABLE "CallLog" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "connected" BOOLEAN NOT NULL DEFAULT false,
    "caller" TEXT,
    CONSTRAINT "CallLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CallLog_shipmentId_at_idx" ON "CallLog"("shipmentId", "at");
ALTER TABLE "CallLog" ADD CONSTRAINT "CallLog_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
