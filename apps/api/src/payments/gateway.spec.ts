import { describe, expect, it } from 'vitest';
import { diagnoseGateways, type GatewayEvent, gatewayRecovered } from './gateway.js';

const ev = (gateway: string, status: string, n: number, errorCode: string | null = null): GatewayEvent[] =>
  Array.from({ length: n }, (_, i) => ({
    gateway,
    status,
    errorCode,
    amount: 500,
    at: new Date(Date.UTC(2026, 11, 3, 10, i)),
  }));

describe('gateway diagnosis', () => {
  it('normal noise is not an incident (the decoy)', () => {
    expect(diagnoseGateways([...ev('RAZORPAY', 'CAPTURED', 18), ...ev('RAZORPAY', 'FAILED', 2), ...ev('CASHFREE', 'CAPTURED', 9)], 0)).toBeNull();
  });

  it('too few payments: no guess', () => {
    expect(diagnoseGateways([...ev('RAZORPAY', 'FAILED', 3)], 2)).toBeNull();
  });

  it('one gateway down, the other fine, customers complaining: gateway outage, High, switch to the backup', () => {
    const d = diagnoseGateways([...ev('RAZORPAY', 'FAILED', 12, 'GATEWAY_ERROR'), ...ev('RAZORPAY', 'CAPTURED', 3), ...ev('CASHFREE', 'CAPTURED', 8)], 2)!;
    expect(d).toMatchObject({
      cause: 'GATEWAY_DOWN',
      gateway: 'RAZORPAY',
      backup: 'CASHFREE',
      confidence: 'HIGH',
      failed: 12,
    });
    expect(d.evidence.join(' ')).toMatch(/not a checkout bug/);
  });

  it('only one gateway and no other sign: Not sure', () => {
    expect(diagnoseGateways([...ev('RAZORPAY', 'FAILED', 9), ...ev('RAZORPAY', 'CAPTURED', 2)], 0)?.confidence).toBe('NOT_SURE');
  });

  it('every gateway failing: the checkout is broken, switching would not help', () => {
    const d = diagnoseGateways([...ev('RAZORPAY', 'FAILED', 10), ...ev('CASHFREE', 'FAILED', 9)], 1)!;
    expect(d.cause).toBe('CHECKOUT_BROKEN');
    expect(d.backup).toBeNull();
  });

  it('recovered only when enough new payments succeed', () => {
    expect(gatewayRecovered(ev('CASHFREE', 'CAPTURED', 3)).recovered).toBe(false);
    expect(gatewayRecovered([...ev('CASHFREE', 'CAPTURED', 9), ...ev('CASHFREE', 'FAILED', 1)]).recovered).toBe(true);
    expect(gatewayRecovered([...ev('CASHFREE', 'CAPTURED', 5), ...ev('CASHFREE', 'FAILED', 5)]).recovered).toBe(false);
  });
});
