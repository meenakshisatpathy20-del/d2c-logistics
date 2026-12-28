import { describe, expect, it } from 'vitest';
import { breakerOpen, modeNow, sureEnough, TOOLS } from './guard.js';

const now = new Date('2026-12-28T10:00:00Z');

describe('agent guard (J1, J4, J6, J8)', () => {
  it('big money needs two people; refunds and cancellations are person only', () => {
    expect(modeNow(TOOLS.raise_claim, { amount: 4000, now, reversed: 0, decided: 0 }).mode).toBe('DRAFT');
    expect(modeNow(TOOLS.raise_claim, { amount: 6000, now, reversed: 0, decided: 0 }).mode).toBe('TWO_PEOPLE');
    expect(TOOLS.refund_customer.mode).toBe('PERSON');
    expect(TOOLS.cancel_order.mode).toBe('PERSON');
  });
  it('the circuit breaker drops a tool to draft above 1 in 10 reversed', () => {
    expect(breakerOpen(1, 10)).toBe(false);
    expect(breakerOpen(2, 10)).toBe(true);
    expect(breakerOpen(2, 5)).toBe(false); // too few to judge
    expect(modeNow(TOOLS.set_waiting_on, { now, reversed: 3, decided: 20 }).mode).toBe('DRAFT');
  });
  it('a new tool drafts for 2 weeks', () => {
    const t = { ...TOOLS.set_waiting_on, since: '2026-12-20' };
    expect(modeNow(t, { now, reversed: 0, decided: 0 }).mode).toBe('DRAFT');
    expect(modeNow(t, { now: new Date('2027-01-05'), reversed: 0, decided: 0 }).mode).toBe('AUTO');
  });
  it('abstains below its confidence floor', () => {
    expect(sureEnough('MEDIUM', 'HIGH')).toBe(false);
    expect(sureEnough('HIGH', 'HIGH')).toBe(true);
    expect(sureEnough(null, undefined)).toBe(true);
  });
});
