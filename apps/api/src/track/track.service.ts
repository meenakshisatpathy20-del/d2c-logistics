import { callsBefore } from '../calls/calls.js';
import { attemptEvidence } from '../tracking/attempt-evidence.js';
import { overCap, recordAttempt } from '../auth/attempts.js';
import { customerRef } from '../issues/customer-ref.js';
import { createHash, randomInt } from 'node:crypto';
import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { RateLimiter } from '../auth/rate-limit.js';
import { createToken, readToken } from '../auth/session.js';
import { BrandService } from '../common/brand.service.js';
import { firstTurn } from '../issues/issue-rules.js';
import { RETURN_REASONS, ReturnsService, returnDays, type ReturnReason } from '../returns/returns.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ConsigneeService, SYNCABLE } from '../shipments/consignee.service.js';
import { digipin, inIndia, isDigipin } from '../common/digipin.js';

const CODE_MINUTES = 10;
const VIEW_MINUTES = 120;
const HOUR = 3600_000;
/** A missed delivery is answered within 12 hours, before the next attempt; other requests within 48. */
const URGENT_REPLY = new Set(['FAKE_ATTEMPT', 'NDR', 'NDR_36H', 'NOT_RECEIVED']);
const last10 = (p: string) => p.replace(/\D/g, '').slice(-10);
const hashPhone = (phone: string, code: string) => createHash('sha256').update(`track-phone:${phone}:${code}`).digest('base64url');
const hashCode = (orderId: string, code: string) => createHash('sha256').update(`track:${orderId}:${code}`).digest('base64url');

/** Statuses before the parcel leaves for the door: the customer can still change the day or address. */
const CHANGEABLE = ['BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP', 'IN_TRANSIT', 'NDR'];

export const REQUESTS = {
  RESCHEDULE: { type: 'ADDRESS_CHANGE', title: 'Customer asked for another delivery day', severity: 'WARNING' },
  ADDRESS: { type: 'ADDRESS_CHANGE', title: 'Customer changed the delivery address', severity: 'WARNING' },
  NOT_RECEIVED: { type: 'NOT_RECEIVED', title: 'Marked delivered, customer says not received', severity: 'CRITICAL' },
  NOBODY_CAME: { type: 'FAKE_ATTEMPT', title: 'Customer says nobody came to deliver', severity: 'CRITICAL' },
  REATTEMPT: { type: 'REATTEMPT_REQUESTED', title: 'Customer still wants it: stop the return, deliver again', severity: 'CRITICAL' },
  QUESTION: { type: 'CUSTOMER_QUESTION', title: 'Customer asked a question', severity: 'WARNING' },
  CONFIRM_ADDRESS: { type: 'ADDRESS_UNCLEAR', title: 'Customer confirmed the address', severity: 'WARNING' },
  RETURN: { type: 'RETURN_REQUESTED', title: 'Return asked', severity: 'WARNING' },
  LATE: { type: 'DELAYED', title: 'Customer says the order is late', severity: 'WARNING' },
  DAMAGED: { type: 'DAMAGED', title: 'Customer says it arrived damaged, opened or with items missing', severity: 'CRITICAL' },
  PAY_ONLINE: { type: 'PAY_ONLINE', title: 'Customer wants to pay online instead of cash', severity: 'WARNING' },
  PHONE: { type: 'DETAILS_CHANGED', title: 'Customer gave another number for the delivery person', severity: 'WARNING' },
  CONFIRM_COD: { type: 'COD_CONFIRM', title: 'Customer confirmed cash on delivery', severity: 'WARNING' },
  NOT_MY_ORDER: { type: 'COD_CONFIRM', title: 'Customer says they did not place this order', severity: 'CRITICAL' },
  CALL_ME: { type: 'CALL_BACK', title: 'Customer asked us to call', severity: 'WARNING' },
} as const;

/**
 * I3: when a person will call back. Asked between 9 am and 5 pm (IST), within 2 hours;
 * asked later, by 11 am the next morning; asked before 9 am, by 11 am that day.
 */
export function callBackBy(now: Date): Date {
  const ist = new Date(now.getTime() + 5.5 * HOUR);
  const h = ist.getUTCHours() + ist.getUTCMinutes() / 60;
  if (h >= 9 && h < 17) return new Date(now.getTime() + 2 * HOUR);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + (h >= 17 ? 1 : 0), 11, 0) - 5.5 * HOUR);
}
const callTime = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: 'numeric', minute: '2-digit' });
export type RequestKind = keyof typeof REQUESTS;

/** What the customer reads about their own requests: plain words, never our case wording. */
const CUSTOMER_TITLE: Record<string, string> = {
  DETAILS_CHANGED: 'New phone or address sent to the courier',
  COD_CONFIRM: 'Confirm your cash-on-delivery order',
  FAKE_ATTEMPT: 'You told us nobody came',
  ADDRESS_CHANGE: 'New delivery day or address',
  ADDRESS_UNCLEAR: 'Confirm your address',
  PAY_ONLINE: 'Pay online instead of cash',
  DELAYED: 'You told us the order is late',
  CALL_BACK: 'You asked us to call you',
};
const customerOutcome = (o: string | null) =>
  !o ? null : /by API|booking/.test(o) ? 'The courier has the new details' : /newer change/.test(o) ? 'Sent again with your newer change' : /^Booked$/.test(o) ? 'Shipped' : o;

/**
 * Customer Delivery Hub: one link, no app, no password. The customer finds the
 * order with the order number (or AWB) and the mobile number on it, confirms
 * with a one-time code, then sees the live status and can pick another day,
 * fix the address, report a fake attempt or a parcel not received, or ask us.
 * Every request becomes an issue with an owner, so nobody has to call.
 */
@Injectable()
export class TrackService {
  private readonly limit = new RateLimiter(5, 15 * 60_000);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly alerts: AlertsService,
    private readonly returns: ReturnsService,
    private readonly consignee: ConsigneeService,
  ) {}

  /** The customer's order on any brand of the platform: order number or AWB, and the mobile number must match. */
  private async findOrder(ref: string, phone: string) {
    const r = ref.trim().replace(/^#/, '');
    const found = await this.prisma.order.findMany({ where: { OR: [{ orderNumber: r }, { shipments: { some: { awb: r } } }] }, include: { shipments: true }, take: 10 });
    return found.find((o) => last10(o.customerPhone) === last10(phone)) ?? null;
  }

  async start(ref: string, phone: string, ip: string, now = new Date()) {
    if (!this.limit.hit(`${ip}:${ref}`, now.getTime())) throw new HttpException('Too many tries. Please wait 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    const order = await this.findOrder(ref, phone);
    // One message for both mistakes, so nobody can probe which order numbers exist.
    if (!order) throw new NotFoundException('We could not find an order with that number and mobile number.');
    const demo = (process.env.OTP_DELIVERY ?? 'demo') === 'demo' && order.shipments.every((s) => s.isDemo);
    // Audit H4: real codes per order are capped in the database, whatever IP asks. A demo code shown on
    // screen sends nothing and costs nothing, so the shared demo order stays open to everyone testing.
    if (!demo) {
      const sendCap = await overCap(this.prisma, 'OTP_SEND', `order:${order.id}`, now);
      if (sendCap) throw new HttpException(sendCap, HttpStatus.TOO_MANY_REQUESTS);
      await recordAttempt(this.prisma, 'OTP_SEND', `order:${order.id}`, now);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = createToken('track-code', { o: order.id, h: hashCode(order.id, code) }, CODE_MINUTES, now);
    const masked = `+91 ${last10(order.customerPhone).slice(0, 2)}••••••${last10(order.customerPhone).slice(-2)}`;
    await this.alerts.send({
      brandId: order.brandId,
      channel: 'SMS',
      to: `+91 ${last10(order.customerPhone)}`,
      kind: 'TRACK_CODE',
      title: 'Order tracking code',
      body: `${code} is your code to track order ${order.orderNumber}. It expires in ${CODE_MINUTES} minutes.`,
      dedupeKey: `track-code:${order.id}:${now.getTime()}`,
      now,
    });
    // Until SMS is connected, the code shows on screen, but only for demo orders.
    return { challenge, sentTo: masked, ...(demo ? { demoCode: code } : {}) };
  }

  async verify(challenge: string, code: string, ip: string, now = new Date()) {
    if (!this.limit.hit(`${ip}:verify`, now.getTime())) throw new HttpException('Too many tries. Please wait 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    const c = readToken('track-code', challenge, now);
    // Audit H4: wrong codes are counted per order in the database, so the code cannot be guessed from many IPs.
    if (c) {
      const capped = await overCap(this.prisma, 'OTP_FAIL', `order:${c.o}`, now);
      if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!c || c.h !== hashCode(c.o, code.trim())) {
      if (c) await recordAttempt(this.prisma, 'OTP_FAIL', `order:${c.o}`, now);
      throw new UnauthorizedException('That code is wrong or has expired.');
    }
    return { token: createToken('track-view', { o: c.o }, VIEW_MINUTES, now) };
  }

  // ---------- All my orders: the mobile number alone, confirmed with a code ----------

  /**
   * Audit #13: on a brand's own portal (?brand=slug) only that brand's orders; on the shared
   * D2C Logistics page, every shop's orders for the number, each labelled with its shop.
   */
  private async ordersFor(phone: string, brandId?: string | null) {
    const rows = await this.prisma.order.findMany({
      where: { customerPhone: { endsWith: phone }, ...(brandId ? { brandId } : {}) },
      include: { brand: { select: { name: true } }, shipments: { orderBy: { createdAt: 'desc' }, include: { courier: { select: { name: true } }, returnRequest: { select: { status: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.filter((o) => last10(o.customerPhone) === phone);
  }

  async startPhone(phone: string, ip: string, now = new Date(), brandSlug?: string | null) {
    const p = last10(phone);
    if (p.length !== 10) throw new BadRequestException('Enter your 10-digit mobile number.');
    if (!this.limit.hit(`${ip}:phone:${p}`, now.getTime())) throw new HttpException('Too many tries. Please wait 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    const brand = brandSlug ? await this.prisma.brand.findUnique({ where: { slug: brandSlug }, select: { id: true } }) : null;
    if (brandSlug && !brand) throw new NotFoundException('This shop is not on D2C Logistics.');
    const orders = await this.ordersFor(p, brand?.id);
    if (!orders.length) throw new NotFoundException('We could not find any orders on that mobile number.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = createToken('track-phone-code', { p, h: hashPhone(p, code), ...(brand ? { b: brand.id } : {}) }, CODE_MINUTES, now);
    const demo = (process.env.OTP_DELIVERY ?? 'demo') === 'demo' && orders.every((o) => o.shipments.every((s) => s.isDemo));
    // Each real code is an SMS we pay for: capped per number, whatever IP asks.
    if (!demo) {
      const capped = await overCap(this.prisma, 'OTP_SEND', `phone:${p}`, now);
      if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
      await recordAttempt(this.prisma, 'OTP_SEND', `phone:${p}`, now);
    }
    await this.alerts.send({
      brandId: orders[0].brandId,
      channel: 'SMS',
      to: `+91 ${p}`,
      kind: 'TRACK_CODE',
      title: 'Your orders code',
      body: `${code} is your code to see your orders. It expires in ${CODE_MINUTES} minutes.`,
      dedupeKey: `track-phone-code:${p}:${now.getTime()}`,
      now,
    });
    return { challenge, sentTo: `+91 ${p.slice(0, 2)}••••••${p.slice(-2)}`, ...(demo ? { demoCode: code } : {}) };
  }

  async verifyPhone(challenge: string, code: string, ip: string, now = new Date()) {
    if (!this.limit.hit(`${ip}:verify`, now.getTime())) throw new HttpException('Too many tries. Please wait 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    const c = readToken('track-phone-code', challenge, now);
    if (c) {
      const capped = await overCap(this.prisma, 'OTP_FAIL', `phone:${c.p}`, now);
      if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!c || c.h !== hashPhone(c.p, code.trim())) {
      if (c) await recordAttempt(this.prisma, 'OTP_FAIL', `phone:${c.p}`, now);
      throw new UnauthorizedException('That code is wrong or has expired.');
    }
    return { token: createToken('track-phone', { p: c.p, ...(c.b ? { b: c.b } : {}) }, VIEW_MINUTES, now) };
  }

  private phoneScope(token: string | undefined, now: Date): { p: string; b: string | null } {
    const t = readToken('track-phone', token, now);
    if (!t) throw new UnauthorizedException('Please verify your mobile number again.');
    return { p: t.p, b: (t as { b?: string }).b ?? null };
  }

  /** Every order on this number, newest first, in plain words: no courier, case or money details beyond what the customer pays. */
  async myOrders(token: string | undefined, now = new Date()) {
    const { p, b } = this.phoneScope(token, now);
    const orders = await this.ordersFor(p, b);
    const open = await this.prisma.redFlag.groupBy({ by: ['orderId'], where: { orderId: { in: orders.map((o) => o.id) }, resolvedAt: null, type: { in: Object.values(REQUESTS).map((r) => r.type) }, raisedById: null }, _count: true });
    return orders.map((o) => {
      const s = o.shipments.find((x) => x.status !== 'CANCELLED') ?? o.shipments[0];
      const items = o.items as { name: string; qty: number }[];
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        shop: o.brand.name,
        placedAt: o.createdAt,
        status: s?.status ?? 'NOT_SHIPPED',
        expectedDelivery: s?.expectedDelivery ?? null,
        courier: s?.courier.name ?? null,
        items: items.map((i) => `${i.name}${i.qty > 1 ? ` × ${i.qty}` : ''}`).join(', '),
        payOnDelivery: o.paymentMode === 'COD' && s?.status !== 'DELIVERED' ? Number(o.codAmount) : 0,
        returnStatus: s?.returnRequest?.status ?? null,
        openRequests: open.find((x) => x.orderId === o.id)?._count ?? 0,
      };
    });
  }

  /** Open one of the customer's orders: the same view as finding it by order number. */
  async openOrder(token: string | undefined, orderId: string, now = new Date()) {
    const { p, b } = this.phoneScope(token, now);
    const o = await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true, customerPhone: true, brandId: true } });
    if (!o || last10(o.customerPhone) !== p || (b && o.brandId !== b)) throw new NotFoundException('Order not found');
    return { token: createToken('track-view', { o: o.id }, VIEW_MINUTES, now) };
  }

  private orderIdFrom(token: string | undefined, now: Date) {
    const t = readToken('track-view', token, now);
    if (!t) throw new UnauthorizedException('Please verify your mobile number again.');
    return t.o;
  }

  async view(token: string | undefined, now = new Date()) {
    const id = this.orderIdFrom(token, now);
    const o = await this.prisma.order.findUniqueOrThrow({
      where: { id },
      include: {
        brand: { select: { name: true, logoUrl: true, brandColor: true } },
        shipments: { orderBy: { createdAt: 'desc' }, include: { courier: true, events: { orderBy: { occurredAt: 'asc' } }, returnRequest: true } },
        redFlags: { where: { raisedById: null, type: { in: Object.values(REQUESTS).map((r) => r.type) } }, orderBy: { createdAt: 'desc' }, take: 5 },
      },
    });
    const s = o.shipments.find((x) => x.status !== 'CANCELLED') ?? o.shipments[0];
    const status: string = s?.status ?? 'NOT_SHIPPED';
    return {
      // M14/L15: the shop's own name, logo and colour; never ours, never the courier's.
      brand: { name: o.brand.name, logoUrl: o.brand.logoUrl, color: o.brand.brandColor },
      orderNumber: o.orderNumber,
      customerName: o.customerName.split(' ')[0],
      city: o.city,
      pincode: o.pincode,
      addressLine: o.addressLine,
      items: (o.items as { name: string; qty: number }[]).map((i) => ({ name: i.name, qty: i.qty })),
      paymentMode: o.paymentMode,
      payOnDelivery: o.paymentMode === 'COD' ? Number(o.codAmount) : 0,
      status,
      courier: s?.courier.name ?? null,
      awb: s?.awb ?? null,
      expectedDelivery: s?.expectedDelivery ?? null,
      deliveredAt: s?.events.find((e) => e.status === 'DELIVERED')?.occurredAt ?? null,
      canChange: CHANGEABLE.includes(status) || status === 'NOT_SHIPPED',
      delivered: status === 'DELIVERED',
      events: (s?.events ?? []).map((e) => ({ status: e.status, at: e.occurredAt, place: e.location, remark: e.remark })),
      // We asked the customer to confirm the address before shipping: why, in plain words.
      addressCheck: (await this.prisma.redFlag.findFirst({ where: { orderId: o.id, type: 'ADDRESS_UNCLEAR', resolvedAt: null } }))?.message.split('. The customer')[0] ?? null,
      canReturn: !!s && !s.returnRequest && ReturnsService.notReturnable(s, now) === null,
      returnDays: returnDays(),
      returnReasons: RETURN_REASONS,
      return: s?.returnRequest
        ? {
            status: s.returnRequest.status,
            kind: s.returnRequest.kind,
            exchangeFor: s.returnRequest.exchangeFor,
            exchangeAwb: s.returnRequest.exchangeShipmentId ? ((await this.prisma.shipment.findUnique({ where: { id: s.returnRequest.exchangeShipmentId }, select: { awb: true } }))?.awb ?? null) : null,
            reverseAwb: s.returnRequest.reverseAwb,
            refundAmount: s.returnRequest.refundAmount === null ? null : Number(s.returnRequest.refundAmount),
            // Refund status as the customer sees it: asked, approved by a person, paid with the bank reference.
            refundRef: s.returnRequest.refundRef,
            refundedAt: s.returnRequest.refundedAt,
            rejectReason: s.returnRequest.rejectReason,
          }
        : null,
      // Shown only to the customer, until delivered: they give it to the delivery person.
      deliveryCode: s?.deliveryCode && !['DELIVERED', 'CANCELLED', 'RTO_INITIATED', 'RTO_DELIVERED'].includes(status) ? s.deliveryCode : null,
      canRate: status === 'DELIVERED' && !!s && !(await this.prisma.deliveryRating.findUnique({ where: { shipmentId: s.id }, select: { id: true } })),
      requests: o.redFlags.map((f) => ({ title: f.type === 'DETAILS_CHANGED' ? `New ${/phone and address/.test(f.title) ? 'phone and address' : /phone/.test(f.title) ? 'phone number' : 'address'} sent to the courier` : CUSTOMER_TITLE[f.type] ?? f.title, at: f.createdAt, open: !f.resolvedAt, outcome: customerOutcome(f.outcome), ref: customerRef(f.id), replyBy: f.resolvedAt ? null : f.type === 'CALL_BACK' ? f.dueAt : new Date(f.createdAt.getTime() + (URGENT_REPLY.has(f.type) ? 12 : 48) * HOUR), call: f.type === 'CALL_BACK',
        // The parcel came on a later try while their complaint about the missed one is still being checked.
        note: !f.resolvedAt && f.type === 'FAKE_ATTEMPT' && status === 'DELIVERED' ? 'Delivered on the next try. We are still checking the missed attempt with the courier' : null })),
      language: o.language === 'hi' ? 'hi' : 'en',
      // A5: the delivery time and second address the customer chose.
      deliverySlot: o.deliverySlot,
      altAddress: o.altAddress,
      altPhone: o.altPhone ? `••••••${o.altPhone.slice(-4)}` : null,
      digipin: o.digipin,
      pinned: o.addressLat !== null,
      // A risky cash-on-delivery order waits for the customer: confirm it, or pay online instead.
      // Already told us nobody came: do not offer the same button again while it is checked.
      nobodyCameOpen: o.redFlags.some((f) => f.type === 'FAKE_ATTEMPT' && !f.resolvedAt),
      codCheck: !!(await this.prisma.redFlag.findFirst({ where: { orderId: o.id, type: 'COD_CONFIRM', resolvedAt: null, waitingOn: 'CUSTOMER' } })),
    };
  }

  /** The customer's delivery rating: once per parcel, after delivery. A low one with "did not call" is a case. */
  async rate(token: string | undefined, b: { stars: number; calledFirst?: boolean; note?: string; recommend?: number }, now = new Date()) {
    const id = this.orderIdFrom(token, now);
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id }, include: { shipments: { where: { status: 'DELIVERED' }, orderBy: { createdAt: 'desc' }, take: 1 } } });
    const s = o.shipments[0];
    if (!s) throw new BadRequestException('You can rate the delivery once it is delivered.');
    if (await this.prisma.deliveryRating.findUnique({ where: { shipmentId: s.id } })) return { ok: true, message: 'Thank you, we already have your rating.' };
    await this.prisma.deliveryRating.create({ data: { brandId: o.brandId, shipmentId: s.id, courierCode: s.courierCode, stars: b.stars, calledFirst: b.calledFirst ?? null, note: b.note?.slice(0, 300) || null, recommend: b.recommend ?? null, createdAt: now } });
    if (b.stars <= 2) {
      const owner = await this.brands.ownerFor('SUPPORT', o.brandId);
      await this.prisma.redFlag.create({
        data: {
          brandId: o.brandId, orderId: o.id, shipmentId: s.id, courierCode: s.courierCode, type: 'LOW_RATING', severity: 'WARNING',
          title: `${b.stars}★ delivery: #${o.orderNumber}${b.calledFirst === false ? ', no call first' : ''}`,
          message: `${o.customerName} rated the delivery ${b.stars} of 5${b.calledFirst === false ? ' and says the delivery person did not call' : ''}${b.note ? `: "${b.note.slice(0, 200)}"` : ''}.`,
          action: 'Call the customer; tell the courier if it was the executive', ownerId: owner?.id, waitingOn: 'OURS', waitingSince: now, dueAt: new Date(now.getTime() + 24 * HOUR), createdAt: now,
        },
      });
    }
    // N1: a detractor (0-6 on "would you recommend this shop?") is followed up by a person, even with good stars.
    if (b.recommend != null && b.recommend <= 6 && b.stars > 2) {
      await this.prisma.redFlag.create({
        data: {
          brandId: o.brandId, orderId: o.id, shipmentId: s.id, courierCode: s.courierCode, type: 'DETRACTOR', severity: 'WARNING',
          title: `#${o.orderNumber}: customer would not recommend the shop (${b.recommend}/10)`,
          message: `${o.customerName} gave ${b.recommend} of 10 for recommending the shop${b.note ? `: "${b.note.slice(0, 200)}"` : ''}. Ask what went wrong and fix it.`,
          action: 'Call the customer and fix what went wrong', ownerId: (await this.brands.ownerFor('SUPPORT', o.brandId))?.id,
          waitingOn: 'OURS', waitingSince: now, dueAt: new Date(now.getTime() + 48 * HOUR), createdAt: now,
        },
      });
    }
    // A promoter (9-10) is asked to share the shop: happy customers bring the next ones.
    if (b.recommend != null && b.recommend >= 9) {
      const brand = await this.prisma.brand.findUnique({ where: { id: o.brandId }, select: { name: true } });
      return { ok: true, message: 'Thank you! Glad it went well.', share: { text: `I ordered from ${brand?.name ?? 'this shop'} and it arrived on time. Try them:`, brand: brand?.name ?? null } };
    }
    return { ok: true, message: 'Thank you for rating your delivery.' };
  }

  /**
   * A5: the customer picks a delivery time (morning, daytime, evening) and can add a second address,
   * such as an office. Saved on the order; if the parcel is already with the courier, the courier is
   * told in its group (one case per parcel, updated if the customer changes it again).
   */
  async setPreferences(token: string | undefined, b: { slot?: 'MORNING' | 'DAYTIME' | 'EVENING' | null; altAddress?: string | null }, now = new Date()) {
    const id = this.orderIdFrom(token, now);
    const o = await this.prisma.order.update({
      where: { id },
      data: { ...(b.slot !== undefined ? { deliverySlot: b.slot } : {}), ...(b.altAddress !== undefined ? { altAddress: b.altAddress?.trim().slice(0, 300) || null } : {}) },
      include: { shipments: { where: { status: { in: ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR'] } }, include: { courier: true }, take: 1 } },
    });
    const s = o.shipments[0];
    const words = { MORNING: 'morning (9 am to 12 pm)', DAYTIME: 'daytime (12 pm to 5 pm)', EVENING: 'evening (5 pm to 8 pm)' } as const;
    const text = [o.deliverySlot ? `deliver in the ${words[o.deliverySlot as keyof typeof words] ?? o.deliverySlot.toLowerCase()}` : null, o.altAddress ? `if not home, try the second address: ${o.altAddress}` : null].filter(Boolean).join('; ');
    if (s && text) {
      const msg = `Customer request for AWB ${s.awb}: ${text}.`;
      const open = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'DELIVERY_PREFERENCE', resolvedAt: null } });
      const flag = open
        ? await this.prisma.redFlag.update({ where: { id: open.id }, data: { message: msg, waitingOn: 'COURIER', waitingSince: now } })
        : await this.prisma.redFlag.create({
            data: {
              brandId: o.brandId, orderId: o.id, shipmentId: s.id, courierCode: s.courierCode, type: 'DELIVERY_PREFERENCE', severity: 'WARNING',
              title: `${s.awb}: customer's delivery time`, message: msg, action: 'Tell the courier the delivery time',
              ownerId: (await this.brands.ownerFor('SUPPORT', o.brandId))?.id, waitingOn: 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 12 * HOUR), createdAt: now,
            },
          });
      await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'ASK', actorName: `${o.customerName} (customer)`, actorParty: 'SYSTEM', body: msg, via: 'TRACKING_PAGE', createdAt: now } });
    }
    return { ok: true, slot: o.deliverySlot, altAddress: o.altAddress, message: s ? 'Saved. We have told the courier.' : 'Saved. The courier gets it with the parcel.' };
  }

  async request(token: string | undefined, body: { kind: RequestKind; date?: string; address?: string; pincode?: string; text?: string; reason?: ReturnReason; phone?: string; lat?: number; lng?: number; digipin?: string; exchangeFor?: string }, now = new Date()) {
    const id = this.orderIdFrom(token, now);
    if (body.kind === 'RETURN') {
      if (!body.reason) throw new BadRequestException('Tell us why you are returning it.');
      await this.returns.request(id, body.reason, body.text, now, body.exchangeFor);
      return {
        ok: true,
        message: body.exchangeFor
          ? `Your exchange request for ${body.exchangeFor} is with our team. Once approved, the new item ships and the courier collects the old one; we will message you both AWBs.`
          : 'Your return request is with our team. We will message you once it is approved, with the pickup details.',
      };
    }
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id }, include: { shipments: { orderBy: { createdAt: 'desc' } } } });
    const s = o.shipments.find((x) => x.status !== 'CANCELLED') ?? o.shipments[0] ?? null;
    const status: string = s?.status ?? 'NOT_SHIPPED';
    const r = REQUESTS[body.kind];
    // A map pin or DIGIPIN from the customer: the executive finds the door, not just the street.
    const pin = this.pinFrom(body);
    if (body.kind === 'CONFIRM_COD' || body.kind === 'NOT_MY_ORDER') return this.answerCod(o, body.kind, now);
    if (body.kind === 'PHONE') {
      const phone = last10(body.phone ?? '');
      if (!/^[6-9]\d{9}$/.test(phone)) throw new BadRequestException('Enter a 10-digit mobile number.');
      if (phone === last10(o.customerPhone)) throw new BadRequestException('That is already the number on your order.');
      if (s && !SYNCABLE.includes(status)) throw new BadRequestException('This order is no longer on its way, so the number cannot change.');
      if (!s) {
        await this.prisma.order.update({ where: { id: o.id }, data: { altPhone: phone } });
        return { ok: true, message: 'Saved. The delivery person will also have this number.' };
      }
      const r = await this.consignee.change(o.id, { altPhone: phone }, { name: `${o.customerName} (customer)`, party: 'CUSTOMER' }, now);
      return { ok: true, message: r.byApi ? 'Done. The courier now has this number too.' : 'We have sent this number to the courier and will confirm here once they update it.' };
    }
    if (body.kind === 'ADDRESS' && s && CHANGEABLE.includes(status) && !(await this.prisma.redFlag.findFirst({ where: { orderId: o.id, type: 'ADDRESS_UNCLEAR', resolvedAt: null } }))) {
      if (body.pincode && body.pincode !== o.pincode) throw new BadRequestException('A different pin code needs a new booking. Use "Ask us" and our team will arrange it.');
      if ((!body.address || body.address.trim().length < 8) && !pin && !body.text?.trim()) throw new BadRequestException('Please write the full address: house number, street and area.');
      const r = await this.consignee.change(o.id, { addressLine: body.address && body.address.trim().length >= 8 ? body.address : undefined, landmark: body.text, ...pin }, { name: `${o.customerName} (customer)`, party: 'CUSTOMER' }, now);
      return { ok: true, message: r.byApi ? 'Done. The courier has your new address for the next attempt.' : 'We have sent your new address to the courier and will confirm here once they update it.' };
    }
    if (body.kind === 'ADDRESS' && status === 'NOT_SHIPPED' && !(await this.prisma.redFlag.findFirst({ where: { orderId: o.id, type: 'ADDRESS_UNCLEAR', resolvedAt: null } }))) {
      if (!body.address || body.address.trim().length < 8) throw new BadRequestException('Please write the full address: house number, street and area.');
      const landmark = body.text?.trim() ? `, near ${body.text.trim()}` : '';
      await this.prisma.order.update({ where: { id: o.id }, data: { addressLine: `${body.address.trim()}${landmark}`.slice(0, 200), ...(body.pincode ? { pincode: body.pincode } : {}), ...(pin ? { addressLat: pin.lat, addressLng: pin.lng, digipin: pin.digipin } : {}) } });
      return { ok: true, message: 'Saved. Your order will be shipped to this address.' };
    }
    if ((body.kind === 'RESCHEDULE' || body.kind === 'ADDRESS') && !(CHANGEABLE.includes(status) || status === 'NOT_SHIPPED')) {
      throw new BadRequestException('The parcel is already out for delivery or delivered, so the day and address can no longer change.');
    }
    if (body.kind === 'NOT_RECEIVED' && status !== 'DELIVERED') throw new BadRequestException('This order is not marked delivered yet.');
    if (body.kind === 'DAMAGED' && status !== 'DELIVERED') throw new BadRequestException('You can report this once the order is delivered.');
    if (body.kind === 'LATE' && ['DELIVERED', 'CANCELLED', 'RTO_DELIVERED'].includes(status)) throw new BadRequestException('This order is no longer on its way.');
    if (body.kind === 'PAY_ONLINE' && (o.paymentMode !== 'COD' || ['DELIVERED', 'CANCELLED', 'RTO_INITIATED', 'RTO_DELIVERED'].includes(status))) throw new BadRequestException('This order has nothing left to pay on delivery.');
    if (['LATE', 'PAY_ONLINE'].includes(body.kind)) {
      const same = await this.prisma.redFlag.findFirst({ where: { orderId: o.id, type: r.type, resolvedAt: null } });
      if (same) return { ok: true, message: 'We already have this and are on it. You will see the update here.' };
    }
    if (body.kind === 'REATTEMPT' && !['NDR', 'RTO_INITIATED'].includes(status)) throw new BadRequestException('A new attempt can be asked for only after a failed delivery.');
    const detail =
      body.kind === 'RESCHEDULE'
        ? `Please deliver on ${body.date ?? 'another day'}.`
        : body.kind === 'REATTEMPT'
          ? `Customer confirms they want the parcel${body.date ? ` on ${body.date}` : ''}: do not return it, attempt delivery again.`
          : body.kind === 'ADDRESS'
          ? `New address: ${body.address ?? ''}${body.pincode ? `, ${body.pincode}` : ''}.`
          : '';
    // Not shipped yet and we asked: the customer's answer goes straight onto the order, and it books.
    const asked = await this.prisma.redFlag.findFirst({ where: { orderId: o.id, type: 'ADDRESS_UNCLEAR', resolvedAt: null } });
    if (asked && status === 'NOT_SHIPPED' && (body.kind === 'ADDRESS' || body.kind === 'CONFIRM_ADDRESS')) {
      const landmark = body.text?.trim().slice(0, 100);
      if (body.kind === 'ADDRESS' && (!body.address || body.address.trim().length < 8)) throw new BadRequestException('Please write the full address: house number, street and area.');
      const addressLine = body.kind === 'ADDRESS' ? body.address!.trim().slice(0, 200) : landmark ? `${o.addressLine}, ${landmark}`.slice(0, 200) : o.addressLine;
      await this.prisma.order.update({ where: { id: o.id }, data: { addressLine, ...(body.kind === 'ADDRESS' && body.pincode ? { pincode: body.pincode } : {}), ...(pin ? { addressLat: pin.lat, addressLng: pin.lng, digipin: pin.digipin } : {}) } });
      await this.prisma.redFlag.update({ where: { id: asked.id }, data: { resolvedAt: now, outcome: 'Customer confirmed the address', waitingOn: null, note: body.kind === 'ADDRESS' ? `New address: ${addressLine}` : 'Customer says the address is right' } });
      await this.prisma.issueEvent.create({
        data: { flagId: asked.id, kind: 'MESSAGE', actorName: `${o.customerName} (customer)`, actorParty: 'CUSTOMER', body: body.kind === 'ADDRESS' ? `Fixed the address: ${addressLine}` : `The address is right${landmark ? `; landmark: ${landmark}` : ''}`, via: 'TRACKING_PAGE', createdAt: now },
      });
      return { ok: true, message: 'Thank you. Your order will be packed and shipped to this address.' };
    }
    if (body.kind === 'CONFIRM_ADDRESS') throw new BadRequestException('Nothing to confirm on this order.');
    const text = [detail, body.text?.trim()].filter(Boolean).join(' ').slice(0, 1000) || r.title;
    // Two automatic answers at most: asking about the same thing a third time in a week goes to a person, who calls.
    const asks = await this.prisma.issueEvent.count({ where: { via: 'TRACKING_PAGE', actorParty: 'CUSTOMER', flag: { orderId: o.id, type: r.type }, createdAt: { gte: new Date(now.getTime() - 7 * 24 * HOUR) } } });
    const toPerson = asks >= 2;
    const owner = await this.brands.ownerFor('SUPPORT', o.brandId);
    const flag = await this.prisma.redFlag.create({
      data: {
        brandId: o.brandId,
        orderId: o.id,
        shipmentId: s?.id ?? null,
        courierCode: s?.courierCode ?? null,
        type: r.type,
        severity: toPerson ? 'CRITICAL' : r.severity,
        title: toPerson ? `Asked ${asks + 1} times: call the customer · ${r.title}` : r.title,
        message: `Order ${o.orderNumber} · ${text}`,
        ownerId: owner?.id,
        dueAt: body.kind === 'CALL_ME' ? callBackBy(now) : new Date(now.getTime() + (toPerson || r.severity === 'CRITICAL' ? 2 : 4) * HOUR),
        action: body.kind === 'CALL_ME' ? `Call the customer by ${callTime(callBackBy(now))}` : body.kind === 'QUESTION' ? 'Reply to the customer' : body.kind === 'PAY_ONLINE' ? 'Send the customer a payment link; once paid, tell the courier not to collect cash' : body.kind === 'DAMAGED' ? 'Ask the customer for photos, then claim from the courier' : body.kind === 'REATTEMPT' ? 'Tell the courier to stop the return' : body.kind === 'NOT_RECEIVED' || body.kind === 'NOBODY_CAME' ? 'Ask the courier for proof' : 'Pass it to the courier',
        // The courier's turn for delivery problems, so the agents chase it in the WhatsApp group.
        waitingOn: body.kind === 'DAMAGED' || body.kind === 'CALL_ME' || toPerson ? 'OURS' : firstTurn(r.type),
        waitingSince: now,
        createdAt: now,
      },
    });
    await this.prisma.issueEvent.create({
      data: { flagId: flag.id, kind: 'MESSAGE', actorName: `${o.customerName} (customer)`, actorParty: 'CUSTOMER', body: text, via: 'TRACKING_PAGE', createdAt: now },
    });
    // A reference and a promise the customer can hold us to: an update within 48 hours (the watchdog keeps it).
    const ref = customerRef(flag.id);
    const hi = o.language === 'hi';
    await this.alerts.send({
      brandId: o.brandId, channel: 'SMS', to: `+91 ${o.customerPhone}`, kind: 'CUSTOMER_CASE_RECEIVED', title: `Your request ${ref}`,
      body: hi ? `D2C: Aapki shikayat mil gayi hai (order ${o.orderNumber}, ref ${ref}). 48 ghante mein hum aapko update denge.` : `D2C: We have your request for order ${o.orderNumber} (ref ${ref}). You will hear from us within 48 hours.`,
      dedupeKey: `case-ack:${flag.id}`, now,
    });
    const said: Partial<Record<RequestKind, string>> = {
      PAY_ONLINE: 'Thank you. We will send a payment link to your mobile number. Once you pay, the courier will not ask for cash.',
      LATE: 'Sorry for the wait. We have asked the courier for the reason and a delivery date, and will update you here.',
      DAMAGED: 'Sorry about this. Our team will contact you for photos and sort out a replacement or refund.',
    };
    if (body.kind === 'CALL_ME') {
      const by = callBackBy(now);
      return { ok: true, reference: ref, callBy: by, message: hi ? `हमारी टीम ${callTime(by)} तक आपको ${o.customerPhone.slice(-4).padStart(10, '•')} पर फ़ोन करेगी. रेफ़रेंस ${ref}.` : `A person from our team will call you on ${o.customerPhone.slice(-4).padStart(10, '•')} by ${callTime(by)}. Your reference is ${ref}.` };
    }
    if (toPerson) {
      return { ok: true, reference: ref, person: true, message: `Sorry you have had to ask again. A person from our team will call you within 2 hours on your order's number. Your reference is ${ref}.` };
    }
    return { ok: true, reference: ref, message: `${said[body.kind] ?? 'Thank you. Our team has it and will update you here.'} Your reference is ${ref}; you will hear from us within 48 hours.` };
  }

  private pinFrom(body: { lat?: number; lng?: number; digipin?: string }): { lat?: number; lng?: number; digipin: string } | null {
    if (typeof body.lat === 'number' && typeof body.lng === 'number') {
      if (!inIndia(body.lat, body.lng)) throw new BadRequestException('That location is outside India.');
      return { lat: body.lat, lng: body.lng, digipin: digipin(body.lat, body.lng) };
    }
    if (body.digipin) {
      if (!isDigipin(body.digipin)) throw new BadRequestException('A DIGIPIN looks like 39J-49L-L8T4.');
      const d = body.digipin.trim().toUpperCase().replace(/-/g, '');
      return { digipin: `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` };
    }
    return null;
  }

  /** Messages in the customer's language from now on (English or Hindi). */
  async setLanguage(token: string | undefined, lang: string, now = new Date()) {
    const id = this.orderIdFrom(token, now);
    if (lang !== 'en' && lang !== 'hi') throw new BadRequestException('Pick English or Hindi.');
    const o = await this.prisma.order.update({ where: { id }, data: { language: lang } });
    // The same customer gets the same language on their other orders that are still on the way.
    await this.prisma.order.updateMany({ where: { brandId: o.brandId, customerPhone: o.customerPhone, status: { notIn: ['DELIVERED', 'CANCELLED'] } }, data: { language: lang } });
    return { ok: true, language: lang };
  }

  /** A risky COD order waiting for the customer: "yes, it is mine, I will pay cash", or "I did not order this". */
  private async answerCod(o: { id: string; customerName: string }, kind: 'CONFIRM_COD' | 'NOT_MY_ORDER', now: Date) {
    const f = await this.prisma.redFlag.findFirst({ where: { orderId: o.id, type: 'COD_CONFIRM', resolvedAt: null } });
    if (!f) throw new BadRequestException('Nothing to confirm on this order.');
    const who = `${o.customerName} (customer)`;
    if (kind === 'CONFIRM_COD') {
      await this.prisma.order.update({ where: { id: o.id }, data: { codConfirmed: true } });
      await this.prisma.redFlag.update({ where: { id: f.id }, data: { resolvedAt: now, outcome: 'Customer confirmed cash on delivery', waitingOn: null } });
      await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'RESOLVED', actorName: who, actorParty: 'CUSTOMER', body: 'Yes, I placed this order and will pay on delivery.', via: 'TRACKING_PAGE', createdAt: now } });
      return { ok: true, message: 'Thank you. Your order will be packed and shipped now.' };
    }
    // Cancelling is a person's call: the team sees it at once and decides.
    await this.prisma.order.update({ where: { id: o.id }, data: { codConfirmed: false } });
    await this.prisma.redFlag.update({ where: { id: f.id }, data: { severity: 'CRITICAL', title: 'Customer says they did not place this order', action: 'Cancel the order (do not ship)', waitingOn: 'OURS', waitingSince: now } });
    await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'MESSAGE', actorName: who, actorParty: 'CUSTOMER', body: 'I did not place this order.', via: 'TRACKING_PAGE', createdAt: now } });
    return { ok: true, message: 'Thank you for telling us. This order will not be shipped.' };
  }

  // ---------- One tap after a failed delivery: "did the courier come?" ----------

  private attemptFrom(token: string | undefined, now: Date) {
    const t = readToken('attempt-check', token, now);
    if (!t) throw new UnauthorizedException('This link has expired. Open your order from the tracking page.');
    return t as { shipmentId: string; at: string };
  }

  async attemptInfo(token: string | undefined, now = new Date()) {
    const t = this.attemptFrom(token, now);
    const s = await this.prisma.shipment.findUniqueOrThrow({ where: { id: t.shipmentId }, include: { order: true, courier: true, events: { where: { status: 'NDR' }, orderBy: { occurredAt: 'desc' }, take: 1 } } });
    const answered = await this.prisma.auditLog.findFirst({ where: { entityId: s.id, action: 'ATTEMPT_CHECKED', createdAt: { gte: new Date(t.at) } } });
    return {
      orderNumber: s.order.orderNumber,
      courier: s.courier.name,
      at: t.at,
      remark: s.events[0]?.remark ?? null,
      language: s.order.language === 'hi' ? 'hi' : 'en',
      answered: answered ? ((answered.after as { came: boolean }).came ? 'CAME' : 'NOBODY_CAME') : null,
    };
  }

  /**
   * The customer's answer. "Nobody came" becomes a fake-attempt case on the
   * courier (chased in its group, with a reattempt asked today) and counts
   * against that courier for this area. Either way the customer lands on the
   * order to pick a day or fix the address.
   */
  async answerAttempt(token: string | undefined, came: boolean, note: string | undefined, now = new Date()) {
    const t = this.attemptFrom(token, now);
    const s = await this.prisma.shipment.findUniqueOrThrow({ where: { id: t.shipmentId }, include: { order: true, courier: true, events: { where: { status: 'NDR' }, orderBy: { occurredAt: 'desc' }, take: 1 } } });
    const view = createToken('track-view', { o: s.orderId }, VIEW_MINUTES, now);
    const done = await this.prisma.auditLog.findFirst({ where: { entityId: s.id, action: 'ATTEMPT_CHECKED', createdAt: { gte: new Date(t.at) } } });
    if (done) return { ok: true, token: view, message: 'We already have your answer. Thank you.' };
    await this.prisma.auditLog.create({ data: { brandId: s.brandId, action: 'ATTEMPT_CHECKED', entityType: 'Shipment', entityId: s.id, after: { came, at: t.at, note: note?.slice(0, 300) ?? null }, createdAt: now } });
    const ndr = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'NDR', resolvedAt: null } });
    const who = `${s.order.customerName} (customer)`;
    const when = new Date(t.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
    if (came) {
      if (ndr) {
        await this.prisma.issueEvent.create({ data: { flagId: ndr.id, kind: 'MESSAGE', actorName: who, actorParty: 'CUSTOMER', body: `Customer confirms the courier came on ${when}.${note ? ` ${note}` : ''}`, via: 'TRACKING_PAGE', createdAt: now } });
        // The customer answered: our turn to set the reattempt.
        if (ndr.waitingOn === 'CUSTOMER') await this.prisma.redFlag.update({ where: { id: ndr.id }, data: { waitingOn: 'OURS', waitingSince: now } });
      }
      return { ok: true, token: view, message: 'Thank you. Pick a new day or fix the address so the next attempt works.' };
    }
    // A2: a disputed attempt does not count toward the courier's three attempts.
    const updated = await this.prisma.shipment.update({ where: { id: s.id }, data: { disputedAttempts: { increment: 1 } }, select: { attemptCount: true, disputedAttempts: true } });
    const counted = Math.max(0, updated.attemptCount - updated.disputedAttempts);
    // A1: the three signals, so the courier gets evidence, not an accusation.
    const ev = attemptEvidence({ customerSaid: 'NOBODY_CAME', calls: await callsBefore(this.prisma, s.id, s.brandId, new Date(t.at)), scanLocation: s.events[0]?.location, deliveryCity: s.order.city });
    const evidence = ev.signals.map((x) => `${x.doubt ? '✗' : '✓'} ${x.text}`).join('. ');
    const flag = await this.prisma.redFlag.create({
      data: {
        brandId: s.brandId, orderId: s.orderId, shipmentId: s.id, courierCode: s.courierCode, type: 'FAKE_ATTEMPT', severity: 'CRITICAL',
        title: `${s.awb}: customer says nobody came`,
        message: `AWB ${s.awb} was marked "${s.events[0]?.remark ?? 'delivery failed'}" on ${when}, but the customer says nobody came or called.${note ? ` Customer: "${note.slice(0, 200)}".` : ''} Evidence: ${evidence}. This attempt does not count toward the three (counted so far: ${counted}). Please reattempt today and share the executive's name and call log.`,
        action: 'Courier reattempts today and shares the call log; claim the RTO charge if it returns',
        ownerId: (await this.brands.ownerFor('SUPPORT', s.brandId))?.id,
        waitingOn: 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 6 * HOUR), createdAt: now,
      },
    });
    await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'ASK', actorName: who, actorParty: 'SYSTEM', body: flag.message, via: 'TRACKING_PAGE', createdAt: now } });
    // One parcel, one case to chase: the failed delivery is now followed on the customer's "nobody came".
    if (ndr) await this.prisma.redFlag.update({ where: { id: ndr.id }, data: { resolvedAt: now, outcome: 'Customer says nobody came: followed on the fake-attempt case', waitingOn: null, waitingSince: null, note: 'Customer says nobody came: see the fake-attempt case' } });
    return { ok: true, token: view, message: 'Sorry about that. We have asked the courier to come again today and to explain. You can also pick another day here.' };
  }
}
