import { Injectable } from '@nestjs/common';
import { addressScore, type AddressScore } from '../common/address-score.js';
import { rtoRisk } from '../common/rto-risk.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;
const ENDED = ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'] as const;

export type RiskOrder = {
  id?: string;
  customerPhone: string;
  pincode: string;
  addressLine: string;
  city?: string | null;
  state?: string | null;
  paymentMode: 'PREPAID' | 'COD';
  orderValue: unknown;
  codAdvance?: unknown;
  items?: unknown;
  addressLat?: number | null;
  digipin?: string | null;
};

/**
 * D4, D6, D7: one place that scores an order's return risk and its address from our own history,
 * so booking, the order page and order intake always agree. Every point has a reason in plain words.
 */
@Injectable()
export class RiskService {
  constructor(private readonly prisma: PrismaService) {}

  async assess(brandId: string, o: RiskOrder, now = new Date()): Promise<{ risk: { score: number; reasons: string[] }; address: AddressScore }> {
    const since = new Date(now.getTime() - 180 * DAY);
    const notThis = o.id ? { id: { not: o.id } } : {};
    const firstItem = Array.isArray(o.items) ? (o.items[0] as { name?: string } | undefined)?.name : undefined;
    const [pastReturns, earlier, area, deliveredBefore, product] = await Promise.all([
      this.prisma.shipment.count({ where: { brandId, status: { in: ['RTO_INITIATED', 'RTO_DELIVERED'] }, order: { customerPhone: o.customerPhone, ...notThis } } }),
      this.prisma.order.count({ where: { brandId, customerPhone: o.customerPhone, ...notThis } }),
      this.prisma.shipment.groupBy({ by: ['status'], where: { brandId, createdAt: { gte: since }, status: { in: [...ENDED] }, order: { pincode: { startsWith: o.pincode.slice(0, 3) } } }, _count: true }),
      this.prisma.shipment.count({ where: { brandId, status: 'DELIVERED', order: { customerPhone: o.customerPhone, pincode: o.pincode, ...notThis } } }),
      firstItem
        ? this.prisma.shipment.groupBy({ by: ['status'], where: { brandId, createdAt: { gte: since }, status: { in: [...ENDED] }, order: { items: { array_contains: [{ name: firstItem }] } } }, _count: true })
        : Promise.resolve([] as { status: string; _count: number }[]),
    ]);
    const share = (rows: { status: string; _count: number }[]) => {
      const ended = rows.reduce((n, r) => n + r._count, 0);
      return ended >= 10 ? rows.filter((r) => r.status !== 'DELIVERED').reduce((n, r) => n + r._count, 0) / ended : null;
    };
    const address = addressScore({ addressLine: o.addressLine, city: o.city, state: o.state, pincode: o.pincode, hasPin: o.addressLat != null || !!o.digipin, deliveredBefore: deliveredBefore > 0 });
    const risk = rtoRisk({
      paymentMode: o.paymentMode,
      orderValue: Number(o.orderValue),
      codAdvance: Number(o.codAdvance ?? 0),
      pincode: o.pincode,
      addressLine: o.addressLine,
      pastReturns,
      areaReturnShare: share(area),
      newCustomer: earlier === 0,
      productReturnShare: share(product),
      addressScore: address.score,
      deliveredBefore: deliveredBefore > 0,
    });
    return { risk, address };
  }
}
