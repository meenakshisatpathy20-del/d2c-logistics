import { Injectable } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { RULE_CODES } from '../common/rto-risk.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { APPROVALS_PER_PERSON_HOUR, BREAKER, GROUP_ALL_PER_HOUR, GROUP_MESSAGES_PER_HOUR, SAMPLE_SHARE } from '../agent/guard.js';

const DAY = 86_400_000;
/** Below this many orders on either side, a rule is "not enough data yet", never a verdict. */
export const MIN_SIDE = 30;

/** Wilson 95% interval for a share: honest for small counts, unlike ±1.96·√(p(1−p)/n). */
export function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

/** Difference of two shares with its 95% interval (Newcombe's method from two Wilson intervals). */
export function diff(k1: number, n1: number, k2: number, n2: number) {
  const p1 = n1 ? k1 / n1 : 0;
  const p2 = n2 ? k2 / n2 : 0;
  const [l1, u1] = wilson(k1, n1);
  const [l2, u2] = wilson(k2, n2);
  const d = p1 - p2;
  return { diff: d, low: d - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2), high: d + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2) };
}

type Side = { orders: number; returned: number; rate: number; low: number; high: number };
const side = (k: number, n: number): Side => {
  const [low, high] = wilson(k, n);
  return { orders: n, returned: k, rate: n ? k / n : 0, low, high };
};

export type Verdict = 'NOT_ENOUGH_DATA' | 'WORKS' | 'NO_CLEAR_EFFECT' | 'OPPOSITE';
function verdict(fired: Side, notFired: Side): Verdict {
  if (fired.orders < MIN_SIDE || notFired.orders < MIN_SIDE) return 'NOT_ENOUGH_DATA';
  const d = diff(fired.returned, fired.orders, notFired.returned, notFired.orders);
  if (d.low > 0) return 'WORKS';
  if (d.high < 0) return 'OPPOSITE';
  return 'NO_CLEAR_EFFECT';
}

/**
 * Evidence audit: every number the platform acts on, checked against what really happened.
 *  - RTO rules: the return rate where each rule fired against where it did not, with 95% intervals.
 *  - Address bands: does a weak address really come back more often?
 *  - Prepaid discount: offered against a random held-back group, so the effect is measured, not assumed.
 *  - Oversight limits: the limits in force next to what the team and agents actually do.
 */
@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  async report(days = 180, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - days * DAY);
    const [rules, address, prepaid, oversight] = await Promise.all([this.rules(brandId, since), this.addressBands(brandId, since), this.prepaidHoldout(brandId, since), this.oversight(brandId, now)]);
    // DEMO: no live parcels yet, so the report runs on demo parcels and says so; its numbers prove nothing.
    return { since, days, basis: await this.basis(brandId), minPerSide: MIN_SIDE, rules, address, prepaid, oversight };
  }

  /** Parcels with a final result: delivered, or came back. Their order's saved rule codes and address score. */
  private async basis(brandId: string) {
    return (await this.prisma.shipment.count({ where: { brandId, isDemo: false } })) > 0 ? 'LIVE' : 'DEMO';
  }

  private async ended(brandId: string, since: Date) {
    const live = (await this.basis(brandId)) === 'LIVE';
    return this.prisma.shipment.findMany({
      where: { brandId, ...(live ? { isDemo: false } : {}), createdAt: { gte: since }, status: { in: ['DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED'] } },
      select: { status: true, order: { select: { rtoReasons: true, addressScore: true, paymentMode: true } } },
      take: 50_000,
    });
  }

  async rules(brandId: string, since: Date) {
    const rows = await this.ended(brandId, since);
    const back = (s: { status: string }) => s.status !== 'DELIVERED';
    return RULE_CODES.map(([, code, label]) => {
      const on = rows.filter((r) => r.order.rtoReasons.includes(code));
      const off = rows.filter((r) => !r.order.rtoReasons.includes(code));
      const fired = side(on.filter(back).length, on.length);
      const notFired = side(off.filter(back).length, off.length);
      return { code, label, fired, notFired, lift: notFired.rate ? fired.rate / notFired.rate : null, verdict: verdict(fired, notFired) };
    });
  }

  async addressBands(brandId: string, since: Date) {
    const rows = (await this.ended(brandId, since)).filter((r) => r.order.addressScore != null);
    const band = (s: number) => (s >= 80 ? 'GOOD' : s >= 60 ? 'OK' : 'WEAK');
    return (['GOOD', 'OK', 'WEAK'] as const).map((b) => {
      const inBand = rows.filter((r) => band(r.order.addressScore!) === b);
      return { band: b, ...side(inBand.filter((r) => r.status !== 'DELIVERED').length, inBand.length) };
    });
  }

  /** Did the discount turn COD into prepaid? Offered orders against the held-back ones, same areas, same time. */
  async prepaidHoldout(brandId: string, since: Date) {
    const logs = await this.prisma.auditLog.findMany({ where: { brandId, action: 'PREPAID_OFFER', createdAt: { gte: since } }, select: { entityId: true, after: true }, take: 50_000 });
    const held = new Set(logs.filter((l) => (l.after as { holdout?: boolean } | null)?.holdout).map((l) => l.entityId));
    const orders = await this.prisma.order.findMany({ where: { id: { in: logs.map((l) => l.entityId) } }, select: { id: true, paymentMode: true } });
    const paid = (ids: string[]) => orders.filter((o) => ids.includes(o.id) && o.paymentMode === 'PREPAID').length;
    const offeredIds = orders.filter((o) => !held.has(o.id)).map((o) => o.id);
    const heldIds = orders.filter((o) => held.has(o.id)).map((o) => o.id);
    const offered = side(paid(offeredIds), offeredIds.length);
    const holdout = side(paid(heldIds), heldIds.length);
    const d = diff(offered.returned, offered.orders, holdout.returned, holdout.orders);
    const enough = offered.orders >= MIN_SIDE && holdout.orders >= MIN_SIDE;
    return {
      holdoutShare: Number(process.env.PREPAID_HOLDOUT_SHARE ?? 0.1),
      // "returned" here counts orders that switched to prepaid.
      offered,
      holdout,
      upliftPoints: { value: d.diff * 100, low: d.low * 100, high: d.high * 100 },
      verdict: !enough ? 'NOT_ENOUGH_DATA' : d.low > 0 ? 'WORKS' : d.high < 0 ? 'OPPOSITE' : 'NO_CLEAR_EFFECT',
    };
  }

  /** The limits in force, and what really happens against each, so they are tuned from our own numbers. */
  async oversight(brandId: string, now: Date) {
    const since = new Date(now.getTime() - 28 * DAY);
    const [approvals, decisions, group] = await Promise.all([
      this.prisma.agentApproval.findMany({ where: { brandId, decidedAt: { gte: since }, decidedBy: { not: null } }, select: { decidedBy: true, decidedAt: true } }),
      this.prisma.agentDecision.groupBy({ by: ['tool'], where: { brandId, createdAt: { gte: new Date(now.getTime() - BREAKER.days * DAY) }, outcome: 'DONE' }, _count: true }),
      this.prisma.agentDecision.findMany({ where: { brandId, createdAt: { gte: since }, outcome: 'DONE', tool: { in: ['chase_in_group', 'reply_in_group'] } }, select: { courierCode: true, createdAt: true } }),
    ]);
    const reversed = await this.prisma.agentDecision.groupBy({ by: ['tool'], where: { brandId, createdAt: { gte: new Date(now.getTime() - BREAKER.days * DAY) }, reversedAt: { not: null } }, _count: true });
    const perHour = (keys: string[]) => {
      const m = new Map<string, number>();
      for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
      const v = [...m.values()].sort((a, b) => a - b);
      const q = (p: number) => (v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : 0);
      return { hours: v.length, median: q(0.5), p90: q(0.9), max: v.at(-1) ?? 0 };
    };
    const hour = (d: Date) => Math.floor(d.getTime() / 3_600_000);
    return {
      approvalsPerPersonHour: { limit: APPROVALS_PER_PERSON_HOUR, seen: perHour(approvals.map((a) => `${a.decidedBy}:${hour(a.decidedAt!)}`)) },
      groupMessagesPerHour: { limitChase: GROUP_MESSAGES_PER_HOUR, limitAll: GROUP_ALL_PER_HOUR, seen: perHour(group.map((g) => `${g.courierCode}:${hour(g.createdAt)}`)) },
      breaker: {
        days: BREAKER.days,
        minDecisions: BREAKER.minDecisions,
        maxReversedShare: BREAKER.maxReversedShare,
        tools: decisions.map((d) => {
          const r = reversed.find((x) => x.tool === d.tool)?._count ?? 0;
          const [low, high] = wilson(r, d._count);
          return { tool: d.tool, done: d._count, reversed: r, share: d._count ? r / d._count : 0, low, high };
        }),
      },
      sampleShare: SAMPLE_SHARE,
      note: 'These limits are starting values. Each can be changed per deployment (APPROVALS_PER_PERSON_HOUR, GROUP_MESSAGES_PER_HOUR, GROUP_ALL_PER_HOUR, BREAKER_DAYS, BREAKER_MIN_DECISIONS, BREAKER_MAX_REVERSED, SAMPLE_SHARE).',
    };
  }
}
