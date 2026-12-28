import { describe, expect, it } from 'vitest';
import { causeOf, groupScanCases } from './scan-incidents.js';

const at = (h: number) => new Date(Date.UTC(2026, 11, 28, h));
const c = (id: string, h: number, pin = '110017', code: string | null = 'CUSTOMER_UNAVAILABLE', courier = 'EKART') => ({ id, type: 'NDR', createdAt: at(h), courierCode: courier, pincode: pin, code });

describe('one incident per cause (H1)', () => {
  it('groups by courier, 3-digit PIN area, code and 6-hour window', () => {
    const g = groupScanCases([c('a', 1), c('b', 2, '110045'), c('d', 3), c('e', 3, '560034'), c('f', 3, '110017', 'REFUSED'), c('g', 3, '110017', null, 'DTDC'), c('h', 8)]);
    const sizes = [...g.values()].map((x) => x.length).sort((a, b) => a - b);
    expect(sizes).toEqual([1, 1, 1, 1, 3]);
    expect(causeOf(c('x', 9))).toBe('scan:EKART:110:CUSTOMER_UNAVAILABLE');
  });
});
