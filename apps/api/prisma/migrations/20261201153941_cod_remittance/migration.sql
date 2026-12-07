-- CreateTable
CREATE TABLE "CodRemittance" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "awb" TEXT NOT NULL,
    "shipmentId" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "reference" TEXT NOT NULL,
    "remittedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodRemittance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CodRemittance_brandId_shipmentId_idx" ON "CodRemittance"("brandId", "shipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "CodRemittance_courierCode_awb_reference_key" ON "CodRemittance"("courierCode", "awb", "reference");
