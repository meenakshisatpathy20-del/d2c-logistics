-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "boxCount" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "childAwbs" TEXT[] DEFAULT ARRAY[]::TEXT[];

