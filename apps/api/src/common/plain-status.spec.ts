import { describe, expect, it } from 'vitest';
import { plainStatus, STATUS_PLAIN } from './plain-status.js';

describe('plain status with the next step (H4)', () => {
  it('every status has a plain label and a next step in English and Hindi', () => {
    for (const s of ['BOOKED', 'PICKUP_SCHEDULED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR', 'DELIVERED', 'RTO_INITIATED', 'RTO_DELIVERED', 'CANCELLED']) {
      const p = STATUS_PLAIN[s];
      expect(p.en && p.hi && p.nextEn && p.nextHi).toBeTruthy();
    }
  });
  it('a failed delivery uses the courier code and remark', () => {
    const r = plainStatus('NDR', { statusCode: 'EOD-74', remark: 'Consignee not available' });
    expect(r.label).toMatch(/^Delivery failed: /);
    expect(r.next.length).toBeGreaterThan(10);
    expect(r.code).toBe('EOD-74');
    expect(plainStatus('NDR', { remark: 'Address incomplete', lang: 'hi' }).label).toMatch(/^डिलीवरी नहीं हो पाई: /);
  });
});
