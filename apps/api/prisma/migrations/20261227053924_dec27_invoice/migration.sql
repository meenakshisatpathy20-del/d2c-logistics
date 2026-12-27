-- One invoice number per order per brand
-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 18,
ADD COLUMN     "gstin" TEXT,
ADD COLUMN     "invoicePrefix" TEXT NOT NULL DEFAULT 'INV',
ADD COLUMN     "invoiceSeq" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "legalName" TEXT;
-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "invoiceAt" TIMESTAMP(3),
ADD COLUMN     "invoiceNumber" TEXT;
CREATE UNIQUE INDEX "Order_brandId_invoiceNumber_key" ON "Order"("brandId", "invoiceNumber");
