-- The jobs look up audit entries by action every minute (nightly check, oversight); chat and payout files
-- look up parcels by AWB within a brand; every courier scan batch looks for multi-box child AWBs.
CREATE INDEX IF NOT EXISTS "AuditLog_brandId_action_createdAt_idx" ON "AuditLog"("brandId", "action", "createdAt");
CREATE INDEX IF NOT EXISTS "Shipment_brandId_awb_idx" ON "Shipment"("brandId", "awb");
CREATE INDEX IF NOT EXISTS "Shipment_childAwbs_idx" ON "Shipment" USING GIN ("childAwbs");
