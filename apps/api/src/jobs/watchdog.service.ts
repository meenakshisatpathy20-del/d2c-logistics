import { claimClock } from '../couriers/claims.js';
import { CUSTOMER_PROMISE_H, customerRef } from '../issues/customer-ref.js';
import { Injectable, Logger } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { BrandService } from '../common/brand.service.js';
import { istAt, nextWorkingDayOffset, slotLabel } from '../common/ist.js';
import { WATCHDOG } from '../issues/issue-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';

const HOUR = 3600_000;
const clock = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const DAY = 24 * HOUR;

type Target = { shipmentId?: string; pickupId?: string; orderId?: string };
type Raise = Target & {
  type: string;
  severity: 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  action: string;
  dueAt: Date;
  role?: 'OPS' | 'SUPPORT';
};

const date = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const fmtInr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * The deadline check. Runs every minute with the other jobs and looks at every
 * open order and parcel against a deadline, so none can sit quietly at any step.
 * Each problem it finds becomes an issue with an owner; each closes by itself
 * once the order moves on.
 */
@Injectable()
export class WatchdogService {
  private readonly log = new Logger(WatchdogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly alerts: AlertsService,
  ) {}

  /**
   * Every customer request was promised an update within 48 hours. If it is
   * still open with nothing sent to the customer, they get an honest "still on
   * it" message and the case goes red for its owner's manager.
   */
  async customerPromise(brandId: string, now: Date) {
    const cutoff = new Date(now.getTime() - CUSTOMER_PROMISE_H * 3_600_000);
    const late = await this.prisma.redFlag.findMany({
      where: { brandId, resolvedAt: null, createdAt: { lte: cutoff }, events: { some: { actorParty: 'CUSTOMER', via: 'TRACKING_PAGE' } }, NOT: { events: { some: { kind: 'CUSTOMER_UPDATE' } } } },
      include: { order: true },
      take: 100,
    });
    for (const f of late) {
      if (!f.order) continue;
      const ref = customerRef(f.id);
      const hi = f.order.language === 'hi';
      await this.alerts.send({
        brandId, channel: 'SMS', to: `+91 ${f.order.customerPhone}`, kind: 'CUSTOMER_CASE_UPDATE', title: `Update on ${ref}`,
        body: hi ? `D2C: Aapki shikayat ${ref} par hum abhi bhi kaam kar rahe hain. Senior team ko de diya hai; jaldi update denge.` : `D2C: We are still working on your request ${ref} (order ${f.order.orderNumber}). It is now with a senior team member; we will update you soon.`,
        dedupeKey: `case-48h:${f.id}`, now,
      });
      await this.prisma.redFlag.update({ where: { id: f.id }, data: { severity: 'CRITICAL', escalationLevel: { increment: 1 }, escalatedAt: now } });
      await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'CUSTOMER_UPDATE', actorName: 'Watchdog', actorParty: 'SYSTEM', body: `48 hours without an answer to the customer: sent "still working on it" and raised to the manager.`, via: 'SMS', createdAt: now } });
    }
    return late.length;
  }

  async run(now: Date = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const counts = {
      notBooked: await this.notBooked(brandId, now),
      notPacked: await this.notPacked(brandId, now),
      waiting: await this.parcelsWaiting(brandId, now),
      outForDelivery: await this.outForDelivery(brandId, now),
      delayed: await this.delayed(brandId, now),
      returns: await this.returnStuck(brandId, now),
      rtoUnchecked: await this.rtoUnchecked(brandId, now),
      attempts: await this.attempts(brandId, now),
      ndr36: await this.ndrNoAction(brandId, now),
      notScanned: await this.handedNotScanned(brandId, now),
      claims: await claimClock(this.prisma, brandId, now),
      customer48: await this.customerPromise(brandId, now),
    };
    if (Object.values(counts).some(Boolean)) this.log.log(counts);
    return counts;
  }

  /** An order that came in but was never booked within 24 hours. */
  private async notBooked(brandId: string, now: Date) {
    const orders = await this.prisma.order.findMany({
      // Orders held by the payment guard have their own payment issue; they are not "forgotten".
      where: { brandId, status: 'NEW', createdAt: { lt: new Date(now.getTime() - DAY) }, shipments: { none: { status: { not: 'CANCELLED' } } }, OR: [{ paymentStatus: null }, { paymentStatus: { notIn: ['PENDING', 'MISMATCH', 'REFUNDED'] } }] },
      include: { pickupWarehouse: true },
    });
    for (const o of orders) {
      const hours = Math.floor((now.getTime() - o.createdAt.getTime()) / HOUR);
      await this.raise(brandId, now, {
        orderId: o.id,
        type: 'NOT_BOOKED',
        severity: 'WARNING',
        title: `Order #${o.orderNumber} not booked for ${hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} hours`}`,
        message: `${o.customerName}, ${o.city || o.pincode} · ${fmtInr(Number(o.orderValue))} ${o.paymentMode} · ships from ${o.pickupWarehouse.name}`,
        action: 'Book it or cancel it',
        dueAt: new Date(now.getTime() + 4 * HOUR),
      });
    }
    await this.settle(brandId, 'NOT_BOOKED', orders.map((o) => o.id), now, async (f) => {
      const booked = await this.prisma.shipment.count({ where: { orderId: f.orderId!, status: { not: 'CANCELLED' } } });
      if (booked) return 'Booked';
      const o = await this.prisma.order.findUnique({ where: { id: f.orderId! } });
      return o?.status === 'CANCELLED' ? 'Order cancelled' : 'Booked';
    });
    return orders.length;
  }

  /** One hour before the slot, parcels the vendor has not marked packed. */
  private async notPacked(brandId: string, now: Date) {
    const pickups = await this.prisma.pickup.findMany({
      where: { brandId, status: { in: ['SCHEDULED', 'CONFIRMED'] }, slotStart: { lte: new Date(now.getTime() + HOUR) }, slotEnd: { gt: now } },
      include: { warehouse: true, courier: true, shipments: { where: { status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } } } },
    });
    const hit: string[] = [];
    for (const p of pickups) {
      const unpacked = p.shipments.filter((s) => !s.packedAt);
      if (!unpacked.length) continue;
      hit.push(p.id);
      await this.raise(brandId, now, {
        pickupId: p.id,
        type: 'NOT_PACKED',
        severity: 'WARNING',
        title: `${p.warehouse.name}: ${unpacked.length} of ${p.shipments.length} parcels not packed`,
        message: `${p.courier.name} pickup ${slotLabel(p.slotStart)} · the vendor has not marked them packed`,
        action: 'Ask the vendor to pack or postpone',
        dueAt: p.slotStart,
      });
    }
    await this.settle(brandId, 'NOT_PACKED', hit, now, async (f) => {
      const p = await this.prisma.pickup.findUnique({ where: { id: f.pickupId! } });
      if (p?.status === 'PICKED_UP') return 'Picked up';
      if (p?.status === 'POSTPONED') return 'Postponed by the vendor';
      if (p?.status === 'REASSIGNED' || p?.status === 'MISSED') return 'Moved to another courier';
      return 'Packed and ready';
    });
    return hit.length;
  }

  /**
   * The one-working-day cap: a parcel booked today must leave the vendor by the
   * end of the next working day. Past that, the founder hears about it.
   */
  private async parcelsWaiting(brandId: string, now: Date) {
    const parcels = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, pickupId: { not: null } },
      include: { order: { include: { pickupWarehouse: true } }, pickup: true, courier: true },
      orderBy: { createdAt: 'asc' },
    });
    const late = parcels.filter((s) => {
      const w = s.order.pickupWarehouse;
      return istAt(s.createdAt, w.closesAt, nextWorkingDayOffset(s.createdAt)).getTime() < now.getTime();
    });
    // One issue per vendor, on the pickup holding the oldest parcel.
    const byVendor = new Map<string, typeof late>();
    for (const s of late) byVendor.set(s.order.pickupWarehouseId, [...(byVendor.get(s.order.pickupWarehouseId) ?? []), s]);
    const hit: string[] = [];
    const founders = await this.prisma.user.findMany({ where: { brandId, role: 'ADMIN', active: true } });
    for (const [warehouseId, list] of byVendor) {
      const oldest = list[0];
      const value = list.reduce((n, s) => n + Number(s.order.orderValue), 0);
      const couriers = [...new Set(list.map((s) => s.courier.name))].join(', ');
      // Already open for this vendor on an older pickup: move it to the current one.
      const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'PARCELS_WAITING', resolvedAt: null, pickup: { warehouseId } } });
      if (open && open.pickupId !== oldest.pickupId) await this.prisma.redFlag.update({ where: { id: open.id }, data: { pickupId: oldest.pickupId } });
      hit.push(oldest.pickupId!);
      const flag = await this.raise(brandId, now, {
        pickupId: oldest.pickupId!,
        type: 'PARCELS_WAITING',
        severity: 'CRITICAL',
        title: `${list.length} parcels stuck at ${oldest.order.pickupWarehouse.name} since ${date(oldest.createdAt)}`,
        message: `${couriers} · ${fmtInr(value)} of orders not picked up within 1 working day`,
        action: 'Switch courier or get a pickup today',
        dueAt: new Date(now.getTime() + 2 * HOUR),
      });
      if (flag?.created) {
        for (const u of founders) {
          await this.alerts.send({
            brandId,
            userId: u.id,
            channel: 'APP',
            to: u.name,
            kind: 'FOUNDER_ALERT',
            title: `${list.length} parcels stuck at ${oldest.order.pickupWarehouse.name}`,
            body: `Not picked up within 1 working day (${couriers}, ${fmtInr(value)}).`,
            link: `/issues/${flag.id}`,
            dedupeKey: `founder:${flag.id}`,
            now,
          });
        }
      }
    }
    await this.settle(brandId, 'PARCELS_WAITING', hit, now, async () => 'Picked up');
    return byVendor.size;
  }

  /** Out for delivery with no delivered or failed scan by 9 pm that day. */
  private async outForDelivery(brandId: string, now: Date) {
    const list = await this.prisma.shipment.findMany({
      where: { brandId, status: 'OUT_FOR_DELIVERY', lastScanAt: { not: null } },
      include: { order: true, courier: true },
    });
    const late = list.filter((s) => istAt(s.lastScanAt!, 21).getTime() <= now.getTime());
    for (const s of late) {
      await this.raise(brandId, now, {
        shipmentId: s.id,
        type: 'OFD_NO_RESULT',
        severity: 'WARNING',
        title: 'Out for delivery, no result by 9 pm',
        message: `${s.courier.name} · ${s.awb} · ${s.order.city} · was it delivered or attempted?`,
        action: 'Ask the courier for the result',
        dueAt: new Date(now.getTime() + 12 * HOUR),
        role: 'SUPPORT',
      });
    }
    await this.settle(brandId, 'OFD_NO_RESULT', late.map((s) => s.id), now, (f) => this.shipmentOutcome(f.shipmentId!, 'DELIVERY'));
    return late.length;
  }

  /** The promised delivery date has passed and the parcel is still on the way. */
  private async delayed(brandId: string, now: Date) {
    const list = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'] }, expectedDelivery: { lt: now } },
      include: { order: true, courier: true },
    });
    const late = list.filter((s) => istAt(s.expectedDelivery!, 24).getTime() <= now.getTime());
    for (const s of late) {
      const days = Math.max(1, Math.floor((now.getTime() - s.expectedDelivery!.getTime()) / DAY));
      await this.raise(brandId, now, {
        shipmentId: s.id,
        type: 'DELAYED',
        severity: days >= 3 ? 'CRITICAL' : 'WARNING',
        title: `${days} day${days > 1 ? 's' : ''} past the delivery date`,
        message: `${s.courier.name} · ${s.awb} · promised ${date(s.expectedDelivery!)} · ${s.order.city}`,
        action: 'Get a new delivery date from the courier',
        dueAt: new Date(now.getTime() + 24 * HOUR),
      });
    }
    await this.settle(brandId, 'DELAYED', late.map((s) => s.id), now, (f) => this.shipmentOutcome(f.shipmentId!, 'TRANSIT'));
    return late.length;
  }

  /** A return started more than 10 days ago and still not back at our warehouse. */
  private async returnStuck(brandId: string, now: Date) {
    const list = await this.prisma.shipment.findMany({
      where: { brandId, status: 'RTO_INITIATED', events: { some: { status: 'RTO_INITIATED', occurredAt: { lt: new Date(now.getTime() - 10 * DAY) } } } },
      include: { order: true, courier: true, events: { where: { status: 'RTO_INITIATED' }, orderBy: { occurredAt: 'asc' }, take: 1 } },
    });
    for (const s of list) {
      const days = Math.floor((now.getTime() - s.events[0].occurredAt.getTime()) / DAY);
      await this.raise(brandId, now, {
        shipmentId: s.id,
        type: 'RETURN_STUCK',
        severity: 'CRITICAL',
        title: `Return not back after ${days} days`,
        message: `${s.courier.name} · ${s.awb} · ${fmtInr(Number(s.order.orderValue))} of stock out of reach`,
        action: 'Ask the courier where the parcel is',
        dueAt: new Date(now.getTime() + 24 * HOUR),
      });
    }
    await this.settle(brandId, 'RETURN_STUCK', list.map((s) => s.id), now, async () => 'Return received at warehouse');
    return list.length;
  }

  /**
   * The courier says a return reached us, but nobody at the warehouse has
   * checked it in after 2 days: find it, or claim it from the courier as lost.
   */
  private async rtoUnchecked(brandId: string, now: Date) {
    const list = await this.prisma.shipment.findMany({
      where: { brandId, status: 'RTO_DELIVERED', rtoReceivedAt: null, events: { some: { status: 'RTO_DELIVERED', occurredAt: { lt: new Date(now.getTime() - 2 * DAY) } } } },
      include: { order: true, courier: true },
    });
    for (const s of list) {
      await this.raise(brandId, now, {
        shipmentId: s.id,
        type: 'RTO_NOT_RECEIVED',
        severity: 'CRITICAL',
        title: 'Courier says returned, not checked in at our warehouse',
        message: `${s.courier.name} · ${s.awb} · ${fmtInr(Number(s.order.orderValue))} of stock. Check it in (Returns → Returned parcels), or claim it from the courier as lost.`,
        action: 'Check it in at the warehouse, or claim it from the courier',
        dueAt: new Date(now.getTime() + 24 * HOUR),
      });
    }
    await this.settle(brandId, 'RTO_NOT_RECEIVED', list.map((s) => s.id), now, async () => 'Checked in at the warehouse');
    return list.length;
  }

  /**
   * A failed delivery left alone for 36 hours almost always comes back (RTO).
   * From 12 hours with no action (no customer answer, no new day or address,
   * no reattempt, nobody on our team acting), it is raised; from 24 hours it is urgent.
   */
  private async ndrNoAction(brandId: string, now: Date) {
    const list = await this.prisma.shipment.findMany({
      where: { brandId, status: 'NDR' },
      include: { order: true, courier: true, events: { where: { status: 'NDR' }, orderBy: { occurredAt: 'desc' }, take: 1 } },
    });
    const late: string[] = [];
    for (const s of list) {
      const at = s.events[0]?.occurredAt;
      if (!at) continue;
      const hours = Math.floor((now.getTime() - at.getTime()) / HOUR);
      if (hours < 12) continue;
      const [customer, answered, acted] = await Promise.all([
        this.prisma.redFlag.count({ where: { shipmentId: s.id, createdAt: { gte: at }, type: { in: ['ADDRESS_CHANGE', 'REATTEMPT_REQUESTED', 'FAKE_ATTEMPT', 'DETAILS_CHANGED'] } } }),
        this.prisma.auditLog.count({ where: { entityId: s.id, action: 'ATTEMPT_CHECKED', createdAt: { gte: at } } }),
        this.prisma.redFlag.count({ where: { shipmentId: s.id, type: 'NDR', actedAt: { gte: at } } }),
      ]);
      if (customer || answered || acted) continue;
      late.push(s.id);
      const left = Math.max(0, 36 - hours);
      const title = left > 0 ? `Failed delivery ${hours} hours ago, no action: ${left} hours before it usually returns` : `Failed delivery ${hours} hours ago with no action: it will likely come back`;
      // One parcel, one case: the open "delivery failed" case itself carries the clock.
      const ndr = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'NDR', resolvedAt: null } });
      if (ndr) {
        const urgent = hours >= 24;
        if (ndr.title !== title) {
          // 12 hours with no answer from the customer: no longer their turn, ours.
          await this.prisma.redFlag.update({ where: { id: ndr.id }, data: { title, dueAt: new Date(at.getTime() + 36 * HOUR), action: 'Call the customer, then pick a day, fix the address or ask the courier for a reattempt', ...(urgent ? { severity: 'CRITICAL' } : {}), ...(ndr.waitingOn === 'CUSTOMER' ? { waitingOn: 'OURS', waitingSince: now } : {}) } });
        }
        const mark = urgent ? '24 hours since the failed delivery' : '12 hours since the failed delivery';
        const said = await this.prisma.issueEvent.findFirst({ where: { flagId: ndr.id, body: { startsWith: mark } } });
        if (!said) await this.prisma.issueEvent.create({ data: { flagId: ndr.id, kind: 'SYSTEM', actorName: 'Watch clock', actorParty: 'SYSTEM', body: `${mark} and no action yet. Most parcels left 36 hours come back: call the customer now.`, createdAt: now } });
        continue;
      }
      await this.raise(brandId, now, {
        shipmentId: s.id,
        type: 'NDR_36H',
        severity: hours >= 24 ? 'CRITICAL' : 'WARNING',
        title,
        message: `${s.courier.name} · ${s.awb} · ${s.order.customerName}, ${s.order.city} · courier said: ${s.events[0]?.remark ?? 'not delivered'}. The customer has not answered the "did anyone come?" message.`,
        action: 'Call the customer, then pick a day, fix the address or ask the courier for a reattempt',
        dueAt: new Date(at.getTime() + 36 * HOUR),
        role: 'SUPPORT',
      });
    }
    await this.settle(brandId, 'NDR_36H', late, now, async (f) => {
      const s = f.shipmentId ? await this.prisma.shipment.findUnique({ where: { id: f.shipmentId } }) : null;
      return s?.status === 'DELIVERED' ? 'Delivered' : s?.status?.startsWith('RTO') ? 'Returned to seller' : 'Attempt recorded';
    });
    return late.length;
  }

  /** Three or more failed attempts: call the customer before it goes back. */
  private async attempts(brandId: string, now: Date) {
    const list = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: ['NDR', 'OUT_FOR_DELIVERY', 'IN_TRANSIT'] } },
      include: { order: true, courier: true, events: { where: { status: 'NDR' } } },
    });
    const many = list.filter((s) => s.events.length >= 3);
    for (const s of many) {
      await this.raise(brandId, now, {
        shipmentId: s.id,
        type: 'ATTEMPTS_3',
        severity: 'CRITICAL',
        title: `${s.events.length} failed delivery attempts`,
        message: `${s.courier.name} · ${s.awb} · ${s.order.customerName}, ${s.order.city} · last: ${s.events.at(-1)?.remark ?? ''}`,
        action: 'Call the customer, then fix the address or date',
        dueAt: new Date(now.getTime() + 4 * HOUR),
        role: 'SUPPORT',
      });
    }
    await this.settle(brandId, 'ATTEMPTS_3', many.map((s) => s.id), now, (f) => this.shipmentOutcome(f.shipmentId!, 'DELIVERY'));
    return many.length;
  }

  private async shipmentOutcome(id: string, group: 'DELIVERY' | 'TRANSIT') {
    const s = await this.prisma.shipment.findUnique({ where: { id } });
    if (s?.status === 'DELIVERED') return 'Delivered';
    if (group === 'TRANSIT') return 'Moving again';
    return s?.status?.startsWith('RTO') ? 'Returned to seller' : 'Attempt recorded';
  }

  /**
   * Opens the issue, or keeps the open one current. A problem someone closed by
   * hand stays closed; one closed by the rules opens again if it comes back.
   */
  private async raise(brandId: string, now: Date, r: Raise): Promise<{ id: string; created: boolean } | null> {
    const target = { shipmentId: r.shipmentId ?? null, pickupId: r.pickupId ?? null, orderId: r.orderId ?? null };
    const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: r.type, resolvedAt: null, ...target } });
    if (open) {
      if (open.title !== r.title || open.message !== r.message || open.severity !== r.severity) {
        await this.prisma.redFlag.update({ where: { id: open.id }, data: { title: r.title, message: r.message, severity: r.severity } });
      }
      return { id: open.id, created: false };
    }
    // One parcel, one issue room: if the parcel already has an open issue, this deadline is
    // added to it (and makes it urgent) rather than opening a second room and a second chase.
    if (r.shipmentId) {
      const other = await this.prisma.redFlag.findFirst({
        where: { brandId, shipmentId: r.shipmentId, resolvedAt: null, type: { notIn: [r.type, 'WEIGHT_DISPUTE'] } },
        include: { events: { select: { body: true } } },
      });
      if (other) {
        const note = `Also: ${WATCHDOG[r.type]?.label ?? r.title}`;
        if (!other.events.some((e) => e.body.startsWith(note))) {
          await this.prisma.issueEvent.create({
            data: { flagId: other.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `${note} (${r.title.toLowerCase()}).`, createdAt: now },
          });
          if (r.severity === 'CRITICAL' && other.severity !== 'CRITICAL') await this.prisma.redFlag.update({ where: { id: other.id }, data: { severity: 'CRITICAL' } });
        }
        return null;
      }
    }
    const earlier = await this.prisma.redFlag.findFirst({ where: { brandId, type: r.type, ...target }, orderBy: { createdAt: 'desc' } });
    if (earlier?.resolvedAt && earlier.actedAt && earlier.actedAt.getTime() === earlier.resolvedAt.getTime()) return null;
    const owner = await this.brands.ownerFor(r.role ?? 'OPS');
    const data = { title: r.title, message: r.message, action: r.action, severity: r.severity, dueAt: r.dueAt, ownerId: owner?.id };
    if (earlier) {
      // Comes back: reopened, and the issue engine gives it to the right side again.
      await this.prisma.redFlag.update({
        where: { id: earlier.id },
        data: { ...data, resolvedAt: null, outcome: null, waitingOn: null, waitingSince: null, reminderCount: 0, lastReminderAt: null, escalationLevel: 0, escalatedAt: null },
      });
      return { id: earlier.id, created: false };
    }
    const f = await this.prisma.redFlag.create({ data: { ...data, brandId, type: r.type, ...target, createdAt: now } });
    return { id: f.id, created: true };
  }

  /**
   * The vendor handed the parcels to the courier's executive, but the courier's own
   * tracking still shows no pickup 3 hours later: the "picked up but not scanned" case,
   * raised with the handover as proof so nobody has to argue about who has the parcels.
   */
  private async handedNotScanned(brandId: string, now: Date) {
    const pickups = await this.prisma.pickup.findMany({
      where: { brandId, handedOverAt: { lte: new Date(now.getTime() - 3 * HOUR) } },
      include: { warehouse: true, courier: true, shipments: { where: { status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } } } },
    });
    const hit: string[] = [];
    for (const p of pickups) {
      if (!p.shipments.length) continue;
      hit.push(p.id);
      const who = [p.handedToName, p.handedToPhone].filter(Boolean).join(', ');
      await this.raise(brandId, now, {
        pickupId: p.id,
        type: 'PICKED_NOT_SCANNED',
        severity: 'CRITICAL',
        title: `${p.warehouse.name}: ${p.shipments.length} parcels handed to ${p.courier.name}, not scanned`,
        message: `Handed over at ${clock(p.handedOverAt!)}${who ? ` to ${who}` : ''} (${p.handedCount ?? p.shipments.length} parcels). No pickup scan yet. AWBs: ${p.shipments.map((s) => s.awb).join(', ')}`.slice(0, 2000),
        action: 'Get the courier to scan them today; the parcels are with their executive',
        dueAt: new Date(now.getTime() + 2 * HOUR),
      });
    }
    await this.settle(brandId, 'PICKED_NOT_SCANNED', hit, now, async () => 'Picked up');
    return hit.length;
  }

  /** Closes this rule's issues whose order or parcel has moved on, with what actually happened. */
  private async settle(
    brandId: string,
    type: string,
    stillLate: string[],
    now: Date,
    outcome: (f: { shipmentId: string | null; pickupId: string | null; orderId: string | null }) => Promise<string>,
  ) {
    const key = type === 'NOT_BOOKED' ? 'orderId' : ['NOT_PACKED', 'PARCELS_WAITING', 'PICKED_NOT_SCANNED'].includes(type) ? 'pickupId' : 'shipmentId';
    const open = await this.prisma.redFlag.findMany({ where: { brandId, type, resolvedAt: null, raisedById: null } });
    for (const f of open) {
      if (f[key] && stillLate.includes(f[key])) continue;
      const result = await outcome(f);
      await this.prisma.redFlag.update({ where: { id: f.id }, data: { resolvedAt: now, outcome: result, waitingOn: null } });
      await this.prisma.issueEvent.create({
        data: { flagId: f.id, kind: 'RESOLVED', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `Closed by itself: ${result}.`, createdAt: now },
      });
    }
  }
}
