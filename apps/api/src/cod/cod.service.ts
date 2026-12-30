import { Injectable } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type CodState, type CollectedVia, codState, collectedVia, parsePayout, remitDays } from './cod.js';

const HOUR = 3600_000;
const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * COD reconciliation, order by order. Every delivered COD parcel must come
 * back as money in the courier's payout within COD_REMIT_DAYS. The payout file
 * is matched by AWB; a parcel not paid in time, or paid short, becomes a money
 * case on that courier, with the AWB list, that the agents chase until a UTR
 * covers it. Nobody has to tally Excel sheets against the courier's statement.
 */
@Injectable()
export class CodService {
  private ranAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  /** Every delivered COD parcel of the last 90 days with its money state. */
  async status(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - 90 * 24 * HOUR);
    const shipments = await this.prisma.shipment.findMany({
      // Audit #16: COD due is what the courier was told at booking (older parcels: the order's COD).
      where: { brandId, OR: [{ codDue: { gt: 0 } }, { codDue: null, order: { paymentMode: 'COD', codAmount: { gt: 0 } } }], events: { some: { status: 'DELIVERED', occurredAt: { gte: since } } } },
      include: { courier: true, order: true, events: { where: { status: 'DELIVERED' }, orderBy: { occurredAt: 'asc' }, take: 1 } },
    });
    const paid = await this.prisma.codRemittance.groupBy({ by: ['shipmentId'], where: { brandId, shipmentId: { in: shipments.map((s) => s.id) } }, _sum: { amount: true } });
    const paidBy = new Map(paid.map((p) => [p.shipmentId, Number(p._sum.amount ?? 0)]));
    const modes = await this.prisma.codRemittance.findMany({ where: { brandId, shipmentId: { in: shipments.map((s) => s.id) }, mode: { not: null } }, select: { shipmentId: true, mode: true } });
    const modeBy = new Map(modes.map((m) => [m.shipmentId, m.mode as CollectedVia]));
    const items = shipments.map((s) => {
      const cod = Number(s.codDue ?? s.order.codAmount);
      const remitted = paidBy.get(s.id) ?? 0;
      const st = codState({ cod, remitted, deliveredAt: s.events[0].occurredAt }, now);
      // The payout file says how it was collected; before it arrives, the delivered scan's remark often does.
      const via: CollectedVia | 'UNKNOWN' = modeBy.get(s.id) ?? collectedVia(s.events[0].remark) ?? 'UNKNOWN';
      return { shipmentId: s.id, orderId: s.orderId, orderNumber: s.order.orderNumber, awb: s.awb, courierCode: s.courierCode, courier: s.courier.name, cod, remitted, deliveredAt: s.events[0].occurredAt, via, ...st };
    });
    // Money not yet with us, split by how the agent collected it, so a slow cash settlement stands out from UPI.
    const byVia = (['CASH', 'UPI', 'UNKNOWN'] as const).map((via) => {
      const mine = items.filter((i) => i.via === via && i.state !== 'RECEIVED');
      const overdue = mine.filter((i) => i.state === 'OVERDUE');
      return {
        via,
        count: mine.length,
        amount: Math.round(mine.reduce((n, i) => n + i.missing, 0) * 100) / 100,
        overdue: Math.round(overdue.reduce((n, i) => n + i.missing, 0) * 100) / 100,
        oldestDays: mine.length ? Math.floor((now.getTime() - Math.min(...mine.map((i) => i.deliveredAt.getTime()))) / (24 * HOUR)) : 0,
      };
    });
    const zero = () => ({ count: 0, amount: 0 });
    const byCourier = new Map<string, { code: string; name: string } & Record<CodState, { count: number; amount: number }>>();
    const totals: Record<CodState, { count: number; amount: number }> = { RECEIVED: zero(), SHORT: zero(), DUE: zero(), OVERDUE: zero() };
    for (const i of items) {
      const c = byCourier.get(i.courierCode) ?? { code: i.courierCode, name: i.courier, RECEIVED: zero(), SHORT: zero(), DUE: zero(), OVERDUE: zero() };
      const amt = i.state === 'RECEIVED' ? i.remitted : i.missing;
      c[i.state].count++;
      c[i.state].amount += amt;
      totals[i.state].count++;
      totals[i.state].amount += amt;
      byCourier.set(i.courierCode, c);
    }
    const open = items.filter((i) => i.state === 'OVERDUE' || i.state === 'SHORT').sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    return { remitDays: remitDays(), totals, byVia, couriers: [...byCourier.values()].sort((a, b) => b.OVERDUE.amount - a.OVERDUE.amount), open: open.slice(0, 100), items };
  }

  /** A courier's payout file: matched by AWB, one line per parcel. */
  async importPayout(csv: string, now = new Date(), courierCode?: string | null) {
    const brandId = await this.brands.currentBrandId();
    const { rows, errors } = parsePayout(csv);
    const outcomes: { awb: string; result: string }[] = [];
    let matched = 0;
    for (const r of rows) {
      // Audit #16: matched on the courier and the AWB, never the AWB alone (two couriers can share a number).
      const found = await this.prisma.shipment.findMany({ where: { brandId, awb: r.awb, ...(courierCode ? { courierCode } : {}) }, include: { order: true }, take: 2 });
      if (!found.length) {
        outcomes.push({ awb: r.awb, result: courierCode ? 'Not one of our AWBs with this courier' : 'Not one of our AWBs' });
        continue;
      }
      if (found.length > 1) {
        outcomes.push({ awb: r.awb, result: 'This AWB is on parcels with more than one courier: pick the courier for this file' });
        continue;
      }
      const s = found[0];
      await this.prisma.codRemittance.upsert({
        where: { courierCode_awb_reference: { courierCode: s.courierCode, awb: r.awb, reference: r.reference } },
        update: { amount: r.amount, remittedAt: r.remittedAt ?? now, ...(r.mode ? { mode: r.mode } : {}) },
        create: { brandId, courierCode: s.courierCode, awb: r.awb, shipmentId: s.id, amount: r.amount, reference: r.reference, remittedAt: r.remittedAt ?? now, mode: r.mode, createdAt: now },
      });
      matched++;
      const total = Number((await this.prisma.codRemittance.aggregate({ where: { shipmentId: s.id }, _sum: { amount: true } }))._sum.amount ?? 0);
      const cod = Number(s.codDue ?? (s.order.paymentMode === 'COD' ? s.order.codAmount : 0));
      outcomes.push({
        awb: r.awb,
        result: cod <= 0 ? 'Prepaid at booking: no COD was due' : total >= cod ? (total > cod ? `Paid ${rupees(total - cod)} more than the COD` : 'Paid in full') : `Short by ${rupees(cod - total)}`,
      });
    }
    this.ranAt = 0; // re-check the courier cases at once
    await this.run(now);
    return { rows: rows.length, matched, errors, outcomes };
  }

  /** Overdue or short payouts become one money case per courier; paid in full closes it. */
  async run(now = new Date()) {
    if (now.getTime() - this.ranAt < 15 * 60_000 && now.getTime() >= this.ranAt) return { checked: false };
    this.ranAt = now.getTime();
    const brandId = await this.brands.currentBrandId();
    const { open } = await this.status(now);
    const owner = await this.brands.ownerFor('FINANCE');
    const couriers = await this.prisma.courier.findMany({ select: { code: true, name: true } });
    let raised = 0;
    for (const [type, state, title] of [
      ['COD_REMITTANCE_LATE', 'OVERDUE', 'COD not paid'],
      ['COD_REMITTANCE_SHORT', 'SHORT', 'COD paid short'],
    ] as const) {
      for (const c of couriers) {
        const list = open.filter((i) => i.courierCode === c.code && i.state === state);
        const flag = await this.prisma.redFlag.findFirst({ where: { brandId, type, courierCode: c.code, resolvedAt: null } });
        if (!list.length) {
          if (flag) await this.prisma.redFlag.update({ where: { id: flag.id }, data: { resolvedAt: now, outcome: 'Remitted in full', waitingOn: null } });
          continue;
        }
        const total = list.reduce((s, i) => s + i.missing, 0);
        const msg = `${c.name} · ${list.length} delivered COD parcel${list.length > 1 ? 's' : ''}, ${rupees(total)} ${state === 'OVERDUE' ? `not paid after ${remitDays()} days` : 'paid short'}. AWBs: ${list.slice(0, 12).map((i) => i.awb).join(', ')}${list.length > 12 ? ` and ${list.length - 12} more` : ''}`;
        const head = `${title}: ${rupees(total)} on ${list.length} parcel${list.length > 1 ? 's' : ''}`;
        if (flag) {
          if (flag.message !== msg) await this.prisma.redFlag.update({ where: { id: flag.id }, data: { title: head, message: msg } });
          continue;
        }
        const f = await this.prisma.redFlag.create({
          data: {
            brandId, courierCode: c.code, type, severity: 'CRITICAL', title: head, message: msg, ownerId: owner?.id,
            action: 'Ask the courier for the UTR', dueAt: new Date(now.getTime() + 24 * HOUR), waitingOn: 'COURIER', waitingSince: now, createdAt: now,
          },
        });
        await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'SYSTEM', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `${msg}. Closes by itself when the payout file shows these AWBs paid in full.`, createdAt: now } });
        raised++;
      }
    }
    return { checked: true, raised };
  }
}
