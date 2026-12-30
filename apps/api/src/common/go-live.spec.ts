import { describe, expect, it } from 'vitest';
import { goLive, goLiveProblems } from './go-live.js';
import { safeEqual } from './safe-equal.js';

describe('GO_LIVE', () => {
  const ready = {
    GO_LIVE: 'true', OTP_DELIVERY: 'sms', SEED_DEMO_HISTORY: 'false', DEMO_PASSWORD: 'a-long-private-one', SESSION_SECRET: 'x'.repeat(40),
    PUBLIC_URL: 'https://ship.example.in', DELHIVERY_API_TOKEN: 'tok',
  };
  it('is off unless set, so the demo site keeps working', () => expect(goLive({})).toBe(false));
  it('lists every demo setting left, and nothing when ready', () => {
    expect(goLiveProblems(ready)).toEqual([]);
    expect(goLiveProblems({ ...ready, OTP_DELIVERY: 'demo', DEMO_PASSWORD: 'D2C@demo2026', SEED_DEMO_HISTORY: undefined, DEMO_SITE: 'true' })).toHaveLength(4);
    expect(goLiveProblems({ ...ready, PUBLIC_URL: 'http://ship.example.in' })[0]).toMatch(/https/);
  });
});

describe('safeEqual', () => {
  it('compares bytes: a same-length non-ASCII value is a no, not a crash', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('ab€', 'abc')).toBe(false);
    expect(safeEqual(undefined, 'abc')).toBe(false);
  });
});
