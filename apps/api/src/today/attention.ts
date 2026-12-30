import { PAYMENT, RAISED, WATCHDOG, groupOf } from '../issues/issue-rules.js';

/**
 * The exception-first home (L1): open cases grouped by cause (same kind, same courier),
 * scored by impact and sorted, so the first thing on screen is what costs most if left.
 * Score = severity weight + overdue + rupees at risk (COD, then order value) + parcels affected.
 */
export type OpenCase = {
  id: string;
  type: string;
  severity: string;
  courierCode: string | null;
  courierName: string | null;
  dueAt: Date | null;
  action: string | null;
  orderId: string | null;
  cod: number;
  value: number;
  waitingOn: string | null;
};

const LABEL: Record<string, string> = {
  PICKUP_UNCONFIRMED: 'Pickups not confirmed',
  PICKUP_MISSED: 'Pickups missed',
  NO_SCAN_48H: 'Parcels with no scan for 2 days',
  NDR: 'Failed deliveries',
  RTO: 'Parcels returning to us',
  WEIGHT_DISPUTE: 'Weight charges to dispute',
  ...Object.fromEntries(Object.entries(RAISED).map(([k, v]) => [k, v.label])),
  ...Object.fromEntries(Object.entries(WATCHDOG).map(([k, v]) => [k, v.label])),
  ...Object.fromEntries(Object.entries(PAYMENT).map(([k, v]) => [k, v.label])),
};
export const caseLabel = (type: string) => LABEL[type] ?? type.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function attention(cases: OpenCase[], now: Date) {
  const groups = new Map<string, OpenCase[]>();
  for (const c of cases) {
    const k = `${c.type}:${c.courierCode ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const items = [...groups.values()].map((list) => {
    const first = list[0];
    const critical = list.some((c) => c.severity === 'CRITICAL');
    const overdue = list.filter((c) => c.dueAt && c.dueAt < now).length;
    const cod = list.reduce((n, c) => n + c.cod, 0);
    const value = list.reduce((n, c) => n + c.value, 0);
    const ours = list.filter((c) => !c.waitingOn || c.waitingOn === 'OURS').length;
    // Whose turn it is for the rest: the most common other party.
    const others = list.map((c) => c.waitingOn).filter((w): w is string => !!w && w !== 'OURS');
    const waitingOn = others.sort((a, b) => others.filter((x) => x === b).length - others.filter((x) => x === a).length)[0] ?? null;
    const score = (critical ? 100 : 30) + overdue * 15 + Math.min(150, cod / 200) + Math.min(60, value / 1000) + list.length * 5 + ours * 5;
    const who = first.courierName ? ` at ${first.courierName}` : '';
    // COD is at risk only while the parcel is still to be delivered or paid: not for a weight bill or a payout case.
    const codAtStake = !['WEIGHT', 'MONEY'].includes(groupOf(first.type));
    const money = cod > 0 && codAtStake ? ` · ${rupees(cod)} COD at risk` : value > 0 && groupOf(first.type) !== 'PICKUPS' ? ` · ${rupees(value)} of orders` : '';
    const unit = groupOf(first.type) === 'MONEY' && !first.orderId ? 'case' : groupOf(first.type) === 'PICKUPS' ? 'pickup' : 'order';
    return {
      key: `${first.type}:${first.courierCode ?? ''}`,
      type: first.type,
      group: groupOf(first.type),
      courierCode: first.courierCode,
      count: list.length,
      overdue,
      level: critical ? 'critical' : overdue ? 'urgent' : 'normal',
      // e.g. "Failed deliveries · 3 orders at Ekart · ₹4,200 COD at risk"
      headline: `${caseLabel(first.type)} · ${list.length} ${unit}${list.length === 1 ? '' : 's'}${who}${money}`,
      waitingOn,
      action: first.action ?? 'Open',
      waitingOnUs: ours,
      score: Math.round(score),
      ids: list.map((c) => c.id),
    };
  });
  return items.sort((a, b) => b.score - a.score);
}
