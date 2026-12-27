import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { CouriersService } from '../couriers/couriers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const HOUR = 3600_000;
/** Before the parcel reaches the door: the courier can still take a new phone or address. */
export const SYNCABLE = ['BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR'];
const PRE_PICKUP = ['BOOKED', 'PICKUP_SCHEDULED'];
/** The courier can still turn it round. */
const RETURNABLE = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR'];

export type DetailsChange = { phone?: string; altPhone?: string; addressLine?: string; landmark?: string; lat?: number; lng?: number; digipin?: string };

/**
 * What changes on our side after booking reaches the courier: a new phone or
 * address, and a return we asked for. Aggregators leave these in our panel
 * only ("changes after the order is fetched are not synced"), so the executive
 * still calls the old number or goes to the old address, and a return we
 * asked for gets delivered. Here the courier's booking is changed by API where
 * it has one; otherwise its WhatsApp group is told by the autopilot and asked
 * to confirm, and the case stays open until it does.
 */
@Injectable()
export class ConsigneeService {
  private readonly log = new Logger(ConsigneeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly couriers: CouriersService,
  ) {}

  /** The address the courier gets: the customer's line, landmark and DIGIPIN together. */
  static courierAddress(o: { addressLine: string; digipin?: string | null }) {
    return `${o.addressLine}${o.digipin && !o.addressLine.includes(o.digipin) ? ` (DIGIPIN ${o.digipin})` : ''}`.slice(0, 250);
  }

  /** Saves the new details on the order and passes them to the courier. */
  async change(orderId: string, c: DetailsChange, by: { name: string; party: 'CUSTOMER' | 'OURS'; actorId?: string }, now = new Date()) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId }, include: { shipments: { where: { status: { not: 'CANCELLED' } }, include: { courier: true }, orderBy: { createdAt: 'desc' } } } });
    if (!o) throw new NotFoundException('Order not found');
    const s = o.shipments[0] ?? null;
    if (s && !SYNCABLE.includes(s.status)) throw new BadRequestException('This parcel is already delivered or on its way back, so the details can no longer change.');
    const addressLine = c.addressLine ? `${c.addressLine.trim()}${c.landmark?.trim() ? `, near ${c.landmark.trim()}` : ''}`.slice(0, 200) : c.landmark?.trim() ? `${o.addressLine}, near ${c.landmark.trim()}`.slice(0, 200) : undefined;
    const data = {
      ...(c.phone ? { customerPhone: c.phone } : {}),
      ...(c.altPhone ? { altPhone: c.altPhone } : {}),
      ...(addressLine ? { addressLine } : {}),
      ...(c.lat !== undefined && c.lng !== undefined ? { addressLat: c.lat, addressLng: c.lng } : {}),
      ...(c.digipin ? { digipin: c.digipin.toUpperCase() } : {}),
    };
    if (!Object.keys(data).length) throw new BadRequestException('Nothing to change.');
    const after = await this.prisma.order.update({ where: { id: o.id }, data });
    await this.prisma.auditLog.create({
      data: { brandId: o.brandId, actorId: by.actorId, action: 'DETAILS_CHANGED', entityType: 'Order', entityId: o.id, before: { customerPhone: o.customerPhone, altPhone: o.altPhone, addressLine: o.addressLine, digipin: o.digipin }, after: data, createdAt: now },
    });
    if (!s) return { courier: null, byApi: false, told: false, reprint: false };

    // A change the courier has not confirmed yet is not dropped by a newer one: the new ask carries both.
    const pending = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'DETAILS_CHANGED', resolvedAt: null } });
    const phone = data.customerPhone ?? data.altPhone ?? (pending && after.altPhone ? after.altPhone : undefined);
    const address = addressLine || data.digipin || (pending && /address/.test(pending.title)) ? ConsigneeService.courierAddress(after) : undefined;
    let byApi = false;
    try {
      byApi = (await this.couriers.get(s.courierCode).updateConsignee?.(s.awb, { phone, address }))?.updated ?? false;
    } catch (e) {
      this.log.warn(`Details change for ${s.awb}: ${(e as Error).message}`);
    }
    const what = [
      phone ? (data.customerPhone ? `changed the phone to ${data.customerPhone}` : `added another number ${phone} (main ${after.customerPhone})`) : null,
      address ? `changed the address to "${address}"` : null,
    ].filter(Boolean).join(' and ');
    // One open case per parcel: a second change updates it rather than opening another.
    await this.prisma.redFlag.updateMany({ where: { shipmentId: s.id, type: 'DETAILS_CHANGED', resolvedAt: null }, data: { resolvedAt: now, outcome: 'Included in a newer change', waitingOn: null } });
    const flag = await this.prisma.redFlag.create({
      data: {
        brandId: o.brandId, orderId: o.id, shipmentId: s.id, courierCode: s.courierCode, type: 'DETAILS_CHANGED', severity: s.status === 'OUT_FOR_DELIVERY' || s.status === 'NDR' ? 'CRITICAL' : 'WARNING',
        title: `${s.awb}: new ${phone && address ? 'phone and address' : phone ? 'phone' : 'address'}`,
        message: `${by.party === 'CUSTOMER' ? 'The customer' : 'Our team'} ${what}. Please update AWB ${s.awb} before the next attempt and confirm.`,
        action: byApi ? 'Done on the courier booking' : 'Courier confirms the booking is updated',
        ownerId: (await this.brands.ownerFor('SUPPORT', o.brandId))?.id,
        waitingOn: byApi ? null : 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 4 * HOUR), createdAt: now,
        ...(byApi ? { resolvedAt: now, outcome: `Updated on ${s.courier.name}'s booking by API` } : {}),
      },
    });
    await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: byApi ? 'RESOLVED' : 'ASK', actorName: by.name, actorParty: 'SYSTEM', body: flag.message, createdAt: now } });
    return { courier: s.courier.name, byApi, told: !byApi, reprint: PRE_PICKUP.includes(s.status) };
  }

  /**
   * We want the parcel back (refunded, cancelled, fraud): the courier is asked
   * to return it, and the case stays open until a return scan. A "delivered"
   * scan after this is a claim, not a quiet close.
   */
  /** The brand the request is for. */
  brandId() {
    return this.brands.currentBrandId();
  }

  async requestRto(shipmentId: string, reason: string, by: { id?: string; name: string }, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const s = await this.prisma.shipment.findFirst({ where: { id: shipmentId, brandId }, include: { order: true, courier: true } });
    if (!s) throw new NotFoundException('Parcel not found');
    if (PRE_PICKUP.includes(s.status)) throw new BadRequestException('Not picked up yet: cancel the shipment instead of a return.');
    if (!RETURNABLE.includes(s.status)) throw new BadRequestException('This parcel is already delivered or on its way back.');
    const open = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'RTO_REQUESTED', resolvedAt: null } });
    if (open) return { id: open.id, byApi: false, already: true };
    let byApi = false;
    try {
      byApi = (await this.couriers.get(s.courierCode).requestRto?.(s.awb))?.requested ?? false;
    } catch (e) {
      this.log.warn(`Return request for ${s.awb}: ${(e as Error).message}`);
    }
    const flag = await this.prisma.redFlag.create({
      data: {
        brandId, orderId: s.orderId, shipmentId: s.id, courierCode: s.courierCode, type: 'RTO_REQUESTED', severity: 'CRITICAL',
        title: `${s.awb}: return to us, do not deliver`,
        message: `We have asked for AWB ${s.awb} to come back to our warehouse (${reason}). Do not deliver it${s.order.paymentMode === 'COD' ? ' and do not collect cash' : ''}. Please mark it RTO and confirm.`,
        action: 'Courier marks it RTO; it must not be delivered',
        ownerId: (await this.brands.ownerFor('OPS'))?.id,
        waitingOn: 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 24 * HOUR), createdAt: now,
        note: byApi ? `Asked on ${s.courier.name}'s system by API` : null,
      },
    });
    await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'ASK', actorName: by.name, actorParty: 'SYSTEM', body: flag.message, createdAt: now } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: by.id, action: 'RTO_REQUESTED', entityType: 'Shipment', entityId: s.id, after: { reason, byApi }, createdAt: now } });
    return { id: flag.id, byApi, already: false };
  }

  /**
   * A failed delivery our team wants tried again (the NDR "reattempt"): the courier is asked,
   * by API where it has one, and a case waits on the courier until the parcel moves.
   */
  async requestReattempt(shipmentId: string, note: string, by: { id?: string; name: string }, on: Date | null = null, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const s = await this.prisma.shipment.findFirst({ where: { id: shipmentId, brandId }, include: { order: true, courier: true } });
    if (!s) throw new NotFoundException('Parcel not found');
    if (s.status !== 'NDR') throw new BadRequestException(`AWB ${s.awb} has no failed delivery to try again.`);
    const open = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'REATTEMPT_REQUESTED', resolvedAt: null } });
    if (open) return { id: open.id, byApi: false, already: true };
    let byApi = false;
    try {
      byApi = (await this.couriers.get(s.courierCode).reattempt?.(s.awb, on ?? undefined))?.requested ?? false;
    } catch (e) {
      this.log.warn(`Reattempt request for ${s.awb}: ${(e as Error).message}`);
    }
    const when = on ? on.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }) : 'on the next run';
    const flag = await this.prisma.redFlag.create({
      data: {
        brandId, orderId: s.orderId, shipmentId: s.id, courierCode: s.courierCode, type: 'REATTEMPT_REQUESTED', severity: 'WARNING',
        title: `${s.awb}: deliver again ${when}`,
        message: `Please attempt AWB ${s.awb} again ${when}${s.order.paymentMode === 'COD' ? `, collect Rs. ${Number(s.order.codAmount)}` : ''}. ${note}`.trim(),
        action: 'Courier reattempts and shares the result',
        ownerId: (await this.brands.ownerFor('OPS'))?.id,
        waitingOn: 'COURIER', waitingSince: now, dueAt: on ?? new Date(now.getTime() + 24 * HOUR), createdAt: now,
        note: byApi ? `Asked on ${s.courier.name}'s system by API` : null,
      },
    });
    await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'ASK', actorName: by.name, actorParty: 'SYSTEM', body: flag.message, createdAt: now } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: by.id, action: 'REATTEMPT_REQUESTED', entityType: 'Shipment', entityId: s.id, after: { note, on, byApi }, createdAt: now } });
    return { id: flag.id, byApi, already: false };
  }
}
