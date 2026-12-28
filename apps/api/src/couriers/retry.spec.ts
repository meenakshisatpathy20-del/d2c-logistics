import { describe, expect, it, vi } from 'vitest';
import { RetryableError, withRetry } from './retry.js';

const sleep = vi.fn(async () => {});

describe('courier read retries (audit #18)', () => {
  it('retries a timeout or 5xx with growing waits, then succeeds', async () => {
    let n = 0;
    const r = await withRetry(async () => {
      if (++n < 3) throw new RetryableError('HTTP 503');
      return 'ok';
    }, { sleep });
    expect(r).toBe('ok');
    expect(sleep.mock.calls.map((c) => (c as unknown as [number])[0])).toEqual([500, 1500]);
  });
  it('does not retry a wrong request', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new Error('HTTP 400'); }, { sleep })).rejects.toThrow('HTTP 400');
    expect(n).toBe(1);
  });
  it('gives up after 3 tries', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new RetryableError('HTTP 502'); }, { sleep })).rejects.toThrow('HTTP 502');
    expect(n).toBe(3);
  });
});
