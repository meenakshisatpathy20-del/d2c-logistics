import { Injectable } from '@nestjs/common';
import { AlertsService, fullLink } from '../alerts/alerts.service.js';
import { CodService } from '../cod/cod.service.js';
import { BrandService } from '../common/brand.service.js';
import { istAt, istDateKey, istDayStart, istHour } from '../common/ist.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { promiseResults, trustScore, type PromiseEvent } from './trust.js';

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const CUSTOMER_TYPES = ['ADDRESS_CHANGE', 'NOT_RECEIVED', 'FAKE_ATTEMPT', 'CUSTOMER_QUESTION', 'REATTEMPT_REQUESTED'];
export const BRIEFING_HOUR = 9;

export type BriefingItem = { key: string; title: string; detail: string; amount: number; count: number; link: string };

/**
 * J.A.R.V.I.S.: the founder's view of the whole operation in one answer.
 * It joins what the agents, the rules and the money checks found, ranks it by
 * the rupees at stake, and says it every morning at 9 in WhatsApp and the app,
 * or whenever someone asks "Jarvis, aaj kya atka hai?".
 */
@Injectable()
export class JarvisService {
  private sentDay = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly cod: CodService,
    private readonly alerts: AlertsService,
  ) {}

  /** Promises kept and broken, per courier person and per courier. */
  async trust(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - 60 * 24 * 3600_000);
    const flags = await this.prisma.redFlag.findMany({
      where: { brandId, createdAt: { gte: since }, events: { some: { actorParty: 'COURIER', promiseAt: { not: null } } } },
      select: {
        id: true, resolvedAt: true, courierCode: true,
        shipment: { select: { courierCode: true } }, pickup: { select: { courierCode: true } },
        events: { where: { OR: [{ actorParty: 'COURIER', promiseAt: { not: null } }, { kind: 'PROMISE_BROKEN' }] }, select: { flagId: true, kind: true, createdAt: true, promiseAt: true, actorName: true, actorParty: true } },
      },
    });
    const couriers = new Map((await this.prisma.courier.findMany({ select: { code: true, name: true } })).map((c) => [c.code, c.name]));
    const people = new Map<string, { person: string; courierCode: string; kept: number; broken: number; pending: number }>();
    for (const f of flags) {
      const code = f.courierCode ?? f.shipment?.courierCode ?? f.pickup?.courierCode ?? 'UNKNOWN';
      const evs: PromiseEvent[] = f.events.map((e) => ({ flagId: e.flagId, kind: e.kind, at: e.createdAt, promiseAt: e.promiseAt, actorName: e.actorName, actorParty: e.actorParty }));
      for (const r of promiseResults(evs, f.resolvedAt, now)) {
        const key = `${code}:${r.person}`;
        const p = people.get(key) ?? { person: r.person, courierCode: code, kept: 0, broken: 0, pending: 0 };
        if (r.result === 'KEPT') p.kept++;
        else if (r.result === 'BROKEN') p.broken++;
        else p.pending++;
        people.set(key, p);
      }
    }
    const rows = [...people.values()].map((p) => ({ ...p, courier: couriers.get(p.courierCode) ?? p.courierCode, score: trustScore(p.kept, p.broken) }));
    const byCourier = new Map<string, { courierCode: string; courier: string; kept: number; broken: number }>();
    for (const r of rows) {
      const c = byCourier.get(r.courierCode) ?? { courierCode: r.courierCode, courier: r.courier, kept: 0, broken: 0 };
      c.kept += r.kept;
      c.broken += r.broken;
      byCourier.set(r.courierCode, c);
    }
    return {
      people: rows.sort((a, b) => (a.score ?? 101) - (b.score ?? 101)),
      couriers: [...byCourier.values()].map((c) => ({ ...c, score: trustScore(c.kept, c.broken) })).sort((a, b) => (a.score ?? 101) - (b.score ?? 101)),
    };
  }

  /** Everything that needs a person today, ranked by the money at stake. */
  async briefing(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const open = { brandId, resolvedAt: null };
    const [conflicts, incidents, cod, held, stuck, pickupsToday, missed, customers, trust] = await Promise.all([
      this.prisma.redFlag.findMany({ where: { ...open, type: 'STATUS_CONFLICT' }, select: { shipment: { select: { order: { select: { codAmount: true, orderValue: true } } } } } }),
      this.prisma.incident.findMany({ where: { brandId, status: { in: ['OPEN', 'VERIFYING', 'ESCALATED'] } }, select: { valueHeld: true } }),
      this.cod.status(now),
      this.prisma.order.findMany({ where: { brandId, status: { not: 'CANCELLED' }, paymentStatus: { in: ['PENDING', 'MISMATCH', 'REFUNDED'] } }, select: { orderValue: true } }),
      this.prisma.redFlag.findMany({ where: { ...open, type: { in: ['NO_SCAN_48H', 'NOT_AT_HUB'] } }, select: { shipment: { select: { order: { select: { orderValue: true } } } } } }),
      this.prisma.pickup.findMany({ where: { brandId, slotStart: { gte: istDayStart(now), lt: istAt(now, 24) }, status: { in: ['SCHEDULED', 'CONFIRMED'] }, parcelCount: { gt: 0 } }, select: { parcelCount: true } }),
      this.prisma.pickup.count({ where: { brandId, status: 'MISSED', slotStart: { gte: new Date(now.getTime() - 3 * 24 * 3600_000) } } }),
      this.prisma.redFlag.count({ where: { ...open, type: { in: CUSTOMER_TYPES } } }),
      this.trust(now),
    ]);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const items: BriefingItem[] = [];
    const add = (i: BriefingItem) => (i.count > 0 ? items.push(i) : 0);
    add({ key: 'conflicts', title: 'Courier scans that contradict each other', detail: 'e.g. return started, then delivered: held until there is proof and the COD', count: conflicts.length, amount: sum(conflicts.map((c) => Number(c.shipment?.order.codAmount || c.shipment?.order.orderValue || 0))), link: '/issues' });
    add({ key: 'incidents', title: 'Incidents: many stuck parcels, one cause', detail: 'a fix is waiting for approval or its check', count: incidents.length, amount: sum(incidents.map((i) => Number(i.valueHeld))), link: '/incidents' });
    add({ key: 'cod', title: 'COD the couriers owe us', detail: `delivered and not paid after ${cod.remitDays} days, or paid short`, count: cod.totals.OVERDUE.count + cod.totals.SHORT.count, amount: cod.totals.OVERDUE.amount + cod.totals.SHORT.amount, link: '/payments' });
    add({ key: 'payments', title: 'Orders held for payment', detail: 'money not in our account, wrong QR or refunded', count: held.length, amount: sum(held.map((h) => Number(h.orderValue))), link: '/payments' });
    add({ key: 'stuck', title: 'Parcels gone quiet', detail: 'no scan for 2 days or not at the hub after pickup', count: stuck.length, amount: sum(stuck.map((s) => Number(s.shipment?.order.orderValue ?? 0))), link: '/issues' });
    add({ key: 'customers', title: 'Customers waiting on us', detail: 'new day, new address, nobody came or not received', count: customers, amount: 0, link: '/issues' });
    add({ key: 'missed', title: 'Pickups missed in the last 3 days', detail: 'moved to the next slot or another courier', count: missed, amount: 0, link: '/pickups' });
    items.sort((a, b) => b.amount - a.amount || b.count - a.count);
    const atRisk = sum(items.map((i) => i.amount));
    const today = { pickups: pickupsToday.length, parcels: sum(pickupsToday.map((p) => p.parcelCount)) };
    const weakest = trust.people.find((p) => p.score !== null && p.score < 60);
    const lines = [
      items.length ? `${items.length} thing${items.length > 1 ? 's' : ''} need you today, ${rupees(atRisk)} at stake.` : 'Nothing is stuck right now.',
      ...items.map((i, n) => `${n + 1}. ${i.title}: ${i.count}${i.amount ? ` · ${rupees(i.amount)}` : ''}`),
      `Today: ${today.pickups} pickup${today.pickups === 1 ? '' : 's'}, ${today.parcels} parcels.`,
      ...(weakest ? [`Keep an eye on ${weakest.person} (${weakest.courier}): kept ${weakest.kept} of ${weakest.kept + weakest.broken} promised times.`] : []),
    ];
    return { at: now, atRisk, items, today, weakest: weakest ?? null, text: lines.join('\n') };
  }

  /** At 9 am, the briefing goes to the founder and the ops team in the app, with an SMS link. */
  async morning(now = new Date()) {
    const day = istDateKey(now);
    if (istHour(now) < BRIEFING_HOUR || this.sentDay === day) return { sent: 0 };
    this.sentDay = day;
    const brandId = await this.brands.currentBrandId();
    const b = await this.briefing(now);
    const people = await this.prisma.user.findMany({ where: { brandId, role: { in: ['ADMIN', 'OPS'] }, active: true } });
    let sent = 0;
    for (const u of people) {
      const title = `J.A.R.V.I.S. · good morning · ${b.items.length ? `${rupees(b.atRisk)} at stake` : 'all clear'}`;
      // In the app, with an SMS link to it (WhatsApp messages go only through the group bridge).
      if (await this.alerts.send({ brandId, userId: u.id, channel: 'APP', to: u.name, kind: 'JARVIS_BRIEFING', title, body: b.text, link: '/', dedupeKey: `jarvis:${day}:${u.id}:app`, now })) sent++;
      await this.alerts.send({ brandId, userId: u.id, channel: 'SMS', to: `+91 ${u.phone}`, kind: 'JARVIS_BRIEFING', title, body: `D2C: ${title}. Open: ${fullLink('/')}`, link: '/', dedupeKey: `jarvis:${day}:${u.id}:sms`, now });
    }
    return { sent };
  }
}
