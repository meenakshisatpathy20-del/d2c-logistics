import { reasonCode, reasonText } from '../common/reason-code.js';
import { randomUUID } from 'node:crypto';
import { callsBefore } from '../calls/calls.js';
import { Injectable, Logger } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { type CustomerStep, langOf, sendCustomerUpdate } from '../alerts/customer-updates.js';
import { EMBARGO_DAYS, EMBARGO_REMARK } from '../couriers/lane-guard.js';
import { createToken } from '../auth/session.js';
import { BrandService } from '../common/brand.service.js';
import { settleAdvance } from '../common/cod-advance.js';
import { CouriersService } from '../couriers/couriers.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { TrackingScan } from '../couriers/courier.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type Conflict, confidenceOf, placeJump, statusConflict, timeDoubt } from './truth.js';
import { canMove, foldStatus, payloadHash, scanFingerprint } from './events.js';

const HOUR = 60 * 60 * 1000;
export const NO_SCAN_HOURS = 48;
/** Picked up but no hub scan within a day: the parcel may still be with the executive. */
export const NOT_AT_HUB_HOURS = 24;
/** No scan for a week: treat as lost and start the claim. */
export const LIKELY_LOST_DAYS = 7;
const ACTIVE = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR', 'RTO_INITIATED'] as const;
type Status = (typeof ACTIVE)[number] | 'DELIVERED' | 'RTO_DELIVERED';
type Tracked = Prisma.ShipmentGetPayload<{ include: { courier: true; order: { include: { pickupWarehouse: true } }; events: true } }>;

/**
 * Pulls new scans from each shipment's courier, moves the shipment along, and
 * keeps red flags in step: raised with an owner when something goes wrong,
 * resolved by itself when the parcel moves again.
 */
/** Cases about a parcel not yet collected: a pickup scan answers all of them. */
const PICKUP_CASES = ['PICKUP_PENDING', 'PICKUP_CLAIM', 'PICKUP_MISSED', 'PICKUP_UNCONFIRMED', 'PICKUP_FAR_DROP', 'PARCELS_WAITING', 'PICKED_NOT_SCANNED'];

@Injectable()
export class TrackingService {
  private readonly log = new Logger(TrackingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly couriers: CouriersService,
    private readonly brands: BrandService,
    private readonly alerts: AlertsService,
  ) {}

  async sync(now: Date = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const shipments = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: [...ACTIVE] } },
      include: {
        courier: true,
        order: { include: { pickupWarehouse: true } },
        events: { orderBy: { occurredAt: 'asc' } },
      },
    });
    let scans = 0;
    const batch = await this.batched(shipments);

    for (const s of shipments) {
      const pickedUp = s.events.find((e) => e.status === 'PICKED_UP');
      if (!pickedUp) continue;
      const last = s.events.at(-1)!;
      // The demo journey puts pickup 20 hours after booking; anchor it to the real pickup time.
      const anchor = new Date(pickedUp.occurredAt.getTime() - 20 * HOUR);
      const adapter = this.couriers.get(s.courierCode);
      const got = batch.get(`${s.courierCode}:${s.awb}`) ?? (await this.trackWithRetry(brandId, s, () => adapter.track(s.awb, anchor, s.etaDays, now), now));
      if (!got) continue;
      const journey = got;
      // A live courier's full history is checked every time, so a scan it uploaded late is still saved.
      // The demo journey is made up on each call, so only its newer steps count.
      const live = adapter.mode !== 'DEMO';
      const candidates = journey.filter((e) => !['BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP'].includes(e.status) && (live || e.occurredAt > last.occurredAt));
      // No new scan still runs the checks below (a parcel that has gone quiet).
      const rawId = live && candidates.length ? await this.keepRaw(brandId, s.courierCode, 'API_PULL', { awb: s.awb, scans: journey }) : null;
      const added = candidates.length ? await this.save(s, candidates, live ? 'API_PULL' : 'DEMO', rawId, now) : [];
      scans += await this.apply(brandId, s, added, now);
      if (live) await this.dateMoved(brandId, s, journey, now);
    }

    if (scans) this.log.log({ scans });
    return { checked: shipments.length, scans };
  }


  /**
   * H5: a courier call that fails (timeout, error) is retried 3 times, 5 minutes apart; the parcel
   * waits in between. After the third failure a person gets one case for that courier, not a crash
   * of the whole sync. A call that works again closes the retry.
   */
  private async trackWithRetry(brandId: string, s: { courierCode: string; awb: string; courier: { name: string } }, call: () => Promise<TrackingScan[]>, now: Date) {
    const pending = await this.prisma.courierRetry.findFirst({ where: { brandId, courierCode: s.courierCode, kind: 'TRACK', awb: s.awb, doneAt: null } });
    if (pending && pending.nextAt > now) return null;
    try {
      const scans = await call();
      if (pending) await this.prisma.courierRetry.update({ where: { id: pending.id }, data: { doneAt: now, outcome: 'OK' } });
      return scans;
    } catch (e) {
      const error = (e as Error).message.slice(0, 300);
      this.log.warn({ courier: s.courierCode, awb: s.awb, error });
      if (!pending) {
        await this.prisma.courierRetry.create({ data: { brandId, courierCode: s.courierCode, kind: 'TRACK', awb: s.awb, tries: 1, nextAt: new Date(now.getTime() + 5 * 60_000), lastError: error } });
      } else if (pending.tries >= 3) {
        await this.prisma.courierRetry.update({ where: { id: pending.id }, data: { tries: pending.tries + 1, lastError: error, doneAt: now, outcome: 'TO_PERSON' } });
        const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'COURIER_CALL_FAILED', courierCode: s.courierCode, resolvedAt: null } });
        const owner = await this.brands.ownerFor('OPS');
        if (open) await this.prisma.issueEvent.create({ data: { flagId: open.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `AWB ${s.awb} also failed 3 times: ${error}`, createdAt: now } });
        else
          await this.prisma.redFlag.create({
            data: { brandId, type: 'COURIER_CALL_FAILED', severity: 'WARNING', courierCode: s.courierCode, ownerId: owner?.id, title: `${s.courier.name} tracking calls failing`, message: `Tracking AWB ${s.awb} failed 3 times, 5 minutes apart: ${error}`, action: 'Check the courier login and API; the parcels are tried again on the next sync', waitingOn: 'OURS', waitingSince: now, dueAt: new Date(now.getTime() + 4 * HOUR), createdAt: now },
          });
      } else {
        await this.prisma.courierRetry.update({ where: { id: pending.id }, data: { tries: pending.tries + 1, lastError: error, nextAt: new Date(now.getTime() + 5 * 60_000) } });
      }
      return null;
    }
  }

  /** Live couriers that track many AWBs in one call are asked once per 50 parcels. A failed batch falls back to one by one. */
  private async batched(shipments: Array<{ courierCode: string; awb: string; events: { status: string }[] }>) {
    const out = new Map<string, TrackingScan[]>();
    const by = new Map<string, string[]>();
    for (const s of shipments) if (s.events.some((e) => e.status === 'PICKED_UP')) by.set(s.courierCode, [...(by.get(s.courierCode) ?? []), s.awb]);
    for (const [code, awbs] of by) {
      const a = this.couriers.get(code);
      if (a.mode === 'DEMO' || !a.trackMany) continue;
      const got = await a.trackMany(awbs).catch((e: Error) => (this.log.warn({ courier: code, batch: awbs.length, error: e.message }), null));
      for (const [awb, scans] of got ?? []) out.set(`${code}:${awb}`, scans);
    }
    return out;
  }

  /**
   * Nightly reconciliation (K12): every active parcel with a live courier is checked against the
   * courier's own record. Anything we are missing is saved with source RECON and goes through
   * the same steps as any other scan, so a lost webhook cannot leave a parcel wrong for long.
   */
  async reconcile(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const shipments = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: [...ACTIVE, 'BOOKED', 'PICKUP_SCHEDULED'] } },
      include: { courier: true, order: { include: { pickupWarehouse: true } }, events: { orderBy: { occurredAt: 'asc' } } },
    });
    const live = shipments.filter((s) => this.couriers.get(s.courierCode).mode !== 'DEMO');
    const batch = new Map<string, TrackingScan[]>();
    for (const code of new Set(live.map((s) => s.courierCode))) {
      const a = this.couriers.get(code);
      const awbs = live.filter((s) => s.courierCode === code).map((s) => s.awb);
      if (a.trackMany) for (const [awb, sc] of (await a.trackMany(awbs).catch(() => new Map<string, TrackingScan[]>()))) batch.set(`${code}:${awb}`, sc);
    }
    let differences = 0;
    let fixed = 0;
    for (const s of live) {
      const theirs = batch.get(`${s.courierCode}:${s.awb}`) ?? (await this.couriers.get(s.courierCode).track(s.awb, s.createdAt, s.etaDays, now).catch(() => null));
      if (!theirs) continue;
      const courierSays = foldStatus('BOOKED', theirs);
      if (courierSays === s.status || !canMove(s.status, courierSays)) continue;
      differences++;
      const rawId = await this.keepRaw(brandId, s.courierCode, 'RECON', { awb: s.awb, scans: theirs });
      const added = await this.save(s, theirs.filter((e) => !['BOOKED', 'PICKUP_SCHEDULED'].includes(e.status)), 'RECON', rawId, now);
      if ((await this.apply(brandId, s, added, now)) > 0) fixed++;
    }
    await this.prisma.auditLog.create({ data: { brandId, action: 'NIGHTLY_RECON', entityType: 'Brand', entityId: brandId, after: { checked: live.length, differences, fixed }, createdAt: now } });
    return { checked: live.length, differences, fixed };
  }

  /**
   * Scans pushed by a courier's webhook, applied the moment they arrive (no
   * waiting for the next pull). Repeats and scans older than the last one are
   * ignored, so a courier retrying the same push changes nothing.
   */
  async push(courierCode: string, scans: Array<TrackingScan & { awb: string }>, now = new Date(), rawId: string | null = null) {
    const brandId = await this.brands.currentBrandId();
    const byAwb = new Map<string, TrackingScan[]>();
    for (const sc of scans) byAwb.set(sc.awb, [...(byAwb.get(sc.awb) ?? []), sc]);
    const out: Array<{ awb: string; result: string }> = [];
    for (const [awb, list] of byAwb) {
      const s = await this.prisma.shipment.findFirst({
        where: { brandId, awb, courierCode },
        include: { courier: true, order: { include: { pickupWarehouse: true } }, events: { orderBy: { occurredAt: 'asc' } } },
      });
      if (!s) {
        out.push({ awb, result: 'Not one of our AWBs with this courier' });
        continue;
      }
      if (s.status === 'CANCELLED') {
        out.push({ awb, result: 'Shipment cancelled: scan kept out' });
        continue;
      }
      const sorted = [...list].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
      // The pickup scan: the parcel has left the warehouse.
      const pickup = sorted.find((e) => e.status === 'PICKED_UP');
      const pickedNow = !!pickup && !s.events.some((e) => e.status === 'PICKED_UP') && (await this.save(s, [pickup], 'WEBHOOK', rawId, now)).length > 0;
      if (pickup && pickedNow) {
        if (['BOOKED', 'PICKUP_SCHEDULED'].includes(s.status)) {
          // Audit #17: parcel and order move together or not at all.
          await this.prisma.$transaction([
            this.prisma.shipment.update({ where: { id: s.id }, data: { status: 'PICKED_UP', lastScanAt: pickup.occurredAt } }),
            this.prisma.order.update({ where: { id: s.orderId }, data: { status: 'IN_TRANSIT' } }),
          ]);
          s.status = 'PICKED_UP';
        }
        await this.resolve(s.id, PICKUP_CASES, now, 'Picked up: the courier scan shows it');
        if (s.pickupId) await this.pickupAnswered(s.pickupId, now);
      }
      // Each scan is saved once by its fingerprint; one older than the last courier scan is kept as late.
      const added = await this.save(s, sorted.filter((e) => !['BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP'].includes(e.status)), 'WEBHOOK', rawId, now);
      if (!added.length && !pickedNow) {
        out.push({ awb, result: 'Nothing new' });
        continue;
      }
      const n = added.length ? await this.apply(brandId, s, added, now) : 0;
      await this.dateMoved(brandId, s, sorted, now);
      const late = added.filter((e) => e.late).length;
      out.push({ awb, result: n ? `${n} new scan${n > 1 ? 's' : ''} applied${late ? ` (${late} late: kept in the history, status unchanged)` : ''}` : 'Picked up' });
    }
    return { received: scans.length, outcomes: out };
  }

  /**
   * Keeps a courier message exactly as it came, once: a repeat only counts up.
   * The original is what we show in a dispute.
   */
  async keepRaw(brandId: string | null, courierCode: string, source: string, payload: unknown, signed = false): Promise<string> {
    const hash = payloadHash(payload);
    const where = { courierCode_payloadHash: { courierCode, payloadHash: hash } };
    // Atomic in the database: the same message arriving several times at once is one row, counted.
    const n = await this.prisma.$executeRaw`
      INSERT INTO "CarrierEventRaw" ("id", "brandId", "courierCode", "source", "payload", "payloadHash", "signed", "seenCount", "receivedAt")
      VALUES (${randomUUID()}, ${brandId}, ${courierCode}, ${source}, ${JSON.stringify(payload)}::jsonb, ${hash}, ${signed}, 1, now())
      ON CONFLICT ("courierCode", "payloadHash") DO UPDATE SET "seenCount" = "CarrierEventRaw"."seenCount" + 1`;
    if (n < 1) throw new Error('Courier message not saved');
    return (await this.prisma.carrierEventRaw.findUniqueOrThrow({ where, select: { id: true } })).id;
  }

  /**
   * K8: the courier moved the expected delivery date. Saved on the shipment and the customer is told
   * once per new day (so a scan repeating the same date sends nothing). Not while the scans
   * contradict each other, and not once the parcel is out for delivery, delivered or returning.
   */
  private async dateMoved(brandId: string, s: Tracked, journey: TrackingScan[], now: Date) {
    const edd = [...journey].reverse().find((e) => e.expectedDelivery)?.expectedDelivery;
    if (!edd || Number.isNaN(edd.getTime())) return false;
    const fresh = await this.prisma.shipment.findUniqueOrThrow({ where: { id: s.id }, select: { status: true, expectedDelivery: true } });
    const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (fresh.expectedDelivery && day(fresh.expectedDelivery) === day(edd)) return false;
    await this.prisma.shipment.update({ where: { id: s.id }, data: { expectedDelivery: edd } });
    if (!fresh.expectedDelivery || !['PICKED_UP', 'IN_TRANSIT', 'NDR'].includes(fresh.status)) return false;
    const scans = [...s.events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
    if (statusConflict(scans, { paymentMode: s.order.paymentMode, codAmount: Number(s.order.codAmount) })) return false;
    const show = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
    await sendCustomerUpdate(this.alerts, {
      brandId, shipmentId: s.id, step: 'NEW_DATE', phone: s.order.customerPhone, orderNumber: s.order.orderNumber,
      courier: s.courier.name, cod: 0, now, lang: langOf(s.order), email: s.order.customerEmail, date: show(edd), was: show(fresh.expectedDelivery), dayKey: day(edd),
    });
    return true;
  }

  /**
   * Saves scans for one shipment, each once by its fingerprint (courier, AWB, status,
   * minute, place). The database decides, so a webhook and a pull arriving together
   * cannot both save it. A scan older than the last courier scan is kept and marked late.
   */
  private async save(s: Tracked, scans: TrackingScan[], source: string, rawId: string | null, now: Date) {
    const place = (where: string) =>
      where === 'Origin hub' ? `${s.order.pickupWarehouse.city} hub` : where === 'Destination hub' ? `${s.order.city || s.order.pincode} hub` : where;
    const lastCourier = [...s.events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()).reverse().find((e) => !['BOOKED', 'PICKUP_SCHEDULED'].includes(e.status));
    const added: Array<TrackingScan & { late: boolean }> = [];
    for (const e of [...scans].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())) {
      const location = place(e.location);
      const late = !!lastCourier && e.occurredAt.getTime() < lastCourier.occurredAt.getTime();
      const lag = Math.max(-2e9, Math.min(2e9, now.getTime() - e.occurredAt.getTime()));
      try {
        const row = await this.prisma.trackingEvent.create({
          data: {
            shipmentId: s.id, status: e.status, location, remark: e.remark, occurredAt: e.occurredAt, receivedAt: now,
            source, statusCode: e.statusCode ?? null, rawId, fingerprint: scanFingerprint(s.courierCode, s.awb, e.status, e.occurredAt, location), late, lagMs: Math.round(lag),
          },
        });
        s.events.push(row);
        added.push({ ...e, location, late });
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') continue; // already saved: a repeat
        throw err;
      }
    }
    return added;
  }

  /**
   * Applies new scans to one shipment, whether pulled by the sync or pushed by
   * the courier's webhook: moves it along, tells the customer, runs the truth
   * check and keeps the red flags in step. Returns how many scans were new.
   */
  private async apply(brandId: string, s: Tracked, added: Array<TrackingScan & { late: boolean }>, now: Date): Promise<number> {
    // A late scan is history: it counts (an attempt, a place) but does not move the status.
    const fresh = added.filter((e) => !e.late);
    const before = s.events.filter((e) => !added.some((a) => a.occurredAt.getTime() === e.occurredAt.getTime() && a.status === e.status));
    const last = before.at(-1) ?? s.events.at(-1)!;
    const place = (where: string) =>
      where === 'Origin hub'
        ? `${s.order.pickupWarehouse.city} hub`
        : where === 'Destination hub'
          ? `${s.order.city || s.order.pincode} hub`
          : where;

    let status = s.status as Status;
    let conflict: Conflict | null = null;
    let doubt: Conflict | null = null;
    let jump: Conflict | null = null;
    let lastScanAt = s.lastScanAt ?? last.occurredAt;
    if (added.length) {
      // Forward only: a scan never moves the parcel back (a delivered parcel stays delivered;
      // a contradicting scan raises a case instead).
      status = foldStatus(s.status, fresh) as Status;
      if (fresh.length && fresh.at(-1)!.occurredAt > lastScanAt) lastScanAt = fresh.at(-1)!.occurredAt;
      // "Non-serviceable", "embargo" in the courier's own scan: learned for every brand, so the next parcel there books another courier.
      const embargo = added.find((e) => e.remark && EMBARGO_REMARK.test(e.remark));
      if (embargo) {
        const until = new Date(embargo.occurredAt.getTime() + EMBARGO_DAYS * 24 * 3_600_000);
        const reason = `${s.courier.name} scan on AWB ${s.awb}: "${embargo.remark!.slice(0, 120)}"`;
        await this.prisma.courierEmbargo.upsert({
          where: { courierCode_pincode: { courierCode: s.courierCode, pincode: s.order.pincode } },
          update: { until, reason, source: 'SCAN' },
          create: { courierCode: s.courierCode, pincode: s.order.pincode, until, reason, source: 'SCAN', createdAt: now },
        });
      }
      // Truth check: scans that contradict each other hold the order until someone has proof.
      conflict = statusConflict([...s.events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()), { paymentMode: s.order.paymentMode, codAmount: Number(s.order.codAmount) });
      // A far-city jump is checked on every new scan, the odd time only when the status moves.
      jump = placeJump(s.events, added);
      doubt = (status !== s.status ? timeDoubt(fresh, now) : null) ?? jump;
      const confidence = confidenceOf(conflict, doubt);
      // Money moves only at the highest confidence: scans that agree and times that make sense.
      const advanceStatus = Number(s.order.codAdvance) > 0 && confidence === 'HIGH' ? settleAdvance(status) : null;
      // Audit #17: the parcel's status, its transition record and the order's status are one write.
      await this.prisma.$transaction([
        this.prisma.shipment.update({ where: { id: s.id }, data: { status, lastScanAt } }),
        ...(status !== s.status ? [this.prisma.shipmentTransition.create({ data: { shipmentId: s.id, from: s.status, to: status, decision: conflict ? 'HELD' : 'APPLIED', confidence, at: now } })] : []),
        this.prisma.order.update({
        where: { id: s.orderId },
        data: {
          ...(advanceStatus ? { advanceStatus } : {}),
          status: conflict
            ? 'NEEDS_ATTENTION'
            : status === 'DELIVERED'
              ? 'DELIVERED'
              : status === 'NDR'
                ? 'NEEDS_ATTENTION'
                : status.startsWith('RTO')
                  ? 'RTO'
                  : 'IN_TRANSIT',
        },
        }),
      ]);
      // Tell the customer at the steps that matter to them (never for a status in conflict).
      const step = (['OUT_FOR_DELIVERY', 'NDR', 'RTO_INITIATED', 'DELIVERED'] as const).find((x) => fresh.some((e) => e.status === x) && x === status);
      if (step && !conflict && !doubt) {
        await sendCustomerUpdate(this.alerts, {
          brandId, shipmentId: s.id, step: step as CustomerStep, phone: s.order.customerPhone, orderNumber: s.order.orderNumber,
          courier: s.courier.name, cod: s.order.paymentMode === 'COD' ? Number(s.order.codAmount) : 0, remark: fresh.at(-1)?.remark, now, email: s.order.customerEmail,
          code: step === 'OUT_FOR_DELIVERY' ? s.deliveryCode : null,
          lang: langOf(s.order),
          attemptAt: step === 'NDR' ? lastScanAt : undefined,
          path: step === 'NDR' ? `/track/attempt?t=${encodeURIComponent(createToken('attempt-check', { shipmentId: s.id, at: lastScanAt.toISOString() }, 72 * 60, now))}` : undefined,
        });
      }
      // A new scan clears a "no scan" flag.
      await this.resolve(s.id, ['NO_SCAN_48H', 'NOT_AT_HUB'], now, status === 'DELIVERED' ? 'Delivered' : 'Moving again');
      // The parcel has left the vendor: its pickup case is answered by the scan, not by the chat, and the chasing stops.
      if (!['BOOKED', 'PICKUP_SCHEDULED'].includes(status)) {
        await this.resolve(s.id, PICKUP_CASES, now, 'Picked up: the courier scan shows it');
        if (s.pickupId) await this.pickupAnswered(s.pickupId, now);
      }
    }

    // One reason code for every failed delivery and return, so the same problem is counted and fixed the same way.
    const failScan = status === 'NDR' || status === 'RTO_INITIATED' ? [...fresh].reverse().find((e) => e.status === 'NDR' || e.status === status) : undefined;
    const why = failScan ? reasonCode(failScan.remark, failScan.statusCode) : status === 'NDR' || status === 'RTO_INITIATED' ? ((s.failReason as ReturnType<typeof reasonCode> | null) ?? reasonCode(fresh.at(-1)?.remark)) : null;
    if (why) await this.prisma.shipment.update({ where: { id: s.id }, data: { failReason: why } });
    // A2: each failed-attempt scan is counted; attempts the customer disputes are taken off (see track.service).
    const newTries = fresh.filter((e) => e.status === 'NDR').length;
    if (newTries) await this.prisma.shipment.update({ where: { id: s.id }, data: { attemptCount: { increment: newTries } } });
    if (status === 'NDR') {
      const calls = await callsBefore(this.prisma, s.id, brandId, lastScanAt);
      await this.raise(brandId, s.id, 'NDR', 'WARNING', 'SUPPORT', {
        title: 'Delivery failed',
        message: `${s.courier.name} · ${fresh.at(-1)?.remark ?? 'customer not available'} · ${s.order.city}${calls ? ` · Call log: ${calls.text}` : ''} · Reason: ${reasonText(why ?? 'OTHER')}`,
        action: 'Confirm reattempt',
        dueAt: new Date(lastScanAt.getTime() + 24 * HOUR),
        // The customer has the one-tap "did anyone come?" question: their turn first (12 h at most, then ours).
        waitingOn: 'CUSTOMER',
        now,
      });
    } else {
      await this.resolve(s.id, ['NDR'], now, status === 'DELIVERED' ? 'Delivered' : status.startsWith('RTO') ? 'Returned to seller' : 'Reattempt under way');
    }
    if (status === 'RTO_INITIATED') {
      await this.raise(brandId, s.id, 'RTO', 'CRITICAL', 'SUPPORT', {
        title: 'Returning to seller',
        message: `${s.courier.name} · ${reasonText(why ?? s.failReason ?? 'OTHER')} · ${s.order.city}`,
        action: 'Call customer',
        dueAt: new Date(now.getTime() + 4 * HOUR),
        now,
      });
    }
    // A return we asked for: a return scan closes it; a delivery instead is a claim, never a quiet close.
    if (fresh.length) {
      const asked = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'RTO_REQUESTED', resolvedAt: null } });
      if (asked && status.startsWith('RTO')) {
        await this.resolve(s.id, ['RTO_REQUESTED'], now, 'Courier started the return');
      } else if (asked && status === 'DELIVERED') {
        await this.resolve(s.id, ['RTO_REQUESTED'], now, 'Delivered instead of returned');
        const value = Number(s.order.orderValue);
        const cod = s.order.paymentMode === 'COD' ? Number(s.order.codAmount) : 0;
        const claim = await this.prisma.redFlag.create({
          data: {
            brandId, orderId: s.orderId, shipmentId: s.id, courierCode: s.courierCode, type: 'DELIVERED_AFTER_RTO', severity: 'CRITICAL',
            title: `${s.awb}: delivered after we asked for it back`,
            message: `We asked ${s.courier.name} on ${asked.createdAt.toLocaleDateString('en-IN')} to return AWB ${s.awb}, but it was delivered. ${cod > 0 ? `Remit the ₹${cod.toLocaleString('en-IN')} cash if it was collected, or pay` : 'Pay'} the order value ₹${value.toLocaleString('en-IN')} as a claim, with the delivery proof.`,
            action: 'Claim the order value (or the COD) from the courier, with our return request as proof',
            ownerId: (await this.brands.ownerFor('FINANCE'))?.id,
            waitingOn: 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 48 * HOUR), createdAt: now,
          },
        });
        await this.prisma.issueEvent.create({ data: { flagId: claim.id, kind: 'ASK', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: claim.message, createdAt: now } });
      }
    }
    if (status === 'RTO_DELIVERED' || status === 'DELIVERED') {
      await this.resolve(s.id, ['RTO', 'NDR', 'NO_SCAN_48H', 'NOT_AT_HUB'], now, conflict ? 'Held: the courier scans contradict each other' : status === 'DELIVERED' ? 'Delivered' : 'Returned to seller');
    }
    if (doubt && !conflict) {
      await this.raise(brandId, s.id, doubt === jump ? 'SCAN_PLACE_ODD' : 'SCAN_TIME_ODD', 'WARNING', 'SUPPORT', {
        title: doubt.title,
        message: `${s.courier.name} · AWB ${s.awb} · ${doubt.why} Applied, but no customer message or money change until it is confirmed.`,
        action: doubt.action,
        dueAt: new Date(now.getTime() + 12 * HOUR),
        waitingOn: 'COURIER',
        now,
      });
    }
    if (conflict) {
      await this.raise(brandId, s.id, 'STATUS_CONFLICT', 'CRITICAL', 'SUPPORT', {
        title: conflict.title,
        message: `${s.courier.name} · AWB ${s.awb} · ${conflict.why}`,
        action: conflict.action,
        dueAt: new Date(now.getTime() + 4 * HOUR),
        now,
      });
    }

    const silentHours = (now.getTime() - lastScanAt.getTime()) / HOUR;
    // Picked up but never reached the hub: a day is enough to ask. In transit: two days.
    const silent =
      status === 'PICKED_UP' && silentHours >= NOT_AT_HUB_HOURS
        ? { type: 'NOT_AT_HUB', what: (h: number) => `Not at the hub ${h >= 48 ? `${Math.floor(h / 24)} days` : `${h} hours`} after pickup` }
        : status === 'IN_TRANSIT' && silentHours >= NO_SCAN_HOURS
          ? { type: 'NO_SCAN_48H', what: (h: number) => `No scan for ${h >= 48 ? `${Math.floor(h / 24)} days` : `${h} hours`}` }
          : null;
    if (silent) {
      const lastPlace = place(added.at(-1)?.location ?? last.location ?? '');
      const lost = silentHours >= LIKELY_LOST_DAYS * 24;
      await this.raise(brandId, s.id, silent.type, 'CRITICAL', 'OPS', {
        title: lost ? `No scan for ${Math.floor(silentHours / 24)} days: likely lost` : silent.what(Math.floor(silentHours)),
        message: `${s.courier.name} · last seen at ${lastPlace} · ${s.order.city}`,
        action: lost ? 'Raise a lost claim' : 'Ask the courier where it is',
        dueAt: new Date(now.getTime() + 4 * HOUR),
        now,
      });
    }
    return added.length;
  }

  private async raise(
    brandId: string,
    shipmentId: string,
    type: string,
    severity: 'WARNING' | 'CRITICAL',
    role: 'OPS' | 'SUPPORT',
    f: { title: string; message: string; action: string; dueAt: Date; now: Date; waitingOn?: 'CUSTOMER' | 'COURIER' },
  ) {
    // "Not at hub" and "no scan" are one problem (the parcel went quiet): one issue per parcel, not two.
    const silentTypes = ['NO_SCAN_48H', 'NOT_AT_HUB'];
    const open = await this.prisma.redFlag.findFirst({ where: { type: silentTypes.includes(type) ? { in: silentTypes } : type, shipmentId, resolvedAt: null } });
    if (open && open.type !== type) await this.prisma.redFlag.update({ where: { id: open.id }, data: { type } });
    if (open) {
      // Keep the hours count current on an open "no scan" flag.
      if (open.title !== f.title) {
        const nowLost = f.title.includes('likely lost') && !open.title.includes('likely lost');
        await this.prisma.redFlag.update({ where: { id: open.id }, data: { title: f.title, ...(nowLost ? { action: f.action, severity: 'CRITICAL' } : {}) } });
        if (nowLost) {
          await this.prisma.issueEvent.create({
            data: { flagId: open.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `${LIKELY_LOST_DAYS} days without a scan: treat it as lost. Ask the courier to declare it lost and raise the claim.`, createdAt: f.now },
          });
        }
      }
      return;
    }
    const owner = await this.brands.ownerFor(role);
    const data = { title: f.title, message: f.message, action: f.action, dueAt: f.dueAt, ownerId: owner?.id, ...(f.waitingOn ? { waitingOn: f.waitingOn, waitingSince: null } : {}) };
    // One flag per problem per shipment: a problem that comes back reopens its flag.
    const earlier = await this.prisma.redFlag.findFirst({ where: { type, shipmentId } });
    // Someone closed this problem by hand: it stays closed for the same status.
    if (earlier?.resolvedAt && earlier.actedAt && earlier.actedAt.getTime() === earlier.resolvedAt.getTime()) return;
    if (earlier) {
      await this.prisma.redFlag.update({ where: { id: earlier.id }, data: { ...data, resolvedAt: null } });
    } else {
      await this.prisma.redFlag.create({ data: { ...data, brandId, shipmentId, type, severity, createdAt: f.now } });
    }
  }

  /**
   * A case on a whole pickup closes when its last parcel is scanned as picked
   * up; until then it says which parcels are still at the vendor, so the
   * chaser asks only for those.
   */
  private async pickupAnswered(pickupId: string, now: Date) {
    const open = await this.prisma.redFlag.findMany({ where: { pickupId, shipmentId: null, resolvedAt: null, type: { in: PICKUP_CASES } } });
    if (!open.length) return;
    const waiting = await this.prisma.shipment.findMany({ where: { pickupId, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } }, select: { awb: true } });
    for (const f of open) {
      if (!waiting.length) {
        await this.prisma.redFlag.update({ where: { id: f.id }, data: { resolvedAt: now, outcome: 'Picked up: every parcel has a courier scan', waitingOn: null } });
        await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'RESOLVED', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: 'Every parcel in this pickup now has a pickup scan.', createdAt: now } });
      } else {
        const body = `Still at the vendor: ${waiting.slice(0, 15).map((w) => w.awb).join(', ')}${waiting.length > 15 ? ` and ${waiting.length - 15} more` : ''}.`;
        const last = await this.prisma.issueEvent.findFirst({ where: { flagId: f.id, kind: 'SYSTEM' }, orderBy: { createdAt: 'desc' } });
        if (last?.body !== body) await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body, createdAt: now } });
      }
    }
  }

  /** Closes a flag on the real outcome the courier's scans show. */
  private async resolve(shipmentId: string, types: string[], now: Date, outcome: string) {
    await this.prisma.redFlag.updateMany({ where: { shipmentId, type: { in: types }, resolvedAt: null }, data: { resolvedAt: now, outcome, waitingOn: null } });
  }
}
