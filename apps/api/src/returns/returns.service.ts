import { checkReturnWeight, SHORT_SHARE, TOO_HEAVY } from './return-weight.js';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { AlertsService, fullLink } from '../alerts/alerts.service.js';
import { BrandService } from '../common/brand.service.js';
import { CouriersService } from '../couriers/couriers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const RETURN_REASONS = {
  WRONG_SIZE: 'Wrong size or fit',
  DAMAGED: 'Arrived damaged',
  WRONG_ITEM: 'Wrong item sent',
  NOT_AS_SHOWN: 'Not as shown on the website',
  CHANGED_MIND: 'Changed my mind',
} as const;
export type ReturnReason = keyof typeof RETURN_REASONS;

/** Days after delivery a customer can ask for a return (RETURN_DAYS, default 7). */
export const returnDays = () => Number(process.env.RETURN_DAYS ?? 7);

export const DecideSchema = z.object({ reason: z.string().trim().min(3).max(200) });
export const ReceivedSchema = z.object({ condition: z.enum(['OK', 'DAMAGED', 'WRONG_ITEM', 'MISSING']), note: z.string().trim().max(300).optional(), weightGrams: z.number().int().positive().max(100_000).optional() });
export const RefundedSchema = z.object({ reference: z.string().trim().min(4).max(80) });

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const DAY = 24 * 3_600_000;

/**
 * Returns after delivery: the customer asks on the tracking page, a person
 * approves, the return pickup is booked with the courier, the warehouse checks
 * what came back, and finance refunds. The refund is never sent by the
 * platform: it opens a money case with the amount, and finance closes it with
 * the payment reference.
 */
@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly couriers: CouriersService,
    private readonly alerts: AlertsService,
  ) {}

  /** Can this delivered parcel still be returned? Null = yes. */
  static notReturnable(s: { status: string; events: { status: string; occurredAt: Date }[] } | null, now: Date): string | null {
    if (!s || s.status !== 'DELIVERED') return 'Only a delivered order can be returned.';
    const at = s.events.find((e) => e.status === 'DELIVERED')?.occurredAt;
    if (at && now.getTime() - at.getTime() > returnDays() * DAY) return `Returns are open for ${returnDays()} days after delivery.`;
    return null;
  }

  /** The customer's request, from the tracking page. */
  async request(orderId: string, reason: ReturnReason, note: string | undefined, now = new Date()) {
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { shipments: { where: { status: { not: 'CANCELLED' } }, include: { events: true, returnRequest: true } } } });
    const s = o.shipments[0] ?? null;
    const why = ReturnsService.notReturnable(s, now);
    if (why) throw new BadRequestException(why);
    if (s!.returnRequest) throw new ConflictException('A return is already open for this order.');
    const r = await this.prisma.returnRequest.create({ data: { brandId: o.brandId, orderId: o.id, shipmentId: s!.id, reason, note: note?.slice(0, 500) || null, createdAt: now } });
    const owner = await this.brands.ownerFor('SUPPORT');
    await this.prisma.redFlag.create({
      data: {
        brandId: o.brandId,
        orderId: o.id,
        shipmentId: s!.id,
        type: 'RETURN_REQUESTED',
        severity: 'WARNING',
        ownerId: owner?.id,
        waitingOn: 'OURS',
        waitingSince: now,
        createdAt: now,
        title: `Return asked: #${o.orderNumber} · ${RETURN_REASONS[reason]}`,
        message: `${o.customerName} wants to return order #${o.orderNumber} (${rupees(Number(o.orderValue))}): ${RETURN_REASONS[reason]}${note ? `. "${note.slice(0, 200)}"` : ''}. Approve to book the return pickup, or reject with a reason.`,
        action: 'Approve or reject the return',
        dueAt: new Date(now.getTime() + DAY),
      },
    });
    return r;
  }

  async list(status?: string) {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.returnRequest.findMany({
      where: { brandId, ...(status && status !== 'ALL' ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { shipment: { include: { order: { select: { orderNumber: true, customerName: true, city: true, pincode: true, orderValue: true, paymentMode: true, items: true } } } } },
    });
    const counts = await this.prisma.returnRequest.groupBy({ by: ['status'], where: { brandId }, _count: true });
    return {
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      rows: rows.map((r) => ({
        id: r.id,
        status: r.status,
        reason: RETURN_REASONS[r.reason as ReturnReason] ?? r.reason,
        note: r.note,
        orderNumber: r.shipment.order.orderNumber,
        customer: r.shipment.order.customerName,
        city: `${r.shipment.order.city} ${r.shipment.order.pincode}`.trim(),
        product: Array.isArray(r.shipment.order.items) ? ((r.shipment.order.items[0] as { name?: string })?.name ?? 'Order items') : 'Order items',
        value: Number(r.shipment.order.orderValue),
        paymentMode: r.shipment.order.paymentMode,
        courier: r.courierCode,
        reverseAwb: r.reverseAwb,
        condition: r.condition,
        refundAmount: r.refundAmount === null ? null : Number(r.refundAmount),
        refundRef: r.refundRef,
        rejectReason: r.rejectReason,
        createdAt: r.createdAt,
        decidedAt: r.decidedAt,
        pickedUpAt: r.pickedUpAt,
        receivedAt: r.receivedAt,
        refundedAt: r.refundedAt,
      })),
    };
  }

  private async load(id: string) {
    const brandId = await this.brands.currentBrandId();
    const r = await this.prisma.returnRequest.findFirst({
      where: { id, brandId },
      include: { shipment: { include: { order: { include: { pickupWarehouse: true, rtoWarehouse: true } } } } },
    });
    if (!r) throw new NotFoundException('Return not found');
    return r;
  }

  private async customerSms(o: { brandId: string; customerPhone: string; id: string }, kind: string, body: string, now: Date) {
    await this.alerts.send({ brandId: o.brandId, channel: 'SMS', to: `+91 ${o.customerPhone}`, kind, title: 'Your return', body, dedupeKey: `${kind}:${o.id}`, now });
  }

  private async closeFlag(shipmentId: string, outcome: string, now: Date, type = 'RETURN_REQUESTED') {
    await this.prisma.redFlag.updateMany({ where: { shipmentId, type, resolvedAt: null }, data: { resolvedAt: now, outcome, waitingOn: null } });
  }

  /** A person approves: the return pickup is booked with the courier that delivered it (or the next that serves the pin). */
  async approve(id: string, actor: string, now = new Date(), skip: string[] = []) {
    const r = await this.load(id);
    if (r.status !== (skip.length ? 'PICKUP_BOOKED' : 'REQUESTED')) throw new BadRequestException(`This return is already ${r.status.toLowerCase().replace('_', ' ')}.`);
    const o = r.shipment.order;
    const wh = o.rtoWarehouse ?? o.pickupWarehouse;
    const req = {
      originPincode: o.pincode,
      destinationPincode: wh.pincode,
      weightGrams: o.weightGrams,
      lengthCm: o.lengthCm,
      breadthCm: o.breadthCm,
      heightCm: o.heightCm,
      paymentMode: 'PREPAID' as const,
      codAmount: 0,
      orderNumber: o.orderNumber,
      idempotencyKey: `return:${r.id}`,
      consignee: { name: o.customerName, phone: o.customerPhone, address: o.addressLine, city: o.city, state: o.state, pincode: o.pincode },
      pickupLocation: wh.name,
      orderValue: Number(o.orderValue),
    };
    const order = [r.shipment.courierCode, ...this.couriers.compareRates(req).filter((q) => q.serviceable && q.courierCode !== r.shipment.courierCode).map((q) => q.courierCode)].filter((c) => !skip.includes(c));
    const errors: string[] = [];
    for (const code of order) {
      try {
        const booked = await this.couriers.get(code).bookReturn(req, now);
        const updated = await this.prisma.returnRequest.update({ where: { id: r.id }, data: { status: 'PICKUP_BOOKED', courierCode: code, reverseAwb: booked.awb, decidedBy: actor, decidedAt: now } });
        if (skip.length) {
          await this.prisma.redFlag.updateMany({ where: { shipmentId: r.shipmentId, type: 'RETURN_REQUESTED', resolvedAt: null }, data: { waitingOn: 'COURIER', waitingSince: now, note: `${this.couriers.get(skip[skip.length - 1]).name} refused the pickup (${actor}); rebooked with ${this.couriers.get(code).name}, ${booked.awb}` } });
          await this.customerSms(o, 'CUSTOMER_RETURN_REBOOKED', `D2C: The return pickup for order ${o.orderNumber} is now with ${this.couriers.get(code).name} (AWB ${booked.awb}), as the earlier courier could not take it. Keep it packed. Track: ${fullLink('/track')}`, now);
          return updated;
        }
        await this.prisma.redFlag.updateMany({
          where: { shipmentId: r.shipmentId, type: 'RETURN_REQUESTED', resolvedAt: null },
          data: { waitingOn: 'COURIER', waitingSince: now, action: 'Wait for the return pickup', note: `Approved by ${actor}; return pickup ${booked.awb} with ${this.couriers.get(code).name}` },
        });
        await this.customerSms(o, 'CUSTOMER_RETURN_APPROVED', `D2C: Your return for order ${o.orderNumber} is approved. ${this.couriers.get(code).name} will pick it up in 1-2 days (AWB ${booked.awb}). Keep it packed. Track: ${fullLink('/track')}`, now);
        return updated;
      } catch (e) {
        errors.push(`${this.couriers.get(code).name}: ${(e as Error).message}`);
      }
    }
    throw new BadRequestException(`Return pickup could not be booked. ${errors.join('; ')}`);
  }

  async reject(id: string, reason: string, actor: string, now = new Date()) {
    const r = await this.load(id);
    if (r.status !== 'REQUESTED') throw new BadRequestException('Only a new return can be rejected.');
    const updated = await this.prisma.returnRequest.update({ where: { id }, data: { status: 'REJECTED', rejectReason: reason, decidedBy: actor, decidedAt: now } });
    await this.closeFlag(r.shipmentId, 'Return rejected', now);
    await this.customerSms(r.shipment.order, 'CUSTOMER_RETURN_REJECTED', `D2C: We could not accept the return for order ${r.shipment.order.orderNumber}: ${reason}. Questions? ${fullLink('/track')}`, now);
    return updated;
  }

  /**
   * The warehouse checked what came back. A good item opens the refund for
   * finance (the full order value); a damaged, wrong or missing item stays
   * with us to decide with the customer.
   */
  async received(id: string, condition: 'OK' | 'DAMAGED' | 'WRONG_ITEM' | 'MISSING', note: string | undefined, actor: string, now = new Date(), weightGrams?: number) {
    const r = await this.load(id);
    if (!['PICKUP_BOOKED', 'PICKED_UP'].includes(r.status)) throw new BadRequestException('This return has not been picked up yet.');
    const o = r.shipment.order;
    // Weighed on arrival: a box far lighter than the order means the customer (or the courier) kept the item. No refund until decided.
    if (weightGrams && condition === 'OK' && weightGrams < o.weightGrams * SHORT_SHARE) {
      condition = 'MISSING';
      note = `Weighed ${weightGrams} g, the order shipped at ${o.weightGrams} g${note ? `. ${note}` : ''}`;
      await checkReturnWeight(this.prisma, (await this.brands.ownerFor('OPS'))?.id, { brandId: o.brandId, orderId: o.id, orderNumber: o.orderNumber, shipmentId: r.shipmentId, awb: r.reverseAwb ?? r.shipment.awb, courierCode: r.courierCode ?? r.shipment.courierCode, courierName: this.couriers.get(r.courierCode ?? r.shipment.courierCode).name, leftAtG: o.weightGrams, weighedG: weightGrams, value: Number(o.orderValue), what: 'Customer return', now });
    }
    const amount = condition === 'OK' ? Number(o.orderValue) : 0;
    const updated = await this.prisma.returnRequest.update({ where: { id }, data: { status: 'RECEIVED', condition, receivedAt: now, refundAmount: amount, note: note ? `${r.note ?? ''} · Warehouse: ${note}`.slice(0, 500) : r.note } });
    await this.closeFlag(r.shipmentId, condition === 'OK' ? 'Received in good condition' : `Received: ${condition.toLowerCase().replace('_', ' ')}`, now);
    const finance = await this.brands.ownerFor(condition === 'OK' ? 'FINANCE' : 'SUPPORT');
    await this.prisma.redFlag.create({
      data: {
        brandId: o.brandId,
        orderId: o.id,
        shipmentId: r.shipmentId,
        type: condition === 'OK' ? 'REFUND_DUE' : 'RETURN_PROBLEM',
        severity: 'WARNING',
        ownerId: finance?.id,
        waitingOn: 'OURS',
        waitingSince: now,
        createdAt: now,
        title: condition === 'OK' ? `Refund ${rupees(amount)} for the return of #${o.orderNumber}` : `Return of #${o.orderNumber} came back ${condition.toLowerCase().replace('_', ' ')}`,
        message:
          condition === 'OK'
            ? `The item came back in good condition (checked by ${actor}). Refund ${rupees(amount)} to ${o.customerName}, then enter the payment reference on the return.`
            : `Checked by ${actor}${note ? `: ${note}` : ''}. No refund until we decide with the customer; the courier may owe us if it was damaged in transit.`,
        action: condition === 'OK' ? 'Refund the customer' : 'Decide with the customer',
        dueAt: new Date(now.getTime() + 2 * DAY),
      },
    });
    return updated;
  }

  async refunded(id: string, reference: string, actor: string, now = new Date()) {
    const r = await this.load(id);
    if (r.status !== 'RECEIVED' || !r.refundAmount || Number(r.refundAmount) <= 0) throw new BadRequestException('There is no refund due on this return.');
    const updated = await this.prisma.returnRequest.update({ where: { id }, data: { status: 'REFUNDED', refundRef: reference, refundedAt: now } });
    await this.closeFlag(r.shipmentId, `Refunded (${reference})`, now, 'REFUND_DUE');
    await this.prisma.auditLog.create({ data: { brandId: r.brandId, action: 'RETURN_REFUNDED', entityType: 'ReturnRequest', entityId: r.id, after: { amount: Number(r.refundAmount), reference, by: actor }, createdAt: now } });
    await this.customerSms(r.shipment.order, 'CUSTOMER_REFUNDED', `D2C: Refund of ${rupees(Number(r.refundAmount))} for order ${r.shipment.order.orderNumber} is sent (ref ${reference}). It can take 3-5 working days to show.`, now);
    return updated;
  }

  private static readonly MOVED = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'];

  private async pickedUp(r: { id: string; shipmentId: string }, at: Date, now: Date) {
    await this.prisma.returnRequest.update({ where: { id: r.id }, data: { status: 'PICKED_UP', pickedUpAt: at } });
    await this.prisma.redFlag.updateMany({ where: { shipmentId: r.shipmentId, type: 'RETURN_REQUESTED', resolvedAt: null }, data: { waitingOn: 'OURS', waitingSince: now, action: 'Check the item when it arrives', note: 'Picked up from the customer' } });
  }

  /** Job loop: the return pickup's scans, from the courier. */
  async track(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const open = await this.prisma.returnRequest.findMany({ where: { brandId, status: { in: ['PICKUP_BOOKED', 'PICKED_UP'] }, reverseAwb: { not: null } }, take: 200 });
    let moved = 0;
    for (const r of open) {
      const scans = await this.couriers
        .get(r.courierCode!)
        .track(r.reverseAwb!, r.decidedAt ?? r.createdAt, 3, now)
        .catch(() => []);
      const picked = scans.find((s) => ReturnsService.MOVED.includes(s.status));
      if (picked && r.status === 'PICKUP_BOOKED') {
        await this.pickedUp(r, picked.occurredAt, now);
        moved++;
      } else if (r.status === 'PICKUP_BOOKED' && (await this.refusedTooHeavy(r, scans, now))) moved++;
    }
    return moved;
  }

  /**
   * Courier webhook: scans for return pickups (reverse AWBs) move the return
   * at once. Returns the AWBs that were return pickups, so they are not read
   * as forward parcels.
   */
  async pushed(courierCode: string, scans: Array<{ awb: string; status: string; occurredAt: Date }>, now = new Date()) {
    if (!scans.length) return new Set<string>();
    const returns = await this.prisma.returnRequest.findMany({ where: { courierCode, reverseAwb: { in: [...new Set(scans.map((s) => s.awb))] } } });
    for (const r of returns) {
      const picked = scans.find((s) => s.awb === r.reverseAwb && ReturnsService.MOVED.includes(s.status));
      if (picked && r.status === 'PICKUP_BOOKED') await this.pickedUp(r, picked.occurredAt, now);
      else if (r.status === 'PICKUP_BOOKED') await this.refusedTooHeavy(r, scans.filter((s) => s.awb === r.reverseAwb).map((s) => ({ ...s, remark: (s as { remark?: string }).remark ?? '' })), now);
    }
    return new Set(returns.map((r) => r.reverseAwb!));
  }

  /**
   * The executive came but would not take the parcel: "too heavy", "bulky",
   * "no vehicle". Instead of the customer waiting for a call back, the return
   * is rebooked with the next courier that serves the pin code.
   */
  private async refusedTooHeavy(r: { id: string; courierCode: string | null; reverseAwb: string | null }, scans: Array<{ remark: string }>, now: Date) {
    const said = scans.find((s) => TOO_HEAVY.test(s.remark ?? ''));
    if (!said || !r.courierCode) return false;
    const before = r.courierCode;
    try {
      await this.approve(r.id, `"${said.remark.slice(0, 80)}"`, now, [before]);
    } catch {
      return false;
    }
    await this.prisma.auditLog.create({ data: { brandId: (await this.load(r.id)).brandId, action: 'RETURN_REBOOKED', entityType: 'ReturnRequest', entityId: r.id, after: { from: before, oldAwb: r.reverseAwb, reason: said.remark.slice(0, 200) }, createdAt: now } });
    return true;
  }
}
