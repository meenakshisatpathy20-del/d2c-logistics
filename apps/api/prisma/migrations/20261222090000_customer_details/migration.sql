-- 22 Dec: second phone, map pin, DIGIPIN and message language per order
ALTER TABLE "Order" ADD COLUMN "altPhone" TEXT;
ALTER TABLE "Order" ADD COLUMN "addressLat" DOUBLE PRECISION;
ALTER TABLE "Order" ADD COLUMN "addressLng" DOUBLE PRECISION;
ALTER TABLE "Order" ADD COLUMN "digipin" TEXT;
ALTER TABLE "Order" ADD COLUMN "language" TEXT;
