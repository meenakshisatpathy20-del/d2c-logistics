-- AlterTable
ALTER TABLE "TrackingEvent" ADD COLUMN     "fingerprint" TEXT,
ADD COLUMN     "lagMs" INTEGER,
ADD COLUMN     "late" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rawId" TEXT,
ADD COLUMN     "source" TEXT,
ADD COLUMN     "statusCode" TEXT;

-- Back-fill: every existing scan gets its fingerprint (courier | AWB | status | minute in UTC | place).
-- Copies already saved twice are kept, marked as copies, so nothing is deleted.
UPDATE "TrackingEvent" e SET "fingerprint" = encode(sha256(convert_to(
    s."courierCode" || '|' || s."awb" || '|' || e."status"::text || '|' ||
    to_char(e."occurredAt", 'YYYY-MM-DD"T"HH24:MI') || '|' ||
    regexp_replace(lower(trim(coalesce(e."location", ''))), '\s+', ' ', 'g'), 'UTF8')), 'hex')
FROM "Shipment" s WHERE s."id" = e."shipmentId";

UPDATE "TrackingEvent" e SET "fingerprint" = e."fingerprint" || ':dup:' || e."id"
FROM (SELECT "id", row_number() OVER (PARTITION BY "fingerprint" ORDER BY "receivedAt", "id") AS n FROM "TrackingEvent") d
WHERE d."id" = e."id" AND d.n > 1;

-- CreateTable
CREATE TABLE "CarrierEventRaw" (
    "id" TEXT NOT NULL,
    "brandId" TEXT,
    "courierCode" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "signed" BOOLEAN NOT NULL DEFAULT false,
    "seenCount" INTEGER NOT NULL DEFAULT 1,
    "error" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CarrierEventRaw_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentTransition" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "from" "ShipmentStatus" NOT NULL,
    "to" "ShipmentStatus" NOT NULL,
    "eventId" TEXT,
    "decision" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentTransition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookingLock" (
    "brandId" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingLock_pkey" PRIMARY KEY ("brandId","orderNumber")
);

-- CreateTable
CREATE TABLE "JobLease" (
    "name" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobLease_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "CarrierEventRaw_courierCode_receivedAt_idx" ON "CarrierEventRaw"("courierCode", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CarrierEventRaw_courierCode_payloadHash_key" ON "CarrierEventRaw"("courierCode", "payloadHash");

-- CreateIndex
CREATE INDEX "ShipmentTransition_shipmentId_at_idx" ON "ShipmentTransition"("shipmentId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "TrackingEvent_fingerprint_key" ON "TrackingEvent"("fingerprint");

-- AddForeignKey
ALTER TABLE "TrackingEvent" ADD CONSTRAINT "TrackingEvent_rawId_fkey" FOREIGN KEY ("rawId") REFERENCES "CarrierEventRaw"("id") ON DELETE SET NULL ON UPDATE CASCADE;

