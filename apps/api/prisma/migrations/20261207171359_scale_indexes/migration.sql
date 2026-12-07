-- CreateIndex
CREATE INDEX "RedFlag_orderId_idx" ON "RedFlag"("orderId");

-- CreateIndex
CREATE INDEX "Shipment_orderId_idx" ON "Shipment"("orderId");

-- CreateIndex
CREATE INDEX "Shipment_pickupId_idx" ON "Shipment"("pickupId");
