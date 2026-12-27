import { REASONS, type ReasonCode } from '../common/reason-code.js';

/**
 * RTO% counted one fixed way, so the number is the same every time it is run:
 * - rate = orders returned ÷ orders with a final outcome (delivered or returned), COD and prepaid apart;
 * - the window ends 14 days before today (later orders may not have an outcome yet) and parcels
 *   still on the way are left out, not counted as delivered;
 * - cancelled orders never count; festive months (Oct, Nov) are kept apart because they run higher;
 * - every split shows its count, so a 50% made of 2 orders is not read as a trend.
 */
export const SETTLE_DAYS = 14;
export const BANDS = [
  { key: '<500', min: 0, max: 500 },
  { key: '500-999', min: 500, max: 1000 },
  { key: '1000-1999', min: 1000, max: 2000 },
  { key: '2000-4999', min: 2000, max: 5000 },
  { key: '5000+', min: 5000, max: Infinity },
] as const;
const FESTIVE = [9, 10]; // October, November (0-based months, IST)
const DAY = 86_400_000;

export type RtoRow = { status: string; paymentMode: string; pincode: string; orderValue: number; bookedAt: Date; failReason: string | null };
type Cell = { ended: number; rto: number; pct: number | null };

const cell = (rows: RtoRow[]): Cell => {
  const ended = rows.filter((r) => r.status === 'DELIVERED' || r.status.startsWith('RTO'));
  const rto = ended.filter((r) => r.status.startsWith('RTO')).length;
  return { ended: ended.length, rto, pct: ended.length ? Math.round((rto / ended.length) * 1000) / 10 : null };
};
const istMonth = (d: Date) => new Date(d.getTime() + 330 * 60_000).getUTCMonth();

export function rtoWindow(now: Date, days: number) {
  const to = new Date(now.getTime() - SETTLE_DAYS * DAY);
  return { from: new Date(to.getTime() - days * DAY), to };
}

export function rtoRate(all: RtoRow[], now: Date, days = 90) {
  const { from, to } = rtoWindow(now, days);
  const rows = all.filter((r) => r.bookedAt >= from && r.bookedAt < to && r.status !== 'CANCELLED');
  const inTransit = rows.filter((r) => !(r.status === 'DELIVERED' || r.status.startsWith('RTO'))).length;
  const normal = rows.filter((r) => !FESTIVE.includes(istMonth(r.bookedAt)));
  const festive = rows.filter((r) => FESTIVE.includes(istMonth(r.bookedAt)));
  const split = (rs: RtoRow[]) => ({ cod: cell(rs.filter((r) => r.paymentMode === 'COD')), prepaid: cell(rs.filter((r) => r.paymentMode !== 'COD')) });
  const group = <K extends string>(rs: RtoRow[], key: (r: RtoRow) => K) => {
    const m = new Map<K, RtoRow[]>();
    for (const r of rs) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return [...m.entries()].map(([k, v]) => ({ key: k, ...split(v) })).sort((a, b) => b.cod.ended + b.prepaid.ended - (a.cod.ended + a.prepaid.ended));
  };
  const returned = rows.filter((r) => r.status.startsWith('RTO'));
  return {
    rule: `Returned ÷ orders with a final outcome. Orders booked ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)} (ends ${SETTLE_DAYS} days ago); parcels still on the way and cancelled orders left out; October and November counted apart.`,
    from,
    to,
    inTransitLeftOut: inTransit,
    ...split(normal),
    festive: festive.length ? split(festive) : null,
    byPinPrefix: group(normal, (r) => r.pincode.slice(0, 3)).slice(0, 20),
    byValue: BANDS.map((b) => ({ key: b.key, ...split(normal.filter((r) => r.orderValue >= b.min && r.orderValue < b.max)) })),
    reasons: Object.entries(REASONS)
      .map(([code, r]) => ({ code, label: r.label, fix: r.fix, count: returned.filter((x) => (x.failReason ?? 'OTHER') === code).length }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count) as Array<{ code: ReasonCode; label: string; fix: string; count: number }>,
  };
}
