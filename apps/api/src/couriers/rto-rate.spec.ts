import { describe, expect, it } from 'vitest';
import { rtoRate, type RtoRow } from './rto-rate.js';

const now = new Date('2026-12-27T06:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const row = (o: Partial<RtoRow>): RtoRow => ({ status: 'DELIVERED', paymentMode: 'COD', pincode: '560001', orderValue: 899, bookedAt: daysAgo(20), failReason: null, ...o });

describe('RTO% counted one fixed way', () => {
  it('returned ÷ final outcomes; in transit, cancelled and the last 14 days left out; COD and prepaid apart', () => {
    const rows = [
      row({}), row({}), row({ status: 'RTO_DELIVERED', failReason: 'REFUSED' }), row({ status: 'RTO_INITIATED', failReason: 'ADDRESS_NOT_FOUND' }),
      row({ status: 'IN_TRANSIT' }), row({ status: 'CANCELLED' }),
      row({ status: 'RTO_DELIVERED', bookedAt: daysAgo(5) }), // too recent: no outcome yet for its peers
      row({ paymentMode: 'PREPAID' }), row({ paymentMode: 'PREPAID', status: 'RTO_DELIVERED', failReason: 'REFUSED' }),
    ];
    const r = rtoRate(rows, now);
    expect(r.cod).toEqual({ ended: 4, rto: 2, pct: 50 });
    expect(r.prepaid).toEqual({ ended: 2, rto: 1, pct: 50 });
    expect(r.inTransitLeftOut).toBe(1);
    expect(r.reasons.map((x) => [x.code, x.count])).toEqual([['REFUSED', 2], ['ADDRESS_NOT_FOUND', 1]]);
    // The same rows give the same number every time.
    expect(rtoRate(rows, now)).toEqual(r);
  });

  it('by pin prefix and value band, each with its count; festive months apart', () => {
    const rows = [
      row({ pincode: '110001', status: 'RTO_DELIVERED' }), row({ pincode: '110045' }), row({ pincode: '560001', orderValue: 6000 }),
      row({ bookedAt: new Date('2026-11-10T06:00:00Z'), status: 'RTO_DELIVERED' }),
    ];
    const r = rtoRate(rows, now, 90);
    expect(r.byPinPrefix.find((x) => x.key === '110')!.cod).toEqual({ ended: 2, rto: 1, pct: 50 });
    expect(r.byValue.find((x) => x.key === '5000+')!.cod).toEqual({ ended: 1, rto: 0, pct: 0 });
    expect(r.festive!.cod).toEqual({ ended: 1, rto: 1, pct: 100 });
    expect(r.cod.ended).toBe(3);
  });
});
