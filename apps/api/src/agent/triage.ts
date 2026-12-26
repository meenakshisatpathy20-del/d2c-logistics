import { refsIn, amountIn } from './agent.service.js';
import { parseWhen } from './when.js';

/**
 * The triage agent's reading rules, free of the database so each can be tested.
 * It reads courier chat the way our team writes it: AWB lists with one line of
 * text, "kindly update on status of pickup", "aligned for tomorrow", "is it not
 * yet marked rto, getting it update soon", "warehouse closed".
 */

export type ChatLine = { sender: string; sentAt: Date; body: string };
export type Party = 'OURS' | 'COURIER' | 'VENDOR' | 'UNKNOWN';
export type Kind = 'ASK' | 'PROMISE' | 'DONE' | 'CLAIM' | 'MONEY' | 'BLOCKED' | 'REPLY' | 'INFO';
export type Reading = { kind: Kind; type: string | null; promiseAt: Date | null; amount: number | null; refs: string[] };

const SYSTEM_LINE = /(messages and calls are end-to-end encrypted|<media omitted>|this message was deleted|created group|added you|changed the subject|changed this group|joined using this group|left$|removed .+$|security code changed|pinned a message)/i;

/** "28/11/26" or "28/11/2026" (India: day first). */
function day(d: string, m: string, y: string, monthFirst = false): [number, number, number] {
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  return monthFirst ? [year, Number(d) - 1, Number(m)] : [year, Number(m) - 1, Number(d)];
}

/**
 * Indian phones export dates day first (28/11/26); a phone set to US English
 * exports month first ([11/28/26, 5:46:12 PM]). The whole export uses one, so
 * look at all its dates: a first number over 12 means day first, a second over
 * 12 means month first. Day first when nothing tells.
 */
function monthFirstIn(lines: string[]): boolean {
  let dayFirst = 0;
  let monthFirst = 0;
  for (const l of lines) {
    const m = EXPORT.exec(l);
    const w = m ? null : WEB.exec(l);
    if (!m && !w) continue;
    if (Number(m ? m[1] : w![4]) > 12) dayFirst++;
    if (Number(m ? m[2] : w![5]) > 12) monthFirst++;
  }
  return monthFirst > dayFirst;
}

/** Hour and minute from "5:46", "5:46 pm", "17:46", "5:46 PM" (with the odd spaces WhatsApp puts in). */
function clock(h: string, min: string, ampm?: string): [number, number] {
  let hour = Number(h);
  const a = ampm?.toLowerCase().replace(/[.\s]/g, '');
  if (a === 'pm' && hour < 12) hour += 12;
  if (a === 'am' && hour === 12) hour = 0;
  return [hour, Number(min)];
}

/** A wall-clock time in India as a moment. */
function ist(y: number, mo: number, d: number, h: number, mi: number): Date {
  return new Date(Date.UTC(y, mo, d, h, mi) - 330 * 60_000);
}

const AMPM = '([ap]\\.?\\s?m\\.?)';
// Android export: "28/11/26, 5:46 pm - ~ Isha ~: text"   iOS: "[28/11/26, 5:46:12 PM] Isha: text"
const EXPORT = new RegExp(`^\\[?(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{2,4}),?\\s+(\\d{1,2}):(\\d{2})(?::\\d{2})?\\s*${AMPM}?\\]?\\s*(?:-\\s*)?([^:]{1,80}?):\\s?(.*)$`, 'i');
// Copied from WhatsApp Web: "[5:46 pm, 28/11/2026] ~ Isha ~: text"
const WEB = new RegExp(`^\\[(\\d{1,2}):(\\d{2})\\s*${AMPM}?,\\s*(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{2,4})\\]\\s*([^:]{1,80}?):\\s?(.*)$`, 'i');

/** "~ Isha ~", "Sakshi Shaw D2c", "+91 90710 42287" → a clean display name. */
export const cleanName = (s: string) => s.replace(/[~‪‬‎‏]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Splits a WhatsApp chat export, or text copied from WhatsApp Web, into
 * messages. A line that does not start a message belongs to the one above.
 * Text with no WhatsApp headers at all is one message from the person pasting.
 */
export function parseChat(text: string, now: Date, pastedBy: string): ChatLine[] {
  const out: ChatLine[] = [];
  const lines = text.replace(/\r/g, '').replace(/ | /g, ' ').split('\n');
  const mf = monthFirstIn(lines);
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m = EXPORT.exec(line);
    if (m) {
      const [y, mo, d] = day(m[1], m[2], m[3], mf);
      const [h, mi] = clock(m[4], m[5], m[6]);
      out.push({ sender: cleanName(m[7]), sentAt: ist(y, mo, d, h, mi), body: m[8] });
      continue;
    }
    m = WEB.exec(line);
    if (m) {
      const [h, mi] = clock(m[1], m[2], m[3]);
      const [y, mo, d] = day(m[4], m[5], m[6], mf);
      out.push({ sender: cleanName(m[7]), sentAt: ist(y, mo, d, h, mi), body: m[8] });
      continue;
    }
    if (out.length) out[out.length - 1].body += `\n${line}`;
  }
  if (!out.length) return text.trim() ? [{ sender: pastedBy, sentAt: now, body: text.trim() }] : [];
  return out.map((l) => ({ ...l, body: l.body.trim() })).filter((l) => l.body && !SYSTEM_LINE.test(l.body));
}

/**
 * AWBs and order numbers in a message. A phone number or pin code is not one:
 * a bare 10-digit number starting 6-9 is a mobile, and 6 digits is a pin code.
 */
export function chatRefs(body: string): string[] {
  const text = body.replace(/\+91[\s-]?\d{5}[\s-]?\d{5}/g, ' ');
  return refsIn(text).filter((r) => !/^[6-9]\d{9}$/.test(r) && !/^\d{6}$/.test(r) && !/^[A-Z]+$/.test(r) && !/^\d{1,2}-(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*-\d{2,4}$/.test(r));
}

/** Long enough to be an AWB we should know about (shorter numbers are order numbers, codes, amounts). */
export const looksLikeAwb = (r: string) => r.length >= 8;

/**
 * What a message says, by plain rules. Order matters: "picked up" beats "pickup",
 * a money amount with credit words beats everything, and a time anywhere makes
 * it a promise ("aligned for tomorrow", "by 4 pm", "kal tak").
 */
export function read(body: string, now: Date): Reading {
  const t = body.toLowerCase().replace(/\s+/g, ' ');
  const refs = chatRefs(body);
  const amount = amountIn(body);
  const promiseAt = parseWhen(t, now);

  if ((amount !== null && /\b(credit|refund|adjust|owe|payment|deduct|invoice|remit|cod amount|settle)/.test(t)) || /\b(cod )?remittance\b|\bcod (payment|amount|money)\b|\b(been|is|was|will be) adjusted\b|\bcredit note\b|\b(finance|accounts) team\b/.test(t)) {
    return { kind: 'MONEY', type: /remit|cod/.test(t) ? 'COD_REMITTANCE_LATE' : 'CREDIT_NOTE_PENDING', promiseAt, amount, refs };
  }
  if (/\b(on hold|business .*hold|blocked|not booking|stop(ped)? booking|no new (pickups|bookings))\b/.test(t)) {
    return { kind: 'BLOCKED', type: 'BOOKING_BLOCKED', promiseAt: null, amount, refs };
  }
  // "DA is asking the seller to come to a far off location": the pickup is at our warehouse, not at their hub.
  if (/\bfar[- ]?(off|away)\b|\bcome to (the |a |their )?(hub|branch|office|godown)\b|\b(drop|bring) (it|them|the (parcels?|boxes?|shipments?)) (at|to) (the |their |a )?(hub|branch|office|godown)\b|\bself[- ]?drop\b/.test(t)) {
    return { kind: 'CLAIM', type: 'PICKUP_FAR_DROP', promiseAt: null, amount, refs };
  }
  if (/\b(warehouse|shop|store|seller|vendor) (was |is )?(closed|shut)|\bclosed\b.*\b(warehouse|shop)|not ready|pickup attempted|attempted pickup|no one (was )?(there|available)|seller not available|\b(warehouse|shop|godown|dukaan|shutter) (band|bandh)\b|\b(band|bandh) (tha|thi|hai|hain)\b|(maal|material|parcel|shipment)s? (ready|tayyar|taiyar) nahi|ready nahi|not packed|packed nahi/.test(t)) {
    // "Saturday pickup has been attempted" tells what happened, not when it will: no promise unless a future time is given.
    return { kind: 'CLAIM', type: 'PICKUP_CLAIM', promiseAt: /\b(will|shall|today|tomorrow|kal|aaj|by \d)/.test(t) ? promiseAt : null, amount, refs };
  }
  const type = typeFor(t);
  if (/^(done|ok done)\b|\b(picked up|pickup done|pickup (is )?completed|has been picked|delivered successfully|ho gaya|hogaya|has been delivered|marked rto|rto (is )?initiated|pickups? (are|is|has been|have been|got) (done|completed)|(has|have) been (scanned|sacnned)|(it|this) is done|pickups? (is |are )?done)\b/.test(t) && !/\?|\bnot\b|\bnahi\b/.test(t)) {
    return { kind: 'DONE', type, promiseAt: null, amount, refs };
  }
  if (promiseAt || /\b(let me arrange|will arrange|arranging|aligned|will be (picked|delivered|done|updated|marked)|will (do|update|check|pick)|by eod|getting it (done|update)|update (you )?soon|shall|kar denge|ho jayega)\b/.test(t)) {
    return { kind: 'PROMISE', type, promiseAt, amount, refs };
  }
  if (/\?|\b(kindly|please|pls|plz|update|status|what is|when will|why|share|confirm|revert|escalate|reminder|follow ?up|still not|not yet|pending)\b/.test(t)) {
    return { kind: 'ASK', type, promiseAt: null, amount, refs };
  }
  return { kind: refs.length ? 'ASK' : 'INFO', type: refs.length ? type : null, promiseAt: null, amount, refs };
}

/** The problem a message is about, from its words. null = decide from the parcel's own status. */
export function typeFor(t: string): string | null {
  if (/\b(rto|return to origin|returned to (seller|origin)|rto warehouse)\b/.test(t)) return 'RTO_STATUS';
  if (/\breverse pick ?up\b/.test(t)) return 'REVERSE_PICKUP_PENDING';
  if (/\bweight\b/.test(t)) return 'WEIGHT_CHARGE';
  if (/\b(damaged|tampered|broken|missing item|items? missing|empty box)\b/.test(t)) return 'DAMAGED';
  if (/\b(lost|untraceable|not traceable|misplaced)\b/.test(t)) return 'LOST';
  if (/\b(fake attempt|nobody came|no one came|did not come|didn'?t come)\b/.test(t)) return 'FAKE_ATTEMPT';
  if (/\b(not received|didn'?t receive|did not receive|fake delivery|wrongly delivered)\b/.test(t)) return 'NOT_RECEIVED';
  if (/\b(address|reschedul|new date)\b/.test(t)) return 'ADDRESS_CHANGE';
  if (/\b(misrouted|wrong hub|wrong city)\b/.test(t)) return 'MISROUTED';
  if (/\b(pick ?up|picked|rsm|manifest|not picked|unpicked)\b/.test(t)) return 'PICKUP_PENDING';
  if (/\b(delay|delayed|late|stuck|not moving|edd|no movement|no update)\b/.test(t)) return 'DELAYED';
  return null;
}

/** For a parcel with no clue in the words: what is most likely wrong, from where it is. */
export function typeForStatus(status: string): string {
  if (['BOOKED', 'PICKUP_SCHEDULED'].includes(status)) return 'PICKUP_PENDING';
  if (['RTO_INITIATED', 'RTO_DELIVERED'].includes(status)) return 'RTO_STATUS';
  if (status === 'NDR') return 'ADDRESS_CHANGE';
  if (status === 'DELIVERED') return 'NOT_RECEIVED';
  return 'DELAYED';
}

/**
 * A reply to a numbered list, by item number: "1 - Ramesh 4 pm, 2 - delivered" or
 * "1) kal tak\n2) done". Times like "4.30" are not item numbers. Empty when the message is not numbered.
 */
export function numberedParts(body: string, max: number): { n: number; text: string }[] {
  const marks = [...body.matchAll(/(?:^|[\s,;])(?:#|no\.?\s*)?(\d{1,2})\s*[.)\-–:]\s*(?=[^\d\s.)\-–:])/gi)];
  const parts: { n: number; text: string }[] = [];
  for (let i = 0; i < marks.length; i++) {
    const n = Number(marks[i][1]);
    const start = marks[i].index! + marks[i][0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index! : body.length;
    const text = body.slice(start, end).replace(/^[\s,;]+|[\s,;]+$/g, '');
    if (n < 1 || n > max || !text || parts.some((p) => p.n === n)) return [];
    parts.push({ n, text });
  }
  // "1" alone could be anything; a numbered answer starts at the start of the message.
  return parts.length && /^\s*(?:#|no\.?\s*)?\d{1,2}\s*[.)\-–:]/i.test(body) ? parts : [];
}
