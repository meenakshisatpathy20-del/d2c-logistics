/**
 * H2: how much a case matters, as one score and four levels, so the list is sorted the same way
 * for everyone. Score = rupees at risk / 100 + hours past the promised date + 3 × parcels blocked
 * + a weight for the kind of harm (high-value COD, a customer escalation, money already moved).
 *   P1 money or a customer is being harmed now
 *   P2 needs doing today
 *   P3 this week
 *   P4 for information
 */
export type Level = 'P1' | 'P2' | 'P3' | 'P4';
export type ImpactInput = {
  type: string;
  severity: string;
  dueAt: Date | null;
  waitingOn: string | null;
  escalationLevel?: number;
  title?: string;
  amount?: number | null;
  cost?: { parcels: number; value: number; cod: number; daysLate: number } | null;
};

/** Money has already moved or is about to be lost: these harm us now. */
const MONEY_NOW = new Set(['STATUS_CONFLICT', 'PAID_TWICE', 'COD_REMITTANCE_SHORT', 'COD_REMITTANCE_LATE', 'PAYMENT_WRONG_ACCOUNT', 'PAYMENT_REFUNDED', 'DELIVERED_AFTER_RTO', 'MONEY_WITHOUT_ORDER', 'CLAIM_NOT_PAID', 'LOST']);
/** The customer is the one being let down right now. */
const CUSTOMER_NOW = new Set(['FAKE_ATTEMPT', 'NOT_RECEIVED', 'DAMAGED', 'LOW_RATING', 'REVERSE_PICKUP_PENDING', 'REFUND_DUE']);

export function impact(c: ImpactInput, now: Date): { score: number; level: Level; why: string } {
  const rupees = (c.cost?.value ?? 0) + (c.cost?.cod ?? 0) + (c.cost ? 0 : (c.amount ?? 0));
  const hoursLate = (c.cost?.daysLate ?? 0) * 24;
  const blocked = c.cost?.parcels ?? 0;
  const highCod = (c.cost?.cod ?? 0) >= 2000;
  const escalated = (c.escalationLevel ?? 0) > 0 || /^Asked \d+ times/.test(c.title ?? '');
  const moneyNow = MONEY_NOW.has(c.type);
  const customerNow = CUSTOMER_NOW.has(c.type);
  const weight = (highCod ? 50 : 0) + (escalated ? 30 : 0) + (moneyNow ? 40 : 0) + (customerNow ? 25 : 0);
  const score = Math.round(rupees / 100 + hoursLate + 3 * blocked + weight);
  const overdue = !!c.dueAt && c.dueAt <= now;
  const endOfDay = new Date(now.getTime() + 24 * 3_600_000);
  const dueToday = !!c.dueAt && c.dueAt <= endOfDay;
  const level: Level =
    moneyNow || escalated || (customerNow && c.severity === 'CRITICAL') || score >= 150
      ? 'P1'
      : overdue || dueToday || c.severity === 'CRITICAL'
        ? 'P2'
        : c.dueAt || c.waitingOn === 'OURS' || !c.waitingOn
          ? 'P3'
          : 'P4';
  const parts = [
    rupees ? `₹${Math.round(rupees).toLocaleString('en-IN')} at risk` : null,
    hoursLate ? `${c.cost!.daysLate} day${c.cost!.daysLate === 1 ? '' : 's'} late` : null,
    blocked > 1 ? `${blocked} parcels blocked` : null,
    highCod ? 'high-value COD' : null,
    escalated ? 'escalated' : null,
    moneyNow ? 'money at stake now' : null,
    customerNow ? 'customer let down' : null,
    overdue ? 'overdue' : null,
  ].filter(Boolean);
  return { score, level, why: parts.join(' · ') || 'for information' };
}

export const LEVEL_LABEL: Record<Level, string> = { P1: 'P1 · harming us now', P2: 'P2 · today', P3: 'P3 · this week', P4: 'P4 · for information' };
