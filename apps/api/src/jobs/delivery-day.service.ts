import { Injectable } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { langOf, sendCustomerUpdate } from '../alerts/customer-updates.js';
import { BrandService } from '../common/brand.service.js';
import { istDateKey, istDayStart, istHour } from '../common/ist.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;
export const MORNING_HOUR_IST = 8;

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
        dayKey: istDateKey(now),
      });
      if (r) sent++;
    }
    return sent;
  }
}
