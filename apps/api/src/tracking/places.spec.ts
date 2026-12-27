import { describe, expect, it } from 'vitest';
import { cityOf, distanceKm } from './places.js';
import { placeJump } from './truth.js';

const at = (h: number) => new Date(Date.UTC(2026, 11, 20, h, 0));

describe('far-city jump (K6)', () => {
  it('reads courier hub names', () => {
    expect(cityOf('Bhiwandi_DC (Maharashtra)')?.city).toBe('bhiwandi');
    expect(cityOf('Gurgaon_Bilaspur_HB (Haryana)')?.city).toBe('bilaspur_hr');
    expect(cityOf('Bangalore hub')?.city).toBe('bangalore');
    expect(cityOf('Transit hub')).toBeNull();
    expect(Math.round(distanceKm(cityOf('Delhi')!.at, cityOf('Mumbai')!.at))).toBeGreaterThan(1100);
  });

  it('flags Delhi to Mumbai in an hour, not in a day, and not two hubs in one city', () => {
    const fast = [
      { status: 'IN_TRANSIT', location: 'Delhi hub', occurredAt: at(2) },
      { status: 'IN_TRANSIT', location: 'Mumbai hub', occurredAt: at(3) },
    ];
    const j = placeJump(fast);
    expect(j?.title).toBe('Parcel jumped between far-apart cities');
    expect(j?.why).toMatch(/km in 60 minutes/);
    expect(placeJump([fast[0], { ...fast[1], occurredAt: at(26) }])).toBeNull();
    expect(placeJump([{ status: 'IN_TRANSIT', location: 'Mumbai hub', occurredAt: at(2) }, { status: 'IN_TRANSIT', location: 'Bhiwandi_DC', occurredAt: at(2) }])).toBeNull();
    // Only pairs that include a new scan count: an old jump is not raised again.
    expect(placeJump([...fast, { status: 'IN_TRANSIT', location: 'Mumbai hub', occurredAt: at(5) }], [{ status: 'IN_TRANSIT', occurredAt: at(5) }])).toBeNull();
  });
});
