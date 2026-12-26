import { createHash } from 'node:crypto';

/**
 * Courier scans are facts from someone else's clock and system. These helpers
 * decide how a scan is identified (so a repeat is saved once), how its time is
 * read, and whether it may move a shipment's status.
 */

const IST = '+05:30';

/**
 * A courier time as India time when it carries no zone ("2026-12-26 10:05:00"),
 * as given when it does ("…Z", "…+05:30"). Never depends on the server's TZ.
 */
export function courierTime(v: string | Date): Date {
  if (v instanceof Date) return v;
  const s = v.trim();
  if (/([zZ]|[+-]\d\d:?\d\d)$/.test(s)) return new Date(s);
  const iso = s.replace(' ', 'T');
  // A date alone ("2026-12-26") is midnight India time.
  return new Date(/T\d/.test(iso) ? `${iso}${IST}` : `${iso}T00:00:00${IST}`);
}

/** Lower case, trimmed, single spaces: "  Delhi  HUB " and "delhi hub" are one place. */
export const placeKey = (location: string | null | undefined) => (location ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The scan's identity: courier, AWB, status, the minute it happened (UTC) and the place.
 * The courier's remark is left out on purpose: couriers resend a scan with an edited remark.
 * The same formula back-fills old scans in the 26 Dec migration, so both must stay equal.
 */
export function scanFingerprint(courierCode: string, awb: string, status: string, occurredAt: Date, location: string | null | undefined): string {
  const minute = occurredAt.toISOString().slice(0, 16);
  return createHash('sha256').update(`${courierCode}|${awb}|${status}|${minute}|${placeKey(location)}`, 'utf8').digest('hex');
}

/** Hash of a courier message as received, keys sorted, so the same message is stored once. */
export function payloadHash(payload: unknown): string {
  const canon = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(canon) : x && typeof x === 'object' && !(x instanceof Date) ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, canon((x as Record<string, unknown>)[k])])) : x;
  return createHash('sha256').update(JSON.stringify(canon(payload)), 'utf8').digest('hex');
}

/** How far along the journey each status is. */
export const RANK: Record<string, number> = {
  BOOKED: 0,
  PICKUP_SCHEDULED: 1,
  PICKED_UP: 2,
  IN_TRANSIT: 3,
  OUT_FOR_DELIVERY: 4,
  NDR: 4,
  RTO_INITIATED: 5,
  DELIVERED: 6,
  RTO_DELIVERED: 7,
  CANCELLED: 8,
};
export const TERMINAL = new Set(['DELIVERED', 'RTO_DELIVERED', 'CANCELLED']);

/**
 * May a scan move the shipment from `from` to `to`? Forward only, with the real loops:
 * a failed attempt goes back out for delivery (or back to the hub), and a parcel on its
 * way back to the seller keeps the return status while it moves.
 * A delivered or returned parcel never changes by a scan: a contradicting scan is a case.
 */
export function canMove(from: string, to: string): boolean {
  if (from === to || TERMINAL.has(from)) return false;
  if (from === 'RTO_INITIATED') return to === 'RTO_DELIVERED' || to === 'DELIVERED';
  if (from === 'NDR' && (to === 'OUT_FOR_DELIVERY' || to === 'IN_TRANSIT')) return true;
  if (from === 'OUT_FOR_DELIVERY' && to === 'NDR') return true;
  return (RANK[to] ?? -1) > (RANK[from] ?? -1);
}

/** The status after these scans (in time order), starting from the current one. */
export function foldStatus(current: string, scans: Array<{ status: string }>): string {
  let s = current;
  for (const e of scans) if (canMove(s, e.status)) s = e.status;
  return s;
}
