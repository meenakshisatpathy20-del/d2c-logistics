import { Injectable } from '@nestjs/common';
import { GuardService } from '../agent/guard.service.js';
import { BrandService } from '../common/brand.service.js';
import { CouriersService } from '../couriers/couriers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;
const CONTRADICTORY = ['SCAN_TIME_ODD', 'SCAN_PLACE_ODD', 'STATUS_CONFLICT', 'DELIVERED_AFTER_RTO'];
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * K14: a weekly data quality score per courier, and G: the numbers that say whether the
 * platform is working (data, incidents, agents, cases), each with its own plain definition.
 */
@Injectable()
export class KpiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly couriers: CouriersService,
    private readonly guard: GuardService,
  ) {}

  /**
   * Per courier per week: share of scans that came late (out of order), duplicate (the same
   * message sent again), contradictory (a scan that cannot be right) and unreadable. The score is
   * 100 minus those shares, contradictory and unreadable counted double since a person must act.
   */
  async dataQuality(weeks = 4, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const out: Array<{ courierCode: string; courier: string; week: string; scans: number; latePct: number; duplicatePct: number; contradictoryPct: number; unreadablePct: number; score: number }> = [];
    for (let w = 0; w < weeks; w++) {
      const to = new Date(now.getTime() - w * 7 * DAY);
      const from = new Date(to.getTime() - 7 * DAY);
      const [events, raws, odd, unread] = await Promise.all([
        this.prisma.trackingEvent.findMany({ where: { receivedAt: { gte: from, lt: to }, source: { in: ['WEBHOOK', 'API_PULL', 'RECON', 'DEMO'] }, shipment: { brandId } }, select: { late: true, shipment: { select: { courierCode: true } } } }),
        this.prisma.carrierEventRaw.findMany({ where: { brandId, receivedAt: { gte: from, lt: to } }, select: { courierCode: true, seenCount: true } }),
        this.prisma.redFlag.findMany({ where: { brandId, type: { in: CONTRADICTORY }, createdAt: { gte: from, lt: to } }, select: { courierCode: true, shipment: { select: { courierCode: true } } } }),
        this.prisma.issueEvent.findMany({ where: { flag: { brandId, type: 'SCAN_UNREAD' }, createdAt: { gte: from, lt: to } }, select: { flag: { select: { courierCode: true } } } }),
      ]);
      const codes = new Set([...events.map((e) => e.shipment.courierCode), ...raws.map((r) => r.courierCode)]);
      for (const code of codes) {
        const mine = events.filter((e) => e.shipment.courierCode === code);
        const sent = raws.filter((r) => r.courierCode === code).reduce((a, r) => a + r.seenCount, 0);
        const dupes = raws.filter((r) => r.courierCode === code).reduce((a, r) => a + r.seenCount - 1, 0);
        const contra = odd.filter((f) => (f.courierCode ?? f.shipment?.courierCode) === code).length;
        const unreadable = unread.filter((u) => u.flag.courierCode === code).length;
        const n = Math.max(mine.length, 1);
        const latePct = pct(mine.filter((e) => e.late).length, n);
        const duplicatePct = pct(dupes, Math.max(sent, 1));
        const contradictoryPct = pct(contra, n);
        const unreadablePct = pct(unreadable, Math.max(raws.filter((r) => r.courierCode === code).length, 1));
        const score = Math.max(0, Math.round(100 - latePct - duplicatePct - 2 * contradictoryPct - 2 * unreadablePct));
        out.push({ courierCode: code, courier: this.couriers.nameOf(code), week: from.toISOString().slice(0, 10), scans: mine.length, latePct, duplicatePct, contradictoryPct, unreadablePct, score });
      }
    }
    return out;
  }

  /** G: the KPI page. */
  async kpis(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - 30 * DAY);
    const [quality, incidents, agents, judged, closed, reopened, open] = await Promise.all([
      this.dataQuality(1, now),
      this.prisma.incident.groupBy({ by: ['kind', 'cause'], where: { brandId, createdAt: { gte: from } }, _count: true }),
      this.guard.kpis(now),
      this.prisma.redFlag.groupBy({ by: ['verdict'], where: { brandId, verdict: { not: null }, createdAt: { gte: from } }, _count: true }),
      this.prisma.redFlag.findMany({ where: { brandId, createdAt: { gte: from } }, select: { createdAt: true, ackAt: true, resolvedAt: true } }),
      this.prisma.issueEvent.count({ where: { kind: 'REOPENED', flag: { brandId }, createdAt: { gte: from } } }),
      this.prisma.redFlag.findMany({ where: { brandId, resolvedAt: null }, select: { createdAt: true } }),
    ]);
    const done = await this.prisma.agentDecision.findMany({ where: { brandId, outcome: 'DONE', createdAt: { gte: from } }, select: { reversedAt: true, checkRight: true } });
    const agreed = judged.find((j) => j.verdict === 'AGREED')?._count ?? 0;
    const wrong = judged.find((j) => j.verdict === 'WRONG')?._count ?? 0;
    const hours = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;
    const ack = closed.filter((f) => f.ackAt).map((f) => hours(f.createdAt, f.ackAt!));
    const fix = closed.filter((f) => f.resolvedAt).map((f) => hours(f.createdAt, f.resolvedAt!));
    const age = (f: { createdAt: Date }) => hours(f.createdAt, now);
    const CAUSE: Record<string, string> = { COURIER_HUB: 'Courier missing pickups', VENDOR_NOT_PACKED: 'Vendor not ready', GATEWAY_DOWN: 'Payment gateway down', CHECKOUT_BROKEN: 'Checkout broken', SAME_PROBLEM: 'Many parcels, one transit problem' };
    const round = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
    return {
      days: 30,
      dataQuality: quality.sort((a, b) => a.score - b.score),
      incidentsByCause: incidents.map((i) => ({ cause: CAUSE[i.cause] ?? i.cause, kind: i.kind, count: i._count })).sort((a, b) => b.count - a.count),
      agentReversalPct: done.length ? pct(done.filter((r) => r.reversedAt || r.checkRight === false).length, done.length) : null,
      approvalsPerHour: agents.approvalsPerHour,
      casePrecisionPct: agreed + wrong ? pct(agreed, agreed + wrong) : null,
      casesJudged: agreed + wrong,
      medianHoursToAcknowledge: round(median(ack)),
      medianHoursToResolve: round(median(fix)),
      repeats: reopened,
      backlog: { total: open.length, under1d: open.filter((f) => age(f) < 24).length, d1to3: open.filter((f) => age(f) >= 24 && age(f) < 72).length, d3to7: open.filter((f) => age(f) >= 72 && age(f) < 168).length, over7d: open.filter((f) => age(f) >= 168).length },
      definitions: {
        dataQuality: '100 minus the share of late, duplicate, contradictory and unreadable scans (the last two count double), per courier, this week',
        casePrecision: 'Of the cases a person judged, the share they confirmed right',
        repeats: 'Cases reopened after being closed',
        agentReversal: 'Agent decisions a person reversed or marked wrong',
      },
    };
  }
}
