import { describe, expect, it } from 'vitest';
import { lagBreach, silentBreach, unreadableBreach } from './health.js';

describe('courier health against its own normal (H3)', () => {
  it('lag breaches only when worse than its own p95', () => {
    expect(lagBreach([30, 40, 50, 60, 200], [10, 12, 15, 20, 25, 30]).breach).toBe(true);
    expect(lagBreach([10, 12, 14, 15, 18], [10, 12, 15, 20, 25, 30]).breach).toBe(false);
    expect(lagBreach([500, 600], [10, 12, 15, 20, 25]).breach).toBe(false); // too few scans to judge
  });
  it('silent breaches after twice the usual gap', () => {
    const base = Date.UTC(2026, 11, 28, 0);
    const arrivals = [0, 30, 60, 90, 120, 150].map((m) => new Date(base + m * 60_000));
    expect(silentBreach(arrivals, new Date(base + 200 * 60_000)).breach).toBe(false);
    expect(silentBreach(arrivals, new Date(base + 300 * 60_000)).breach).toBe(true);
  });
  it('unreadable breaches on a clear rise', () => {
    expect(unreadableBreach(4, 1).breach).toBe(true);
    expect(unreadableBreach(2, 0).breach).toBe(false);
  });
});
