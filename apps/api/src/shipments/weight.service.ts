import { Injectable } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { CouriersService } from '../couriers/couriers.service.js';
import { BillingService } from '../billing/billing.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Days a courier accepts a weight dispute after it bills (most: 7). */
const DISPUTE_DAYS = () => Number(process.env.WEIGHT_DISPUTE_DAYS ?? 7);
const kg = (g: number) => `${Math.round(g / 10) / 100} kg`;
const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export interface WeightRow {
  awb: string;
  weightG: number;
  extra?: number;
}

/** The courier's weight file: AWB, billed weight (kg or g), extra charge (optional). Header optional. */
export function parseWeightFile(csv: string): { rows: WeightRow[]; errors: string[] } {
  const lines = csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const rows: WeightRow[] = [];
  const errors: string[] = [];
  let cols = { awb: 0, weight: 1, extra: 2 };
  lines.forEach((line, i) => {
    const cells = line.split(/[,\t;]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (i === 0 && cells.some((c) => /awb|waybill/i.test(c))) {
      const at = (re: RegExp) => cells.findIndex((c) => re.test(c));
      cols = { awb: at(/awb|waybill/i), weight: at(/weight/i), extra: at(/extra|charge|amount|diff/i) };
      return;
    }
    const awb = cells[cols.awb];
    const w = Number(cells[cols.weight]);
    if (!awb || !Number.isFinite(w) || w <= 0) return void errors.push(`Line ${i + 1}: needs an AWB and a weight`);
    // Under 100 is kilograms (1.5), above is grams (1500).
    const extra = cols.extra >= 0 ? Number(cells[cols.extra]) : NaN;
    rows.push({ awb, weightG: Math.round(w < 100 ? w * 1000 : w), ...(Number.isFinite(extra) && extra > 0 ? { extra } : {}) });
  });
  return { rows, errors };
}

/**
 * Weight disputes: couriers bill a higher weight than we declared, and most
 * brands just pay it. Each overcharge becomes a case for finance with the
 * dispute already written: declared weight and box, the volumetric weight, and
 * the vendor's photo of the packed parcel on the scale, before the courier's
 * dispute window closes.
 */
@Injectable()
export class WeightService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly couriers: CouriersService,
    private readonly billing: BillingService,
  ) {}

  async importFile(csv: string, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const { rows, errors } = parseWeightFile(csv);
    const owner = await this.brands.ownerFor('FINANCE');
    const outcomes: { awb: string; result: string }[] = [];
    let disputes = 0;
    let extraTotal = 0;
    for (const r of rows) {
      const s = await this.prisma.shipment.findFirst({
        where: { brandId, awb: r.awb },
        include: { order: { include: { pickupWarehouse: true } }, photos: { select: { id: true } } },
      });
      if (!s) {
        outcomes.push({ awb: r.awb, result: 'Not one of our AWBs' });
        continue;
      }
      const o = s.order;
      const quote = (weightGrams: number) =>
        this.couriers.get(s.courierCode).quote({
          originPincode: o.pickupWarehouse.pincode,
          destinationPincode: o.pincode,
          weightGrams,
          lengthCm: o.lengthCm,
          breadthCm: o.breadthCm,
          heightCm: o.heightCm,
          paymentMode: o.paymentMode,
          codAmount: Number(o.codAmount),
        });
      // Billed at or under what we declared (same slab): nothing to dispute.
      const ours = quote(o.weightGrams);
      const theirs = quote(r.weightG);
      const extra = Math.round((r.extra ?? Math.max(0, theirs.total - ours.total)) * 100) / 100;
      await this.prisma.shipment.update({ where: { id: s.id }, data: { courierWeightG: r.weightG, weightExtra: extra > 0 ? extra : null } });
      if (r.weightG <= s.chargedWeightG || extra <= 0) {
        outcomes.push({ awb: r.awb, result: 'Billed as declared' });
        continue;
      }
      // A brand on our courier contract pays the courier's weight charge; the dispute below can win it back.
      await this.billing.chargeWeight(brandId, s, extra, now);
      const open = await this.prisma.redFlag.findFirst({ where: { shipmentId: s.id, type: 'WEIGHT_DISPUTE', resolvedAt: null } });
      if (open) {
        outcomes.push({ awb: r.awb, result: 'Already disputed' });
        continue;
      }
      const vol = Math.round((o.lengthCm * o.breadthCm * o.heightCm) / 5);
      const photo = s.photos.length > 0 || s.packingProofUrls.length > 0;
      const claim =
        `Weight dispute, AWB ${s.awb} (order #${o.orderNumber}): billed ${kg(r.weightG)}; we declared ${kg(o.weightGrams)}, box ${o.lengthCm}×${o.breadthCm}×${o.heightCm} cm (volumetric ${kg(vol)}).` +
        (photo ? ' Photo of the packed parcel on the scale attached.' : '') +
        ` Please reverse ${rupees(extra)}.`;
      await this.prisma.redFlag.create({
        data: {
          brandId,
          shipmentId: s.id,
          orderId: o.id,
          courierCode: s.courierCode,
          type: 'WEIGHT_DISPUTE',
          severity: extra >= 100 ? 'CRITICAL' : 'WARNING',
          ownerId: owner?.id,
          waitingOn: 'OURS',
          waitingSince: now,
          createdAt: now,
          title: `Overcharged ${rupees(extra)} on weight · AWB ${s.awb}`,
          message: photo ? claim : `${claim} No photo of the packed parcel yet: ask ${o.pickupWarehouse.name} for one, or this dispute is usually lost.`,
          action: 'Send this dispute to the courier',
          dueAt: new Date(now.getTime() + DISPUTE_DAYS() * 24 * 3_600_000),
        },
      });
      disputes++;
      extraTotal += extra;
      outcomes.push({ awb: r.awb, result: `Dispute opened: ${rupees(extra)} extra${photo ? ', photo proof' : ', no photo'}` });
    }
    return { rows: rows.length, matched: outcomes.filter((x) => x.result !== 'Not one of our AWBs').length, disputes, extra: Math.round(extraTotal * 100) / 100, errors, outcomes };
  }

  /** Money view: what couriers overcharged, what we got back, what is still open. */
  async summary(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - 30 * 24 * 3_600_000);
    const flags = await this.prisma.redFlag.findMany({
      where: { brandId, type: 'WEIGHT_DISPUTE', createdAt: { gte: since } },
      select: { resolvedAt: true, outcome: true, shipment: { select: { weightExtra: true } } },
    });
    const sum = (xs: typeof flags) => Math.round(xs.reduce((a, f) => a + Number(f.shipment?.weightExtra ?? 0), 0));
    const won = flags.filter((f) => f.resolvedAt && /won|reversed/i.test(f.outcome ?? ''));
    const open = flags.filter((f) => !f.resolvedAt);
    return { days: 30, overcharged: sum(flags), recovered: sum(won), open: open.length, openAmount: sum(open) };
  }
}
