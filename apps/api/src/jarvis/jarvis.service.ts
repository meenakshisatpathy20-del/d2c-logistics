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

const hello = (now: Date) => {
  const h = istHour(now);
  return h < 12 ? 'Good morning' : h < 17 ? 'Namaste' : 'Good evening';
};

const HI: Record<string, string> = {
  conflicts: 'Courier ke scan aapas mein match nahi kar rahe',
  saves: 'Delivery fail ya return: aaj call karke bacha sakte hain',
  incomplete: 'Order abhi ship nahi ho sakte: phone, pin ya address galat',
  weight: 'Courier ne zyada weight charge kiya: dispute bhejiye',
  returns: 'Return aur refund aapke paas ruke hain',
  gateway: 'Checkout pe payment fail ho rahe hain',
  incidents: 'Bahut parcel atke, ek hi wajah',
  orphans: 'Paisa aaya, par order nahi bana',
  cod: 'COD jo courier ne abhi tak nahi diya',
  payments: 'Payment ke liye ruke hue orders',
  stuck: 'Parcel jinka scan band hai',
  customers: 'Customer humare jawab ka wait kar rahe hain',
  missed: 'Pichhle 3 din mein chhoote pickup',
};

/**
 * J.A.R.V.I.S.: the founder's view of the whole operation in one answer.
 * It joins what the agents, the rules and the money checks found, ranks it by
 * the rupees at stake, and says it every morning at 9 in the app (with an SMS
 * link), in Hinglish unless BRIEFING_LANG=en, or whenever someone asks.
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
    const [conflicts, incidents, cod, held, stuck, pickupsToday, missed, customers, trust, orphans, saves, incomplete, weight, returns] = await Promise.all([
      this.prisma.redFlag.findMany({ where: { ...open, type: 'STATUS_CONFLICT' }, select: { shipment: { select: { order: { select: { codAmount: true, orderValue: true } } } } } }),
      this.prisma.incident.findMany({ where: { brandId, status: { in: ['OPEN', 'VERIFYING', 'ESCALATED'] } }, select: { valueHeld: true, kind: true } }),
      this.cod.status(now),
      this.prisma.order.findMany({ where: { brandId, status: { not: 'CANCELLED' }, paymentStatus: { in: ['PENDING', 'MISMATCH', 'REFUNDED'] } }, select: { orderValue: true } }),
      this.prisma.redFlag.findMany({ where: { ...open, type: { in: ['NO_SCAN_48H', 'NOT_AT_HUB'] } }, select: { shipment: { select: { order: { select: { orderValue: true } } } } } }),
      this.prisma.pickup.findMany({ where: { brandId, slotStart: { gte: istDayStart(now), lt: istAt(now, 24) }, status: { in: ['SCHEDULED', 'CONFIRMED'] }, parcelCount: { gt: 0 } }, select: { parcelCount: true } }),
      this.prisma.pickup.count({ where: { brandId, status: 'MISSED', slotStart: { gte: new Date(now.getTime() - 3 * 24 * 3600_000) } } }),
      this.prisma.redFlag.count({ where: { ...open, type: { in: CUSTOMER_TYPES } } }),
      this.trust(now),
      this.prisma.redFlag.findMany({ where: { ...open, type: 'MONEY_WITHOUT_ORDER' }, select: { title: true } }),
      this.prisma.redFlag.findMany({ where: { ...open, type: { in: ['NDR', 'RTO'] } }, select: { shipment: { select: { order: { select: { orderValue: true } } } } } }),
      this.prisma.redFlag.findMany({ where: { ...open, type: { in: ['ORDER_INCOMPLETE', 'ADDRESS_UNCLEAR'] } }, select: { order: { select: { orderValue: true } } } }),
      this.prisma.redFlag.findMany({ where: { ...open, type: 'WEIGHT_DISPUTE' }, select: { shipment: { select: { weightExtra: true } } } }),
      this.prisma.redFlag.findMany({ where: { ...open, waitingOn: 'OURS', type: { in: ['RETURN_REQUESTED', 'RETURN_PROBLEM', 'REFUND_DUE'] } }, select: { type: true, order: { select: { orderValue: true } } } }),
    ]);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const items: BriefingItem[] = [];
    const add = (i: BriefingItem) => (i.count > 0 ? items.push(i) : 0);
    add({ key: 'conflicts', title: 'Courier scans that contradict each other', detail: 'e.g. return started, then delivered: held until there is proof and the COD', count: conflicts.length, amount: sum(conflicts.map((c) => Number(c.shipment?.order.codAmount || c.shipment?.order.orderValue || 0))), link: '/issues' });
    const pickupInc = incidents.filter((i) => i.kind !== 'GATEWAY');
    const gatewayInc = incidents.filter((i) => i.kind === 'GATEWAY');
    add({ key: 'gateway', title: 'Payments failing at checkout', detail: 'a gateway is down or the checkout is broken: switch or fix it', count: gatewayInc.length, amount: sum(gatewayInc.map((i) => Number(i.valueHeld))), link: '/incidents' });
    add({ key: 'incidents', title: 'Incidents: many stuck parcels, one cause', detail: 'a fix is waiting for approval or its check', count: pickupInc.length, amount: sum(pickupInc.map((i) => Number(i.valueHeld))), link: '/incidents' });
    add({ key: 'orphans', title: 'Money received with no order', detail: 'the customer paid; create the order or refund them', count: orphans.length, amount: sum(orphans.map((o) => Number(/₹([\d,]+)/.exec(o.title)?.[1].replace(/,/g, '') ?? 0))), link: '/issues' });
    add({ key: 'cod', title: 'COD the couriers owe us', detail: `delivered and not paid after ${cod.remitDays} days, or paid short`, count: cod.totals.OVERDUE.count + cod.totals.SHORT.count, amount: cod.totals.OVERDUE.amount + cod.totals.SHORT.amount, link: '/payments' });
    add({ key: 'payments', title: 'Orders held for payment', detail: 'money not in our account, wrong QR or refunded', count: held.length, amount: sum(held.map((h) => Number(h.orderValue))), link: '/payments' });
    add({ key: 'saves', title: 'Failed deliveries and returns we can still save', detail: 'customer not reached or refused: call today before it comes back', count: saves.length, amount: sum(saves.map((x) => Number(x.shipment?.order.orderValue ?? 0))), link: '/issues' });
    add({ key: 'weight', title: 'Weight overcharges to dispute', detail: 'the courier billed more than we declared: send the dispute before the window closes', count: weight.length, amount: sum(weight.map((w) => Number(w.shipment?.weightExtra ?? 0))), link: '/issues?group=WEIGHT' });
    add({ key: 'returns', title: 'Returns and refunds waiting on us', detail: 'approve or reject, check what came back, refund the customer', count: returns.length, amount: sum(returns.filter((r) => r.type === 'REFUND_DUE').map((r) => Number(r.order?.orderValue ?? 0))), link: '/returns' });
    add({ key: 'incomplete', title: 'Orders that cannot ship yet', detail: 'phone, pin code or address missing or unclear: fix, or wait for the customer', count: incomplete.length, amount: sum(incomplete.map((x) => Number(x.order?.orderValue ?? 0))), link: '/issues' });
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
    // The same briefing in Hinglish, the way the team talks.
    const hinglish = [
      items.length ? `${hello(now)}! Aaj ${items.length} cheez${items.length > 1 ? 'on' : ''} pe aapka dhyan chahiye, ${rupees(atRisk)} daav pe hai.` : `${hello(now)}! Abhi kuch bhi atka nahi hai.`,
      ...items.map((i, n) => `${n + 1}. ${HI[i.key] ?? i.title}: ${i.count}${i.amount ? ` · ${rupees(i.amount)}` : ''}`),
      `Aaj ${today.pickups} pickup, ${today.parcels} parcel.`,
      ...(weakest ? [`${weakest.person} (${weakest.courier}) pe nazar rakhein: ${weakest.kept + weakest.broken} waadon mein se ${weakest.kept} hi poore kiye.`] : []),
    ];
    return { at: now, atRisk, items, today, weakest: weakest ?? null, text: lines.join('\n'), hinglish: hinglish.join('\n') };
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
      if (await this.alerts.send({ brandId, userId: u.id, channel: 'APP', to: u.name, kind: 'JARVIS_BRIEFING', title, body: process.env.BRIEFING_LANG === 'en' ? b.text : b.hinglish, link: '/', dedupeKey: `jarvis:${day}:${u.id}:app`, now })) sent++;
      await this.alerts.send({ brandId, userId: u.id, channel: 'SMS', to: `+91 ${u.phone}`, kind: 'JARVIS_BRIEFING', title, body: `D2C: ${title}. Open: ${fullLink('/')}`, link: '/', dedupeKey: `jarvis:${day}:${u.id}:sms`, now });
    }
    return { sent };
  }
}
