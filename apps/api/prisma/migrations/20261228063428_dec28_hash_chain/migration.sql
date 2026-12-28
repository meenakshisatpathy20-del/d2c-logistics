-- AlterTable
ALTER TABLE "CarrierEventRaw" ADD COLUMN     "purgedAt" TIMESTAMP(3);
-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "codDue" DECIMAL(12,2);
-- AlterTable
ALTER TABLE "TrackingEvent" ADD COLUMN     "chainSeq" BIGINT,
ADD COLUMN     "hash" TEXT,
ADD COLUMN     "prevHash" TEXT;
-- CreateTable
CREATE TABLE "BrandDayHash" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "scans" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BrandDayHash_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "AuthAttempt" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuthAttempt_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE UNIQUE INDEX "BrandDayHash_brandId_day_key" ON "BrandDayHash"("brandId", "day");
-- CreateIndex
CREATE INDEX "AuthAttempt_key_kind_at_idx" ON "AuthAttempt"("key", "kind", "at");
-- CreateIndex
CREATE INDEX "TrackingEvent_shipmentId_chainSeq_idx" ON "TrackingEvent"("shipmentId", "chainSeq");

-- K9: tamper-evident scan history. Each scan's hash covers the previous scan's hash and its own
-- fields, so changing or removing any scan breaks every hash after it.
CREATE SEQUENCE IF NOT EXISTS "TrackingEvent_chainSeq_seq";

CREATE OR REPLACE FUNCTION d2c_scan_hash(prev text, shipment text, status text, occurred timestamp, location text, code text, remark text, source text, raw text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', coalesce(prev, 'GENESIS'), shipment, status, to_char(occurred, 'YYYY-MM-DD"T"HH24:MI:SS.MS'), coalesce(location, ''), coalesce(code, ''), coalesce(remark, ''), coalesce(source, ''), coalesce(raw, '')), 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION d2c_scan_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_hash text;
BEGIN
  -- One writer per parcel at a time, so two scans arriving together cannot fork the chain.
  PERFORM pg_advisory_xact_lock(hashtext(NEW."shipmentId"));
  SELECT "hash" INTO last_hash FROM "TrackingEvent" WHERE "shipmentId" = NEW."shipmentId" AND "chainSeq" IS NOT NULL ORDER BY "chainSeq" DESC LIMIT 1;
  NEW."chainSeq" := nextval('"TrackingEvent_chainSeq_seq"');
  NEW."prevHash" := last_hash;
  NEW."hash" := d2c_scan_hash(last_hash, NEW."shipmentId", NEW."status"::text, NEW."occurredAt", NEW."location", NEW."statusCode", NEW."remark", NEW."source", NEW."rawId");
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION d2c_scan_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."shipmentId" IS DISTINCT FROM OLD."shipmentId" OR NEW."status" IS DISTINCT FROM OLD."status" OR NEW."occurredAt" IS DISTINCT FROM OLD."occurredAt"
     OR NEW."location" IS DISTINCT FROM OLD."location" OR NEW."statusCode" IS DISTINCT FROM OLD."statusCode" OR NEW."remark" IS DISTINCT FROM OLD."remark"
     OR NEW."source" IS DISTINCT FROM OLD."source" OR NEW."rawId" IS DISTINCT FROM OLD."rawId"
     OR NEW."hash" IS DISTINCT FROM OLD."hash" OR NEW."prevHash" IS DISTINCT FROM OLD."prevHash" OR NEW."chainSeq" IS DISTINCT FROM OLD."chainSeq" THEN
    RAISE EXCEPTION 'A saved scan cannot be changed (scan history is tamper-proof); add a new scan instead';
  END IF;
  RETURN NEW;
END $$;

-- Existing scans: chain them in the order they reached us.
DO $$
DECLARE r record; prev text; cur_ship text := NULL;
BEGIN
  FOR r IN SELECT * FROM "TrackingEvent" ORDER BY "shipmentId", "receivedAt", "id" LOOP
    IF cur_ship IS DISTINCT FROM r."shipmentId" THEN prev := NULL; cur_ship := r."shipmentId"; END IF;
    UPDATE "TrackingEvent" SET "chainSeq" = nextval('"TrackingEvent_chainSeq_seq"'), "prevHash" = prev,
      "hash" = d2c_scan_hash(prev, r."shipmentId", r."status"::text, r."occurredAt", r."location", r."statusCode", r."remark", r."source", r."rawId")
    WHERE "id" = r."id" RETURNING "hash" INTO prev;
  END LOOP;
END $$;

CREATE TRIGGER d2c_scan_chain BEFORE INSERT ON "TrackingEvent" FOR EACH ROW EXECUTE FUNCTION d2c_scan_chain();
CREATE TRIGGER d2c_scan_locked BEFORE UPDATE ON "TrackingEvent" FOR EACH ROW EXECUTE FUNCTION d2c_scan_locked();
