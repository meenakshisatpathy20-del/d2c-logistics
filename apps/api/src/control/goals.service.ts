import { BadRequestException, Injectable } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { CodService } from '../cod/cod.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ZONE_TARGET, zoneType } from '../common/zone.js';

const DAY = 86_400_000;
/** D3: repacking, holding and handling of one returned parcel, on top of the freight both ways. */
export const RTO_HANDLING = 40;

/**
 * N2: the key results the team steers by, money first. `better` says which way is good; `floor` is the
 * worst acceptable value, where the score is 0 (OKR progress from the floor up to the target).
 */
export const KEY_RESULTS = {
  RTO: { label: 'Parcels returned (RTO)', unit: '%', better: 'DOWN', target: 10, floor: 30, objective: 'Stop losing money to returns and late COD' },
  COD_ON_TIME: { label: 'COD money received on time', unit: '%', better: 'UP', target: 95, floor: 70, objective: 'Stop losing money to returns and late COD' },
  FIRST_ATTEMPT: { label: 'Delivered on the first attempt', unit: '%', better: 'UP', target: 85, floor: 60, objective: 'Customers get their parcel the first time' },
  NPS: { label: 'Customers who would recommend (NPS)', unit: '', better: 'UP', target: 40, floor: -20, objective: 'Customers get their parcel the first time' },
  FIX_HOURS: { label: 'Typical hours to fix a case', unit: 'h', better: 'DOWN', target: 24, floor: 72, objective: 'Problems are fixed before the customer has to chase' },
} as const;
export type KrKey = keyof typeof KEY_RESULTS;

/** N2: OKR scoring, 0 at the floor to 1 at the target; 0.7 or more is on track. */
export function krScore(key: KrKey, value: number | null, target: number): number | null {
  if (value === null) return null;
  const floor = KEY_RESULTS[key].floor;
  if (floor === target) return value === target ? 1 : 0;
  return Math.max(0, Math.min(1, (value - floor) / (target - floor)));
}

/** N1: Net Promoter Score from 0-10 answers: % promoters (9-10) minus % detractors (0-6). */
export function nps(scores: number[]) {
  const promoters = scores.filter((s) => s >= 9).length;
  const detractors = scores.filter((s) => s <= 6).length;
  return { answers: scores.length, promoters, passives: scores.length - promoters - detractors, detractors, nps: scores.length ? Math.round(((promoters - detractors) / scores.length) * 100) : null };
}

const monthOf = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 7);

/**
 * What a founder asks every week: how much do returns cost us, did the reattempts save parcels,
 * do customers recommend us, and are we hitting the targets we set? (D3, D8, A6, N1, N2)
 */
@Injectable()
export class GoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly cod: CodService,
  ) {}

  /** D3 + D8: rupees lost to returns, cost per delivered order, and what the fast reattempt saved. */
  async money(days = 30, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - days * DAY);
    const ended = await this.prisma.shipment.findMany({
      where: { brandId, createdAt: { gte: from }, status: { in: ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'] } },
      select: { status: true, chargedAmount: true, weightExtra: true, attemptCount: true, order: { select: { paymentMode: true, codAmount: true, orderValue: true } } },
    });
    const rto = ended.filter((s) => s.status !== 'DELIVERED');
    const delivered = ended.filter((s) => s.status === 'DELIVERED');
    const freight = (s: (typeof ended)[number]) => Number(s.chargedAmount) + Number(s.weightExtra ?? 0);
    // A return pays the freight out, about the same again back, and handling; the sale is lost too.
    const rtoLogistics = Math.round(rto.reduce((n, s) => n + 2 * freight(s) + RTO_HANDLING, 0));
    const salesLost = Math.round(rto.reduce((n, s) => n + Number(s.order.orderValue), 0));
    const spent = ended.reduce((n, s) => n + freight(s), 0) + rtoLogistics - rto.reduce((n, s) => n + freight(s), 0);
    // D8: a failed attempt followed by a delivery is a parcel the fast reattempt saved from coming back.
    const saved = delivered.filter((s) => s.attemptCount > 0);
    const savedRto = Math.round(saved.reduce((n, s) => n + freight(s) + RTO_HANDLING, 0));
    return {
      days,
      rto: { parcels: rto.length, logisticsLost: rtoLogistics, perReturn: rto.length ? Math.round(rtoLogistics / rto.length) : null, salesLost, codStuck: Math.round(rto.filter((s) => s.order.paymentMode === 'COD').reduce((n, s) => n + Number(s.order.codAmount), 0)) },
      costPerDelivered: delivered.length ? Math.round(spent / delivered.length) : null,
      reattempts: { tried: ended.filter((s) => s.attemptCount > 0).length, saved: saved.length, salesSaved: Math.round(saved.reduce((n, s) => n + Number(s.order.orderValue), 0)), returnCostAvoided: savedRto },
      note: `A return costs the freight out, about the same back, and ₹${RTO_HANDLING} to repack and hold. The sale is counted separately.`,
    };
  }

  /** A6: first-attempt delivery by area type, against 85% (planned) and 70% (unplanned). */
  async zones(days = 30, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.shipment.findMany({
      where: { brandId, createdAt: { gte: new Date(now.getTime() - days * DAY) }, status: { in: ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'] } },
      select: { status: true, attemptCount: true, disputedAttempts: true, order: { select: { addressLine: true } } },
    });
    return (['PLANNED', 'UNPLANNED'] as const).map((z) => {
      const xs = rows.filter((r) => zoneType(r.order.addressLine) === z);
      const first = xs.filter((r) => r.status === 'DELIVERED' && r.attemptCount - r.disputedAttempts <= 0).length;
      const pct = xs.length ? Math.round((first / xs.length) * 100) : null;
      return { zone: z, label: z === 'PLANNED' ? 'Planned areas (sectors, societies)' : 'Unplanned areas (villages, bastis, chawls)', parcels: xs.length, firstAttemptPct: pct, target: ZONE_TARGET[z], promiseHours: z === 'PLANNED' ? 24 : 48, met: pct === null ? null : pct >= ZONE_TARGET[z] };
    });
  }

  /** N1: customer NPS (after delivery) and brand NPS (monthly), last 90 days. */
  async npsAll(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - 90 * DAY);
    const [cust, brand, notes] = await Promise.all([
      this.prisma.deliveryRating.findMany({ where: { brandId, createdAt: { gte: from }, recommend: { not: null } }, select: { recommend: true } }),
      this.prisma.brandSurvey.findMany({ where: { brandId, createdAt: { gte: from } }, select: { score: true } }),
      this.prisma.deliveryRating.findMany({ where: { brandId, createdAt: { gte: from }, recommend: { lte: 6 }, note: { not: null } }, select: { note: true, recommend: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 5 }),
    ]);
    return { customers: nps(cust.map((c) => c.recommend!)), brand: nps(brand.map((b) => b.score)), detractorNotes: notes };
  }

  /** N2: objectives and key results with target, today's value, owner and a 0-1 score. */
  async goals(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - 30 * DAY);
    const [targets, ended, cases, codNow, n] = await Promise.all([
      this.prisma.kpiTarget.findMany({ where: { brandId } }),
      this.prisma.shipment.findMany({ where: { brandId, createdAt: { gte: from }, status: { in: ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'] } }, select: { status: true, attemptCount: true, disputedAttempts: true } }),
      this.prisma.redFlag.findMany({ where: { brandId, createdAt: { gte: from }, resolvedAt: { not: null } }, select: { createdAt: true, resolvedAt: true } }),
      this.cod.status(now),
      this.npsAll(now),
    ]);
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
    const hours = cases.map((c) => (c.resolvedAt!.getTime() - c.createdAt.getTime()) / 3_600_000).sort((a, b) => a - b);
    const t = codNow.totals;
    const codAll = t.RECEIVED.count + t.SHORT.count + t.OVERDUE.count;
    const value: Record<KrKey, number | null> = {
      FIRST_ATTEMPT: pct(ended.filter((s) => s.status === 'DELIVERED' && s.attemptCount - s.disputedAttempts <= 0).length, ended.length),
      RTO: pct(ended.filter((s) => s.status !== 'DELIVERED').length, ended.length),
      FIX_HOURS: hours.length ? Math.round(hours[Math.floor(hours.length / 2)] * 10) / 10 : null,
      COD_ON_TIME: pct(t.RECEIVED.count, codAll),
      NPS: n.customers.nps,
    };
    const krs = (Object.keys(KEY_RESULTS) as KrKey[]).map((key) => {
      const kr = KEY_RESULTS[key];
      const set = targets.find((x) => x.key === key);
      const target = set?.target ?? kr.target;
      const score = krScore(key, value[key], target);
      return { key, objective: kr.objective, label: kr.label, unit: kr.unit, better: kr.better, target, targetSet: !!set, owner: set?.ownerName ?? null, value: value[key], score: score === null ? null : Math.round(score * 100) / 100, onTrack: score === null ? null : score >= 0.7 };
    });
    const objectives = [...new Set(krs.map((k) => k.objective))].map((o) => {
      const mine = krs.filter((k) => k.objective === o);
      const scored = mine.filter((k) => k.score !== null);
      return { objective: o, score: scored.length ? Math.round((scored.reduce((s, k) => s + k.score!, 0) / scored.length) * 100) / 100 : null, keyResults: mine };
    });
    return { days: 30, objectives, howScored: 'Each key result scores 0 at the worst acceptable value and 1 at the target; 0.7 or more is on track. Admins set the targets.' };
  }

  async setTarget(key: string, target: number, ownerName: string | undefined, by: string) {
    if (!(key in KEY_RESULTS)) throw new BadRequestException('Unknown key result');
    const brandId = await this.brands.currentBrandId();
    return this.prisma.kpiTarget.upsert({ where: { brandId_key: { brandId, key } }, create: { brandId, key, target, ownerName: ownerName ?? null, setBy: by }, update: { target, ownerName: ownerName ?? null, setBy: by } });
  }

  /** N1: has this admin answered this month? */
  async surveyDue(userId: string, now = new Date()) {
    const done = await this.prisma.brandSurvey.findUnique({ where: { userId_month: { userId, month: monthOf(now) } } });
    return { due: !done, month: monthOf(now), question: 'How likely are you to recommend D2C Logistics to another brand? (0 to 10)' };
  }

  async answerSurvey(userId: string, score: number, note: string | undefined, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const month = monthOf(now);
    await this.prisma.brandSurvey.upsert({ where: { userId_month: { userId, month } }, create: { brandId, userId, score, note: note?.slice(0, 500) || null, month, createdAt: now }, update: { score, note: note?.slice(0, 500) || null } });
    if (score >= 9) return { ok: true, message: 'Thank you! Know another brand losing money to returns or fake attempts? Send them our way and we will set them up.', referral: true };
    if (score <= 6) return { ok: true, message: 'Thank you for being honest. Tell us the one thing to fix first, and we will come back to you this week.', referral: false };
    return { ok: true, message: 'Thank you. What would make it a 10?', referral: false };
  }
}
