import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { BrandService } from '../common/brand.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Tx = Prisma.TransactionClient;
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const money = (n: number) => Math.round(n * 100) / 100;
const DAY = 24 * 60 * 60 * 1000;
/** Warn when the wallet covers fewer days of shipping than this. */
const LOW_DAYS = 3;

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
    return tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { id: true, name: true, billing: true, walletBalance: true, platformFee: true, graceCredit: true } });
  }

  /**
   * Before calling the courier: is there money for this parcel? A short wallet
   * does not stop a packed order: it books on the brand's grace credit and a
   * recharge case opens. Only past the grace credit does booking stop, with the
   * exact amount needed.
   */
  async canBook(brandId: string, freight: number) {
    const b = await this.brand(brandId);
    if (!b.billing) return { onGrace: false };
    const need = money(freight + Number(b.platformFee));
    const balance = Number(b.walletBalance);
    const grace = Number(b.graceCredit);
    if (balance - need < -grace) {
      const short = money(need - balance - grace);
      throw new BadRequestException(
        `Wallet balance ${rupees(balance)}${grace ? ` and the ${rupees(grace)} grace credit are` : ' is'} not enough for this parcel's ${rupees(need)} (freight ${rupees(freight)} + fee ${rupees(Number(b.platformFee))}). Add at least ${rupees(short)} to book; it counts as soon as the transfer's UTR is added.`,
      );
    }
    return { onGrace: balance < need };
  }

  /**
   * After a charge: warn a few days before the money runs out (from the last 7
   * days' spend), and say so plainly when a booking went on grace credit. One
   * open case per brand, updated as the balance moves.
   */
  private async lowBalance(tx: Tx, brandId: string, now: Date) {
    const b = await this.brand(brandId, tx);
    const balance = Number(b.walletBalance);
    const week = await tx.walletEntry.aggregate({ where: { brandId, kind: { in: ['SHIPMENT', 'WEIGHT_EXTRA'] }, createdAt: { gte: new Date(now.getTime() - 7 * DAY) } }, _sum: { amount: true } });
    const perDay = -Number(week._sum.amount ?? 0) / 7;
    const daysLeft = perDay > 0 ? Math.max(0, balance) / perDay : Infinity;
    const open = await tx.redFlag.findFirst({ where: { brandId, type: 'WALLET_LOW', resolvedAt: null } });
    if (balance >= 0 && daysLeft >= LOW_DAYS) return;
    const title = balance < 0 ? `Wallet at ${rupees(balance)}: shipping on grace credit` : `Wallet ${rupees(balance)}: about ${Math.max(1, Math.floor(daysLeft))} day${Math.floor(daysLeft) === 1 ? '' : 's'} of shipping left`;
    const message = `${balance < 0 ? `Bookings are going on the ${rupees(Number(b.graceCredit))} grace credit (${rupees(money(Number(b.graceCredit) + balance))} of it left). ` : ''}At the last 7 days' pace (${rupees(money(perDay))} a day) recharge soon so packed orders keep shipping. A transfer counts as soon as its UTR is added.`;
    const data = { title, message, severity: balance < 0 ? ('CRITICAL' as const) : ('WARNING' as const) };
    if (open) await tx.redFlag.update({ where: { id: open.id }, data });
    else {
      const owner = await this.brands.ownerFor('FINANCE', brandId);
      await tx.redFlag.create({ data: { brandId, type: 'WALLET_LOW', ...data, action: 'Recharge the wallet and add the UTR', ownerId: owner?.id, waitingOn: 'OURS', waitingSince: now, dueAt: new Date(now.getTime() + DAY), createdAt: now } });
    }
  }

  private async entry(tx: Tx, brandId: string, kind: string, amount: number, data: { shipmentId?: string; reference?: string; note?: string; createdBy?: string; now?: Date; onceKey?: string }) {
    // The entry first: a once-only entry that already exists stops here, before the balance moves.
    const e = await tx.walletEntry.create({
      data: { brandId, kind, amount, balanceAfter: 0, shipmentId: data.shipmentId, reference: data.reference, note: data.note, createdBy: data.createdBy, onceKey: data.onceKey, createdAt: data.now },
    });
    const b = await tx.brand.update({ where: { id: brandId }, data: { walletBalance: { increment: amount } }, select: { walletBalance: true } });
    return tx.walletEntry.update({ where: { id: e.id }, data: { balanceAfter: b.walletBalance } });
  }

  /** A once-only entry that is already there (P2002 on onceKey): the money moved before, so nothing moves now. */
  private static already(e: unknown) {
    return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
  }

  /** In the booking's own transaction: the parcel's freight and our fee. */
  async chargeShipment(tx: Tx, brandId: string, shipment: { id: string; awb: string; chargedAmount: number }, courierName: string, now: Date) {
    const b = await this.brand(brandId, tx);
    if (!b.billing) return;
    const total = money(shipment.chargedAmount + Number(b.platformFee));
    const e = await this.entry(tx, brandId, 'SHIPMENT', -total, { shipmentId: shipment.id, note: `${courierName} ${shipment.awb}: freight ${rupees(shipment.chargedAmount)} + fee ${rupees(Number(b.platformFee))}`, now });
    // Audit L3: checked again inside the booking's transaction, so parallel bookings never pass the grace credit together.
    if (Number(e.balanceAfter) < -Number(b.graceCredit)) {
      throw new BadRequestException(`Wallet balance and the ${rupees(Number(b.graceCredit))} grace credit are used up by bookings made at the same time. Add money to book this parcel.`);
    }
    await this.lowBalance(tx, brandId, now);
  }

  /** A parcel moved to another courier before pickup: the brand pays (or gets back) the difference. */
  async courierChanged(brandId: string, s: { id: string; oldAwb: string; newAwb: string }, oldCharge: number, newCharge: number, what: string, now: Date) {
    const b = await this.brand(brandId);
    const diff = money(newCharge - oldCharge);
    if (!b.billing || !diff) return;
    await this.prisma.$transaction((tx) => this.entry(tx, brandId, 'COURIER_CHANGE', -diff, { shipmentId: s.id, note: `${what}: ${s.oldAwb} to ${s.newAwb}, freight ${rupees(oldCharge)} to ${rupees(newCharge)}`, now }));
  }

  /** In the cancel's own transaction: everything charged for the parcel comes back. */
  async refundShipment(tx: Tx, brandId: string, shipment: { id: string; awb: string }, now: Date) {
    const b = await this.brand(brandId, tx);
    if (!b.billing) return;
    // Audit H1: the brand's row is locked, so two refunds for one parcel cannot both read the same charges.
    await tx.$queryRaw`SELECT 1 FROM "Brand" WHERE id = ${brandId} FOR UPDATE`;
    const charged = await tx.walletEntry.aggregate({ where: { shipmentId: shipment.id }, _sum: { amount: true } });
    const back = -Number(charged._sum.amount ?? 0);
    if (back > 0) await this.entry(tx, brandId, 'CANCEL_REFUND', back, { shipmentId: shipment.id, note: `Cancelled before pickup: ${shipment.awb}`, now, onceKey: `CANCEL_REFUND:${shipment.id}` });
  }

  /** Extra freight the courier billed for a higher weight, passed on once (the dispute stays open for a credit). */
  async chargeWeight(brandId: string, shipment: { id: string; awb: string }, extra: number, now: Date) {
    const b = await this.brand(brandId);
    if (!b.billing || extra <= 0) return;
    if (await this.prisma.walletEntry.findFirst({ where: { shipmentId: shipment.id, kind: 'WEIGHT_EXTRA' } })) return;
    await this.prisma
      .$transaction((tx) => this.entry(tx, brandId, 'WEIGHT_EXTRA', -money(extra), { shipmentId: shipment.id, note: `Courier weight charge on ${shipment.awb}, after the dispute was decided`, now, onceKey: `WEIGHT_EXTRA:${shipment.id}` }))
      .catch((e) => { if (!BillingService.already(e)) throw e; });
  }

  /** A weight dispute won (or the charge reversed): the brand gets the weight charge back, once. */
  async creditWeight(shipmentId: string, now: Date) {
    const charged = await this.prisma.walletEntry.findFirst({ where: { shipmentId, kind: 'WEIGHT_EXTRA' } });
    if (!charged || (await this.prisma.walletEntry.findFirst({ where: { shipmentId, kind: 'WEIGHT_CREDIT' } }))) return;
    await this.prisma
      .$transaction((tx) => this.entry(tx, charged.brandId, 'WEIGHT_CREDIT', -Number(charged.amount), { shipmentId, note: 'Weight dispute won: charge given back', now, onceKey: `WEIGHT_CREDIT:${shipmentId}` }))
      .catch((e) => { if (!BillingService.already(e)) throw e; });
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
    // Audit H2: one recharge per UTR, enforced by the database, so a double submit cannot credit twice.
    const e = await this.prisma
      .$transaction((tx) => this.entry(tx, brandId, 'RECHARGE', money(input.amount), { reference: input.reference, note: input.note, createdBy: actor.id, now, onceKey: `RECHARGE:${brandId}:${input.reference.trim().toUpperCase()}` }))
      .catch((err) => {
        if (BillingService.already(err)) throw new BadRequestException('This reference is already added');
        throw err;
      });
    // Back in credit: the low-balance case closes with the transfer as its outcome.
    if (Number(e.balanceAfter) > 0) {
      await this.prisma.redFlag.updateMany({ where: { brandId, type: 'WALLET_LOW', resolvedAt: null }, data: { resolvedAt: now, outcome: `Recharged ${rupees(money(input.amount))} (UTR ${input.reference})`, waitingOn: null } });
    }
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
      graceCredit: Number(b.graceCredit),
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
