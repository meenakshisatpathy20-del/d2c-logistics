import { BadRequestException, Injectable } from '@nestjs/common';
import { CodService } from '../cod/cod.service.js';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 24 * 3_600_000;
const r = (n: number) => Math.round(n);

/**
 * What the platform saved or protected in a period, each figure counted from real records:
 * the aggregator fee not paid on parcels booked direct, and money held back or chased by the checks.
 */
@Injectable()
export class SavingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly cod: CodService,
  ) {}

  async savings(days = 30, now = new Date()) {
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new BadRequestException('days must be 1 to 365');
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - days * DAY);
    const brand = await this.prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { aggregatorFee: true } });
    const fee = Number(brand.aggregatorFee);

    const [parcels, held, weight, rto, cod] = await Promise.all([
      this.prisma.shipment.count({ where: { brandId, status: { not: 'CANCELLED' }, createdAt: { gte: since, lte: now } } }),
      // Paid to a wrong QR or refunded: the guard held the booking, so the goods did not leave for free.
      this.prisma.order.findMany({ where: { brandId, paymentStatus: { in: ['MISMATCH', 'REFUNDED'] }, createdAt: { gte: since, lte: now }, shipments: { none: {} } }, select: { orderValue: true } }),
      this.prisma.redFlag.findMany({ where: { brandId, type: 'WEIGHT_DISPUTE', createdAt: { gte: since, lte: now } }, select: { resolvedAt: true, outcome: true, shipment: { select: { weightExtra: true } } } }),
      this.prisma.redFlag.findMany({ where: { brandId, type: 'RTO_DAMAGED', createdAt: { gte: since, lte: now } }, select: { shipment: { select: { order: { select: { orderValue: true } } } } } }),
      this.cod.status(now),
    ]);

    const extra = (xs: typeof weight) => r(xs.reduce((a, f) => a + Number(f.shipment?.weightExtra ?? 0), 0));
    const lines = [
      {
        key: 'FEE',
        label: 'Aggregator fee avoided',
        amount: r(parcels * fee),
        count: parcels,
        how: fee > 0 ? `${parcels} parcels booked direct × ₹${fee} per parcel the aggregator charged` : 'Set the per-parcel fee you paid the aggregator to count this',
        kind: 'SAVED' as const,
      },
      {
        key: 'PAYMENT',
        label: 'Unpaid orders held',
        amount: r(held.reduce((a, o) => a + Number(o.orderValue), 0)),
        count: held.length,
        how: 'Wrong-QR or refunded payments stopped before the parcel shipped',
        kind: 'PROTECTED' as const,
      },
      {
        key: 'COD',
        label: 'COD chased from couriers',
        amount: r(cod.totals.SHORT.amount + cod.totals.OVERDUE.amount),
        count: cod.totals.SHORT.count + cod.totals.OVERDUE.count,
        how: 'Cash collected on delivery but paid short or late, matched order by order',
        kind: 'PROTECTED' as const,
      },
      {
        key: 'WEIGHT',
        label: 'Weight overcharges caught',
        amount: extra(weight),
        count: weight.length,
        how: `Courier billed more weight than we shipped; ₹${extra(weight.filter((f) => f.resolvedAt && /won|reversed/i.test(f.outcome ?? '')))} already reversed`,
        kind: 'PROTECTED' as const,
      },
      {
        key: 'RTO',
        label: 'Damaged-return claims',
        amount: r(rto.reduce((a, f) => a + Number(f.shipment?.order.orderValue ?? 0), 0)),
        count: rto.length,
        how: 'Returns that came back damaged, wrong or empty, claimed from the courier',
        kind: 'PROTECTED' as const,
      },
    ];
    const saved = lines.filter((l) => l.kind === 'SAVED').reduce((a, l) => a + l.amount, 0);
    const protectedAmt = lines.filter((l) => l.kind === 'PROTECTED').reduce((a, l) => a + l.amount, 0);
    return { days, since, fee, saved, protected: protectedAmt, total: saved + protectedAmt, lines };
  }

  async setFee(fee: number) {
    if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 || fee > 10_000) throw new BadRequestException('fee must be 0 to 10000');
    const brandId = await this.brands.currentBrandId();
    await this.prisma.brand.update({ where: { id: brandId }, data: { aggregatorFee: fee } });
    return { fee };
  }
}
