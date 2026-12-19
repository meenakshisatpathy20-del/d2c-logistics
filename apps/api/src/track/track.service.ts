import { createHash, randomInt } from 'node:crypto';
import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { RateLimiter } from '../auth/rate-limit.js';
import { createToken, readToken } from '../auth/session.js';
import { BrandService } from '../common/brand.service.js';
import { firstTurn } from '../issues/issue-rules.js';
import { RETURN_REASONS, ReturnsService, returnDays, type ReturnReason } from '../returns/returns.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const CODE_MINUTES = 10;
const VIEW_MINUTES = 120;
const HOUR = 3600_000;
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
} as const;
export type RequestKind = keyof typeof REQUESTS;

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
    const demo = (process.env.OTP_DELIVERY ?? 'demo') === 'demo' && order.shipments.every((s) => s.isDemo);
    return { challenge, sentTo: masked, ...(demo ? { demoCode: code } : {}) };
  }

  verify(challenge: string, code: string, ip: string, now = new Date()) {
    if (!this.limit.hit(`${ip}:verify`, now.getTime())) throw new HttpException('Too many tries. Please wait 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    const c = readToken('track-code', challenge, now);
    if (!c || c.h !== hashCode(c.o, code.trim())) throw new UnauthorizedException('That code is wrong or has expired.');
    return { token: createToken('track-view', { o: c.o }, VIEW_MINUTES, now) };
  }

  // ---------- All my orders: the mobile number alone, confirmed with a code ----------

  private async ordersFor(phone: string) {
    const rows = await this.prisma.order.findMany({
      where: { customerPhone: { endsWith: phone } },
      include: { brand: { select: { name: true } }, shipments: { orderBy: { createdAt: 'desc' }, include: { courier: { select: { name: true } }, returnRequest: { select: { status: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.filter((o) => last10(o.customerPhone) === phone);
  }

  async startPhone(phone: string, ip: string, now = new Date()) {
    const p = last10(phone);
    if (p.length !== 10) throw new BadRequestException('Enter your 10-digit mobile number.');
    if (!this.limit.hit(`${ip}:phone:${p}`, now.getTime())) throw new HttpException('Too many tries. Please wait 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    const orders = await this.ordersFor(p);
    if (!orders.length) throw new NotFoundException('We could not find any orders on that mobile number.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = createToken('track-phone-code', { p, h: hashPhone(p, code) }, CODE_MINUTES, now);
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
    const demo = (process.env.OTP_DELIVERY ?? 'demo') === 'demo' && orders.every((o) => o.shipments.every((s) => s.isDemo));
    return { challenge, sentTo: `+91 ${p.slice(0, 2)}••••••${p.slice(-2)}`, ...(demo ? { demoCode: code } : {}) };
  }

  verifyPhone(challenge: string, code: string, ip: string, now = new Date()) {
    if (!this.limit.hit(`${ip}:verify`, now.getTime())) throw new HttpException('Too many tries. Please wait 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    const c = readToken('track-phone-code', challenge, now);
    if (!c || c.h !== hashPhone(c.p, code.trim())) throw new UnauthorizedException('That code is wrong or has expired.');
    return { token: createToken('track-phone', { p: c.p }, VIEW_MINUTES, now) };
  }

  private phoneFrom(token: string | undefined, now: Date): string {
    const t = readToken('track-phone', token, now);
    if (!t) throw new UnauthorizedException('Please verify your mobile number again.');
    return t.p;
  }

  /** Every order on this number, newest first, in plain words: no courier, case or money details beyond what the customer pays. */
  async myOrders(token: string | undefined, now = new Date()) {
    const p = this.phoneFrom(token, now);
    const orders = await this.ordersFor(p);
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
    const p = this.phoneFrom(token, now);
    const o = await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true, customerPhone: true } });
    if (!o || last10(o.customerPhone) !== p) throw new NotFoundException('Order not found');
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
        shipments: { orderBy: { createdAt: 'desc' }, include: { courier: true, events: { orderBy: { occurredAt: 'asc' } }, returnRequest: true } },
        redFlags: { where: { raisedById: null, type: { in: Object.values(REQUESTS).map((r) => r.type) } }, orderBy: { createdAt: 'desc' }, take: 5 },
      },
    });
    const s = o.shipments.find((x) => x.status !== 'CANCELLED') ?? o.shipments[0];
    const status: string = s?.status ?? 'NOT_SHIPPED';
    return {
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
      return: s?.returnRequest ? { status: s.returnRequest.status, reverseAwb: s.returnRequest.reverseAwb, refundAmount: s.returnRequest.refundAmount === null ? null : Number(s.returnRequest.refundAmount), rejectReason: s.returnRequest.rejectReason } : null,
      requests: o.redFlags.map((f) => ({ title: f.title, at: f.createdAt, open: !f.resolvedAt, outcome: f.outcome })),
    };
  }

  async request(token: string | undefined, body: { kind: RequestKind; date?: string; address?: string; pincode?: string; text?: string; reason?: ReturnReason }, now = new Date()) {
    const id = this.orderIdFrom(token, now);
    if (body.kind === 'RETURN') {
      if (!body.reason) throw new BadRequestException('Tell us why you are returning it.');
      await this.returns.request(id, body.reason, body.text, now);
      return { ok: true, message: 'Your return request is with our team. We will message you once it is approved, with the pickup details.' };
    }
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id }, include: { shipments: { orderBy: { createdAt: 'desc' } } } });
    const s = o.shipments.find((x) => x.status !== 'CANCELLED') ?? o.shipments[0] ?? null;
    const status: string = s?.status ?? 'NOT_SHIPPED';
    const r = REQUESTS[body.kind];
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
      await this.prisma.order.update({ where: { id: o.id }, data: { addressLine, ...(body.kind === 'ADDRESS' && body.pincode ? { pincode: body.pincode } : {}) } });
      await this.prisma.redFlag.update({ where: { id: asked.id }, data: { resolvedAt: now, outcome: 'Customer confirmed the address', waitingOn: null, note: body.kind === 'ADDRESS' ? `New address: ${addressLine}` : 'Customer says the address is right' } });
      await this.prisma.issueEvent.create({
        data: { flagId: asked.id, kind: 'MESSAGE', actorName: `${o.customerName} (customer)`, actorParty: 'CUSTOMER', body: body.kind === 'ADDRESS' ? `Fixed the address: ${addressLine}` : `The address is right${landmark ? `; landmark: ${landmark}` : ''}`, via: 'TRACKING_PAGE', createdAt: now },
      });
      return { ok: true, message: 'Thank you. Your order will be packed and shipped to this address.' };
    }
    if (body.kind === 'CONFIRM_ADDRESS') throw new BadRequestException('Nothing to confirm on this order.');
    const text = [detail, body.text?.trim()].filter(Boolean).join(' ').slice(0, 1000) || r.title;
    const owner = await this.brands.ownerFor('SUPPORT', o.brandId);
    const flag = await this.prisma.redFlag.create({
      data: {
        brandId: o.brandId,
        orderId: o.id,
        shipmentId: s?.id ?? null,
        courierCode: s?.courierCode ?? null,
        type: r.type,
        severity: r.severity,
        title: r.title,
        message: `Order ${o.orderNumber} · ${text}`,
        ownerId: owner?.id,
        dueAt: new Date(now.getTime() + (r.severity === 'CRITICAL' ? 2 : 4) * HOUR),
        action: body.kind === 'QUESTION' ? 'Reply to the customer' : body.kind === 'PAY_ONLINE' ? 'Send the customer a payment link; once paid, tell the courier not to collect cash' : body.kind === 'DAMAGED' ? 'Ask the customer for photos, then claim from the courier' : body.kind === 'REATTEMPT' ? 'Tell the courier to stop the return' : body.kind === 'NOT_RECEIVED' || body.kind === 'NOBODY_CAME' ? 'Ask the courier for proof' : 'Pass it to the courier',
        // The courier's turn for delivery problems, so the agents chase it in the WhatsApp group.
        waitingOn: body.kind === 'DAMAGED' ? 'OURS' : firstTurn(r.type),
        waitingSince: now,
        createdAt: now,
      },
    });
    await this.prisma.issueEvent.create({
      data: { flagId: flag.id, kind: 'MESSAGE', actorName: `${o.customerName} (customer)`, actorParty: 'CUSTOMER', body: text, via: 'TRACKING_PAGE', createdAt: now },
    });
    const said: Partial<Record<RequestKind, string>> = {
      PAY_ONLINE: 'Thank you. We will send a payment link to your mobile number. Once you pay, the courier will not ask for cash.',
      LATE: 'Sorry for the wait. We have asked the courier for the reason and a delivery date, and will update you here.',
      DAMAGED: 'Sorry about this. Our team will contact you for photos and sort out a replacement or refund.',
    };
    return { ok: true, message: said[body.kind] ?? 'Thank you. Our team has it and will update you here.' };
  }
}
