-- CreateTable
CREATE TABLE "BookedElsewhere" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "awb" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookedElsewhere_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BookedElsewhere_brandId_orderNumber_key" ON "BookedElsewhere"("brandId", "orderNumber");
