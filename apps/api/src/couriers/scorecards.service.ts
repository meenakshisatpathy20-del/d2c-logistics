import type { LaneStat } from './couriers.service.js';
import { Injectable, NotFoundException } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { istAt, slotLabel } from '../common/ist.js';
import { rtoRate, rtoWindow } from './rto-rate.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CouriersService } from './couriers.service.js';
import { DEMO_COURIERS } from './demo/profiles.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** Fewer than this many pickups or deliveries: not enough history, the contract figure is used. */
export const MIN_SAMPLE = 5;
/** An answer within this many hours counts as on time. */
export const ANSWER_HOURS = 2;

const pct = (part: number, whole: number) => (whole >= MIN_SAMPLE ? Math.round((part / whole) * 100) : null);
const fmt = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export type Scorecard = {
  code: string;
  name: string;
  active: boolean;
  pickups: { due: number; onTime: number; pct: number | null; missed: number; notConfirmed: number };
  deliveries: { done: number; onTime: number; pct: number | null };
  failedDeliveryPct: number | null;
  rtoPct: number | null;
  /** A3: delivery attempts scanned, attempts customers disputed ("nobody came") and the share. */
  disputes: { attempts: number; disputed: number; pct: number | null };
  issues: { raised: number; askedOfThem: number; answeredInTime: number; answerPct: number | null; remindersIgnored: number; promisesMade: number; promisesBroken: number; waitingOnThem: number };
  /** 0-100 from what we can measure: pickups 40, deliveries 30, answering 30. Null with too little history. */
  score: number | null;
  /** The pickup on-time % booking uses: earned when there is enough history, else the contract figure. */
  usedPickupPct: number;
  usedSource: 'earned' | 'contract';
};

/**
 * Courier scorecards earned from our own history, not typed in: pickups on
 * time, deliveries on time, failed deliveries and returns, and how they answer
 * issues (in time, reminders ignored, promises broken). Refreshed with the job
 * loop, and the pickup figure decides "Recommended" at booking.
 */
@Injectable()
export class ScorecardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly couriers: CouriersService,
  ) {}

  /** Recomputes every courier's card and hands the earned pickup figures to booking. */
  async refresh(now = new Date()) {
    const cards = await this.all(30, now);
    this.couriers.setEarnedPickupPct(Object.fromEntries(cards.filter((c) => c.pickups.pct !== null).map((c) => [c.code, c.pickups.pct!])));
    await this.refreshLanes(now);
    return cards.length;
  }

  /**
   * Delivery success per courier per area (first 3 digits of the pin code),
   * from our own parcels in the last 90 days: the courier that is cheapest on
   * paper is not the cheapest if a third of its parcels to that area come back.
   */
  async refreshLanes(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - 90 * DAY);
    const rows = await this.prisma.$queryRaw<{ code: string; lane: string; delivered: bigint; rto: bigint }[]>`
      SELECT s."courierCode" AS code, substr(o.pincode, 1, 3) AS lane,
             count(*) FILTER (WHERE s.status = 'DELIVERED') AS delivered,
             count(*) FILTER (WHERE s.status IN ('RTO_INITIATED', 'RTO_DELIVERED')) AS rto
      FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId"
      WHERE s."brandId" = ${brandId} AND s."createdAt" >= ${from} AND s.status IN ('DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED')
      GROUP BY 1, 2`;
    // Customer-confirmed fake attempts ("nobody came") per courier per area.
    const fakes = await this.prisma.$queryRaw<{ code: string; lane: string; n: bigint }[]>`
      SELECT f."courierCode" AS code, substr(o.pincode, 1, 3) AS lane, count(*) AS n
      FROM "RedFlag" f JOIN "Order" o ON o.id = f."orderId"
      WHERE f."brandId" = ${brandId} AND f.type = 'FAKE_ATTEMPT' AND f."createdAt" >= ${from} AND f."courierCode" IS NOT NULL
      GROUP BY 1, 2`;
    const stats: Record<string, LaneStat> = Object.fromEntries(rows.map((r) => [`${r.code}:${r.lane}`, { delivered: Number(r.delivered), rto: Number(r.rto) }]));
    for (const f of fakes) stats[`${f.code}:${f.lane}`] = { ...(stats[`${f.code}:${f.lane}`] ?? { delivered: 0, rto: 0 }), fake: Number(f.n) };
    // E1: days from booking to the first delivery attempt, typical (median) and slow (90th percentile),
    // and the share delivered by the promised date, per courier per area.
    const timing = await this.prisma.$queryRaw<{ code: string; lane: string; n: bigint; ontime: bigint; p50: number | null; p90: number | null }[]>`
      WITH firsts AS (
        SELECT s.id, s."courierCode" AS code, substr(o.pincode, 1, 3) AS lane, s."createdAt", s."expectedDelivery", s.status,
               (SELECT min(e."occurredAt") FROM "TrackingEvent" e WHERE e."shipmentId" = s.id AND e.status IN ('OUT_FOR_DELIVERY', 'NDR', 'DELIVERED')) AS first_try,
               (SELECT min(e."occurredAt") FROM "TrackingEvent" e WHERE e."shipmentId" = s.id AND e.status = 'DELIVERED') AS delivered_at
        FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId"
        WHERE s."brandId" = ${brandId} AND s."createdAt" >= ${from}
      )
      SELECT code, lane, count(*) AS n,
             count(*) FILTER (WHERE delivered_at IS NOT NULL AND "expectedDelivery" IS NOT NULL AND delivered_at <= "expectedDelivery" + interval '1 day') AS ontime,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_try - "createdAt") / 86400) AS p50,
             percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM first_try - "createdAt") / 86400) AS p90
      FROM firsts WHERE first_try IS NOT NULL GROUP BY 1, 2`;
    for (const t of timing) {
      const k = `${t.code}:${t.lane}`;
      stats[k] = { ...(stats[k] ?? { delivered: 0, rto: 0 }), tried: Number(t.n), onTime: Number(t.ontime), p50: t.p50 === null ? null : Number(t.p50), p90: t.p90 === null ? null : Number(t.p90) };
    }
    this.couriers.setLaneStats(stats);
    return rows.length;
  }

  async all(days = 30, now = new Date()): Promise<Scorecard[]> {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - days * DAY);

    const pickups = await this.prisma.pickup.findMany({
      where: { brandId, slotEnd: { gte: from, lte: now }, status: { in: ['PICKED_UP', 'MISSED', 'REASSIGNED'] }, parcelCount: { gt: 0 } },
      select: { courierCode: true, status: true, pickedUpAt: true, slotEnd: true },
    });
    const finished = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED', 'NDR', 'OUT_FOR_DELIVERY'] }, events: { some: { occurredAt: { gte: from } } } },
      select: {
        courierCode: true,
        status: true,
        expectedDelivery: true,
        attemptCount: true,
        disputedAttempts: true,
        events: { where: { status: { in: ['DELIVERED', 'NDR', 'RTO_INITIATED'] } }, select: { status: true, occurredAt: true } },
      },
    });
    const flags = await this.prisma.redFlag.findMany({
      where: { brandId, createdAt: { gte: from } },
      select: {
        courierCode: true,
        waitingOn: true,
        resolvedAt: true,
        createdAt: true,
        shipment: { select: { courierCode: true } },
        pickup: { select: { courierCode: true } },
        events: { select: { kind: true, actorParty: true, promiseAt: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
      },
    });

    return this.couriers.list().map((c) => {
      const p = pickups.filter((x) => x.courierCode === c.code);
      const onTimePickups = p.filter((x) => x.status === 'PICKED_UP' && x.pickedUpAt && x.pickedUpAt <= x.slotEnd).length;
      const s = finished.filter((x) => x.courierCode === c.code);
      const delivered = s.filter((x) => x.events.some((e) => e.status === 'DELIVERED'));
      const deliveredOnTime = delivered.filter((x) => {
        const at = x.events.find((e) => e.status === 'DELIVERED')!.occurredAt;
        return !x.expectedDelivery || at <= istAt(x.expectedDelivery, 24);
      }).length;
      const ended = s.filter((x) => x.events.some((e) => e.status === 'DELIVERED' || e.status === 'RTO_INITIATED'));
      const withNdr = ended.filter((x) => x.events.some((e) => e.status === 'NDR')).length;
      const rto = ended.filter((x) => x.events.some((e) => e.status === 'RTO_INITIATED')).length;

      const theirs = flags.filter((f) => (f.shipment?.courierCode ?? f.pickup?.courierCode ?? f.courierCode) === c.code);
      // Asked of them: an issue where a message, reminder or the opening went to the courier.
      let asked = 0;
      let inTime = 0;
      for (const f of theirs) {
        const firstAsk = f.events.find((e) => (e.kind === 'ASK' || e.kind === 'REMINDER') && e.actorParty !== 'COURIER');
        if (!firstAsk) continue;
        asked++;
        const answer = f.events.find((e) => e.actorParty === 'COURIER' && e.createdAt >= firstAsk.createdAt);
        if (answer && answer.createdAt.getTime() - firstAsk.createdAt.getTime() <= ANSWER_HOURS * HOUR) inTime++;
      }
      const events = theirs.flatMap((f) => f.events);
      const issues = {
        raised: theirs.length,
        askedOfThem: asked,
        answeredInTime: inTime,
        answerPct: pct(inTime, asked),
        remindersIgnored: events.filter((e) => e.kind === 'REMINDER').length,
        promisesMade: events.filter((e) => e.actorParty === 'COURIER' && e.promiseAt).length,
        promisesBroken: events.filter((e) => e.kind === 'PROMISE_BROKEN').length,
        waitingOnThem: theirs.filter((f) => !f.resolvedAt && f.waitingOn === 'COURIER').length,
      };
      const pickupPct = pct(onTimePickups, p.length);
      const deliveryPct = pct(deliveredOnTime, delivered.length);
      const parts = [
        [pickupPct, 40],
        [deliveryPct, 30],
        [issues.answerPct, 30],
      ].filter(([v]) => v !== null) as [number, number][];
      const weight = parts.reduce((n, [, w]) => n + w, 0);
      const contract = DEMO_COURIERS.find((x) => x.code === c.code)?.pickupOnTimePct ?? 90;
      return {
        code: c.code,
        name: c.name,
        active: c.active,
        pickups: {
          due: p.length,
          onTime: onTimePickups,
          pct: pickupPct,
          missed: p.filter((x) => x.status === 'MISSED').length,
          notConfirmed: p.filter((x) => x.status === 'REASSIGNED').length,
        },
        deliveries: { done: delivered.length, onTime: deliveredOnTime, pct: deliveryPct },
        failedDeliveryPct: pct(withNdr, ended.length),
        rtoPct: pct(rto, ended.length),
        disputes: (() => {
          const attempts = s.reduce((n, x) => n + x.attemptCount, 0);
          const disputed = s.reduce((n, x) => n + x.disputedAttempts, 0);
          return { attempts, disputed, pct: attempts >= MIN_SAMPLE ? Math.round((disputed / attempts) * 1000) / 10 : null };
        })(),
        issues,
        score: weight >= 40 ? Math.round(parts.reduce((n, [v, w]) => n + v * w, 0) / weight) : null,
        usedPickupPct: pickupPct ?? contract,
        usedSource: pickupPct !== null ? 'earned' : 'contract',
      };
    });
  }

  /**
   * The weekly review pack for one courier: every breach with its time and
   * proof, ready to send to their account manager and to discuss in the call.
   */
  async review(code: string, days = 7, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const card = (await this.all(days, now)).find((c) => c.code === code.toUpperCase());
    if (!card) throw new NotFoundException('Unknown courier');
    const from = new Date(now.getTime() - days * DAY);

    const pickups = await this.prisma.pickup.findMany({
      where: { brandId, courierCode: card.code, slotEnd: { gte: from, lte: now }, OR: [{ status: { in: ['MISSED', 'REASSIGNED'] } }, { status: 'PICKED_UP', pickedUpAt: { gt: this.prisma.pickup.fields.slotEnd } }] },
      include: { warehouse: true },
      orderBy: { slotStart: 'asc' },
    });
    const late = await this.prisma.shipment.findMany({
      where: { brandId, courierCode: card.code, expectedDelivery: { gte: new Date(from.getTime() - 3 * DAY), lt: istAt(now, 0) }, status: { notIn: ['CANCELLED', 'BOOKED', 'PICKUP_SCHEDULED'] } },
      include: { order: true, events: { where: { status: 'DELIVERED' }, take: 1 } },
      orderBy: { expectedDelivery: 'asc' },
    });
    const lateRows = late
      .filter((s) => {
        const d = s.events[0]?.occurredAt;
        return s.expectedDelivery && (d ? d > istAt(s.expectedDelivery, 24) : !['RTO_INITIATED', 'RTO_DELIVERED'].includes(s.status));
      })
      .map((s) => ({
        awb: s.awb,
        order: s.order.orderNumber,
        city: s.order.city,
        promised: s.expectedDelivery,
        delivered: s.events[0]?.occurredAt ?? null,
        daysLate: Math.max(1, Math.floor(((s.events[0]?.occurredAt ?? now).getTime() - istAt(s.expectedDelivery!, 24).getTime()) / DAY) + 1),
      }));

    const flags = await this.prisma.redFlag.findMany({
      where: { brandId, createdAt: { gte: from }, OR: [{ shipment: { courierCode: card.code } }, { pickup: { courierCode: card.code } }, { courierCode: card.code }] },
      include: { events: { orderBy: { createdAt: 'asc' } }, shipment: { include: { order: true } }, pickup: { include: { warehouse: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const about = (f: (typeof flags)[number]) =>
      f.shipment ? `#${f.shipment.order.orderNumber} · AWB ${f.shipment.awb}` : f.pickup ? `${f.pickup.warehouse.name} · ${slotLabel(f.pickup.slotStart)}` : 'Account';

    return {
      courier: { code: card.code, name: card.name },
      period: { from, to: now, days },
      card,
      pickups: pickups.map((p) => ({
        when: p.slotStart,
        vendor: p.warehouse.name,
        slot: slotLabel(p.slotStart),
        parcels: p.parcelCount,
        what: p.status === 'MISSED' ? `Missed${p.missReason ? `: ${p.missReason}` : ''}` : p.status === 'REASSIGNED' ? 'Not confirmed 2 hours before; moved to another courier' : `Picked up late at ${fmt(p.pickedUpAt!)}`,
      })),
      lateDeliveries: lateRows,
      ignored: flags
        .filter((f) => f.events.some((e) => e.kind === 'REMINDER'))
        .map((f) => ({ id: f.id, title: f.title, about: about(f), reminders: f.events.filter((e) => e.kind === 'REMINDER').length, open: !f.resolvedAt })),
      brokenPromises: flags.flatMap((f) =>
        f.events.filter((e) => e.kind === 'PROMISE_BROKEN').map((e) => ({ id: f.id, title: f.title, about: about(f), what: e.body, at: e.createdAt })),
      ),
      claims: flags
        .filter((f) => f.type === 'PICKUP_CLAIM')
        .map((f) => ({
          id: f.id,
          title: f.title,
          about: about(f),
          withPhoto: f.events.some((e) => e.photoId),
          hoursCheck: f.events.find((e) => e.body.startsWith('Checked:'))?.body ?? null,
          outcome: f.outcome,
        })),
    };
  }

  async rtoRate(days: number, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const { from, to } = rtoWindow(now, days);
    const ships = await this.prisma.shipment.findMany({
      where: { brandId, createdAt: { gte: from, lt: to } },
      select: { status: true, failReason: true, createdAt: true, order: { select: { paymentMode: true, pincode: true, orderValue: true } } },
    });
    return rtoRate(ships.map((s) => ({ status: s.status, failReason: s.failReason, bookedAt: s.createdAt, paymentMode: s.order.paymentMode, pincode: s.order.pincode, orderValue: Number(s.order.orderValue) })), now, days);
  }

  /** Courier lag (K4): webhook and API scans only, per courier per IST day, in minutes. */
  async lag(days: number, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - days * 86_400_000);
    const rows = await this.prisma.$queryRaw<Array<{ courierCode: string; day: string; scans: bigint; p50: number | null; p95: number | null }>>`
      SELECT s."courierCode", to_char((e."receivedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
        count(*) AS scans,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY e."lagMs") / 60000.0 AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY e."lagMs") / 60000.0 AS p95
      FROM "TrackingEvent" e JOIN "Shipment" s ON s.id = e."shipmentId"
      WHERE s."brandId" = ${brandId} AND e."receivedAt" >= ${since} AND e."lagMs" IS NOT NULL AND e."lagMs" >= 0
        AND e.source IN ('WEBHOOK', 'API_PULL', 'RECON')
      GROUP BY 1, 2 ORDER BY 1, 2`;
    const by = new Map<string, Array<{ day: string; scans: number; p50Min: number | null; p95Min: number | null }>>();
    for (const r of rows) by.set(r.courierCode, [...(by.get(r.courierCode) ?? []), { day: r.day, scans: Number(r.scans), p50Min: r.p50 === null ? null : Math.round(Number(r.p50)), p95Min: r.p95 === null ? null : Math.round(Number(r.p95)) }]);
    return [...by.entries()].map(([code, d]) => ({ courierCode: code, name: this.couriers.list().find((c) => c.code === code)?.name ?? code, days: d, p95Min: Math.max(...d.map((x) => x.p95Min ?? 0)) }));
  }
}
