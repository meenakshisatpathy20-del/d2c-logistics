import { hoursLabel, type WorkingHours, wasOpenAt } from '../common/ist.js';

/**
 * The Proof agent's rules, free of the database so each can be tested. The AI
 * only says what a photo shows; these rules decide whether a "warehouse
 * closed" claim stands, so the same claim always gets the same answer.
 */

export type Shows = 'SHUTTER_CLOSED' | 'OPEN' | 'PARCELS' | 'UNCLEAR';
export type Confidence = 'HIGH' | 'MEDIUM' | 'NOT_SURE';
export type ProofVerdict = 'REJECTED' | 'ACCEPTED' | 'NEEDS_PROOF' | 'CHECK_VENDOR';

export type ProofInput = {
  claimAt: Date; // when the message was sent
  takenAt: Date | null; // when the camera took the photo (EXIF), if it says
  hasPhoto: boolean;
  shows: Shows | null; // what the AI saw; null = no AI reading
  seen?: string | null; // the AI's words for it
  vendor: string;
  hours: WorkingHours;
};

export type ProofResult = { verdict: ProofVerdict; confidence: Confidence; reasons: string[] };

/** A photo older than this before the message is not from this attempt. */
const STALE_HOURS = 3;

const clock = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });

export function proofVerdict(i: ProofInput): ProofResult {
  const reasons: string[] = [];
  if (i.hasPhoto && i.takenAt) {
    const age = (i.claimAt.getTime() - i.takenAt.getTime()) / 3600_000;
    if (age > STALE_HOURS) {
      return { verdict: 'REJECTED', confidence: 'HIGH', reasons: [`The photo was taken at ${clock(i.takenAt)}, ${Math.round(age)} hours before the message: it is not from this pickup attempt.`] };
    }
  }
  const at = i.takenAt ?? i.claimAt;
  const open = wasOpenAt(at, i.hours);
  reasons.push(`${i.vendor} is open ${hoursLabel(i.hours)}; at ${clock(at)} it ${open ? 'was open' : 'was closed'}.`);
  if (i.hasPhoto && !i.takenAt) reasons.push('The photo carries no time of its own, so the message time is used.');
  if (i.seen) reasons.push(`The photo shows: ${i.seen}.`);
  const timed = i.hasPhoto && !!i.takenAt;

  if (!i.hasPhoto) {
    return open
      ? { verdict: 'NEEDS_PROOF', confidence: 'MEDIUM', reasons: [...reasons, 'No photo was sent with the claim.'] }
      : { verdict: 'ACCEPTED', confidence: 'MEDIUM', reasons };
  }
  if (i.shows === 'OPEN' || i.shows === 'PARCELS') {
    return { verdict: 'REJECTED', confidence: 'HIGH', reasons: [...reasons, 'The photo shows the place open, not shut.'] };
  }
  if (i.shows === 'SHUTTER_CLOSED') {
    return open
      ? { verdict: 'CHECK_VENDOR', confidence: 'MEDIUM', reasons: [...reasons, 'The hours say open but the photo shows it shut: the vendor is asked to confirm.'] }
      : { verdict: 'ACCEPTED', confidence: timed ? 'HIGH' : 'MEDIUM', reasons };
  }
  // No AI reading of the photo: the hours decide.
  return open
    ? { verdict: 'REJECTED', confidence: timed ? 'MEDIUM' : 'NOT_SURE', reasons: [...reasons, 'A claim inside the declared hours needs a clear photo of the shut warehouse.'] }
    : { verdict: 'ACCEPTED', confidence: 'MEDIUM', reasons };
}

/**
 * The time a JPEG says it was taken (EXIF DateTimeOriginal, else DateTime),
 * read as India time. Returns null for screenshots, PNGs and stripped photos.
 */
export function exifTakenAt(buf: Buffer): Date | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 < buf.length) {
    if (buf[p] !== 0xff) return null;
    const marker = buf[p + 1];
    const len = buf.readUInt16BE(p + 2);
    if (marker === 0xe1 && buf.toString('ascii', p + 4, p + 10) === 'Exif\0\0') return readTiff(buf.subarray(p + 10, p + 2 + len));
    if (marker === 0xda) return null;
    p += 2 + len;
  }
  return null;
}

function readTiff(t: Buffer): Date | null {
  if (t.length < 8) return null;
  const le = t.toString('ascii', 0, 2) === 'II';
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const entries = (ifd: number) => {
    if (ifd + 2 > t.length) return [];
    const n = u16(ifd);
    const out: Array<{ tag: number; count: number; value: number }> = [];
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12;
      if (e + 12 > t.length) break;
      out.push({ tag: u16(e), count: u32(e + 4), value: u32(e + 8) });
    }
    return out;
  };
  const ascii = (off: number, count: number) => (off + count <= t.length ? t.toString('ascii', off, off + count).replace(/\0.*$/, '') : '');
  const ifd0 = entries(u32(4));
  const exifPtr = ifd0.find((e) => e.tag === 0x8769)?.value;
  const original = exifPtr ? entries(exifPtr).find((e) => e.tag === 0x9003) : undefined;
  const any = original ?? ifd0.find((e) => e.tag === 0x0132);
  if (!any) return null;
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(ascii(any.value, any.count));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 330 * 60_000);
  return Number.isNaN(d.getTime()) ? null : d;
}
