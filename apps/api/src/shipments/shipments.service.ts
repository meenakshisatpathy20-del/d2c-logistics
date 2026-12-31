import { ruleCodes } from '../common/rto-risk.js';
import { zoneType } from '../common/zone.js';
import { RiskService } from './risk.service.js';
import { randomInt } from 'node:crypto';
import { ewayMessage, ewayValidUntil, needsEway } from '../common/eway.js';
import { cityOf, distanceKm } from '../tracking/places.js';
import { termsFor } from '../couriers/claims.js';
import { langOf, sendCustomerUpdate } from '../alerts/customer-updates.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { closedReason, hoursLabel, istDayStart, nextBookableSlot, slotFits, slotLabel, slotWindow } from '../common/ist.js';
import { BookingError, CouriersService, RELIABLE_PICKUP_PCT, isAggregator } from '../couriers/couriers.service.js';
import { sameOrder } from '../common/order-number.js';
import type { Prisma } from '../generated/prisma/client.js';
import { laneBlocks } from '../couriers/lane-guard.js';
import { BillingService } from '../billing/billing.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { BookOrder, BulkBook } from './booking.schema.js';
import { initials, laneFor } from './lanes.js';
import { openSlot } from '../common/open-slot.js';
import { guardOn, type GuardResult } from '../payments/payment-guard.js';
import { PaymentLedgerService } from '../payments/payment-ledger.service.js';


@Injectable()
export class ShipmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly couriers: CouriersService,
    private readonly risk: RiskService,
    private readonly brands: BrandService,
    private readonly ledger: PaymentLedgerService,
    private readonly alerts: AlertsService,
    private readonly billing: BillingService,
  ) {}

  /**
   * Books one order: picks the courier, gets the AWB, and saves order,
   * shipment, pickup and the first tracking event together.
   * The same idempotency key always returns the same shipment.
   */
  /** opts.paidWith: an exchange parcel, paid by the original order (its payment must still be with us). */
  async book(input: BookOrder, now: Date = new Date(), opts: { paidWith?: string } = {}) {
    const brandId = await this.brands.currentBrandId();

    const repeat = await this.prisma.shipment.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (repeat) return this.summary(repeat.id);

    // One booking at a time per order: two clicks, two tabs or two people never book it twice.
    // A lock left by a crash expires after 2 minutes.
    const lockAt = new Date();
    const got = await this.prisma.bookingLock.createMany({ data: [{ brandId, orderNumber: input.orderNumber, createdAt: lockAt }], skipDuplicates: true });
    if (!got.count) {
      const taken = await this.prisma.bookingLock.updateMany({ where: { brandId, orderNumber: input.orderNumber, createdAt: { lt: new Date(lockAt.getTime() - 120_000) } }, data: { createdAt: lockAt } });
      if (!taken.count) throw new ConflictException(`Order #${input.orderNumber} is being booked right now. Wait a moment and refresh.`);
    }
    try {
      return await this.bookLocked(brandId, input, now, opts);
    } finally {
      await this.prisma.bookingLock.deleteMany({ where: { brandId, orderNumber: input.orderNumber, createdAt: lockAt } });
    }
  }

  private async bookLocked(brandId: string, input: BookOrder, now: Date, opts: { paidWith?: string } = {}) {
    // Booked by an earlier click while this one waited.
    const repeat = await this.prisma.shipment.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (repeat) return this.summary(repeat.id);

    const existing = await this.prisma.order.findUnique({
      where: { brandId_orderNumber: { brandId, orderNumber: input.orderNumber } },
      include: { shipments: { where: { status: { not: 'CANCELLED' } } } },
    });
    if (existing?.shipments.length) {
      throw new ConflictException(`Order #${input.orderNumber} is already booked (AWB ${existing.shipments[0].awb})`);
    }
    // GST: a parcel worth ₹50,000 or more ships only with its e-way bill number.
    const ewayBill = input.ewayBill ?? existing?.ewayBill ?? null;
    if (needsEway(input.orderValue, ewayBill)) throw new BadRequestException(ewayMessage(input.orderValue));
    // A risky COD order waits for the customer's answer; shipping before it needs a reason on the record.
    const asking = existing ? await this.prisma.redFlag.findFirst({ where: { brandId, orderId: existing.id, type: 'COD_CONFIRM', resolvedAt: null } }) : null;
    if (asking && !input.shipAnyway) {
      const at = asking.createdAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      throw new ConflictException(
        asking.waitingOn === 'CUSTOMER'
          ? `The customer has not confirmed this risky cash-on-delivery order yet (asked ${at}). Wait for their answer, or give a reason to ship anyway.`
          : `The customer says they did not place this order. Cancel it, or give a reason to ship anyway.`,
      );
    }

    // Switch-over: an order already booked on the brand's previous platform is never booked again.
    const elsewhere = await this.prisma.bookedElsewhere.findFirst({ where: { brandId, orderNumber: { in: sameOrder(input.orderNumber) } } });
    if (elsewhere) {
      throw new ConflictException(`Order #${input.orderNumber} is already booked on ${elsewhere.platform}${elsewhere.awb ? ` (AWB ${elsewhere.awb})` : ''}. Not booked again.`);
    }

    const warehouse = await this.prisma.warehouse.findUnique({
      where: { brandId_code: { brandId, code: input.warehouseCode } },
    });
    if (!warehouse) throw new BadRequestException(`Unknown pickup warehouse ${input.warehouseCode}`);
    const rto = input.rtoWarehouseCode
      ? await this.prisma.warehouse.findUnique({ where: { brandId_code: { brandId, code: input.rtoWarehouseCode } } })
      : null;
    if (input.rtoWarehouseCode && !rto) throw new BadRequestException(`Unknown RTO warehouse ${input.rtoWarehouseCode}`);

    // COD with an advance: the courier collects only the balance.
    const cod = input.paymentMode === 'COD';
    const advance = cod ? (input.codAdvance ?? 0) : 0;
    if (advance >= input.orderValue) throw new BadRequestException('The advance must be less than the order value');
    const collect = cod ? Math.round((input.orderValue - advance) * 100) / 100 : 0;

    const rateReq = {
      originPincode: warehouse.pincode,
      destinationPincode: input.pincode,
      weightGrams: input.weightGrams,
      lengthCm: input.lengthCm,
      breadthCm: input.breadthCm,
      heightCm: input.heightCm,
      paymentMode: input.paymentMode,
      codAmount: collect,
    };
    // Embargoed pin codes and couriers stuck at this warehouse are known before the quote.
    const quotes = this.couriers.compareRates(rateReq, await laneBlocks(this.prisma, { pincode: input.pincode, warehouseId: warehouse.id }, now));
    const quote = input.courierCode
      ? quotes.find((q) => q.courierCode === input.courierCode)
      : quotes.find((q) => q.recommended);
    if (!quote) throw new BadRequestException(input.courierCode ? `Unknown courier ${input.courierCode}` : `No courier delivers to pin code ${input.pincode} right now.`);
    if (quote.switchedOff) throw new BadRequestException(`${quote.courierName} is switched off by our team right now. Pick another courier.`);
    if (quote.embargoed) throw new BadRequestException(`${quote.courierName}: ${quote.embargoed}. Pick another courier.`);
    if (!quote.serviceable) throw new BadRequestException(`${quote.courierName} does not deliver to pin code ${input.pincode}`);
    // A brand on a prepaid wallet books only with money for the parcel in it.
    await this.billing.canBook(brandId, quote.total);

    const requested = input.slot ? slotWindow(now, input.slot.day, input.slot.startHour) : nextBookableSlot(now);
    if (input.slot) {
      const closed = closedReason(requested.slotStart);
      if (closed) throw new BadRequestException(`Couriers do not pick up on that day (${closed}). Pick another slot.`);
      if (requested.slotStart.getTime() - now.getTime() < 2 * 60 * 60 * 1000) {
        throw new BadRequestException('That pickup slot is too close for the courier to confirm. Pick a later slot.');
      }
      if (!slotFits(requested.slotStart, warehouse)) {
        throw new BadRequestException(`${warehouse.name} is closed at ${slotLabel(requested.slotStart)} that day (open ${hoursLabel(warehouse)}). Pick another slot.`);
      }
    }

    // D4/D6/D7: the return risk and the address score from our own history, with reasons.
    const { risk, address } = await this.risk.assess(brandId, {
      id: existing?.id, customerPhone: input.customerPhone, pincode: input.pincode, addressLine: input.addressLine, city: input.city, state: input.state,
      paymentMode: input.paymentMode, orderValue: input.orderValue, codAdvance: advance, items: existing?.items ?? [{ name: input.productName ?? 'Order items' }],
      addressLat: existing?.addressLat ?? null, digipin: existing?.digipin ?? null,
    }, now);

    const orderData = {
      productBrand: input.productBrand,
      pickupWarehouseId: warehouse.id,
      rtoWarehouseId: rto?.id ?? warehouse.id,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      addressLine: input.addressLine,
      city: input.city ?? '',
      state: input.state ?? '',
      pincode: input.pincode,
      paymentMode: input.paymentMode,
      orderValue: input.orderValue,
      codAmount: collect,
      codAdvance: advance,
      advanceStatus: advance > 0 ? 'PAID' : null,
      weightGrams: input.weightGrams,
      lengthCm: input.lengthCm,
      breadthCm: input.breadthCm,
      heightCm: input.heightCm,
      // The store's own item list (names, SKUs, quantities) is kept; a hand-typed product replaces it.
      items: !input.productName && Array.isArray(existing?.items) && existing.items.length ? (existing.items as Prisma.InputJsonValue) : [{ name: input.productName ?? 'Order items', qty: 1, price: input.orderValue }],
      rtoRisk: risk.score,
      rtoReasons: ruleCodes(risk.reasons),
      addressScore: address.score,
      addressMissing: address.missing.filter((m) => !m.includes('optional')),
      ...(ewayBill ? { ewayBill } : {}),
    };

    // Payment guard: prepaid money (or a COD advance) must be in OUR account and not refunded.
    // A blocked order is kept in Orders on hold; it books by itself when the money arrives.
    let paid: GuardResult | null = null;
    if (guardOn()) {
      // The order's own value wins over a lower one typed at booking, so a partial payment cannot pass as full.
      const value = Math.max(input.orderValue, Number(existing?.orderValue ?? 0));
      const original = opts.paidWith ? await this.prisma.order.findUnique({ where: { brandId_orderNumber: { brandId, orderNumber: opts.paidWith } } }) : null;
      paid = original
        ? // An exchange carries no new payment: the original order's money (or its COD terms) must still be with us, not refunded.
          await this.ledger.check(brandId, original.orderNumber, { paymentMode: original.paymentMode, orderValue: Number(original.orderValue), codAdvance: Number(original.codAdvance) })
        : await this.ledger.check(brandId, input.orderNumber, { paymentMode: input.paymentMode, orderValue: value, codAdvance: advance });
      if (paid.status !== 'VERIFIED' && paid.status !== 'NOT_NEEDED') {
        const held = await this.prisma.order.upsert({
          where: { brandId_orderNumber: { brandId, orderNumber: input.orderNumber } },
          update: { ...orderData, advanceStatus: null, status: 'NEW' },
          create: { ...orderData, advanceStatus: null, status: 'NEW', brandId, orderNumber: input.orderNumber, source: 'MANUAL', createdAt: now },
        });
        await this.ledger.stamp(held.id, paid, now);
        await this.ledger.hold(brandId, held, paid, now);
        throw new BadRequestException(`Not booked: payment not verified for #${input.orderNumber}. ${paid.reason} It books by itself once the money is in our account.`);
      }
    }

    // A courier whose connection fails is not a dead end: the next best courier is tried at
    // once, and the failure becomes an issue naming the courier who must fix it.
    // A courier picked by hand is not swapped silently; the error names the next best one.
    const candidates = input.courierCode
      ? [quote]
      : [quote, ...quotes.filter((q) => q.serviceable && q !== quote).sort((a, b) => Number(isAggregator(a.courierCode)) - Number(isAggregator(b.courierCode)) || Number(b.pickupOnTimePct >= RELIABLE_PICKUP_PCT) - Number(a.pickupOnTimePct >= RELIABLE_PICKUP_PCT) || a.total - b.total)];
    const failures: Array<{ courierCode: string; courierName: string; reason: string }> = [];
    let chosen: { quote: (typeof quotes)[number]; booked: Awaited<ReturnType<CouriersService['bookWith']>>; slotStart: Date; slotEnd: Date } | null = null;
    for (const q of candidates) {
      // A slot whose pickup already happened (or was missed), or outside the warehouse's hours, is closed to new parcels.
      const open = await openSlot(this.prisma, warehouse.id, q.courierCode, requested, !!input.slot);
      if (!open) {
        if (input.courierCode || candidates.length === 1) {
          throw new BadRequestException(
            input.slot ? `The ${slotLabel(requested.slotStart)} pickup is already closed. Pick a later slot.` : 'No open pickup slot found for this courier. Contact operations.',
          );
        }
        continue;
      }
      if (open.slotStart.getTime() - now.getTime() < 2 * 60 * 60 * 1000 || closedReason(open.slotStart)) continue;
      // Several boxes need a courier that gives each box its own AWB.
      const boxes = input.boxes ?? 1;
      if (boxes > 1 && !this.couriers.get(q.courierCode).multiBox) {
        failures.push({ courierCode: q.courierCode, courierName: q.courierName, reason: `does not take one order in ${boxes} boxes` });
        if (input.courierCode) throw new BadRequestException(`${q.courierName} does not take one order in ${boxes} boxes here. Pick another courier, or book the boxes as separate orders.`);
        continue;
      }
      try {
        const booked = await this.couriers.bookWith(
          q.courierCode,
          {
            ...rateReq,
            orderNumber: input.orderNumber,
            idempotencyKey: input.idempotencyKey,
            consignee: { name: input.customerName, phone: input.customerPhone, address: input.addressLine, city: input.city ?? '', state: input.state ?? '', pincode: input.pincode },
            pickupLocation: warehouse.name,
            pickup: { name: warehouse.contactName || warehouse.name, phone: warehouse.contactPhone, address: warehouse.address, city: warehouse.city, state: warehouse.state, pincode: warehouse.pincode },
            ewayBill: ewayBill ?? undefined,
            boxes: input.boxes ?? 1,
            orderValue: input.orderValue,
            productName: input.productName ?? (Array.isArray(existing?.items) ? (existing.items[0] as { name?: string })?.name : undefined),
          },
          now,
        );
        chosen = { quote: q, booked, ...open };
        break;
      } catch (e) {
        if (!(e instanceof BookingError)) throw e;
        failures.push({ courierCode: e.courierCode, courierName: e.courierName, reason: e.reason });
        await this.bookingFailed(brandId, e, input.orderNumber, now);
        // No answer is not a "no": the courier may have booked it. Another courier now would make two
        // live AWBs for one parcel, so we stop and ask a person to check the courier's panel first.
        if (e.unknown) {
          await this.bookingUnknown(brandId, e, input.orderNumber, now);
          throw new BadRequestException(
            `${e.courierName} did not answer in time, so the booking may have gone through. Check #${input.orderNumber} in the ${e.courierName} panel before booking again. A case is open for it.`,
          );
        }
      }
    }
    if (!chosen) {
      if (failures.length) {
        const next = input.courierCode ? quotes.find((q) => q.serviceable && q.courierCode !== input.courierCode) : null;
        throw new BadRequestException(
          `Booking with ${failures.map((f) => `${f.courierName} failed (${f.reason})`).join('; ')}. An issue was raised with the courier.` +
            (next ? ` Book with ${next.courierName} (₹${next.total}) instead.` : ''),
        );
      }
      throw new BadRequestException('No open pickup slot found for this order. Contact operations.');
    }
    const { booked, slotStart, slotEnd } = chosen;
    const picked = chosen.quote;
    // Say why the usual courier was not used, so nobody wonders why the label changed.
    // Skipped ones that would have been picked: cheaper, or a faster one within the "a day sooner" margin.
    const pickedCost = picked.effectiveCost ?? picked.total;
    const around = quotes.filter((q) => q.courierCode !== picked.courierCode && (q.embargoed || q.stuck) && (q.effectiveCost ?? q.total) <= pickedCost + Math.max(10, pickedCost * 0.05));
    // Worth more than the courier pays on a claim: said at booking, so the parcel can be insured.
    const cap = termsFor(picked.courierCode).liabilityCap;
    const overCap = input.orderValue > cap ? `. Order value ₹${input.orderValue.toLocaleString('en-IN')} is above ${picked.courierName}'s ₹${cap.toLocaleString('en-IN')} claim limit: insure parcels like this` : '';
    const routedAround = !input.courierCode && around.length ? ` (${around.map((q) => `${q.courierName}: ${(q.embargoed ?? q.stuck)!.split(':')[0].toLowerCase()}`).join('; ')})` : '';
    const adapter = this.couriers.get(picked.courierCode);
    const owner = await this.brands.ownerFor('OPS');

    let shipment: Awaited<ReturnType<typeof this.prisma.shipment.create>>;
    try {
      shipment = await this.prisma.$transaction(async (tx) => {
      // An order that exists but was never booked is booked with the details entered now.
      const orderRow = { ...orderData, status: 'READY_TO_SHIP' as const, ...(paid ? { paymentStatus: paid.status, paymentNote: paid.reason, paymentCheckedAt: now } : {}) };
      const order = await tx.order.upsert({
        where: { brandId_orderNumber: { brandId, orderNumber: input.orderNumber } },
        update: orderRow,
        create: { ...orderRow, brandId, orderNumber: input.orderNumber, source: 'MANUAL', createdAt: now },
      });
      const pickup = await tx.pickup.upsert({
        where: { warehouseId_courierCode_slotStart: { warehouseId: warehouse.id, courierCode: picked.courierCode, slotStart } },
        update: { parcelCount: { increment: 1 } },
        create: { brandId, warehouseId: warehouse.id, courierCode: picked.courierCode, slotStart, slotEnd, parcelCount: 1, createdAt: now },
      });
      const created = await tx.shipment.create({
        data: {
          brandId,
          orderId: order.id,
          courierCode: picked.courierCode,
          awb: booked.awb,
          courierRef: booked.courierRef ?? null,
          // Audit #16: what the courier was told to collect, kept even if the order changes later.
          codDue: order.paymentMode === 'COD' ? order.codAmount : 0,
          isDemo: adapter.mode === 'DEMO',
          status: 'BOOKED',
          chargedAmount: booked.chargedAmount,
          // M28: insured only when it is worth it (value above the claim limit); value and fee kept for a claim.
          ...(input.insure && input.orderValue > cap ? { insured: true, insuredValue: input.orderValue, insuranceFee: insuranceFee(input.orderValue) } : {}),
          chargedWeightG: booked.chargedWeightGrams,
          boxCount: input.boxes ?? 1,
          childAwbs: booked.childAwbs ?? [],
          ewayValidUntil: ewayBill ? ewayValidUntil(now, ((a, b) => (a && b ? distanceKm(a.at, b.at) : null))(cityOf(warehouse.city), cityOf(input.city))) : null,
          // High-value prepaid: the customer gives this code at the door, so "delivered, not received" cannot happen quietly.
          deliveryCode: input.paymentMode === 'PREPAID' && input.orderValue >= Number((await tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { deliveryCodeAbove: true } })).deliveryCodeAbove) ? String(randomInt(1000, 10000)) : null,
          etaDays: picked.etaDays,
          // E2: the promise comes from this courier's own record to this area: its slow-case days to
          // the first attempt, when we have enough parcels to know (never earlier than the courier says).
          // A6: an unplanned area (village, basti, chawl) gets one more day, so the promise is kept.
          expectedDelivery: withZoneDay(promiseFrom(booked.expectedDelivery, this.couriers.laneTiming(picked.courierCode, input.pincode).daysSlow, now), input.addressLine),
          pickupId: pickup.id,
          lastScanAt: now,
          idempotencyKey: input.idempotencyKey,
          createdAt: now,
          events: { create: { status: 'BOOKED', location: warehouse.city, remark: `Booked with ${picked.courierName}${routedAround}${overCap}`, occurredAt: now } },
        },
      });
      await this.billing.chargeShipment(tx, brandId, { id: created.id, awb: booked.awb, chargedAmount: Number(booked.chargedAmount) }, picked.courierName, now);
      await tx.auditLog.create({
        data: {
          brandId,
          actorId: owner?.id,
          action: 'SHIPMENT_BOOKED',
          entityType: 'Shipment',
          entityId: created.id,
          after: { awb: booked.awb, courier: picked.courierCode, failedOver: failures, slotStart: slotStart.toISOString(), charged: booked.chargedAmount },
          createdAt: now,
        },
      });
      return created;
    });
    } catch (e) {
      // The courier booked it but we could not save it: cancel the AWB at the courier, so no parcel
      // is manifested that we do not know about. If the cancel fails too, a person is told.
      const cancelled = await adapter.cancel(booked.awb, booked.courierRef).then((r) => r.cancelled).catch(() => false);
      await this.orphanAwb(brandId, picked.courierName, picked.courierCode, booked.awb, input.orderNumber, cancelled, (e as Error).message, now);
      throw e;
    }

    // A live courier is asked for an executive once per pickup slot (the first parcel in it).
    if (adapter.requestPickup && shipment.pickupId) {
      const p = await this.prisma.pickup.findUnique({ where: { id: shipment.pickupId }, select: { _count: { select: { shipments: true } } } });
      if (p?._count.shipments === 1) void adapter.requestPickup(warehouse.name, slotStart, 1);
    }
    const summary = await this.summary(shipment.id);
    // Booked: an "order cannot be booked" issue for it is done.
    if (asking && input.shipAnyway) {
      await this.prisma.issueEvent.create({ data: { flagId: asking.id, kind: 'ACTION', actorName: 'D2C Logistics', actorParty: 'OURS', body: `Shipped before the customer answered. Reason: ${input.shipAnyway}`, createdAt: now } });
      await this.prisma.redFlag.update({ where: { id: asking.id }, data: { resolvedAt: now, outcome: `Shipped without the customer's answer: ${input.shipAnyway}`, waitingOn: null } });
    }
    await this.prisma.redFlag.updateMany({ where: { brandId, orderId: shipment.orderId, type: { in: ['ORDER_INCOMPLETE', 'ADDRESS_UNCLEAR', 'COD_CONFIRM', 'EWAY_BILL_MISSING'] }, resolvedAt: null }, data: { resolvedAt: now, outcome: 'Booked', waitingOn: null } });
    // The customer gets the tracking link at once, so nobody has to call them.
    const ord = await this.prisma.order.findUnique({ where: { id: shipment.orderId } });
    if (ord) {
      await sendCustomerUpdate(this.alerts, {
        brandId, shipmentId: shipment.id, step: 'BOOKED', phone: ord.customerPhone, orderNumber: ord.orderNumber,
        courier: summary.courierName, cod: ord.paymentMode === 'COD' ? Number(ord.codAmount) : 0, now, email: ord.customerEmail, lang: langOf(ord),
      });
    }
    return { ...summary, failedOver: failures };
  }

  /** Books many orders; each row succeeds or fails on its own. */
  async bulk(input: BulkBook, now: Date = new Date()) {
    const results: Array<{ orderNumber: string; ok: boolean; awb?: string; courier?: string; error?: string }> = [];
    for (const row of input.rows) {
      try {
        const s = await this.book({ ...row, idempotencyKey: `${input.batchKey}:${row.orderNumber}` }, now);
        results.push({ orderNumber: row.orderNumber, ok: true, awb: s.awb, courier: s.courierName });
      } catch (e) {
        results.push({ orderNumber: row.orderNumber, ok: false, error: (e as Error).message });
      }
    }
    return { booked: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

  /**
   * One open issue per failing courier connection: a new failure is added to it
   * rather than opening another. The issue engine gives it to the courier's
   * account manager and reminds them until it is fixed.
   */
  /** A courier that did not answer: one case per order, so nobody books it again before checking. */
  private async bookingUnknown(brandId: string, e: BookingError, orderNumber: string, now: Date) {
    const order = await this.prisma.order.findUnique({ where: { brandId_orderNumber: { brandId, orderNumber } }, select: { id: true } });
    const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'BOOKING_UNKNOWN', courierCode: e.courierCode, title: { contains: `#${orderNumber}` }, resolvedAt: null } });
    if (open) return;
    await this.prisma.redFlag.create({
      data: {
        brandId, orderId: order?.id ?? null, courierCode: e.courierCode, type: 'BOOKING_UNKNOWN', severity: 'CRITICAL',
        title: `#${orderNumber}: ${e.courierName} did not answer the booking`,
        message: `${e.reason}. The booking may exist at ${e.courierName}. Check their panel: if an AWB was made, cancel it or keep it; then book again here.`,
        action: `Check #${orderNumber} in the ${e.courierName} panel`,
        ownerId: (await this.brands.ownerFor('OPS'))?.id, dueAt: new Date(now.getTime() + 2 * 3600_000), createdAt: now,
      },
    });
  }

  /** An AWB the courier made that we could not save: cancelled at the courier, or a case to do it by hand. */
  private async orphanAwb(brandId: string, courierName: string, courierCode: string, awb: string, orderNumber: string, cancelled: boolean, why: string, now: Date) {
    await this.prisma.redFlag.create({
      data: {
        brandId, courierCode, type: 'ORPHAN_AWB', severity: cancelled ? 'WARNING' : 'CRITICAL',
        title: cancelled ? `AWB ${awb} cancelled: our save failed` : `AWB ${awb} is live at ${courierName} but not saved here`,
        message: `Order #${orderNumber}: ${courierName} made AWB ${awb}, then saving it failed (${why.slice(0, 160)}). ${cancelled ? 'It was cancelled at the courier.' : 'The cancel also failed: cancel it in the courier panel so it is not picked up or billed.'}`,
        action: cancelled ? 'Book the order again' : `Cancel AWB ${awb} at ${courierName}`,
        ownerId: (await this.brands.ownerFor('OPS'))?.id, dueAt: new Date(now.getTime() + 2 * 3600_000), createdAt: now,
        ...(cancelled ? { resolvedAt: now, outcome: 'Cancelled at the courier' } : {}),
      },
    });
  }

  private async bookingFailed(brandId: string, e: BookingError, orderNumber: string, now: Date) {
    const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'BOOKING_FAILED', courierCode: e.courierCode, resolvedAt: null } });
    if (open) {
      await this.prisma.issueEvent.create({
        data: { flagId: open.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `Failed again for order #${orderNumber}: ${e.reason}`, createdAt: now },
      });
      return;
    }
    const owner = await this.brands.ownerFor('OPS');
    await this.prisma.redFlag.create({
      data: {
        brandId,
        courierCode: e.courierCode,
        type: 'BOOKING_FAILED',
        severity: 'CRITICAL',
        title: `${e.courierName} bookings failing`,
        message: `${e.reason} · first seen on order #${orderNumber}. Orders are going to the next courier meanwhile.`,
        action: 'Get the courier to fix the connection',
        dueAt: new Date(now.getTime() + 4 * 3600_000),
        ownerId: owner?.id,
        createdAt: now,
      },
    });
  }

  async summary(id: string) {
    const s = await this.prisma.shipment.findUnique({
      where: { id },
      include: { courier: true, pickup: true, order: true },
    });
    if (!s) throw new NotFoundException('Shipment not found');
    return {
      id: s.id,
      orderNumber: s.order.orderNumber,
      courierCode: s.courierCode,
      courierName: s.courier.name,
      mode: s.isDemo ? 'DEMO' : 'LIVE',
      awb: s.awb,
      chargedAmount: Number(s.chargedAmount),
      chargedWeightGrams: s.chargedWeightG,
      expectedDelivery: s.expectedDelivery,
      pickupSlot: s.pickup ? { start: s.pickup.slotStart, end: s.pickup.slotEnd, label: slotLabel(s.pickup.slotStart) } : null,
      labelUrl: `/api/shipments/${s.id}/label.pdf`,
    };
  }

  /** Every shipment, plus orders not booked yet, as journey-board cards. */
  async board() {
    const brandId = await this.brands.currentBrandId();
    const [shipments, unbooked] = await Promise.all([
      this.prisma.shipment.findMany({
        // Finished parcels only from the last 7 days, so the board stays fast; the Orders list has the rest.
        where: {
          brandId,
          OR: [
            { status: { notIn: ['CANCELLED', 'DELIVERED', 'RTO_DELIVERED'] } },
            { status: { in: ['DELIVERED', 'RTO_DELIVERED'] }, lastScanAt: { gte: new Date(Date.now() - 7 * 24 * 3600_000) } },
          ],
        },
        include: {
          order: { include: { pickupWarehouse: true } },
          courier: true,
          pickup: true,
          redFlags: { where: { resolvedAt: null }, include: { owner: true }, orderBy: { createdAt: 'desc' } },
          events: { orderBy: { occurredAt: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.findMany({
        where: { brandId, status: { not: 'CANCELLED' }, shipments: { none: { status: { not: 'CANCELLED' } } } },
        include: { pickupWarehouse: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const pickupFlags = await this.prisma.redFlag.findMany({
      where: { brandId, resolvedAt: null, pickupId: { not: null } },
      include: { owner: true },
    });

    const cards = shipments.map((s) => {
      const flag = s.redFlags[0] ?? pickupFlags.find((f) => f.pickupId === s.pickupId) ?? null;
      const lane = laneFor({
        status: s.status,
        pickupStatus: s.pickup?.status,
        openFlag: flag,
        slotLabel: s.pickup ? slotLabel(s.pickup.slotStart) : null,
        lastScanPlace: s.events[0]?.location,
        courier: s.courier.name,
      });
      const owner = flag?.owner?.name ?? 'Ops Executive';
      return {
        id: s.id,
        orderNumber: s.order.orderNumber,
        brand: s.order.productBrand ?? 'D2C',
        product: itemName(s.order.items),
        customer: s.order.customerName,
        phone: maskPhone(s.order.customerPhone),
        city: s.order.city,
        pincode: s.order.pincode,
        payment: s.order.paymentMode === 'COD' ? 'COD' : 'Prepaid',
        amount: Number(s.order.orderValue),
        collect: Number(s.order.codAmount),
        advance: Number(s.order.codAdvance),
        advanceStatus: s.order.advanceStatus,
        vendor: s.order.pickupWarehouse.name,
        courier: s.courier.name,
        awb: s.awb,
        isDemo: s.isDemo,
        status: s.status,
        ...lane,
        owner: initials(owner),
        ownerName: owner,
        labelUrl: `/api/shipments/${s.id}/label.pdf`,
        createdAt: s.createdAt,
      };
    });
    const pending = unbooked.map((o) => ({
      id: `order-${o.id}`,
      orderNumber: o.orderNumber,
      brand: o.productBrand ?? 'D2C',
      product: itemName(o.items),
      customer: o.customerName,
      phone: maskPhone(o.customerPhone),
      city: o.city,
      pincode: o.pincode,
      payment: o.paymentMode === 'COD' ? 'COD' : 'Prepaid',
      amount: Number(o.orderValue),
      collect: Number(o.codAmount),
      advance: Number(o.codAdvance),
      advanceStatus: o.advanceStatus,
      vendor: o.pickupWarehouse.name,
      courier: null,
      awb: null,
      isDemo: false,
      status: 'UNBOOKED',
      ...laneFor({ status: 'UNBOOKED' }),
      owner: 'OE',
      ownerName: 'Ops Executive',
      labelUrl: null,
      createdAt: o.createdAt,
    }));
    return [...cards, ...pending];
  }

  async warehouses() {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.warehouse.findMany({
      where: { brandId },
      select: { code: true, name: true, city: true, pincode: true, cluster: true, opensAt: true, closesAt: true, saturdayClosesAt: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((w) => ({ ...w, hours: hoursLabel(w) }));
  }

  /** Orders created today (IST) vs. shipped, by our brand. */
  async brandsToday(now: Date = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const orders = await this.prisma.order.findMany({
      where: { brandId, createdAt: { gte: istDayStart(now) } },
      include: { shipments: { select: { status: true } } },
    });
    const byBrand = new Map<string, { orders: number; shipped: number }>();
    for (const o of orders) {
      const key = o.productBrand ?? 'D2C';
      const row = byBrand.get(key) ?? { orders: 0, shipped: 0 };
      row.orders++;
      if (o.shipments.some((s) => !['BOOKED', 'PICKUP_SCHEDULED', 'CANCELLED'].includes(s.status))) row.shipped++;
      byBrand.set(key, row);
    }
    return [...byBrand.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.orders - a.orders);
  }
}

function itemName(items: unknown): string {
  const first = Array.isArray(items) ? (items[0] as { name?: string } | undefined) : undefined;
  return first?.name ?? 'Order items';
}

function maskPhone(phone: string): string {
  return phone.length === 10 ? `${phone.slice(0, 2)}xxxxxx${phone.slice(-2)}` : phone;
}

/** E2: the later of the courier's own date and booking time plus its slow-case days here (rounded up). */
export function promiseFrom(courierDate: Date | null | undefined, daysSlow: number | null, now: Date): Date | null {
  if (daysSlow == null) return courierDate ?? null;
  const ours = new Date(now.getTime() + Math.ceil(daysSlow) * 86_400_000);
  return !courierDate || ours > courierDate ? ours : courierDate;
}

/** A6: 24 h more for unplanned areas, where finding the door takes longer. */
export function withZoneDay(d: Date | null, addressLine: string): Date | null {
  return d && zoneType(addressLine) === 'UNPLANNED' ? new Date(d.getTime() + 86_400_000) : d;
}

/** M28: insurance on a parcel above the courier's claim limit: 1% of the declared value, at least ₹20. */
export const insuranceFee = (value: number) => Math.max(20, Math.round(value * 0.01));
