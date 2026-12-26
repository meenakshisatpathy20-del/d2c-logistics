-- AlterTable
ALTER TABLE "Pickup" ADD COLUMN     "handedCount" INTEGER,
ADD COLUMN     "handedOverAt" TIMESTAMP(3),
ADD COLUMN     "handedToName" TEXT,
ADD COLUMN     "handedToPhone" TEXT;
