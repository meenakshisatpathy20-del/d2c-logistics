import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { BrandService } from '../common/brand.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Tx = Prisma.TransactionClient;
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const money = (n: number) => Math.round(n * 100) / 100;

export const RechargeSchema = z.object({
  amount: z.number().positive().max(10_000_000),
  reference: z.string().trim().min(4, 'Enter the bank reference (UTR)').max(60),
  note: z.string().trim().max(200).optional(),
});
export const CodPayoutSchema = z.object({
  amount: z.number().positive().max(10_000_000),
  method: z.enum(['BANK', 'WALLET']),
  reference: z.string().trim().max(60).optional(),
});

/**
 * Brands that ship on our courier contracts pay from a prepaid wallet, as on
 * any shipping platform: each parcel is charged its freight plus our fee when
 * it is booked, given back if cancelled before pickup, and extra weight the
 * courier bills is passed on with its proof. The COD we collect for a brand is
 * paid out to it (bank or wallet) once the courier has paid us. Our own brand
 * pays couriers directly, so billing is off for it.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  private async brand(brandId: string, tx: Tx | PrismaService = this.prisma) {
    return tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { id: true, name: true, billing: true, walletBalance: true, platformFee: true } });
  }

  /** Before calling the courier: is there money for this parcel? */
  async canBook(brandId: string, freight: number) {
    const b = await this.brand(brandId);
    if (!b.billing) return;
    const need = money(freight + Number(b.platformFee));
    if (Number(b.walletBalance) < need) {
      throw new BadRequestException(`Wallet balance ${rupees(Number(b.walletBalance))} is less than this parcel's ${rupees(need)} (freight ${rupees(freight)} + fee ${rupees(Number(b.platformFee))}). Recharge the wallet to book.`);
    }
  }

  private async entry(tx: Tx, brandId: string, kind: string, amount: number, data: { shipmentId?: string; reference?: string; note?: string; createdBy?: string; now?: Date }) {
    const b = await tx.brand.update({ where: { id: brandId }, data: { walletBalance: { increment: amount } }, select: { walletBalance: true } });
    return tx.walletEntry.create({
      data: { brandId, kind, amount, balanceAfter: b.walletBalance, shipmentId: data.shipmentId, reference: data.reference, note: data.note, createdBy: data.createdBy, createdAt: data.now },
    });
  }

  /** In the booking's own transaction: the parcel's freight and our fee. */
  async chargeShipment(tx: Tx, brandId: string, shipment: { id: string; awb: string; chargedAmount: number }, courierName: string, now: Date) {
    const b = await this.brand(brandId, tx);
    if (!b.billing) return;
    const total = money(shipment.chargedAmount + Number(b.platformFee));
    await this.entry(tx, brandId, 'SHIPMENT', -total, { shipmentId: shipment.id, note: `${courierName} ${shipment.awb}: freight ${rupees(shipment.chargedAmount)} + fee ${rupees(Number(b.platformFee))}`, now });
  }

  /** In the cancel's own transaction: everything charged for the parcel comes back. */
  async refundShipment(tx: Tx, brandId: string, shipment: { id: string; awb: string }, now: Date) {
    const b = await this.brand(brandId, tx);
    if (!b.billing) return;
    const charged = await tx.walletEntry.aggregate({ where: { shipmentId: shipment.id }, _sum: { amount: true } });
    const back = -Number(charged._sum.amount ?? 0);
    if (back > 0) await this.entry(tx, brandId, 'CANCEL_REFUND', back, { shipmentId: shipment.id, note: `Cancelled before pickup: ${shipment.awb}`, now });
  }

  /** Extra freight the courier billed for a higher weight, passed on once (the dispute stays open for a credit). */
  async chargeWeight(brandId: string, shipment: { id: string; awb: string }, extra: number, now: Date) {
    const b = await this.brand(brandId);
    if (!b.billing || extra <= 0) return;
    if (await this.prisma.walletEntry.findFirst({ where: { shipmentId: shipment.id, kind: 'WEIGHT_EXTRA' } })) return;
    await this.prisma.$transaction((tx) => this.entry(tx, brandId, 'WEIGHT_EXTRA', -money(extra), { shipmentId: shipment.id, note: `Courier weight charge on ${shipment.awb} (disputed with photo proof; credited back if won)`, now }));
  }

  /** A weight dispute won (or the charge reversed): the brand gets the weight charge back, once. */
  async creditWeight(shipmentId: string, now: Date) {
    const charged = await this.prisma.walletEntry.findFirst({ where: { shipmentId, kind: 'WEIGHT_EXTRA' } });
    if (!charged || (await this.prisma.walletEntry.findFirst({ where: { shipmentId, kind: 'WEIGHT_CREDIT' } }))) return;
    await this.prisma.$transaction((tx) => this.entry(tx, charged.brandId, 'WEIGHT_CREDIT', -Number(charged.amount), { shipmentId, note: 'Weight dispute won: charge given back', now }));
  }

  /** Only our own team runs the platform's money. */
  private async platform(actor: { brandId: string; role: string }) {
    if (!['ADMIN', 'FINANCE'].includes(actor.role) || actor.brandId !== (await this.brands.homeBrandId())) throw new ForbiddenException('Only the platform team can do this');
  }

  /** Money the brand sent us, into its wallet. */
  async recharge(actor: { id: string; brandId: string; role: string }, brandId: string, input: z.infer<typeof RechargeSchema>, now = new Date()) {
    await this.platform(actor);
    const b = await this.prisma.brand.findUnique({ where: { id: brandId } });
    if (!b) throw new NotFoundException('Brand not found');
    if (await this.prisma.walletEntry.findFirst({ where: { brandId, kind: 'RECHARGE', reference: input.reference } })) throw new BadRequestException('This reference is already added');
    await this.prisma.$transaction((tx) => this.entry(tx, brandId, 'RECHARGE', money(input.amount), { reference: input.reference, note: input.note, createdBy: actor.id, now }));
    return this.wallet(brandId);
  }

  /** COD for the brand: what customers paid, what the couriers have paid us, and what we still owe the brand. */
  async cod(brandId: string) {
    const delivered = await this.prisma.shipment.findMany({
      where: { brandId, status: 'DELIVERED', order: { paymentMode: 'COD' } },
      select: { id: true, order: { select: { orderValue: true, codAdvance: true } } },
    });
    const due = (s: (typeof delivered)[number]) => Number(s.order.orderValue) - Number(s.order.codAdvance ?? 0);
    const remitted = new Set((await this.prisma.codRemittance.findMany({ where: { brandId, shipmentId: { in: delivered.map((s) => s.id) } }, select: { shipmentId: true } })).map((r) => r.shipmentId));
    const collected = money(delivered.reduce((a, s) => a + due(s), 0));
    const received = money(delivered.filter((s) => remitted.has(s.id)).reduce((a, s) => a + due(s), 0));
    const paidOut = money(Number((await this.prisma.codPayout.aggregate({ where: { brandId }, _sum: { amount: true } }))._sum.amount ?? 0));
    return { collected, withCourier: money(collected - received), received, paidOut, payable: money(received - paidOut) };
  }

  /** Pay the brand its COD: by bank transfer (with the UTR) or into its wallet. Never more than the couriers have paid us. */
  async payCod(actor: { id: string; brandId: string; role: string }, brandId: string, input: z.infer<typeof CodPayoutSchema>, now = new Date()) {
    await this.platform(actor);
    if (input.method === 'BANK' && !input.reference) throw new BadRequestException('Enter the bank reference (UTR) of the transfer');
    const c = await this.cod(brandId);
    if (input.amount > c.payable + 0.001) throw new BadRequestException(`Only ${rupees(c.payable)} has come in from the couriers for this brand`);
    const reference = input.reference ?? `WALLET-${now.getTime()}`;
    await this.prisma.$transaction(async (tx) => {
      await tx.codPayout.create({ data: { brandId, amount: money(input.amount), method: input.method, reference, createdBy: actor.id, createdAt: now } });
      if (input.method === 'WALLET') await this.entry(tx, brandId, 'COD_TO_WALLET', money(input.amount), { reference, note: 'COD paid into the wallet', createdBy: actor.id, now });
    });
    return { ...(await this.cod(brandId)), wallet: await this.wallet(brandId) };
  }

  /** The brand's own wallet and its last entries. */
  async wallet(brandId?: string) {
    const id = brandId ?? (await this.brands.currentBrandId());
    const b = await this.brand(id);
    const entries = await this.prisma.walletEntry.findMany({ where: { brandId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
    return {
      brand: b.name,
      billing: b.billing,
      balance: Number(b.walletBalance),
      platformFee: Number(b.platformFee),
      entries: entries.map((e) => ({ id: e.id, kind: e.kind, amount: Number(e.amount), balanceAfter: Number(e.balanceAfter), note: e.note, reference: e.reference, at: e.createdAt })),
      cod: await this.cod(id),
    };
  }

  /** Every billed brand: wallet, COD owed to it, parcels this month. For our team. */
  async overview(actor: { brandId: string; role: string }) {
    await this.platform(actor);
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const brands = await this.prisma.brand.findMany({ where: { billing: true }, orderBy: { createdAt: 'asc' } });
    return Promise.all(
      brands.map(async (b) => {
        const spent = await this.prisma.walletEntry.aggregate({ where: { brandId: b.id, kind: { in: ['SHIPMENT', 'CANCEL_REFUND', 'WEIGHT_EXTRA', 'WEIGHT_CREDIT'] }, createdAt: { gte: since } }, _sum: { amount: true } });
        const parcels = await this.prisma.shipment.count({ where: { brandId: b.id, createdAt: { gte: since } } });
        const billed = await this.prisma.walletEntry.count({ where: { brandId: b.id, kind: 'SHIPMENT', createdAt: { gte: since } } });
        const refunded = await this.prisma.walletEntry.count({ where: { brandId: b.id, kind: 'CANCEL_REFUND', createdAt: { gte: since } } });
        return { id: b.id, name: b.name, slug: b.slug, balance: Number(b.walletBalance), platformFee: Number(b.platformFee), parcels30d: parcels, billed30d: -Number(spent._sum.amount ?? 0), fees30d: money((billed - refunded) * Number(b.platformFee)), cod: await this.cod(b.id) };
      }),
    );
  }
}
