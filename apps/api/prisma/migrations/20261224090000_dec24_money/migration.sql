-- 24 Dec: claim deadlines, e-way bills, courier invoice check, connection check, return weight.
ALTER TABLE "Courier" ADD COLUMN "lastCheckAt" TIMESTAMP(3), ADD COLUMN "lastCheckOk" BOOLEAN, ADD COLUMN "lastCheckNote" TEXT;
ALTER TABLE "Shipment" ADD COLUMN "returnWeightG" INTEGER;
ALTER TABLE "RedFlag" ADD COLUMN "claimBy" TIMESTAMP(3), ADD COLUMN "amount" DECIMAL(12,2);
ALTER TABLE "Order" ADD COLUMN "ewayBill" TEXT;

CREATE TABLE "CourierInvoice" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "billed" DECIMAL(12,2) NOT NULL,
    "approved" DECIMAL(12,2) NOT NULL,
    "held" DECIMAL(12,2) NOT NULL,
    "credits" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'CHECKED',
    "checkedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CourierInvoice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourierInvoice_brandId_courierCode_number_key" ON "CourierInvoice"("brandId", "courierCode", "number");

CREATE TABLE "CourierInvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "awb" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "billed" DECIMAL(12,2) NOT NULL,
    "expected" DECIMAL(12,2),
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "shipmentId" TEXT,
    CONSTRAINT "CourierInvoiceLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CourierInvoiceLine_invoiceId_idx" ON "CourierInvoiceLine"("invoiceId");
CREATE INDEX "CourierInvoiceLine_awb_kind_idx" ON "CourierInvoiceLine"("awb", "kind");
ALTER TABLE "CourierInvoiceLine" ADD CONSTRAINT "CourierInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CourierInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
