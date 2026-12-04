import { rankCause } from './rank.js';

const base = { parcels: 14, packed: 14, missedSlots: 2, confirmedSlots: 0, oldestHours: 50, remindersIgnored: 3, promisesBroken: 1, claimsRejected: 1, courierHealthyElsewhere: true };

describe('Incident root cause', () => {
  it('packed parcels, missed slots and a rejected excuse point at the courier, with high confidence', () => {
    const r = rankCause(base);
    expect(r).toMatchObject({ cause: 'COURIER_HUB', confidence: 'HIGH' });
    expect(r.evidence[0].text).toMatch(/14 of 14 parcels packed/);
  });
  it('unpacked parcels with a confirmed executive point at the vendor', () => {
    expect(rankCause({ ...base, packed: 2, confirmedSlots: 1, missedSlots: 0, claimsRejected: 0, remindersIgnored: 0, promisesBroken: 0, oldestHours: 30 }).cause).toBe('VENDOR_NOT_PACKED');
  });
  it('says Not sure when the evidence is thin', () => {
    expect(rankCause({ parcels: 3, packed: 2, missedSlots: 0, confirmedSlots: 0, oldestHours: 26, remindersIgnored: 0, promisesBroken: 0, claimsRejected: 0, courierHealthyElsewhere: false }).confidence).toBe('NOT_SURE');
  });
});
