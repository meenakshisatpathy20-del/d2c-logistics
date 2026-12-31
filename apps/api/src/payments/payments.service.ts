import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { BrandService } from '../common/brand.service.js';
import { CouriersService } from '../couriers/couriers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OrdersService } from '../shipments/orders.service.js';
import { ShipmentsService } from '../shipments/shipments.service.js';
import { guardOn, type GuardResult, inr, verdict, isOurs, normalisePayee, parseStatement, type StatementRow } from './payment-guard.js';
import { PaymentLedgerService } from './payment-ledger.service.js';
import { lookUpPayment, gatewayKeys, type GatewayState } from './gateway-lookup.js';
import { readProof } from './proof-reader.js';

const PRE_PICKUP = ['BOOKED', 'PICKUP_SCHEDULED'];

/** One payment event in our own shape; a gateway's webhook is mapped to this. */
export const PaymentEventSchema = z.object({
  event: z.enum(['payment.authorized', 'payment.captured', 'payment.failed', 'refund.processed', 'payment.reversed']),
  orderNumber: z.string().trim().min(1).max(40).transform((v) => v.replace(/^#/, '')),
  reference: z.string().trim().min(4).max(80),
  amount: z.number().positive(),
  payee: z.string().trim().max(120).optional(),
  method: z.string().trim().max(30).optional(),
  gateway: z.string().trim().max(30).optional(),
  errorCode: z.string().trim().max(60).optional(),
  at: z.coerce.date().optional(),
  /** The gateway's own id for a refund, so a refund delivered twice is counted once. */
  refundId: z.string().trim().max(80).optional(),
});
export type PaymentEvent = z.infer<typeof PaymentEventSchema>;

export const ImportSchema = z.object({ csv: z.string().min(10).max(2_000_000) });
export const PayeesSchema = z.object({ payees: z.array(z.string().trim().min(3).max(120)).max(20) });
export const ProofSchema = z.object({
  orderNumber: z.string().trim().min(1).max(40).transform((v) => v.replace(/^#/, '')),
  dataUrl: z.string().max(8_000_000).optional(),
  utr: z.string().trim().max(80).optional(),
  payee: z.string().trim().max(120).optional(),
});

type Actor = { id: string; name: string };
type Outcome = { orderNumber: string; status: GuardResult['status'] | 'NO_ORDER'; did: string; reason: string };

/**
 * The payment guard at work: every payment, failure and refund from the gateway
 * or the bank statement lands in one ledger, and each order is re-checked the
 * moment its money changes. Paid in our account: it books by itself. Refunded
 * before pickup: the booking is cancelled. Refunded after pickup: an urgent
 * issue to get the parcel back or the money in. Nobody has to notice it.
 */
@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);
  /** When the gateway was last asked about each order (the job asks at most every 30 minutes; handover always asks). */
  private readonly gatewayAskedAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly ledger: PaymentLedgerService,
    private readonly shipments: ShipmentsService,
    private readonly orders: OrdersService,
    private readonly couriers: CouriersService,
  ) {}

  // ---------- Money in and out ----------

  /** A webhook event from the gateway (or a bank/UPI feed). */
  async event(e: PaymentEvent, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const at = e.at ?? now;
    // Audit H3: one transaction with the payment's row locked, so a refund and a late "captured" never
    // overwrite each other, and a refund delivered twice is applied once.
    const existing = await this.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO "PaymentEventSeen" ("id", "brandId") VALUES (${`lock:${brandId}:${e.reference}`}, ${brandId}) ON CONFLICT ("id") DO NOTHING`;
    await tx.$queryRaw`SELECT 1 FROM "PaymentEventSeen" WHERE "id" = ${`lock:${brandId}:${e.reference}`} FOR UPDATE`;
    const existing = await tx.payment.findUnique({ where: { brandId_reference: { brandId, reference: e.reference } } });
    if (e.event === 'refund.processed' && e.refundId) {
      const fresh = await tx.paymentEventSeen.createMany({ data: [{ id: `refund:${brandId}:${e.reference}:${e.refundId}`, brandId }], skipDuplicates: true });
      if (!fresh.count) return existing;
    }
    if (e.event === 'payment.reversed') {
      // A chargeback or reversal: the money left us, the same as a full refund.
      if (!existing) throw new BadRequestException(`No payment ${e.reference} to reverse`);
      await tx.payment.update({ where: { id: existing.id }, data: { refundedAmount: existing.amount, status: 'REFUNDED', refundedAt: at } });
    } else if (e.event === 'refund.processed') {
      if (!existing) throw new BadRequestException(`No payment ${e.reference} to refund`);
      const refunded = Math.min(Number(existing.amount), Number(existing.refundedAmount) + e.amount);
      await tx.payment.update({
        where: { id: existing.id },
        data: { refundedAmount: refunded, status: refunded + 1 >= Number(existing.amount) ? 'REFUNDED' : 'PARTIALLY_REFUNDED', refundedAt: at },
      });
    } else {
      const data = {
        orderNumber: e.orderNumber,
        source: 'WEBHOOK',
        method: e.method?.toUpperCase() ?? null,
        payee: e.payee || null,
        amount: e.amount,
        status: e.event === 'payment.failed' ? 'FAILED' : e.event === 'payment.authorized' ? 'AUTHORIZED' : 'CAPTURED',
        paidAt: at,
        gateway: e.gateway?.toUpperCase() ?? null,
        errorCode: e.errorCode?.toUpperCase() ?? null,
      };
      // A refund already recorded is never undone by a late "captured" retry.
      // Nor does a late "authorized" downgrade money that was already captured.
      const keep = existing && (existing.status.includes('REFUNDED') || (existing.status === 'CAPTURED' && data.status === 'AUTHORIZED'));
      if (existing) await tx.payment.update({ where: { id: existing.id }, data: keep ? { orderNumber: e.orderNumber } : data });
      else await tx.payment.create({ data: { ...data, brandId, reference: e.reference, createdAt: now } });
    }
    return existing;
    });
    return this.recheck(brandId, existing?.orderNumber ?? e.orderNumber, now, `${e.event} ${e.reference}`);
  }

  /**
   * Razorpay's own webhook, mapped to our event. The order number comes from
   * the order's notes (order_id / order_number) or its receipt.
   */
  fromRazorpay(body: unknown): PaymentEvent | null {
    const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
    const b = body as { event?: string; created_at?: number; payload?: Record<string, { entity?: Record<string, unknown> }> };
    const pay = b.payload?.payment?.entity ?? {};
    const refund = b.payload?.refund?.entity;
    const notes = (pay.notes ?? {}) as Record<string, unknown>;
    const map: Record<string, PaymentEvent['event']> = {
      'payment.authorized': 'payment.authorized',
      'payment.captured': 'payment.captured',
      'payment.failed': 'payment.failed',
      'refund.processed': 'refund.processed',
      'payment.dispute.lost': 'payment.reversed',
    };
    const event = map[b.event ?? ''];
    if (!event) return null;
    const orderNumber = str(notes.order_number ?? notes.order_id ?? notes.orderNumber ?? pay.receipt ?? pay.order_id ?? '').trim();
    const paise = Number(refund && event === 'refund.processed' ? refund.amount : pay.amount);
    const parsed = PaymentEventSchema.safeParse({
      event,
      orderNumber: orderNumber || 'UNKNOWN',
      reference: str(pay.id ?? ''),
      refundId: refund && event === 'refund.processed' && refund.id ? str(refund.id) : undefined,
      amount: paise / 100,
      method: pay.method ? str(pay.method) : undefined,
      payee: pay.vpa ? str(pay.vpa) : undefined,
      gateway: 'RAZORPAY',
      errorCode: pay.error_code ? str(pay.error_code) : undefined,
      at: b.created_at ? new Date(b.created_at * 1000) : undefined,
    });
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    return parsed.data;
  }

  /**
   * Money in our account with no order behind it (the customer paid, the store
   * never made the order). After 30 minutes it becomes one issue for finance:
   * a person decides to create the order or refund. Nothing is refunded by itself.
   */
  async orphans(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - 7 * 86_400_000);
    const before = new Date(now.getTime() - Number(process.env.ORPHAN_PAYMENT_MIN ?? 30) * 60_000);
    const paid = await this.prisma.payment.findMany({ where: { brandId, status: 'CAPTURED', paidAt: { gte: since, lte: before } }, take: 500 });
    if (!paid.length) return 0;
    const known = await this.prisma.order.findMany({ where: { brandId, orderNumber: { in: paid.map((p) => p.orderNumber) } }, select: { orderNumber: true } });
    const have = new Set(known.map((o) => o.orderNumber));
    const owner = await this.prisma.user.findFirst({ where: { brandId, role: { in: ['FINANCE', 'ADMIN'] }, active: true }, orderBy: [{ role: 'desc' }, { createdAt: 'asc' }] });
    let n = 0;
    for (const p of paid.filter((x) => !have.has(x.orderNumber))) {
      const title = `${inr(Number(p.amount))} received with no order (${p.reference})`;
      const exists = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'MONEY_WITHOUT_ORDER', title } });
      if (exists) continue;
      await this.prisma.redFlag.create({
        data: {
          brandId, type: 'MONEY_WITHOUT_ORDER', severity: 'CRITICAL', title, ownerId: owner?.id, waitingOn: 'OURS', waitingSince: now, createdAt: now,
          message: `${p.gateway ?? p.source} payment ${p.reference}${p.orderNumber && p.orderNumber !== 'UNKNOWN' ? ` for "${p.orderNumber}"` : ''} on ${p.paidAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}, but no such order exists. The customer has paid and will be waiting.`,
          action: 'Create the order, or refund the customer from the gateway',
          dueAt: new Date(now.getTime() + 4 * 3_600_000),
        },
      });
      n++;
    }
    return n;
  }

  /** The day's gateway export or bank/UPI statement, as CSV. Re-importing the same file changes nothing. */
  async importStatement(csv: string, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const { rows, errors } = parseStatement(csv);
    if (!rows.length) throw new BadRequestException(errors[0] ?? 'Nothing to import');
    let added = 0;
    let updated = 0;
    const touched = new Set<string>();
    for (const r of rows) {
      const before = await this.prisma.payment.findUnique({ where: { brandId_reference: { brandId, reference: r.reference } } });
      const data = this.rowData(r, now);
      if (!before) {
        await this.prisma.payment.create({ data: { ...data, brandId, reference: r.reference, createdAt: now } });
        added++;
        touched.add(r.orderNumber);
      } else if (Number(before.amount) !== r.amount || Number(before.refundedAmount) !== r.refundedAmount || before.status !== r.status || before.orderNumber !== r.orderNumber) {
        await this.prisma.payment.update({ where: { id: before.id }, data });
        updated++;
        touched.add(r.orderNumber);
        touched.add(before.orderNumber);
      }
    }
    const outcomes: Outcome[] = [];
    for (const n of touched) outcomes.push(await this.recheck(brandId, n, now, 'statement'));
    return { rows: rows.length, added, updated, unchanged: rows.length - added - updated, errors, outcomes };
  }

  private rowData(r: StatementRow, now: Date) {
    return {
      orderNumber: r.orderNumber,
      source: 'CSV',
      method: r.method,
      payee: r.payee,
      amount: r.amount,
      refundedAmount: r.refundedAmount,
      status: r.status,
      paidAt: r.paidAt ?? now,
      refundedAt: r.refundedAmount > 0 ? now : null,
      gateway: r.gateway,
      errorCode: r.errorCode,
    };
  }

  // ---------- The check ----------

  /**
   * Re-reads one order's money and acts on it. Safe to run any number of times:
   * each step only happens if the order is not already in that state.
   */
  async recheck(brandId: string, orderNumber: string, now: Date, why: string): Promise<Outcome> {
    this.log.debug(`Payment check #${orderNumber} (${why})`);
    const o = await this.prisma.order.findUnique({
      where: { brandId_orderNumber: { brandId, orderNumber } },
      include: { pickupWarehouse: true, shipments: { where: { status: { not: 'CANCELLED' } }, include: { courier: true } } },
    });
    if (!o) return { orderNumber, status: 'NO_ORDER', did: 'Kept in the ledger; it is checked when the order arrives', reason: '' };
    if (o.status === 'CANCELLED') return { orderNumber, status: 'NO_ORDER', did: 'Order is cancelled; nothing to do', reason: '' };
    if (o.paymentMode === 'COD') {
      const switched = await this.paidOnlineInstead(brandId, o, now);
      if (switched) return switched;
    }
    const r = await this.ledger.check(brandId, orderNumber, { paymentMode: o.paymentMode, orderValue: Number(o.orderValue), codAdvance: Number(o.codAdvance) });
    const was = o.paymentStatus;
    await this.ledger.stamp(o.id, r, now);
    const s = o.shipments[0];
    const href = `/orders/${o.id}`;

    if (r.status === 'VERIFIED' || r.status === 'NOT_NEEDED') {
      const closed = await this.ledger.settle(brandId, o.id, r, now);
      if (!s && o.status === 'NEW' && guardOn() && (was === 'PENDING' || was === 'MISMATCH' || was === 'REFUNDED')) {
        // Still waiting for the customer to confirm the address: the money alone does not ship it.
        const waiting = await this.prisma.redFlag.findFirst({ where: { brandId, orderId: o.id, type: { in: ['ADDRESS_UNCLEAR', 'ORDER_INCOMPLETE', 'COD_CONFIRM'] }, resolvedAt: null } });
        if (waiting) return { orderNumber, status: r.status, did: 'Paid; books once the customer confirms the address', reason: r.reason };
        // It was held only for the money: book it now, nobody has to remember.
        try {
          const b = await this.shipments.book(this.bookingFor(o), now);
          await this.ledger.tellTeam(brandId, `Payment for #${o.orderNumber} arrived (${r.reference}). I booked it with ${b.courierName}.`, [{ label: `#${o.orderNumber} · ${b.courierName}`, sub: b.awb, tone: 'green', href }], now);
          return { orderNumber, status: r.status, did: `Booked with ${b.courierName} (${b.awb})`, reason: r.reason };
        } catch (e) {
          await this.ledger.tellTeam(brandId, `Payment for #${o.orderNumber} arrived, but booking failed: ${(e as Error).message}`, [{ label: `#${o.orderNumber}`, tone: 'red', href }], now);
          return { orderNumber, status: r.status, did: `Paid; booking failed: ${(e as Error).message}`, reason: r.reason };
        }
      }
      return { orderNumber, status: r.status, did: closed ? 'Payment issue closed' : 'Verified', reason: r.reason };
    }

    // Not paid (any more). Before booking: hold it. Booked but not picked up: stop it.
    // With the courier already: an urgent issue, the parcel must come back or the money in.
    if (!s) {
      const id = await this.ledger.hold(brandId, o, r, now);
      return { orderNumber, status: r.status, did: `On hold, issue ${id}`, reason: r.reason };
    }
    if (PRE_PICKUP.includes(s.status)) {
      // A person cancels, never the code: a gateway message can be wrong (a partial refund, a test event,
      // a mismatch of a rupee). The case is urgent and says exactly what to do before the courier comes.
      const id = await this.ledger.hold(brandId, o, r, now, { stop: true });
      await this.ledger.tellTeam(brandId, `Urgent: #${o.orderNumber} is booked with ${s.courier.name} (${s.awb}) but ${r.reason} Cancel the booking before pickup, or confirm the money is in.`, [{ label: `#${o.orderNumber}`, sub: 'Cancel before pickup?', tone: 'red', href: `/issues/${id}` }], now);
      return { orderNumber, status: r.status, did: `Booking ${s.awb} held for a person to cancel before pickup`, reason: r.reason };
    }
    // A refund for a return we approved and received is expected, not a loss: noted on the return, no alarm.
    if (r.status === 'REFUNDED' && s.status === 'DELIVERED') {
      const ret = await this.prisma.returnRequest.findFirst({ where: { shipmentId: s.id, kind: 'RETURN', status: { in: ['RECEIVED', 'REFUNDED', 'PICKED_UP', 'PICKUP_BOOKED'] } } });
      if (ret) {
        await this.prisma.auditLog.create({ data: { brandId, action: 'RETURN_REFUND_SEEN_AT_GATEWAY', entityType: 'ReturnRequest', entityId: ret.id, after: { reason: r.reason, reference: r.reference }, createdAt: now } });
        // Finance refunded it on the gateway (a person's decision): the gateway's record is the proof, and closes the return.
        if (ret.status === 'RECEIVED' && Number(ret.refundAmount ?? 0) > 0 && r.refunded + 1 >= Number(ret.refundAmount)) {
          const proof = `${r.reference ?? 'gateway'} (refunded on the gateway)`;
          await this.prisma.returnRequest.update({ where: { id: ret.id }, data: { status: 'REFUNDED', refundRef: proof, refundedAt: now } });
          await this.prisma.redFlag.updateMany({ where: { shipmentId: s.id, type: 'REFUND_DUE', resolvedAt: null }, data: { resolvedAt: now, outcome: `Refunded on the gateway (${r.reference})`, waitingOn: null } });
        }
        return { orderNumber, status: r.status, did: 'Refund for an approved return: no alarm', reason: r.reason };
      }
    }
    if (['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'].includes(s.status) && r.status !== 'REFUNDED') {
      return { orderNumber, status: r.status, did: 'Already delivered or returning; flagged for finance', reason: r.reason };
    }
    const id = await this.ledger.hold(brandId, o, r, now, { shipped: true });
    await this.ledger.tellTeam(brandId, `Urgent: #${o.orderNumber} is with ${s.courier.name} (${s.awb}) but ${r.reason} Ask for a return or collect the money.`, [{ label: `#${o.orderNumber} · ${s.courier.name}`, sub: s.awb, tone: 'red', href: `/issues/${id}` }], now);
    return { orderNumber, status: r.status, did: 'Shipped already: urgent issue raised', reason: r.reason };
  }

  // ---------- Last check before the parcel leaves ----------

  /**
   * Right before parcels leave the warehouse (the vendor's handover, and a job for
   * every parcel due for pickup): ask the gateway itself about each payment, update
   * the ledger if it says refunded or failed, and check the order again. A refund
   * made on the gateway's dashboard whose webhook never reached us is caught here.
   * Returns the parcels that must NOT be handed over, with the reason.
   */
  async dispatchCheck(shipmentIds: string[], now = new Date(), opts: { minGapMs?: number } = {}) {
    const blocked: { shipmentId: string; awb: string; orderNumber: string; reason: string }[] = [];
    let asked = 0;
    let couldNotAsk = 0;
    if (!guardOn() || !shipmentIds.length) return { blocked, asked, couldNotAsk };
    const ships = await this.prisma.shipment.findMany({
      where: { id: { in: shipmentIds }, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } },
      include: { order: true },
    });
    const slugs = new Map((await this.prisma.brand.findMany({ where: { id: { in: [...new Set(ships.map((x) => x.brandId))] } }, select: { id: true, slug: true } })).map((b) => [b.id, b.slug]));
    for (const s of ships) {
      const o = s.order;
      const need = o.paymentMode === 'PREPAID' ? Number(o.orderValue) : Number(o.codAdvance);
      if (need <= 0) continue; // COD with no advance: nothing online to prove
      // The job runs often: one order is asked about at most every 30 minutes, unless forced (handover).
      const last = this.gatewayAskedAt.get(o.id);
      if (opts.minGapMs && last && now.getTime() - last < opts.minGapMs) {
        if (!['VERIFIED'].includes(o.paymentStatus ?? '')) blocked.push({ shipmentId: s.id, awb: s.awb, orderNumber: o.orderNumber, reason: o.paymentNote ?? 'Payment not confirmed' });
        continue;
      }
      this.gatewayAskedAt.set(o.id, now.getTime());
      const payments = await this.prisma.payment.findMany({ where: { brandId: s.brandId, orderNumber: o.orderNumber, status: { in: ['AUTHORIZED', 'CAPTURED', 'PARTIALLY_REFUNDED'] } } });
      for (const p of payments) {
        const g: GatewayState | null = await lookUpPayment(p.reference, slugs.get(s.brandId));
        if (!g) {
          if (gatewayKeys(slugs.get(s.brandId)) && /^pay_/.test(p.reference)) couldNotAsk++;
          continue;
        }
        asked++;
        const changed = g.status !== p.status || Math.abs(g.refundedAmount - Number(p.refundedAmount)) > 0.5;
        if (changed) {
          await this.prisma.payment.update({ where: { id: p.id }, data: { status: g.status, refundedAmount: g.refundedAmount, ...(g.refundedAmount > 0 ? { refundedAt: p.refundedAt ?? now } : {}) } });
          await this.prisma.auditLog.create({
            data: { brandId: s.brandId, action: 'PAYMENT_CHANGED_AT_GATEWAY', entityType: 'Order', entityId: o.id, before: { status: p.status, refunded: Number(p.refundedAmount) }, after: { status: g.status, refunded: g.refundedAmount, reference: p.reference, note: 'Found by asking the gateway before dispatch; no webhook had told us' }, createdAt: now },
          });
        }
      }
      // The order checked again on what the ledger now holds: refunded or short holds it (and tells a person).
      const r = await this.ledger.check(s.brandId, o.orderNumber, { paymentMode: o.paymentMode, orderValue: Number(o.orderValue), codAdvance: Number(o.codAdvance) });
      if (r.status === 'VERIFIED') {
        await this.ledger.stamp(o.id, r, now);
        continue;
      }
      await this.recheck(s.brandId, o.orderNumber, now, 'before dispatch');
      blocked.push({ shipmentId: s.id, awb: s.awb, orderNumber: o.orderNumber, reason: r.reason });
    }
    return { blocked, asked, couldNotAsk };
  }

  /** The job: every parcel paid online that is still at a warehouse, checked again before its pickup. */
  async dispatchSweep(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const due = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, OR: [{ order: { paymentMode: 'PREPAID' } }, { order: { codAdvance: { gt: 0 } } }] },
      select: { id: true },
      take: 500,
    });
    return this.dispatchCheck(due.map((d) => d.id), now, { minGapMs: 30 * 60_000 });
  }

  // ---------- Proof audit: every rupee with its proof ----------

  /**
   * For finance: every order that shipped with money online has a payment in our
   * account that proves it (and not refunded); every delivered COD parcel has the
   * courier's payout line; every refund on a return has its bank reference.
   * Anything without proof is listed, not hidden in a total.
   */
  async proofs(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const shipped = await this.prisma.shipment.findMany({
      where: { brandId, status: { notIn: ['CANCELLED'] }, OR: [{ order: { paymentMode: 'PREPAID' } }, { order: { codAdvance: { gt: 0 } } }] },
      include: { order: true },
    });
    const pays = await this.prisma.payment.findMany({ where: { brandId, orderNumber: { in: [...new Set(shipped.map((s) => s.order.orderNumber))] } } });
    const ourPayees = (await this.prisma.brand.findUnique({ where: { id: brandId }, select: { payees: true } }))?.payees ?? [];
    const online = shipped.map((s) => {
      const o = s.order;
      const r = verdict(
        { paymentMode: o.paymentMode, orderValue: Number(o.orderValue), codAdvance: Number(o.codAdvance) },
        pays.filter((p) => p.orderNumber === o.orderNumber).map((p) => ({ reference: p.reference, amount: Number(p.amount), refundedAmount: Number(p.refundedAmount), status: p.status, payee: p.payee })),
        ourPayees,
      );
      return { orderId: o.id, orderNumber: o.orderNumber, awb: s.awb, parcel: s.status, need: r.need, received: r.received, proof: r.status === 'VERIFIED' ? r.reference : null, status: r.status, reason: r.reason };
    });
    const missing = online.filter((x) => x.status !== 'VERIFIED' && x.status !== 'NOT_NEEDED');

    const codDelivered = await this.prisma.shipment.findMany({
      where: { brandId, status: 'DELIVERED', order: { paymentMode: 'COD', codAmount: { gt: 0 } } },
      include: { order: true },
    });
    const lines = await this.prisma.codRemittance.findMany({ where: { brandId, awb: { in: codDelivered.map((s) => s.awb) } } });
    const DAY = 86_400_000;
    const cod = codDelivered.map((s) => {
      const got = lines.filter((l) => l.awb === s.awb).reduce((n, l) => n + Number(l.amount), 0);
      const due = Number(s.codDue ?? s.order.codAmount);
      const days = s.lastScanAt ? Math.floor((now.getTime() - s.lastScanAt.getTime()) / DAY) : 0;
      return { orderId: s.order.id, orderNumber: s.order.orderNumber, awb: s.awb, courier: s.courierCode, due, received: got, proof: lines.find((l) => l.awb === s.awb)?.reference ?? null, daysSinceDelivery: days };
    });
    const codOpen = cod.filter((c) => c.received + 1 < c.due);

    const refunds = await this.prisma.returnRequest.findMany({ where: { brandId, refundedAt: { not: null } }, select: { id: true, refundRef: true, refundAmount: true, shipment: { select: { awb: true, order: { select: { orderNumber: true } } } } } });
    const refundsNoRef = refunds.filter((r) => !r.refundRef?.trim());

    return {
      online: { shipped: online.length, proved: online.length - missing.length, missing },
      cod: { delivered: cod.length, settled: cod.length - codOpen.length, awaiting: codOpen.filter((c) => c.daysSinceDelivery <= 10), overdue: codOpen.filter((c) => c.daysSinceDelivery > 10) },
      refunds: { paid: refunds.length, withReference: refunds.length - refundsNoRef.length, missing: refundsNoRef.map((r) => ({ id: r.id, awb: r.shipment?.awb, orderNumber: r.shipment?.order.orderNumber, amount: Number(r.refundAmount ?? 0) })) },
    };
  }

  // ---------- Cash on delivery paid online instead ----------

  /**
   * A COD order whose full value is now in our account online (the customer chose
   * "pay online instead of cash", or paid a link): it becomes prepaid everywhere.
   * The order and label say prepaid, the courier's booking is changed by API where
   * the courier has one, and otherwise the courier is told in its group not to
   * collect cash. Already delivered with cash, or coming back: finance decides the
   * refund. Nothing is refunded by itself.
   */
  private async paidOnlineInstead(
    brandId: string,
    o: { id: string; orderNumber: string; orderValue: unknown; codAmount: unknown; codAdvance: unknown; shipments: { id: string; awb: string; status: string; courierCode: string; pickupId: string | null; courier: { name: string } }[] },
    now: Date,
  ): Promise<Outcome | null> {
    const [payments, payees] = await Promise.all([this.prisma.payment.findMany({ where: { brandId, orderNumber: o.orderNumber } }), this.ledger.payees(brandId)]);
    const full = verdict(
      { paymentMode: 'PREPAID', orderValue: Number(o.orderValue), codAdvance: Number(o.codAdvance) },
      payments.map((p) => ({ reference: p.reference, amount: Number(p.amount), refundedAmount: Number(p.refundedAmount), status: p.status, payee: p.payee })),
      payees,
    );
    if (full.status !== 'VERIFIED') return null;
    const cash = Number(o.codAmount);
    const s = o.shipments[0];
    const owner = async (role: 'FINANCE' | 'OPS') => (await this.brands.ownerFor(role))?.id;
    const href = `/orders/${o.id}`;

    // The customer has already paid the courier in cash, or the parcel is coming back: a person decides the refund.
    if (s && ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'].includes(s.status)) {
      const open = await this.prisma.redFlag.findFirst({ where: { brandId, orderId: o.id, type: 'PAID_TWICE', resolvedAt: null } });
      if (!open) {
        const delivered = s.status === 'DELIVERED';
        await this.prisma.redFlag.create({
          data: {
            brandId, orderId: o.id, shipmentId: s.id, courierCode: s.courierCode, type: 'PAID_TWICE', severity: 'CRITICAL',
            title: `#${o.orderNumber}: paid online${delivered ? ' and in cash' : ', parcel coming back'}`,
            message: `${full.reason} ${delivered ? `The parcel was also delivered as cash on delivery (${inr(cash)} collected by ${s.courier.name}).` : `The parcel (${s.awb}) is returning to us.`}`,
            action: delivered ? 'Check the courier remitted the cash, then refund the customer one payment' : 'Deliver again or refund the online payment',
            ownerId: await owner('FINANCE'), waitingOn: 'OURS', waitingSince: now, dueAt: new Date(now.getTime() + 24 * 3600_000), createdAt: now,
          },
        });
        await this.ledger.tellTeam(brandId, `#${o.orderNumber} was paid online (${full.reference}) after it was ${delivered ? 'delivered as COD' : 'sent back'}. Finance must decide the refund; nothing was refunded by itself.`, [{ label: `#${o.orderNumber}`, sub: 'Paid twice', tone: 'red', href }], now);
      }
      return { orderNumber: o.orderNumber, status: full.status, did: 'Paid online after delivery or return: finance decides the refund', reason: full.reason };
    }

    // Prepaid everywhere: the order, so the label, tracking page and COD expected from the courier all follow.
    await this.prisma.order.update({ where: { id: o.id }, data: { paymentMode: 'PREPAID', codAmount: 0, paymentStatus: 'VERIFIED', paymentNote: `Paid online ${inr(full.received)} (${full.reference}) instead of ${inr(cash)} cash on delivery.`, paymentCheckedAt: now } });
    let told = false;
    let byApi = false;
    if (s) {
      try {
        byApi = (await this.couriers.get(s.courierCode).toPrepaid?.(s.awb))?.updated ?? false;
        // The courier's own booking now says prepaid: it collects nothing at the door.
        if (byApi) await this.prisma.shipment.update({ where: { id: s.id }, data: { codDue: 0 } });
      } catch (e) {
        this.log.warn(`Prepaid change for ${s.awb}: ${(e as Error).message}`);
      }
      if (!byApi) {
        // No API for it: the courier hears in its group (the autopilot asks and chases) until it confirms.
        const ask = await this.prisma.redFlag.create({
          data: {
            brandId, orderId: o.id, shipmentId: s.id, courierCode: s.courierCode, type: 'COD_TO_PREPAID', severity: 'CRITICAL',
            title: `${s.awb}: now prepaid, do not collect ${inr(cash)}`,
            message: `The customer paid ${inr(full.received)} online (${full.reference}). AWB ${s.awb} is now prepaid: the executive must not collect cash. Please update the booking and confirm.`,
            action: 'Courier confirms the booking shows prepaid',
            ownerId: await owner('OPS'), waitingOn: 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 4 * 3600_000), createdAt: now,
          },
        });
        await this.prisma.issueEvent.create({ data: { flagId: ask.id, kind: 'ASK', actorName: 'Payment guard', actorParty: 'SYSTEM', body: ask.message, createdAt: now } });
        told = true;
      }
    }
    // The customer's "pay online" request is answered.
    const asked = await this.prisma.redFlag.findMany({ where: { brandId, orderId: o.id, type: { in: ['PAY_ONLINE', 'COD_CONFIRM'] }, resolvedAt: null } });
    for (const f of asked) {
      await this.prisma.redFlag.update({ where: { id: f.id }, data: { resolvedAt: now, outcome: 'Paid online: no cash to pay on delivery', waitingOn: null, faultParty: 'NONE' } });
      await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'RESOLVED', actorName: 'Payment guard', actorParty: 'SYSTEM', body: `${inr(full.received)} received online (${full.reference}). The order is now prepaid.`, createdAt: now } });
    }
    await this.prisma.auditLog.create({ data: { brandId, action: 'COD_TO_PREPAID', entityType: 'Order', entityId: o.id, before: { paymentMode: 'COD', codAmount: cash }, after: { paymentMode: 'PREPAID', reference: full.reference, courierUpdated: byApi }, createdAt: now } });
    const reprint = s && PRE_PICKUP.includes(s.status) ? ' Reprint the label before pickup: it now says prepaid.' : '';
    const courierLine = !s ? '' : byApi ? ` ${s.courier.name}'s booking was changed to prepaid.` : ` ${s.courier.name} has been asked in its group not to collect cash.`;
    await this.ledger.tellTeam(brandId, `#${o.orderNumber} was paid online (${full.reference}), so it is now prepaid: no cash on delivery.${courierLine}${reprint}`, [{ label: `#${o.orderNumber}`, sub: s ? s.awb : 'Not booked yet', tone: 'green', href }], now);
    return { orderNumber: o.orderNumber, status: full.status, did: `Switched to prepaid${s ? (byApi ? ', courier booking updated' : told ? ', courier told in its group' : '') : ''}`, reason: full.reason };
  }

  /** The order as it was saved when it was held, in the booking form's shape. */
  private bookingFor(o: { orderNumber: string; productBrand: string | null; items: unknown; customerName: string; customerPhone: string; addressLine: string; city: string; state: string; pincode: string; pickupWarehouse: { code: string }; paymentMode: 'PREPAID' | 'COD'; orderValue: unknown; codAdvance: unknown; weightGrams: number; lengthCm: number; breadthCm: number; heightCm: number }) {
    const items = (Array.isArray(o.items) ? o.items : []) as Array<{ name?: string }>;
    return {
      orderNumber: o.orderNumber,
      productBrand: o.productBrand ?? undefined,
      productName: items[0]?.name?.slice(0, 120),
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      addressLine: o.addressLine,
      city: o.city || undefined,
      state: o.state || undefined,
      pincode: o.pincode,
      warehouseCode: o.pickupWarehouse.code,
      paymentMode: o.paymentMode,
      orderValue: Number(o.orderValue),
      codAdvance: Number(o.codAdvance) || undefined,
      weightGrams: o.weightGrams,
      lengthCm: o.lengthCm,
      breadthCm: o.breadthCm,
      heightCm: o.heightCm,
      idempotencyKey: `paid:${o.orderNumber}:${Date.now().toString(36)}`,
    };
  }

  // ---------- "I paid, here is the screenshot" ----------

  /**
   * Checks a customer's payment screenshot (or a UTR typed by our team) against
   * the ledger. It can only ever say "found in our account" or explain why not;
   * a screenshot alone never marks an order paid.
   */
  async checkProof(input: z.infer<typeof ProofSchema>, actor: Actor, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const o = await this.prisma.order.findUnique({ where: { brandId_orderNumber: { brandId, orderNumber: input.orderNumber } } });
    if (!o) throw new NotFoundException(`No order #${input.orderNumber}`);
    const read = input.dataUrl ? await readProof(input.dataUrl).catch((e) => (this.log.warn(`Proof read failed: ${(e as Error).message}`), null)) : null;
    if (input.dataUrl && !read && !input.utr) throw new BadRequestException('The screenshot could not be read here. Type the UTR from it.');
    const utr = (input.utr || read?.utr || '').replace(/\s/g, '');
    const payee = input.payee || read?.payee || null;
    const payees = await this.ledger.payees(brandId);
    const findings: string[] = [];
    let verdict: 'PAID_TO_US' | 'WRONG_ACCOUNT' | 'REFUNDED' | 'NOT_FOUND' | 'FAILED' = 'NOT_FOUND';

    if (read?.status === 'FAILED') {
      verdict = 'FAILED';
      findings.push('The screenshot itself shows the payment failed.');
    } else if (payee && !isOurs(payee, payees)) {
      verdict = 'WRONG_ACCOUNT';
      findings.push(`Paid to ${payee}, which is not one of our accounts (${payees.join(', ') || 'none set'}). This is a wrong-QR payment: the money did not reach us.`);
    }
    const p = utr ? await this.prisma.payment.findFirst({ where: { brandId, OR: [{ reference: utr }, { reference: { endsWith: utr.slice(-8) } }] } }) : null;
    if (verdict === 'NOT_FOUND' && p) {
      if (p.orderNumber !== o.orderNumber) findings.push(`UTR ${utr} is in our account, but for order #${p.orderNumber}, not #${o.orderNumber}.`);
      else if (p.status === 'FAILED') {
        verdict = 'FAILED';
        findings.push(`UTR ${utr} failed at the bank.`);
      } else if (Number(p.refundedAmount) > 0) {
        verdict = 'REFUNDED';
        findings.push(`UTR ${utr} reached us but ${inr(Number(p.refundedAmount))} was refunded to the customer${p.refundedAt ? ` on ${p.refundedAt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}` : ''}.`);
      } else if (!isOurs(p.payee, payees)) {
        verdict = 'WRONG_ACCOUNT';
        findings.push(`UTR ${utr} was paid to ${p.payee}, not to us.`);
      } else {
        verdict = 'PAID_TO_US';
        findings.push(`UTR ${utr}: ${inr(Number(p.amount))} is in our account.`);
      }
    } else if (verdict === 'NOT_FOUND') {
      findings.push(utr ? `UTR ${utr} is not in our gateway or bank records yet. A screenshot shows money leaving the customer, not reaching us. It stays on hold until it shows up.` : 'No UTR on it. Ask the customer for the UTR (12 digits) from their payment app.');
    }
    if (read?.amount && read.amount + 1 < Number(o.paymentMode === 'PREPAID' ? o.orderValue : o.codAdvance)) findings.push(`The screenshot shows ${inr(read.amount)}, less than the ${inr(Number(o.paymentMode === 'PREPAID' ? o.orderValue : o.codAdvance))} due.`);

    // The ledger, not the picture, decides; the check is written on the order's payment issue.
    const outcome = await this.recheck(brandId, o.orderNumber, now, 'proof');
    const flag = await this.prisma.redFlag.findFirst({ where: { brandId, orderId: o.id, type: { startsWith: 'PAYMENT_' } }, orderBy: { createdAt: 'desc' } });
    if (flag) {
      await this.prisma.issueEvent.create({
        data: { flagId: flag.id, kind: 'MESSAGE', actorId: actor.id, actorName: actor.name, actorParty: 'OURS', body: `Payment proof checked${read ? ` (screenshot read: ${[read.app, read.utr, read.payee, read.amount ? inr(read.amount) : null].filter(Boolean).join(' · ')})` : ''}: ${findings.join(' ')}`, createdAt: now },
      });
    }
    return { orderNumber: o.orderNumber, verdict, read, utr: utr || null, payee, findings, payment: outcome };
  }

  // ---------- Screens ----------

  async holds() {
    const brandId = await this.brands.currentBrandId();
    const [held, flags, recent, payees] = await Promise.all([
      this.prisma.order.findMany({
        where: { brandId, paymentStatus: { in: ['PENDING', 'MISMATCH', 'REFUNDED'] }, status: { not: 'CANCELLED' } },
        include: { shipments: { where: { status: { not: 'CANCELLED' } }, include: { courier: true } } },
        orderBy: { paymentCheckedAt: 'desc' },
        take: 100,
      }),
      this.prisma.redFlag.findMany({ where: { brandId, type: { startsWith: 'PAYMENT_' }, resolvedAt: null }, select: { id: true, orderId: true } }),
      this.prisma.payment.findMany({ where: { brandId }, orderBy: { updatedAt: 'desc' }, take: 30 }),
      this.ledger.payees(brandId),
    ]);
    const issueOf = new Map(flags.map((f) => [f.orderId, f.id]));
    const ours = new Set(payees.map(normalisePayee));
    return {
      guard: guardOn() ? 'on' : 'off',
      payees,
      held: held.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        amount: Number(o.paymentMode === 'PREPAID' ? o.orderValue : o.codAdvance),
        paymentMode: o.paymentMode,
        status: o.paymentStatus,
        reason: o.paymentNote,
        shipped: o.shipments[0] ? { courier: o.shipments[0].courier.name, awb: o.shipments[0].awb, status: o.shipments[0].status } : null,
        issueId: issueOf.get(o.id) ?? null,
        checkedAt: o.paymentCheckedAt,
      })),
      recent: recent.map((p) => ({
        reference: p.reference,
        orderNumber: p.orderNumber,
        amount: Number(p.amount),
        refunded: Number(p.refundedAmount),
        status: p.status,
        payee: p.payee,
        ours: !p.payee || ours.has(normalisePayee(p.payee)),
        source: p.source,
        at: p.paidAt,
      })),
    };
  }

  async setPayees(payees: string[], actor: Actor) {
    const brandId = await this.brands.currentBrandId();
    const clean = [...new Set(payees.map((p) => p.trim()).filter(Boolean))];
    const before = await this.ledger.payees(brandId);
    await this.prisma.brand.update({ where: { id: brandId }, data: { payees: clean } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id, action: 'PAYEES_CHANGED', entityType: 'Brand', entityId: brandId, before, after: clean } });
    return { payees: clean };
  }
}
