-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "agent" TEXT,
ADD COLUMN     "confidence" TEXT,
ADD COLUMN     "outbox" TEXT,
ADD COLUMN     "photoId" TEXT,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "toGroup" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ChatPhoto" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "takenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Incident" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "confidence" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "explain" TEXT,
    "shipmentIds" TEXT[],
    "parcels" INTEGER NOT NULL,
    "valueHeld" DECIMAL(12,2) NOT NULL,
    "codAtRisk" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "action" TEXT,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "verifyBy" TIMESTAMP(3),
    "result" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Incident_brandId_status_idx" ON "Incident"("brandId", "status");

-- CreateIndex
CREATE INDEX "Incident_brandId_key_idx" ON "Incident"("brandId", "key");

-- CreateIndex
CREATE INDEX "ChatMessage_brandId_courierCode_sentAt_idx" ON "ChatMessage"("brandId", "courierCode", "sentAt");

-- CreateIndex
CREATE INDEX "ChatMessage_brandId_outbox_idx" ON "ChatMessage"("brandId", "outbox");
