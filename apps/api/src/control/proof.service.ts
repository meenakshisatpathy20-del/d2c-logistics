import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** What an old order's address reads once its customer details are removed (audit M10). */
export const REMOVED = '[removed after 180 days]';

const DAY = 86_400_000;
const IST = 330 * 60_000;
const istDay = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
const dayStart = (day: string) => new Date(new Date(`${day}T00:00:00Z`).getTime() - IST);

type ChainRow = { id: string; chainSeq: bigint | null; hash: string | null; prevHash: string | null; expect: string };

/**
 * K9 and K15: the parcel history as proof. Every scan is chained by the database (each hash
 * covers the one before), one hash a day per brand seals what was saved that day, and a dispute
 * export bundles a parcel's scans, the courier's own messages and both checks. Old courier
 * messages are cleared after 180 days; their hashes stay, so the chain still checks.
 */
@Injectable()
export class ProofService {
  private dayDone = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  /** The chain check for a parcel of the signed-in brand only. */
  async verifyMine(shipmentId: string) {
    const brandId = await this.brands.currentBrandId();
    const s = await this.prisma.shipment.findFirst({ where: { id: shipmentId, brandId }, select: { id: true } });
    if (!s) throw new NotFoundException('Parcel not found');
    return this.verify(s.id);
  }

  /** Recompute every hash of one parcel in the database and say where the chain breaks, if it does. */
  async verify(shipmentId: string) {
    const rows = await this.prisma.$queryRaw<ChainRow[]>`
      SELECT "id", "chainSeq", "hash", "prevHash",
        d2c_scan_hash("prevHash", "shipmentId", "status"::text, "occurredAt", "location", "statusCode", "remark", "source", "rawId") AS "expect"
      FROM "TrackingEvent" WHERE "shipmentId" = ${shipmentId} ORDER BY "chainSeq" ASC NULLS FIRST`;
    let prev: string | null = null;
    for (const [i, r] of rows.entries()) {
      if (r.hash === null) return { ok: false, scans: rows.length, brokenAt: i + 1, reason: 'A scan has no hash: it was saved without the chain' };
      if (r.prevHash !== prev) return { ok: false, scans: rows.length, brokenAt: i + 1, reason: prev === null ? 'The first scan points to a scan that is not there' : 'A scan before this one was removed or replaced' };
      if (r.hash !== r.expect) return { ok: false, scans: rows.length, brokenAt: i + 1, reason: 'This scan was changed after it was saved' };
      prev = r.hash;
    }
    return { ok: true, scans: rows.length, brokenAt: null, reason: rows.length ? 'Every scan matches its hash and the one before it' : 'No scans yet', head: prev };
  }

  /** One hash over every scan the brand saved that India day, in order. */
  async sealDay(brandId: string, day: string) {
    const from = dayStart(day);
    const rows = await this.prisma.trackingEvent.findMany({ where: { shipment: { brandId }, receivedAt: { gte: from, lt: new Date(from.getTime() + DAY) } }, orderBy: { chainSeq: 'asc' }, select: { hash: true } });
    const hash = createHash('sha256').update(`${brandId}|${day}|${rows.map((r) => r.hash ?? '').join('|')}`).digest('hex');
    return this.prisma.brandDayHash.upsert({ where: { brandId_day: { brandId, day } }, update: {}, create: { brandId, day, scans: rows.length, hash } });
  }

  /** After 1 am India time, seal yesterday once; and clear old courier messages and fingerprints. */
  async daily(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const today = istDay(now);
    if (this.dayDone.get(brandId) === today) return null;
    if (new Date(now.getTime() + IST).getUTCHours() < 1) return null;
    this.dayDone.set(brandId, today);
    const sealed = await this.sealDay(brandId, istDay(new Date(now.getTime() - DAY)));
    return { sealed: sealed.day, ewayExpiring: await this.ewayExpiring(brandId, now), ...(await this.retention(brandId, now)) };
  }

  /** Audit L6: a parcel still on the way whose e-way bill runs out in the next 30 hours gets one case to extend it. */
  async ewayExpiring(brandId: string, now = new Date()) {
    const due = await this.prisma.shipment.findMany({
      where: { brandId, ewayValidUntil: { not: null, lte: new Date(now.getTime() + 30 * 3_600_000) }, status: { in: ['BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR'] } },
      select: { id: true, orderId: true, awb: true, ewayValidUntil: true, order: { select: { orderNumber: true, ewayBill: true } } },
      take: 200,
    });
    let opened = 0;
    for (const s of due) {
      if (await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'EWAY_EXPIRING', resolvedAt: null } })) continue;
      const owner = await this.brands.ownerFor('OPS', brandId);
      const ends = s.ewayValidUntil!.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      await this.prisma.redFlag.create({
        data: {
          brandId, orderId: s.orderId, shipmentId: s.id, type: 'EWAY_EXPIRING', severity: 'WARNING', ownerId: owner?.id, waitingOn: 'OURS', waitingSince: now, createdAt: now,
          title: `Order #${s.order.orderNumber}: e-way bill ${s.order.ewayBill ?? ''} runs out ${ends}`,
          message: `AWB ${s.awb} is still on the way. Extend the e-way bill on the GST portal before it runs out, or the parcel can be held at a check post.`,
          action: 'Extend the e-way bill', dueAt: s.ewayValidUntil!,
        },
      });
      opened++;
    }
    return opened;
  }

  /**
   * K15: the courier's raw message is kept 180 days (long enough for any claim or dispute);
   * a scan's duplicate fingerprint is kept for the parcel's life plus 90 days.
   */
  async retention(brandId: string, now = new Date()) {
    const raw = await this.prisma.carrierEventRaw.updateMany({ where: { brandId, purgedAt: null, receivedAt: { lt: new Date(now.getTime() - 180 * DAY) } }, data: { payload: { purged: true, keptFor: '180 days' }, purgedAt: now } });
    const fingerprints = await this.prisma.trackingEvent.updateMany({
      where: { fingerprint: { not: null }, shipment: { brandId, status: { in: ['DELIVERED', 'RTO_DELIVERED', 'CANCELLED'] }, updatedAt: { lt: new Date(now.getTime() - 90 * DAY) } } },
      data: { fingerprint: null },
    });
    const attempts = await this.prisma.authAttempt.deleteMany({ where: { at: { lt: new Date(now.getTime() - 2 * DAY) } } });
    // Audit M10 (DPDP Act 2023): 180 days after an order is closed its customer details have served
    // their purpose. The name and state stay for the GST invoice (kept 8 years); the rest is removed.
    const masked = await this.prisma.$executeRaw`
      UPDATE "Order" SET
        "customerPhone" = 'XXXXXX' || right("customerPhone", 4),
        "altPhone" = NULL, "customerEmail" = NULL, "addressLat" = NULL, "addressLng" = NULL,
        "addressLine" = ${REMOVED}
      WHERE "brandId" = ${brandId} AND "updatedAt" < ${new Date(now.getTime() - 180 * DAY)}
        AND status IN ('DELIVERED', 'RTO', 'CANCELLED') AND "addressLine" <> ${REMOVED}`;
    return { rawCleared: raw.count, fingerprintsCleared: fingerprints.count, attemptsCleared: attempts.count, ordersMasked: masked };
  }

  /** The dispute pack for one parcel: scans, the courier's own messages, the chain check and the day seals. */
  async disputePack(shipmentId: string) {
    const brandId = await this.brands.currentBrandId();
    const s = await this.prisma.shipment.findFirst({ where: { id: shipmentId, brandId }, include: { order: true, courier: true, events: { orderBy: { chainSeq: 'asc' }, include: { raw: true } } } });
    if (!s) throw new NotFoundException('Parcel not found');
    const check = await this.verify(s.id);
    const days = [...new Set(s.events.map((e) => istDay(e.receivedAt)))];
    const seals = await this.prisma.brandDayHash.findMany({ where: { brandId, day: { in: days } } });
    return {
      parcel: { awb: s.awb, order: s.order.orderNumber, courier: s.courier.name, status: s.status, bookedAt: s.createdAt },
      check,
      scans: s.events.map((e) => ({
        seq: e.chainSeq?.toString() ?? null, status: e.status, place: e.location, courierCode: e.statusCode, remark: e.remark, happenedAt: e.occurredAt, reachedUs: e.receivedAt, source: e.source, late: e.late,
        hash: e.hash, prevHash: e.prevHash,
        courierMessage: e.raw ? { receivedAt: e.raw.receivedAt, signed: e.raw.signed, payloadHash: e.raw.payloadHash, payload: e.raw.purgedAt ? null : e.raw.payload, cleared: !!e.raw.purgedAt } : null,
      })),
      daySeals: seals.map((x) => ({ day: x.day, scans: x.scans, hash: x.hash, sealedAt: x.createdAt })),
      howToCheck: 'Each scan hash is sha256 of: previous hash (or GENESIS) | parcel id | status | time (UTC, ms) | place | courier code | remark | source | courier message id, joined by "|". A day seal is sha256 of brand | day | every scan hash saved that India day, in order. Change any scan and its hash and every one after it stop matching.',
      exportedAt: new Date(),
    };
  }

  async seals(limit = 30) {
    const brandId = await this.brands.currentBrandId();
    return this.prisma.brandDayHash.findMany({ where: { brandId }, orderBy: { day: 'desc' }, take: limit });
  }
}
