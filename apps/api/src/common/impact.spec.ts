import { describe, expect, it } from 'vitest';
import { impact } from './impact.js';

const now = new Date('2026-12-28T06:00:00Z');
const base = { severity: 'WARNING', dueAt: null, waitingOn: 'COURIER' };

describe('impact score and level (H2)', () => {
  it('money moving now is P1 whatever the amount', () => {
    expect(impact({ ...base, type: 'STATUS_CONFLICT', cost: { parcels: 1, value: 300, cod: 0, daysLate: 0 } }, now).level).toBe('P1');
  });
  it('a customer asking for the third time is P1', () => {
    expect(impact({ ...base, type: 'CUSTOMER_REQUEST', title: 'Asked 3 times: call the customer' }, now).level).toBe('P1');
  });
  it('overdue is P2, due later is P3, waiting on someone else with no deadline is P4', () => {
    expect(impact({ ...base, type: 'NDR', dueAt: new Date(now.getTime() - 60_000) }, now).level).toBe('P2');
    expect(impact({ ...base, type: 'NDR', dueAt: new Date(now.getTime() + 3 * 86_400_000) }, now).level).toBe('P3');
    expect(impact({ ...base, type: 'NOT_AT_HUB' }, now).level).toBe('P4');
  });
  it('rupees, days late and blocked parcels add up; more money ranks higher', () => {
    const small = impact({ ...base, type: 'NO_SCAN_48H', cost: { parcels: 1, value: 500, cod: 0, daysLate: 0 } }, now);
    const big = impact({ ...base, type: 'NO_SCAN_48H', cost: { parcels: 4, value: 9000, cod: 2500, daysLate: 2 } }, now);
    expect(big.score).toBe(Math.round(11500 / 100 + 48 + 12 + 50));
    expect(big.score).toBeGreaterThan(small.score);
    expect(big.level).toBe('P1');
    expect(big.why).toMatch(/₹11,500 at risk · 2 days late · 4 parcels blocked · high-value COD/);
  });
});
