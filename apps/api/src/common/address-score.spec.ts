import { describe, expect, it } from 'vitest';
import { addressScore } from './address-score.js';

describe('address score (D6/D7)', () => {
  it('a full address with landmark and pin is good', () => {
    const s = addressScore({ addressLine: 'Flat 302, Sai Krupa Apartments, MG Road, near Shiv Mandir', city: 'Pune', state: 'Maharashtra', pincode: '411014', hasPin: true });
    expect(s.band).toBe('GOOD');
    expect(s.score).toBe(100);
  });
  it('no number, no street, no landmark is weak, and says what to add', () => {
    const s = addressScore({ addressLine: 'Ritu Das home Kolkata', city: 'Kolkata', state: 'West Bengal', pincode: '700091' });
    expect(s.band).toBe('WEAK');
    expect(s.missing).toEqual(expect.arrayContaining(['house or flat number', 'street, area or society name']));
  });
  it('a wrong state for the pin code costs a lot', () => {
    const s = addressScore({ addressLine: 'House 12, Lake Road, near the temple', city: 'Pune', state: 'Kerala', pincode: '411014' });
    expect(s.score).toBeLessThan(75);
    expect(s.missing.join(' ')).toMatch(/matches the state/);
  });
  it('an address we delivered to before is trusted', () => {
    expect(addressScore({ addressLine: 'Ritu home', pincode: '700091', deliveredBefore: true }).score).toBe(100);
  });
});
