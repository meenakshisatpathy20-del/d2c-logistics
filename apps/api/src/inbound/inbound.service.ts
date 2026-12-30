import { RiskService } from '../shipments/risk.service.js';
import { ewayMessage, needsEway } from '../common/eway.js';
import { courierTime } from '../tracking/events.js';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { BrandService } from '../common/brand.service.js';
import type { ScanStatus, TrackingScan } from '../couriers/courier.types.js';
import { sameOrder } from '../common/order-number.js';
import { checkAddress } from '../common/address-check.js';
import { inHoldout, riskLevel, ruleCodes } from '../common/rto-risk.js';
import { brandContext } from '../common/brand-context.js';
import { AlertsService, fullLink } from '../alerts/alerts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BookOrderSchema, type BookOrder } from '../shipments/booking.schema.js';
import { ShipmentsService } from '../shipments/shipments.service.js';
import { TrackingService } from '../tracking/tracking.service.js';
import { ReturnsService } from '../returns/returns.service.js';
import { ConsigneeService, type DetailsChange } from '../shipments/consignee.service.js';
import { PaymentsService } from '../payments/payments.service.js';

/** An order as the store sends it. Loose on purpose: what is missing is flagged, never dropped. */
export const InboundOrderSchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .transform((v) => v.replace(/^#/, '')),
  customerName: z.string().trim().max(80).default(''),
  customerPhone: z.string().trim().max(20).default(''),
  customerEmail: z.string().trim().max(120).optional(),
  addressLine: z.string().trim().max(200).default(''),
  city: z.string().trim().max(60).default(''),
  state: z.string().trim().max(60).default(''),
  pincode: z.string().trim().max(10).default(''),
  paymentMode: z.enum(['PREPAID', 'COD']),
  orderValue: z.number().positive(),
  codAdvance: z.number().nonnegative().optional(),
  weightGrams: z.number().int().positive().max(50_000).optional(),
  warehouseCode: z.string().trim().optional(),
  productBrand: z.string().trim().max(60).optional(),
  ewayBill: z.string().trim().regex(/^\d{12}$/).optional(),
  /** The store cancelled it (an update to an order we already have). */
  cancelled: z.boolean().optional(),
  items: z
    .array(
      z.object({
        name: z.string(),
        sku: z.string().optional(),
        qty: z.number().int().positive(),
        price: z.number().nonnegative(),
      }),
    )
    .max(100)
    .default([]),
});
export type InboundOrder = z.infer<typeof InboundOrderSchema>;

export const PushScanSchema = z.object({
  scans: z
    .array(
      z.object({
        awb: z.string().trim().min(4).max(40),
        status: z.string().trim().min(2).max(60),
        location: z.string().trim().max(120).default(''),
        remark: z.string().trim().max(200).default(''),
        /** The courier's own status code, if it sends one (e.g. EOD-74). */
        code: z.string().trim().max(30).optional(),
        /** The delivery date the courier now promises, if it sends one (India time without a zone). */
        edd: z
          .union([z.string().trim().min(8).max(40), z.date()])
          .optional()
          .transform((v) => (v ? courierTime(v) : undefined))
          .refine((d) => !d || !Number.isNaN(d.getTime()), 'edd must be a date'),
        // A time without a zone is India time (couriers send local time), on any server.
        at: z.union([z.string().trim().min(8).max(40), z.date()]).transform((v, ctx) => {
          const d = courierTime(v);
          if (Number.isNaN(d.getTime())) ctx.addIssue({ code: 'custom', message: 'at must be a date and time' });
          return d;
        }),
      }),
    )
    .min(1)
    .max(500),
});

/** Couriers name statuses their own way; these are the words we have seen. Unknown words are refused, not guessed. */
export function scanStatus(raw: string): ScanStatus | null {
  const s = raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (/^(RTO_DELIVERED|RTO_COMPLETED|RETURNED_TO_(SELLER|ORIGIN|SHIPPER)|RTO_RECEIVED)$/.test(s)) return 'RTO_DELIVERED';
  if (/^(RTO|RTO_INITIATED|RTO_IN_TRANSIT|RETURN_TO_ORIGIN|RTO_OFD)$/.test(s)) return 'RTO_INITIATED';
  if (/^(DELIVERED|DLVD)$/.test(s)) return 'DELIVERED';
  if (/^(OUT_FOR_DELIVERY|OFD|DISPATCHED)$/.test(s)) return 'OUT_FOR_DELIVERY';
  if (/^(NDR|UNDELIVERED|DELIVERY_FAILED|FAILED_DELIVERY|NOT_DELIVERED|FAILED_ATTEMPT)$/.test(s)) return 'NDR';
  if (/^(PICKED_UP|PICKUP_DONE|PICKUP_COMPLETED|MANIFESTED_PICKED)$/.test(s)) return 'PICKED_UP';
  if (/^(IN_TRANSIT|INTRANSIT|REACHED_HUB|AT_HUB|SHIPPED|CONNECTED|REACHED_AT_DESTINATION_HUB|IN_SCAN)$/.test(s)) return 'IN_TRANSIT';
  return scanStatusFromText(raw);
}

/**
 * Couriers rarely send a clean code: Blue Dart, Ekart and Xpressbees send
 * text such as "Undelivered - Customer not available" or "Shipment Delivered".
 * Read the meaning, in this order: a return, then a failed attempt (it also
 * says "delivered"), then delivered, out for delivery, picked up, in transit.
 * Anything we cannot read is left out, never guessed.
 */
export function scanStatusFromText(raw: string): ScanStatus | null {
  const t = ` ${raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const has = (...w: string[]) => w.some((x) => t.includes(` ${x} `));
  const rto = has('rto', 'return to origin', 'returned to origin', 'return to shipper', 'returned to shipper', 'return to seller', 'returned to seller');
  if (rto) return has('delivered to origin', 'delivered to shipper', 'delivered to seller', 'received at origin', 'rto delivered', 'rto completed', 'returned to origin', 'returned to shipper', 'returned to seller') ? 'RTO_DELIVERED' : 'RTO_INITIATED';
  if (
    has('undelivered', 'not delivered', 'delivery failed', 'failed delivery', 'delivery attempted', 'attempted', 'attempt failed', 'ndr', 'refused', 'rejected', 'not available', 'door locked', 'premises closed', 'address incomplete', 'incomplete address', 'wrong address', 'customer not reachable', 'not reachable', 'unreachable', 'cod not ready', 'future delivery', 'reschedule', 'rescheduled')
  )
    return 'NDR';
  if (has('out for delivery', 'ofd', 'dispatched for delivery', 'with delivery boy', 'out for dlv')) return 'OUT_FOR_DELIVERY';
  if (has('delivered', 'dlvd')) return 'DELIVERED';
  if (has('picked up', 'pickup done', 'pickup completed', 'picked', 'shipment picked', 'pickup successful')) return 'PICKED_UP';
  if (has('in transit', 'intransit', 'reached', 'arrived', 'hub', 'departed', 'shipped', 'connected', 'in scan', 'bagged', 'forwarded')) return 'IN_TRANSIT';
  return null;
}

const digits10 = (p: string) =>
  p
    .replace(/\D/g, '')
    .replace(/^(91|0)(?=\d{10}$)/, '')
    .slice(-10);

/**
 * Real-time intake: orders arrive from the store the moment they are placed,
 * and courier scans the moment the courier pushes them. No sheets to upload,
 * nothing waits for someone to notice.
 */
@Injectable()
export class InboundService {
  private readonly log = new Logger(InboundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly risk: RiskService,
    private readonly brands: BrandService,
    private readonly shipments: ShipmentsService,
    private readonly tracking: TrackingService,
    private readonly alerts: AlertsService,
    private readonly returns: ReturnsService,
    private readonly consignee: ConsigneeService,
    private readonly payments: PaymentsService,
  ) {}

  /**
   * The store sent an order we already have: the customer changed something
   * after it was placed. Aggregators ignore these ("changes after the order is
   * fetched are not synced"), so a paid order went out with a COD label and
   * the executive refused to deliver. Here a new phone or address goes to the
   * order and on to the courier; a switch to prepaid is checked against the
   * money in our account first and then changes the booking; a cancellation,
   * a new pincode or a new amount goes to a person, never done by itself.
   */
  private async storeUpdate(existing: { id: string; brandId: string; orderNumber: string; status: string; paymentMode: string; customerPhone: string; addressLine: string; pincode: string; orderValue: unknown }, o: InboundOrder, now: Date) {
    const did: string[] = [];
    const ask: string[] = [];
    const phone = digits10(o.customerPhone);
    const change: DetailsChange = {};
    if (phone.length === 10 && phone !== existing.customerPhone) change.phone = phone;
    if (o.addressLine.trim() && o.addressLine.trim() !== existing.addressLine.split(', near ')[0]) change.addressLine = o.addressLine.trim();
    if (o.pincode !== existing.pincode) ask.push(`pincode changed from ${existing.pincode} to ${o.pincode}: the parcel needs a new booking`);
    if (Math.abs(o.orderValue - Number(existing.orderValue)) >= 1) ask.push(`order value changed from ₹${Number(existing.orderValue)} to ₹${o.orderValue}`);
    if (o.cancelled && existing.status !== 'CANCELLED') ask.push('the store cancelled this order: stop the parcel or cancel it here');
    if (Object.keys(change).length && existing.status !== 'CANCELLED') {
      try {
        const r = await this.consignee.change(existing.id, change, { name: 'Store update', party: 'OURS' }, now);
        did.push(`${change.phone ? 'new phone' : ''}${change.phone && change.addressLine ? ' and ' : ''}${change.addressLine ? 'new address' : ''} saved${r.byApi ? ' and sent to the courier' : r.told ? '; the courier is asked to update the booking' : ''}`);
      } catch (e) {
        ask.push(`the customer's new ${change.phone ? 'phone' : 'address'} could not be applied: ${(e as Error).message}`);
      }
    }
    if (o.paymentMode === 'PREPAID' && existing.paymentMode === 'COD') {
      const r = await this.payments.recheck(existing.brandId, existing.orderNumber, now, 'store says paid online');
      if (/prepaid/i.test(r.did)) did.push(r.did);
      else ask.push('the store says this order is now paid online, but the money is not in our account yet: it stays cash on delivery until it is');
    }
    if (ask.length) {
      const owner = await this.brands.ownerFor('OPS');
      await this.prisma.redFlag.create({
        data: {
          brandId: existing.brandId, orderId: existing.id, type: 'STORE_CHANGE', severity: o.cancelled ? 'CRITICAL' : 'WARNING',
          title: `#${existing.orderNumber}: changed in the store after it reached us`,
          message: `The store sent a change: ${ask.join('; ')}.`,
          action: 'Check the change and decide', ownerId: owner?.id, waitingOn: 'OURS', waitingSince: now,
          dueAt: new Date(now.getTime() + 4 * 3600_000), createdAt: now,
        },
      });
    }
    const result = did.length || ask.length ? `Updated from the store: ${[...did, ...ask.map((x) => `for the team: ${x}`)].join('; ')}` : 'Already received';
    return { orderId: existing.id, orderNumber: o.orderNumber, result };
  }

  /**
   * WooCommerce's order webhook (order.created and order.updated), mapped to
   * our order. Ours is a WooCommerce store: an update that turns COD into
   * paid, or changes the phone or address, now reaches the courier.
   */
  fromWoo(body: unknown): InboundOrder {
    const b = body as {
      id?: number; number?: string; status?: string; total?: string; payment_method?: string; date_paid?: string | null;
      billing?: Record<string, string>; shipping?: Record<string, string>;
      line_items?: Array<{ name?: string; sku?: string; quantity?: number; price?: number | string }>;
    };
    const sh = b.shipping ?? {};
    const bi = b.billing ?? {};
    const a = sh.address_1 ? sh : bi;
    // COD until the store marks it paid: WooCommerce sets date_paid when the payment completes.
    const cod = b.payment_method === 'cod' && !b.date_paid;
    const r = InboundOrderSchema.safeParse({
      orderNumber: String(b.number ?? b.id ?? ''),
      customerName: [a.first_name, a.last_name].filter(Boolean).join(' '),
      customerPhone: sh.phone || bi.phone || '',
      customerEmail: bi.email || undefined,
      addressLine: [a.address_1, a.address_2].filter(Boolean).join(', '),
      city: a.city ?? '',
      state: a.state ?? '',
      pincode: (a.postcode ?? '').replace(/\s/g, ''),
      paymentMode: cod ? 'COD' : 'PREPAID',
      cancelled: b.status === 'cancelled' || b.status === 'refunded' ? true : undefined,
      orderValue: Number(b.total ?? 0),
      items: (b.line_items ?? []).map((l) => ({ name: l.name ?? 'Item', sku: l.sku || undefined, qty: l.quantity ?? 1, price: Number(l.price ?? 0) })),
    });
    if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    return r.data;
  }

  /** Shopify's orders/create payload, mapped to our order. */
  fromShopify(body: unknown): InboundOrder {
    const b = body as Record<string, unknown> & {
      shipping_address?: Record<string, string | null>;
      customer?: {
        phone?: string | null;
        first_name?: string;
        last_name?: string;
        email?: string | null;
      };
      line_items?: Array<{
        title?: string;
        sku?: string | null;
        quantity?: number;
        price?: string;
        grams?: number;
      }>;
      payment_gateway_names?: string[];
    };
    const a = b.shipping_address ?? {};
    const gateways = (b.payment_gateway_names ?? []).join(' ');
    // COD only when the customer chose it. A prepaid order still "pending" stays prepaid: the payment guard holds it until the money is in.
    const cod = /cash on delivery|\bcod\b/i.test(gateways);
    const total = Number(b.total_price ?? 0);
    const paidOnline = Number(b.total_price ?? 0) - Number(b.total_outstanding ?? (cod ? total : 0));
    const grams = Number(b.total_weight ?? 0);
    const r = InboundOrderSchema.safeParse({
      orderNumber: typeof b.name === 'string' ? b.name : typeof b.order_number === 'number' ? String(b.order_number) : '',
      customerName: a.name ?? [b.customer?.first_name, b.customer?.last_name].filter(Boolean).join(' '),
      customerPhone: a.phone ?? b.phone ?? b.customer?.phone ?? '',
      customerEmail: (b.email as string | undefined) ?? b.customer?.email ?? undefined,
      addressLine: [a.address1, a.address2].filter(Boolean).join(', '),
      city: a.city ?? '',
      state: a.province ?? '',
      pincode: (a.zip ?? '').replace(/\s/g, ''),
      paymentMode: cod ? 'COD' : 'PREPAID',
      cancelled: b.cancelled_at ? true : undefined,
      orderValue: total,
      codAdvance: cod && paidOnline > 0 && paidOnline < total ? paidOnline : undefined,
      weightGrams: grams > 0 ? Math.min(50_000, Math.round(grams)) : undefined,
      items: (b.line_items ?? []).map((l) => ({
        name: l.title ?? 'Item',
        sku: l.sku ?? undefined,
        qty: l.quantity ?? 1,
        price: Number(l.price ?? 0),
      })),
    });
    if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    return r.data;
  }

  /**
   * One order from the store. The same order sent twice is never made twice.
   * With AUTO_BOOK=on it is booked at once with the recommended courier (a
   * prepaid order still waits for its money); otherwise it waits in New orders.
   * Missing details (no phone, bad pin code) open an issue at once, not after 24 hours.
   */
  async receive(o: InboundOrder, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const existing = await this.prisma.order.findUnique({
      where: { brandId_orderNumber: { brandId, orderNumber: o.orderNumber } },
    });
    if (existing) return this.storeUpdate(existing, o, now);
    const elsewhere = await this.prisma.bookedElsewhere.findFirst({ where: { brandId, orderNumber: { in: sameOrder(o.orderNumber) } } });
    if (elsewhere) return { orderId: null, orderNumber: o.orderNumber, result: `Already booked on ${elsewhere.platform}; not taken in again` };

    const warehouse = o.warehouseCode
      ? await this.prisma.warehouse.findUnique({
          where: { brandId_code: { brandId, code: o.warehouseCode } },
        })
      : process.env.DEFAULT_WAREHOUSE_CODE
        ? await this.prisma.warehouse.findUnique({
            where: {
              brandId_code: {
                brandId,
                code: process.env.DEFAULT_WAREHOUSE_CODE,
              },
            },
          })
        : await this.prisma.warehouse.findFirst({
            where: { brandId },
            orderBy: { createdAt: 'asc' },
          });
    if (!warehouse) throw new BadRequestException('No pickup warehouse set up: add one, or set DEFAULT_WAREHOUSE_CODE');

    const phone = digits10(o.customerPhone);
    const weight = o.weightGrams ?? Number(process.env.DEFAULT_WEIGHT_GRAMS ?? 500);
    const cod = o.paymentMode === 'COD';
    const advance = cod ? (o.codAdvance ?? 0) : 0;
    const order = await this.prisma.order.create({
      data: {
        brandId,
        orderNumber: o.orderNumber,
        source: 'API',
        status: 'NEW',
        pickupWarehouseId: warehouse.id,
        productBrand: o.productBrand ?? null,
        customerName: o.customerName || 'Customer',
        customerPhone: phone,
        customerEmail: o.customerEmail ?? null,
        addressLine: o.addressLine,
        city: o.city,
        state: o.state,
        pincode: o.pincode,
        paymentMode: o.paymentMode,
        orderValue: o.orderValue,
        codAdvance: advance,
        codAmount: cod ? Math.round((o.orderValue - advance) * 100) / 100 : 0,
        weightGrams: weight,
        lengthCm: 20,
        breadthCm: 15,
        heightCm: 8,
        items: o.items,
        ewayBill: o.ewayBill ?? null,
        createdAt: now,
      },
    });

    const problems = this.problems(order);
    if (problems.length) {
      const owner = await this.brands.ownerFor('OPS');
      await this.prisma.redFlag.create({
        data: {
          brandId,
          orderId: order.id,
          type: 'ORDER_INCOMPLETE',
          severity: 'WARNING',
          ownerId: owner?.id,
          waitingOn: 'OURS',
          waitingSince: now,
          createdAt: now,
          title: `Order #${o.orderNumber} cannot be booked yet`,
          message: `${problems.join('; ')}. Fix it on the order (or call the customer), then book.`,
          action: 'Fix the details and book',
          dueAt: new Date(now.getTime() + 4 * 3_600_000),
        },
      });
      return {
        orderId: order.id,
        orderNumber: o.orderNumber,
        result: `Received; needs details: ${problems.join('; ')}`,
      };
    }
    // Worth ₹50,000 or more with no e-way bill: held here, not detained on the highway.
    if (needsEway(o.orderValue, o.ewayBill)) {
      const owner = await this.brands.ownerFor('OPS');
      await this.prisma.redFlag.create({
        data: {
          brandId, orderId: order.id, type: 'EWAY_BILL_MISSING', severity: 'WARNING', ownerId: owner?.id, waitingOn: 'OURS', waitingSince: now, createdAt: now,
          title: `Order #${o.orderNumber}: e-way bill needed before it ships`,
          message: `${ewayMessage(o.orderValue)} Generate it on the GST e-way bill portal and add the number on the order; it books once added.`,
          action: 'Add the e-way bill number', dueAt: new Date(now.getTime() + 4 * 3_600_000),
        },
      });
      return { orderId: order.id, orderNumber: o.orderNumber, result: `Received; held: needs an e-way bill (₹${o.orderValue.toLocaleString('en-IN')})` };
    }
    // An address the delivery boy may not find: ask the customer before we ship, not after it comes back.
    const addr = checkAddress(order);
    // D6: the address score (0-100) and what is missing; a hard-to-find address is confirmed before we ship.
    const { risk: scored, address } = await this.risk.assess(order.brandId, { ...order, paymentMode: cod ? 'COD' : 'PREPAID' }, now);
    await this.prisma.order.update({ where: { id: order.id }, data: { addressScore: address.score, addressMissing: address.missing.filter((m) => !m.includes('optional')), rtoRisk: scored.score, rtoReasons: ruleCodes(scored.reasons) } });
    const weak = address.score < Number(process.env.ADDRESS_CONFIRM_SCORE ?? 50);
    if (!addr.ok || weak) {
      const why = addr.ok ? address.missing.filter((m) => !m.includes('optional')).map((m) => `missing ${m}`) : addr.warnings;
      await this.askToConfirmAddress(order, why, now);
      return { orderId: order.id, orderNumber: o.orderNumber, result: `Received; asked the customer to confirm the address (${why.join('; ')})` };
    }
    // A risky cash-on-delivery order: the customer confirms it (or pays online) before we pack, not after it comes back.
    // D5: any COD above ₹2,000 is confirmed too; the refusal rate jumps above that value.
    const risk = cod ? scored : null;
    const highValue = cod && Number(order.codAmount) > Number(process.env.COD_CONFIRM_VALUE ?? 2000);
    if (risk && process.env.COD_CONFIRM !== 'off' && (highValue || (riskLevel(risk.score) === 'HIGH' && risk.score >= Number(process.env.COD_CONFIRM_SCORE ?? 70)))) {
      await this.askToConfirmCod(order, highValue && !risk.reasons.some((r) => r.startsWith('High-value')) ? { ...risk, reasons: [...risk.reasons, 'COD above ₹2,000'] } : risk, now);
      return { orderId: order.id, orderNumber: o.orderNumber, result: `Received; risky COD (${risk.reasons.join('; ')}), customer asked to confirm or pay online` };
    }
    if (process.env.AUTO_BOOK === 'on') {
      const r = await this.book(order.id, now).catch((e: Error) => ({
        error: e.message,
      }));
      return {
        orderId: order.id,
        orderNumber: o.orderNumber,
        result: 'error' in r ? `Received; not booked yet: ${r.error}` : `Booked with ${r.courierName}, AWB ${r.awb}`,
      };
    }
    return {
      orderId: order.id,
      orderNumber: o.orderNumber,
      result: 'Received; waiting in New orders',
    };
  }

  /** Our own history decides the risk: refusals on this number, returns to this area, a first order, value and address. */
  private async askToConfirmCod(order: { id: string; brandId: string; orderNumber: string; customerPhone: string; codAmount: unknown }, risk: { score: number; reasons: string[] }, now: Date) {
    await this.prisma.order.update({ where: { id: order.id }, data: { rtoRisk: risk.score } });
    const f = await this.prisma.redFlag.create({
      data: {
        brandId: order.brandId, orderId: order.id, type: 'COD_CONFIRM', severity: 'WARNING',
        ownerId: (await this.brands.ownerFor('SUPPORT'))?.id,
        waitingOn: 'CUSTOMER', waitingSince: now, createdAt: now,
        title: `Order #${order.orderNumber}: risky cash on delivery, customer asked to confirm`,
        message: `Risk ${risk.score}/100: ${risk.reasons.join('; ')}. The customer has an SMS to confirm the order or pay online; it books as soon as they confirm. No answer in 24 hours: call them.`,
        action: 'Call the customer if there is no answer, then book or cancel',
        dueAt: new Date(now.getTime() + 24 * 3_600_000),
      },
    });
    await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: f.message, createdAt: now } });
    const amount = `₹${Number(order.codAmount).toLocaleString('en-IN')}`;
    const off = await this.prepaidDiscount(order, now);
    await this.alerts.send({
      brandId: order.brandId,
      channel: 'SMS',
      to: `+91 ${order.customerPhone}`,
      kind: 'CUSTOMER_COD_CHECK',
      title: 'Please confirm your cash-on-delivery order',
      body: `D2C: Please confirm your order ${order.orderNumber} (${amount} cash on delivery) so we can ship it, or pay online${off ? ` and get ₹${off} off` : ''} and skip cash: ${fullLink(`/track?o=${encodeURIComponent(order.orderNumber)}`)}`,
      dedupeKey: `cod-check:${order.id}`,
      now,
    });
  }

  /**
   * D5: in an area where many parcels come back, offer a small discount to pay online (₹20-30, never
   * forced). Stopped by itself where 10 or more offers in 4 weeks turned none into prepaid.
   */
  private async prepaidDiscount(order: { id: string; brandId: string; pincode?: string; customerPhone: string }, now: Date): Promise<number | null> {
    const pin = order.pincode ?? (await this.prisma.order.findUnique({ where: { id: order.id }, select: { pincode: true } }))?.pincode;
    if (!pin || process.env.PREPAID_DISCOUNT === 'off') return null;
    const area = pin.slice(0, 3);
    const since = new Date(now.getTime() - 180 * 86_400_000);
    const ended = await this.prisma.shipment.groupBy({ by: ['status'], where: { brandId: order.brandId, createdAt: { gte: since }, status: { in: ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'] }, order: { pincode: { startsWith: area } } }, _count: true });
    const all = ended.reduce((n, r) => n + r._count, 0);
    const back = ended.filter((r) => r.status !== 'DELIVERED').reduce((n, r) => n + r._count, 0);
    if (all < 10 || back / all < 0.25) return null;
    const recent = (await this.prisma.auditLog.findMany({ where: { brandId: order.brandId, action: 'PREPAID_OFFER', createdAt: { gte: new Date(now.getTime() - 28 * 86_400_000) }, after: { path: ['area'], equals: area } }, select: { entityId: true, after: true } })).filter((r) => !(r.after as { holdout?: boolean } | null)?.holdout);
    if (recent.length >= 10) {
      const took = await this.prisma.order.count({ where: { id: { in: recent.map((r) => r.entityId) }, paymentMode: 'PREPAID' } });
      if (took === 0) return null;
    }
    const discount = back / all >= 0.35 ? 30 : 20;
    // Evidence audit: a random share of eligible orders (10% by default) is held back and offered nothing,
    // so the report can show whether the discount really turns COD into prepaid, or would have anyway.
    const holdout = inHoldout(order.id, Number(process.env.PREPAID_HOLDOUT_SHARE ?? 0.1));
    await this.prisma.auditLog.create({ data: { brandId: order.brandId, action: 'PREPAID_OFFER', entityType: 'Order', entityId: order.id, after: { area, discount: holdout ? 0 : discount, holdout, returnShare: Math.round((back / all) * 100) }, createdAt: now } });
    return holdout ? null : discount;
  }

  private async askToConfirmAddress(order: { id: string; brandId: string; orderNumber: string; customerPhone: string }, warnings: string[], now: Date) {
    const owner = await this.brands.ownerFor('SUPPORT');
    await this.prisma.redFlag.create({
      data: {
        brandId: order.brandId,
        orderId: order.id,
        type: 'ADDRESS_UNCLEAR',
        severity: 'WARNING',
        ownerId: owner?.id,
        waitingOn: 'CUSTOMER',
        waitingSince: now,
        createdAt: now,
        title: `Order #${order.orderNumber}: address may not be found`,
        message: `${warnings.join('; ')}. The customer has an SMS to confirm or fix it; it books as soon as they do. Or call them and book.`,
        action: 'Call the customer, then book',
        dueAt: new Date(now.getTime() + 24 * 3_600_000),
      },
    });
    await this.alerts.send({
      brandId: order.brandId,
      channel: 'SMS',
      to: `+91 ${order.customerPhone}`,
      kind: 'CUSTOMER_ADDRESS_CHECK',
      title: 'Please confirm your address',
      body: `D2C: Please confirm your delivery address for order ${order.orderNumber} so it reaches you first time: ${fullLink(`/track?o=${encodeURIComponent(order.orderNumber)}`)}`,
      dedupeKey: `address-check:${order.id}`,
      now,
    });
  }

  /**
   * Orders held for an address check that the customer has now confirmed or
   * fixed: booked by the job loop when AUTO_BOOK=on, else they wait in New orders.
   */
  async bookConfirmed(now = new Date()) {
    if (process.env.AUTO_BOOK !== 'on') return 0;
    const brandId = await this.brands.currentBrandId();
    const ready = await this.prisma.order.findMany({
      where: {
        brandId,
        status: 'NEW',
        shipments: { none: {} },
        // Held for an address check or a COD confirmation that the customer has now answered (or paid online).
        redFlags: {
          some: { type: { in: ['ADDRESS_UNCLEAR', 'COD_CONFIRM', 'EWAY_BILL_MISSING'] }, outcome: { in: ['Customer confirmed the address', 'Customer confirmed cash on delivery', 'Paid online: no cash to pay on delivery', 'E-way bill added'] } },
          none: { resolvedAt: null, type: { in: ['ADDRESS_UNCLEAR', 'ORDER_INCOMPLETE', 'COD_CONFIRM', 'EWAY_BILL_MISSING'] } },
        },
      },
      take: 50,
    });
    let booked = 0;
    for (const o of ready) {
      const r = await this.book(o.id, now).catch(() => null);
      if (r) booked++;
    }
    return booked;
  }

  private problems(o: { customerPhone: string; pincode: string; addressLine: string; customerName: string }) {
    const p: string[] = [];
    if (!/^[6-9]\d{9}$/.test(o.customerPhone)) p.push('no valid 10-digit mobile number');
    if (!/^[1-9]\d{5}$/.test(o.pincode)) p.push('pin code missing or wrong');
    if (o.addressLine.trim().length < 8) p.push('address too short to deliver');
    return p;
  }

  /**
   * Switch-over for a brand moving from another platform: paste their export (order number,
   * AWB, one per line). Those orders are never booked again here. An order we
   * already booked ourselves is listed back as a double booking to cancel on
   * one side.
   */
  async importBookedElsewhere(csv: string, platform: string) {
    const brandId = await this.brands.currentBrandId();
    const name = platform.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 30) || 'PREVIOUS_PLATFORM';
    let added = 0;
    const doubles: string[] = [];
    const skipped: string[] = [];
    for (const line of csv.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const [num, awb] = line.split(/[,\t;]/).map((c) => c.trim().replace(/^"|"$/g, '').replace(/^#/, ''));
      if (!num || /order/i.test(num)) continue; // blank line or header
      if (!/^[\w\-/]{1,40}$/.test(num)) { skipped.push(num.slice(0, 40)); continue; }
      const had = await this.prisma.bookedElsewhere.findUnique({ where: { brandId_orderNumber: { brandId, orderNumber: num } } });
      await this.prisma.bookedElsewhere.upsert({
        where: { brandId_orderNumber: { brandId, orderNumber: num } },
        create: { brandId, orderNumber: num, platform: name, awb: awb || null },
        update: { platform: name, awb: awb || null },
      });
      if (!had) added++;
      const ours = await this.prisma.shipment.findFirst({ where: { brandId, status: { not: 'CANCELLED' }, order: { orderNumber: { in: sameOrder(num) } } } });
      if (ours) doubles.push(`#${num}: ours ${ours.awb}, ${name} ${awb || '(no AWB)'}`);
    }
    return { platform: name, added, doubleBooked: doubles, skipped };
  }

  async bookedElsewhere() {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.bookedElsewhere.groupBy({ by: ['platform'], where: { brandId }, _count: true });
    return rows.map((r) => ({ platform: r.platform, orders: r._count }));
  }

  /** Books an order already in the system with its saved details and the recommended courier. */
  async book(orderId: string, now = new Date(), courierCode?: string) {
    const brandId = await this.brands.currentBrandId();
    const o = await this.prisma.order.findFirst({
      where: { id: orderId, brandId },
      include: { pickupWarehouse: true, rtoWarehouse: true },
    });
    if (!o) throw new NotFoundException('Order not found');
    if (o.status === 'CANCELLED') throw new BadRequestException('This order is cancelled');
    const problems = this.problems(o);
    if (problems.length) throw new BadRequestException(`Fix the order first: ${problems.join('; ')}`);
    const input: BookOrder = BookOrderSchema.parse({
      orderNumber: o.orderNumber,
      productBrand: o.productBrand ?? undefined,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      addressLine: o.addressLine,
      city: o.city || undefined,
      state: o.state || undefined,
      pincode: o.pincode,
      warehouseCode: o.pickupWarehouse.code,
      rtoWarehouseCode: o.rtoWarehouse?.code,
      paymentMode: o.paymentMode,
      orderValue: Number(o.orderValue),
      codAdvance: Number(o.codAdvance) || undefined,
      weightGrams: o.weightGrams,
      lengthCm: o.lengthCm,
      breadthCm: o.breadthCm,
      heightCm: o.heightCm,
      idempotencyKey: `order:${o.id}`,
      courierCode,
      ewayBill: o.ewayBill ?? undefined,
    });
    return this.shipments.book(input, now);
  }

  /** Scans pushed by a courier. Unknown status words are reported back, never guessed. */
  /**
   * A courier pushes scans for every brand's parcels at once: each scan goes to
   * the brand whose parcel (or return pickup) it is; unknown AWBs are reported
   * under our own brand.
   */
  async scans(courierCode: string, body: z.infer<typeof PushScanSchema>, now = new Date(), signed = false) {
    if (brandContext.getStore()) return this.scansForBrand(courierCode, body, now, null);
    const awbs = [...new Set(body.scans.map((s) => s.awb))];
    const [parcels, returns, boxes] = await Promise.all([
      this.prisma.shipment.findMany({ where: { courierCode, awb: { in: awbs } }, select: { awb: true, brandId: true } }),
      this.prisma.returnRequest.findMany({ where: { courierCode, reverseAwb: { in: awbs } }, select: { reverseAwb: true, brandId: true } }),
      // Audit M5: the other boxes of a multi-box order have their own AWBs; they belong to that order's brand.
      this.prisma.shipment.findMany({ where: { courierCode, childAwbs: { hasSome: awbs } }, select: { childAwbs: true, brandId: true } }),
    ]);
    const owner = new Map<string, string>([
      ...parcels.map((p) => [p.awb, p.brandId] as const),
      ...returns.map((r) => [r.reverseAwb!, r.brandId] as const),
      ...boxes.flatMap((b) => b.childAwbs.filter((a) => awbs.includes(a)).map((a) => [a, b.brandId] as const)),
    ]);
    // Each scan goes to the brand that owns the AWB. An AWB no brand has is kept as received
    // and reported, never filed under our own brand.
    const groups = new Map<string, typeof body.scans>();
    const stray: string[] = [];
    for (const s of body.scans) {
      const b = owner.get(s.awb);
      if (!b) stray.push(s.awb);
      else groups.set(b, [...(groups.get(b) ?? []), s]);
    }
    const total = { received: 0, outcomes: [] as unknown[], returnPickups: 0, unknown: [] as string[] };
    if (stray.length) {
      await this.tracking.keepRaw(null, courierCode, 'WEBHOOK', { scans: body.scans.filter((s) => stray.includes(s.awb)) }, signed);
      total.received += stray.length;
      total.outcomes.push(...[...new Set(stray)].map((awb) => ({ awb, result: 'Not one of our AWBs with this courier' })));
    }
    for (const [brandId, scans] of groups) {
      const rawId = await this.tracking.keepRaw(brandId, courierCode, 'WEBHOOK', { scans }, signed);
      const r = await brandContext.run({ brandId }, () => this.scansForBrand(courierCode, { scans }, now, rawId));
      total.received += r.received;
      total.outcomes.push(...r.outcomes);
      total.returnPickups += r.returnPickups;
      total.unknown.push(...r.unknown);
    }
    return total;
  }

  private async scansForBrand(courierCode: string, body: z.infer<typeof PushScanSchema>, now: Date, rawId: string | null) {
    const ok: Array<TrackingScan & { awb: string }> = [];
    const unknown: string[] = [];
    for (const s of body.scans) {
      const status = scanStatus(s.status);
      if (!status) unknown.push(`${s.awb}: "${s.status}"`);
      else
        ok.push({
          awb: s.awb,
          status,
          location: s.location,
          remark: s.remark,
          occurredAt: s.at,
          ...(s.code ? { statusCode: s.code } : {}),
          ...(s.edd ? { expectedDelivery: s.edd } : {}),
        });
    }
    if (unknown.length) {
      this.log.warn({ courierCode, unknown });
      await this.unreadScans(courierCode, unknown, now);
    }
    const boxes = await this.childBoxes(courierCode, ok, now);
    const reverse = await this.returns.pushed(courierCode, ok.filter((s) => !boxes.has(s.awb)), now);
    const forward = ok.filter((s) => !reverse.has(s.awb) && !boxes.has(s.awb));
    const r = forward.length ? await this.tracking.push(courierCode, forward, now, rawId) : { received: 0, outcomes: [] };
    return { ...r, returnPickups: ok.length - forward.length, unknown };
  }

  /**
   * Audit M5: a scan for box 2 or 3 of an order goes on that order's history, and a delivered box is
   * ticked off. The order's own status follows its first box; the team sees which boxes are still out.
   */
  private async childBoxes(courierCode: string, scans: Array<TrackingScan & { awb: string }>, now: Date) {
    const done = new Set<string>();
    if (!scans.length) return done;
    const awbs = [...new Set(scans.map((s) => s.awb))];
    const parents = await this.prisma.shipment.findMany({ where: { courierCode, childAwbs: { hasSome: awbs } }, select: { id: true, awb: true, childAwbs: true, childDelivered: true } });
    for (const p of parents) {
      const mine = scans.filter((s) => p.childAwbs.includes(s.awb));
      const delivered = new Set(p.childDelivered);
      for (const s of mine) {
        done.add(s.awb);
        const box = p.childAwbs.indexOf(s.awb) + 2;
        await this.prisma.trackingEvent.create({
          data: { shipmentId: p.id, status: s.status, location: s.location ?? null, remark: `Box ${box} of ${p.childAwbs.length + 1} (AWB ${s.awb}): ${s.remark ?? s.status}`, occurredAt: s.occurredAt ?? now, receivedAt: now },
        });
        if (s.status === 'DELIVERED') delivered.add(s.awb);
      }
      if (delivered.size !== p.childDelivered.length) await this.prisma.shipment.update({ where: { id: p.id }, data: { childDelivered: [...delivered] } });
    }
    return done;
  }

  /**
   * A scan we cannot read must not vanish into a log: at a hundred orders a
   * day a parcel would sit on its old status unseen. One open case per
   * courier gathers them, for ops to read and to teach the wording.
   */
  private async unreadScans(courierCode: string, unknown: string[], now: Date) {
    const brandId = await this.brands.currentBrandId();
    const body = `Scans we could not read: ${unknown.slice(0, 20).join('; ')}${unknown.length > 20 ? ` and ${unknown.length - 20} more` : ''}`;
    const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'SCAN_UNREAD', courierCode, resolvedAt: null } });
    if (open) {
      await this.prisma.issueEvent.create({ data: { flagId: open.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body, createdAt: now } });
      return;
    }
    const courier = await this.prisma.courier.findUnique({ where: { code: courierCode } });
    const owner = await this.brands.ownerFor('OPS');
    await this.prisma.redFlag.create({
      data: {
        brandId,
        courierCode,
        type: 'SCAN_UNREAD',
        severity: 'WARNING',
        title: `${courier?.name ?? courierCode} sent tracking updates we could not read`,
        message: `${body}. These parcels keep their last status until the courier sends a clear one; check them on the courier's site.`,
        action: 'Check these parcels with the courier',
        dueAt: new Date(now.getTime() + 24 * 3600_000),
        ownerId: owner?.id,
        createdAt: now,
      },
    });
  }
}

