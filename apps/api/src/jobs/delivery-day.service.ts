import { Injectable } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { langOf, sendCustomerUpdate } from '../alerts/customer-updates.js';
import { BrandService } from '../common/brand.service.js';
import { istDateKey, istDayStart, istHour } from '../common/ist.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;
export const MORNING_HOUR_IST = 8;
export const EVENING_HOUR_IST = 18;
const RTO_HANDLING = 40;

/**
 * I5: a prepaid discount worth offering: at most half of what a return would cost us times the
 * chance it comes back, and never more than ₹30. Below ₹10 it is not worth asking.
 */
export function cappedDiscount(risk: number, freight: number): number | null {
  const saving = (Math.min(100, Math.max(0, risk)) / 100) * (2 * freight + RTO_HANDLING);
  const d = Math.min(30, Math.floor(saving / 2));
  return d >= 10 ? d : null;
}

/**
 * A4: at 8 am, every customer whose parcel is due today gets one message: will you be home,
 * share a location pin, or pick another day, with the COD amount to keep ready. Weak addresses
 * go first, because that is where a pin saves the attempt.
 */
@Injectable()
export class DeliveryDayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly alerts: AlertsService,
  ) {}

  async morning(now: Date, force = false) {
    if (!force && istHour(now) < MORNING_HOUR_IST) return 0;
    const brandId = await this.brands.currentBrandId();
    const start = istDayStart(now);
    const due = await this.prisma.shipment.findMany({
      where: {
        brandId,
        OR: [
          { status: 'OUT_FOR_DELIVERY' },
          { status: { in: ['IN_TRANSIT', 'NDR'] }, expectedDelivery: { gte: start, lt: new Date(start.getTime() + DAY) } },
        ],
      },
      include: { order: true, courier: true },
      orderBy: [{ order: { addressScore: { sort: 'asc', nulls: 'last' } } }, { createdAt: 'asc' }],
      take: 500,
    });
    let sent = 0;
    for (const s of due) {
      const r = await sendCustomerUpdate(this.alerts, {
        brandId, shipmentId: s.id, step: 'MORNING_CHECK', phone: s.order.customerPhone, orderNumber: s.order.orderNumber,
        courier: s.courier.name, cod: s.order.paymentMode === 'COD' ? Number(s.codDue ?? s.order.codAmount) : 0, now, lang: langOf(s.order),
        dayKey: istDateKey(now), email: s.order.customerEmail,
      });
      if (r) sent++;
    }
    return sent;
  }

  /**
   * I5 + I6: at 6 pm, parcels due tomorrow that are likely to fail (risk score 60 or more, or COD of
   * ₹1,000 or more) get one message: pick a time, the cash to keep ready, and for high-value COD in
   * an area where many come back, a capped discount to pay online instead. Never forced.
   */
  async evening(now: Date, force = false) {
    if (!force && istHour(now) < EVENING_HOUR_IST) return 0;
    const brandId = await this.brands.currentBrandId();
    const tomorrow = new Date(istDayStart(now).getTime() + DAY);
    const due = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: ['PICKED_UP', 'IN_TRANSIT'] }, expectedDelivery: { gte: tomorrow, lt: new Date(tomorrow.getTime() + DAY) } },
      include: { order: true, courier: true },
      take: 500,
    });
    let sent = 0;
    for (const s of due) {
      const cod = s.order.paymentMode === 'COD' ? Number(s.codDue ?? s.order.codAmount) : 0;
      const risk = s.order.rtoRisk ?? 0;
      if (risk < 60 && cod < 1000) continue;
      const discount = cod >= 1000 && risk >= 60 && process.env.PREPAID_DISCOUNT !== 'off' ? cappedDiscount(risk, Number(s.chargedAmount)) : null;
      const ok = await sendCustomerUpdate(this.alerts, {
        brandId, shipmentId: s.id, step: 'EVENING_BEFORE', phone: s.order.customerPhone, orderNumber: s.order.orderNumber,
        courier: s.courier.name, cod, discount, now, lang: langOf(s.order), dayKey: istDateKey(now), email: s.order.customerEmail,
      });
      if (ok) {
        sent++;
        if (discount) await this.prisma.auditLog.create({ data: { brandId, action: 'PREPAID_OFFER', entityType: 'Order', entityId: s.orderId, after: { area: s.order.pincode.slice(0, 3), discount, risk, via: 'EVENING_BEFORE' }, createdAt: now } });
      }
    }
    return sent;
  }
}
