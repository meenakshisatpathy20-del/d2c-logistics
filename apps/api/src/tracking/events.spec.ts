import { describe, expect, it } from 'vitest';
import { canMove, courierTime, foldStatus, payloadHash, scanFingerprint } from './events.js';

describe('courierTime', () => {
  it('reads a time with no zone as India time, whatever the server zone', () => {
    expect(courierTime('2026-12-26 10:05:00').toISOString()).toBe('2026-12-26T04:35:00.000Z');
    expect(courierTime('2026-12-26T10:05:00').toISOString()).toBe('2026-12-26T04:35:00.000Z');
    expect(courierTime('2026-12-26T10:05:00.250').toISOString()).toBe('2026-12-26T04:35:00.250Z');
  });
  it('keeps a time that carries its zone', () => {
    expect(courierTime('2026-12-26T04:35:00Z').toISOString()).toBe('2026-12-26T04:35:00.000Z');
    expect(courierTime('2026-12-26T10:05:00+05:30').toISOString()).toBe('2026-12-26T04:35:00.000Z');
    expect(courierTime('2026-12-26T10:05:00+0530').toISOString()).toBe('2026-12-26T04:35:00.000Z');
  });
  it('reads a date alone as midnight in India', () => {
    expect(courierTime('2026-12-26').toISOString()).toBe('2026-12-25T18:30:00.000Z');
  });
});

describe('scanFingerprint', () => {
  const at = new Date('2026-12-26T04:35:12Z');
  it('is the same for the same scan, whatever the spacing, case or seconds', () => {
    expect(scanFingerprint('DELHIVERY', '123', 'NDR', at, ' Delhi  Hub')).toBe(scanFingerprint('DELHIVERY', '123', 'NDR', new Date('2026-12-26T04:35:50Z'), 'delhi hub'));
  });
  it('differs by place, minute, status, AWB and courier', () => {
    const base = scanFingerprint('DELHIVERY', '123', 'NDR', at, 'Delhi hub');
    expect(scanFingerprint('DELHIVERY', '123', 'NDR', at, 'Noida hub')).not.toBe(base);
    expect(scanFingerprint('DELHIVERY', '123', 'NDR', new Date('2026-12-26T04:36:00Z'), 'Delhi hub')).not.toBe(base);
    expect(scanFingerprint('DELHIVERY', '123', 'IN_TRANSIT', at, 'Delhi hub')).not.toBe(base);
    expect(scanFingerprint('DELHIVERY', '124', 'NDR', at, 'Delhi hub')).not.toBe(base);
    expect(scanFingerprint('BLUEDART', '123', 'NDR', at, 'Delhi hub')).not.toBe(base);
  });
});

describe('payloadHash', () => {
  it('ignores key order', () => {
    expect(payloadHash({ a: 1, b: [{ y: 2, x: 1 }] })).toBe(payloadHash({ b: [{ x: 1, y: 2 }], a: 1 }));
  });
});

describe('forward-only status', () => {
  it('moves forward', () => {
    expect(foldStatus('PICKED_UP', [{ status: 'IN_TRANSIT' }, { status: 'OUT_FOR_DELIVERY' }, { status: 'DELIVERED' }])).toBe('DELIVERED');
  });
  it('never moves back from in transit to picked up', () => {
    expect(canMove('IN_TRANSIT', 'PICKED_UP')).toBe(false);
  });
  it('keeps the reattempt loop', () => {
    expect(foldStatus('OUT_FOR_DELIVERY', [{ status: 'NDR' }, { status: 'IN_TRANSIT' }, { status: 'OUT_FOR_DELIVERY' }, { status: 'DELIVERED' }])).toBe('DELIVERED');
  });
  it('a delivered or returned parcel is not changed by a later scan', () => {
    expect(foldStatus('DELIVERED', [{ status: 'IN_TRANSIT' }, { status: 'RTO_DELIVERED' }])).toBe('DELIVERED');
    expect(foldStatus('RTO_DELIVERED', [{ status: 'DELIVERED' }])).toBe('RTO_DELIVERED');
  });
  it('a parcel on its way back keeps the return status while it moves', () => {
    expect(foldStatus('RTO_INITIATED', [{ status: 'IN_TRANSIT' }, { status: 'OUT_FOR_DELIVERY' }])).toBe('RTO_INITIATED');
    expect(foldStatus('RTO_INITIATED', [{ status: 'RTO_DELIVERED' }])).toBe('RTO_DELIVERED');
  });
});
