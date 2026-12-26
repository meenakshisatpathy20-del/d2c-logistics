/**
 * DIGIPIN: India Post's open 10-character code for a roughly 4 m x 4 m square,
 * worked out from latitude and longitude (no API call). Printed on the label
 * and sent to the courier with the address, so the executive finds the door.
 */
const GRID = [
  ['F', 'C', '9', '8'],
  ['J', '3', '2', '7'],
  ['K', '4', '5', '6'],
  ['L', 'M', 'P', 'T'],
];
const BOUNDS = { minLat: 2.5, maxLat: 38.5, minLng: 63.5, maxLng: 99.5 };

export function inIndia(lat: number, lng: number) {
  return lat >= BOUNDS.minLat && lat <= BOUNDS.maxLat && lng >= BOUNDS.minLng && lng <= BOUNDS.maxLng;
}

export function digipin(lat: number, lng: number): string {
  if (!inIndia(lat, lng)) throw new RangeError('That location is outside India');
  let { minLat, maxLat, minLng, maxLng } = BOUNDS;
  let code = '';
  for (let level = 1; level <= 10; level++) {
    const latStep = (maxLat - minLat) / 4;
    const lngStep = (maxLng - minLng) / 4;
    let row = 3 - Math.floor((lat - minLat) / latStep);
    let col = Math.floor((lng - minLng) / lngStep);
    row = Math.max(0, Math.min(row, 3));
    col = Math.max(0, Math.min(col, 3));
    code += GRID[row][col];
    if (level === 3 || level === 6) code += '-';
    maxLat = minLat + latStep * (4 - row);
    minLat = minLat + latStep * (3 - row);
    minLng = minLng + lngStep * col;
    maxLng = minLng + lngStep;
  }
  return code;
}

/** The centre of a DIGIPIN square, for showing it back on a map. */
export function fromDigipin(code: string): { lat: number; lng: number } {
  const chars = code.replace(/-/g, '').toUpperCase();
  if (chars.length !== 10) throw new RangeError('A DIGIPIN has 10 characters');
  let { minLat, maxLat, minLng, maxLng } = BOUNDS;
  for (const ch of chars) {
    const row = GRID.findIndex((r) => r.includes(ch));
    if (row < 0) throw new RangeError(`"${ch}" is not a DIGIPIN character`);
    const col = GRID[row].indexOf(ch);
    const latStep = (maxLat - minLat) / 4;
    const lngStep = (maxLng - minLng) / 4;
    maxLat = minLat + latStep * (4 - row);
    minLat = maxLat - latStep;
    minLng = minLng + lngStep * col;
    maxLng = minLng + lngStep;
  }
  return { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
}

export const isDigipin = (code: string) => /^[2-9CFJKLMPT]{3}-?[2-9CFJKLMPT]{3}-?[2-9CFJKLMPT]{4}$/i.test(code.trim());
