import { BadRequestException, Injectable } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { CouriersService } from '../couriers/couriers.service.js';
import { heartbeat } from '../jobs/jobs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BRIDGE_STALE_MIN, type Check, CHECK_LABEL, lagBreach, silentBreach, unreadableBreach } from './health.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
type Actor = { id: string; name: string };

/**
 * The control tower's watch on the couriers themselves (H3): lag, silence, failing calls and
 * unreadable scans, each against the courier's own last 14 days. Runs every 15 minutes; two
 * breaches in a row open one case per courier and check, and a good check closes it again.
 */
@Injectable()
export class ControlService {
  private ran = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly couriers: CouriersService,
  ) {}

  /** Throttled to every 15 minutes per brand; `force` for tests and the "Check now" button. */
  async healthRun(now = new Date(), force = false) {
    const brandId = await this.brands.currentBrandId();
    const last = this.ran.get(brandId) ?? 0;
    if (!force && now.getTime() - last < 15 * 60_000 && now.getTime() >= last) return null;
    this.ran.set(brandId, now.getTime());
    const results = await this.measure(brandId, now);
    const quiet = await this.downtimeNow(brandId, now);
    let alerts = 0;
    for (const r of results) {
      const prev = await this.prisma.courierHealth.findUnique({ where: { brandId_courierCode_check: { brandId, courierCode: r.courierCode, check: r.check } } });
      const breaches = r.breach ? (prev?.breaches ?? 0) + 1 : 0;
      const silenced = quiet.some((d) => !d.courierCode || d.courierCode === r.courierCode);
      const alert = breaches >= 2 && !silenced && !prev?.alertedAt;
      await this.prisma.courierHealth.upsert({
        where: { brandId_courierCode_check: { brandId, courierCode: r.courierCode, check: r.check } },
        update: { breaches, value: r.value, normal: r.normal, checkedAt: now, ...(alert ? { alertedAt: now } : breaches === 0 ? { alertedAt: null } : {}) },
        create: { brandId, courierCode: r.courierCode, check: r.check, breaches, value: r.value, normal: r.normal, checkedAt: now, ...(alert ? { alertedAt: now } : {}) },
      });
      const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'COURIER_HEALTH', courierCode: r.courierCode, resolvedAt: null, title: { startsWith: CHECK_LABEL[r.check] } } });
      if (alert && !open) {
        const owner = await this.brands.ownerFor('OPS');
        await this.prisma.redFlag.create({
          data: {
            brandId, type: 'COURIER_HEALTH', severity: 'WARNING', courierCode: r.courierCode, ownerId: owner?.id,
            title: `${CHECK_LABEL[r.check]}: ${r.name}`,
            message: `${r.name}: ${r.text} Two checks in a row, 15 minutes apart.`,
            action: r.check === 'BRIDGE' ? 'Restart the WhatsApp bridge; scan the QR if it asks' : r.check === 'SYNC' ? 'Check the courier login and API, then retry' : 'Ask the courier what is wrong on their side',
            waitingOn: r.check === 'SYNC' || r.check === 'BRIDGE' ? 'OURS' : 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 4 * HOUR), createdAt: now,
          },
        });
        alerts++;
      }
      if (!r.breach && open) {
        await this.prisma.redFlag.update({ where: { id: open.id }, data: { resolvedAt: now, outcome: 'Back to its normal', note: `Back to its normal: ${r.text}` } });
      }
    }
    return { checked: results.length, breaches: results.filter((r) => r.breach).length, alerts, silenced: quiet.length > 0 };
  }

  /** Every check for every courier that sends us scans, with today's value and its own normal. */
  async measure(brandId: string, now: Date) {
    const from = new Date(now.getTime() - 14 * DAY);
    const recentFrom = new Date(now.getTime() - 6 * HOUR);
    const events = await this.prisma.trackingEvent.findMany({
      where: { receivedAt: { gte: from }, source: { in: ['WEBHOOK', 'API_PULL', 'RECON'] }, lagMs: { not: null }, shipment: { brandId } },
      select: { receivedAt: true, lagMs: true, source: true, shipment: { select: { courierCode: true } } },
    });
    const codes = new Set(events.map((e) => e.shipment.courierCode));
    for (const a of this.couriers.all()) if (a.mode !== 'DEMO') codes.add(a.code);
    const out: Array<{ courierCode: string; name: string; check: Check; breach: boolean; value: number | null; normal: number | null; text: string }> = [];
    for (const code of codes) {
      const name = this.couriers.nameOf(code);
      const mine = events.filter((e) => e.shipment.courierCode === code);
      const toMin = (ms: number | null) => Math.max(0, (ms ?? 0) / 60_000);
      const lag = lagBreach(mine.filter((e) => e.receivedAt >= recentFrom).map((e) => toMin(e.lagMs)), mine.filter((e) => e.receivedAt < recentFrom).map((e) => toMin(e.lagMs)));
      out.push({ courierCode: code, name, check: 'LAG', breach: lag.breach, value: lag.value, normal: lag.normal, text: `scans reach us ${Math.round(lag.value ?? 0)} min after they happen (p95, last 6 hours); its own normal is ${Math.round(lag.normal ?? 0)} min.` });
      const hooks = [...new Set(mine.filter((e) => e.source === 'WEBHOOK').map((e) => e.receivedAt.getTime()))].map((t) => new Date(t));
      const active = await this.prisma.shipment.count({ where: { brandId, courierCode: code, status: { in: ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR', 'RTO_INITIATED'] } } });
      const silent = active ? silentBreach(hooks, now) : { breach: false, value: null, normal: null };
      out.push({ courierCode: code, name, check: 'SILENT', breach: silent.breach, value: silent.value, normal: silent.normal, text: `no update for ${silent.value ?? 0} min with ${active} parcels on the road; it usually sends one every ${silent.normal ?? 0} min.` });
      const failing = await this.prisma.courierRetry.count({ where: { brandId, courierCode: code, kind: 'TRACK', OR: [{ doneAt: null }, { outcome: 'TO_PERSON', doneAt: { gte: new Date(now.getTime() - 2 * HOUR) } }] } });
      out.push({ courierCode: code, name, check: 'SYNC', breach: failing >= 3, value: failing, normal: 0, text: `${failing} tracking calls failed and are waiting to be retried or handed to a person.` });
      const [today, past] = await Promise.all([
        this.prisma.issueEvent.count({ where: { flag: { brandId, type: 'SCAN_UNREAD', courierCode: code }, createdAt: { gte: new Date(now.getTime() - DAY) } } }),
        this.prisma.issueEvent.count({ where: { flag: { brandId, type: 'SCAN_UNREAD', courierCode: code }, createdAt: { gte: from, lt: new Date(now.getTime() - DAY) } } }),
      ]);
      const un = unreadableBreach(today, past / 13);
      out.push({ courierCode: code, name, check: 'UNREADABLE', breach: un.breach, value: un.value, normal: un.normal, text: `${today} batches of scans we could not read today; usually ${un.normal} a day.` });
    }
    // The job loop itself: a missed run means no courier is being checked.
    if (heartbeat.lastOkAt && now.getTime() - heartbeat.lastOkAt.getTime() > 15 * 60_000) {
      out.push({ courierCode: '*', name: 'All couriers', check: 'SYNC', breach: true, value: Math.round((now.getTime() - heartbeat.lastOkAt.getTime()) / 60_000), normal: 1, text: 'the background checks have not finished a run in over 15 minutes.' });
    }
    // Dead-man's switch for the WhatsApp bridge: a group message still waiting after 5 minutes means it is
    // disconnected or needs its QR scanned again. Messages already show in the panel to send by hand;
    // this tells Ops (case + alert) instead of waiting for someone to notice. Only where a bridge is set up.
    if (process.env.AGENT_INBOUND_TOKEN) {
      const stale = await this.prisma.chatMessage.findMany({
        where: { brandId, toGroup: true, outbox: { in: ['PENDING', 'PANEL', 'CLAIMED'] }, sentAt: { gte: new Date(now.getTime() - 2 * HOUR), lt: new Date(now.getTime() - BRIDGE_STALE_MIN * 60_000) } },
        select: { sentAt: true },
        orderBy: { sentAt: 'asc' },
      });
      const waitMin = stale.length ? Math.round((now.getTime() - stale[0].sentAt.getTime()) / 60_000) : 0;
      out.push({
        courierCode: '*', name: 'Courier groups', check: 'BRIDGE', breach: stale.length > 0, value: waitMin, normal: 0,
        text: `${stale.length} message${stale.length === 1 ? '' : 's'} to courier groups waiting for ${waitMin} min. Open the bridge and scan the QR again if asked; until then send them from the room panel by hand.`,
      });
    }
    return out;
  }

  /** The health board: each courier's checks with today's value and its normal. */
  async health(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const [rows, downtime] = await Promise.all([this.prisma.courierHealth.findMany({ where: { brandId }, orderBy: [{ courierCode: 'asc' }, { check: 'asc' }] }), this.downtimeNow(brandId, now)]);
    return {
      checks: rows.map((r) => ({ courier: r.courierCode === '*' ? 'All couriers' : this.couriers.nameOf(r.courierCode), courierCode: r.courierCode, check: r.check, label: CHECK_LABEL[r.check as Check], ok: r.breaches === 0, breaches: r.breaches, value: r.value, normal: r.normal, alerted: !!r.alertedAt, checkedAt: r.checkedAt })),
      downtime,
    };
  }

  private downtimeNow(brandId: string, now: Date) {
    return this.prisma.courierDowntime.findMany({ where: { brandId, from: { lte: now }, until: { gt: now } } });
  }

  async addDowntime(d: { courierCode?: string | null; from: Date; until: Date; reason: string }, actor: Actor) {
    if (d.until <= d.from) throw new BadRequestException('The end must be after the start');
    if (d.courierCode && !this.couriers.all().some((a) => a.code === d.courierCode)) throw new BadRequestException('Unknown courier');
    const brandId = await this.brands.currentBrandId();
    const row = await this.prisma.courierDowntime.create({ data: { brandId, courierCode: d.courierCode ?? null, from: d.from, until: d.until, reason: d.reason, createdBy: actor.name } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id, action: 'COURIER_DOWNTIME_ADDED', entityType: 'CourierDowntime', entityId: row.id, after: { courierCode: row.courierCode, from: row.from, until: row.until, reason: row.reason } } });
    return row;
  }

  async listDowntime(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    return this.prisma.courierDowntime.findMany({ where: { brandId, until: { gt: new Date(now.getTime() - 7 * DAY) } }, orderBy: { from: 'desc' } });
  }
}
