import { describe, expect, it } from 'vitest';
import { digipin, fromDigipin, inIndia, isDigipin } from './digipin.js';

describe('DIGIPIN', () => {
  it('starts with the region (New Delhi is 39J-49L-…) and decodes back to within 4 metres', () => {
    for (const [lat, lng] of [[28.622788, 77.21376], [12.9716, 77.5946], [19.076, 72.8777], [26.85, 80.95]]) {
      const code = digipin(lat, lng);
      const back = fromDigipin(code);
      expect(Math.abs(back.lat - lat) * 111_000).toBeLessThan(4);
      expect(Math.abs(back.lng - lng) * 111_000 * Math.cos((lat * Math.PI) / 180)).toBeLessThan(4);
    }
    expect(digipin(28.622788, 77.21376).startsWith('39J-49L-')).toBe(true);
    expect(isDigipin('39J-49L-L8T4')).toBe(true);
    expect(isDigipin('ABC-DEF-GHIJ')).toBe(false);
  });
  it('is 10 characters in 3-3-4 groups', () => {
    expect(digipin(19.076, 72.8777)).toMatch(/^[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{4}$/);
  });
  it('refuses a point outside India', () => {
    expect(inIndia(51.5, -0.12)).toBe(false);
    expect(() => digipin(51.5, -0.12)).toThrow();
  });
});
