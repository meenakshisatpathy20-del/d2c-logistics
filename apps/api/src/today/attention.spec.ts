import { describe, expect, it } from 'vitest';
import { attention, type OpenCase } from './attention.js';

const now = new Date('2026-12-27T06:00:00Z');
const c = (o: Partial<OpenCase>): OpenCase => ({ id: Math.random().toString(36), type: 'NDR', severity: 'WARNING', courierCode: 'EKART', courierName: 'Ekart', dueAt: null, action: 'Confirm reattempt', orderId: null, cod: 0, value: 999, waitingOn: 'OURS', ...o });

describe('exception-first home', () => {
  it('groups cases by cause and courier, the costliest first, in one headline each', () => {
    const items = attention(
      [
        c({ cod: 1400 }), c({ cod: 1400 }), c({ cod: 1400, dueAt: new Date(now.getTime() - 3_600_000) }),
        c({ type: 'NO_SCAN_48H', courierCode: 'DTDC', courierName: 'DTDC', value: 500 }),
        c({ type: 'STATUS_CONFLICT', severity: 'CRITICAL', courierCode: 'BLUEDART', courierName: 'Blue Dart', cod: 2999 }),
      ],
      now,
    );
    expect(items.map((i) => i.type)).toEqual(['STATUS_CONFLICT', 'NDR', 'NO_SCAN_48H']);
    const ndr = items[1];
    expect(ndr).toMatchObject({ count: 3, overdue: 1, level: 'urgent', courierCode: 'EKART' });
    expect(ndr.headline).toBe('Failed deliveries · 3 orders at Ekart · ₹4,200 COD at risk');
    expect(items[2].headline).toBe('Parcels with no scan for 2 days · 1 order at DTDC · ₹500 of orders');
    expect(items[0].level).toBe('critical');
  });
});
