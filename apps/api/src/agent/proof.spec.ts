import { exifTakenAt, proofVerdict } from './proof.js';

const hours = { opensAt: 10, closesAt: 19, saturdayClosesAt: 16 };
// Fri 27 Nov 2026, 3:02 pm IST
const t = new Date('2026-11-27T09:32:00Z');
const base = { claimAt: t, takenAt: t, hasPhoto: true, shows: null, vendor: 'Star India', hours };

describe('Proof agent: is a "warehouse closed" claim true?', () => {
  it('rejects a claim inside the hours when the photo shows it open', () => {
    expect(proofVerdict({ ...base, shows: 'OPEN', seen: 'shop open, staff inside' })).toMatchObject({ verdict: 'REJECTED', confidence: 'HIGH' });
  });
  it('rejects a photo taken hours before the message', () => {
    const r = proofVerdict({ ...base, takenAt: new Date(t.getTime() - 6 * 3600_000), shows: 'SHUTTER_CLOSED' });
    expect(r.verdict).toBe('REJECTED');
    expect(r.reasons[0]).toMatch(/not from this pickup attempt/);
  });
  it('accepts a shut shutter after closing time', () => {
    const late = new Date('2026-11-27T14:20:00Z'); // 7:50 pm
    expect(proofVerdict({ ...base, claimAt: late, takenAt: late, shows: 'SHUTTER_CLOSED' })).toMatchObject({ verdict: 'ACCEPTED', confidence: 'HIGH' });
  });
  it('asks the vendor when the hours say open but the photo shows shut', () => {
    expect(proofVerdict({ ...base, shows: 'SHUTTER_CLOSED' }).verdict).toBe('CHECK_VENDOR');
  });
  it('asks for proof when there is no photo inside the hours', () => {
    expect(proofVerdict({ ...base, hasPhoto: false, takenAt: null }).verdict).toBe('NEEDS_PROOF');
  });
  it('without an AI reading, the hours decide, with lower confidence', () => {
    expect(proofVerdict({ ...base, takenAt: null })).toMatchObject({ verdict: 'REJECTED', confidence: 'NOT_SURE' });
  });
  it('reads the camera time from a JPEG', () => {
    // Minimal JPEG: SOI + APP1 Exif with IFD0 holding DateTime (0x0132).
    const dt = Buffer.from('2026:11:27 15:02:10\0', 'ascii');
    const tiff = Buffer.alloc(8 + 2 + 12 + 4);
    tiff.write('II', 0, 'ascii');
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8);
    tiff.writeUInt16LE(0x0132, 10);
    tiff.writeUInt16LE(2, 12);
    tiff.writeUInt32LE(dt.length, 14);
    tiff.writeUInt32LE(tiff.length, 18);
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff, dt]);
    const app1 = Buffer.alloc(4);
    app1.writeUInt16BE(0xffe1, 0);
    app1.writeUInt16BE(body.length + 2, 2);
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), app1, body, Buffer.from([0xff, 0xda, 0, 2])]);
    expect(exifTakenAt(jpeg)?.toISOString()).toBe('2026-11-27T09:32:10.000Z');
    expect(exifTakenAt(Buffer.from([0x89, 0x50]))).toBeNull();
  });
});
