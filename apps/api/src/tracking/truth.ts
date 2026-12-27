import { cityOf, distanceKm } from './places.js';
/**
 * Truth check: courier scans that contradict each other are never closed
 * quietly. Example from our own orders: a parcel marked "Returning to seller"
 * (RTO) then shows "Delivered", and the COD money never arrives. The order must
 * not look delivered and done; someone has to get the proof of delivery and
 * the money.
 */
export type Scan = { status: string; occurredAt: Date };
export type Conflict = { title: string; why: string; action: string };

const when = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function statusConflict(scans: Scan[], order: { paymentMode: string; codAmount: number }): Conflict | null {
  const sorted = [...scans].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const rtoAt = sorted.find((s) => s.status === 'RTO_INITIATED');
  const deliveredAt = sorted.find((s) => s.status === 'DELIVERED');
  const rtoDoneAt = sorted.find((s) => s.status === 'RTO_DELIVERED');
  const cod = order.paymentMode === 'COD' && order.codAmount > 0;
  const money = cod ? ` COD ₹${order.codAmount.toLocaleString('en-IN')}: the courier must show it was collected and remit it.` : '';

  // Returned and delivered: only one can be true.
  if (deliveredAt && rtoDoneAt) {
    return {
      title: 'Marked both delivered and returned',
      why: `Courier scans say Delivered (${when(deliveredAt.occurredAt)}) and Returned to seller (${when(rtoDoneAt.occurredAt)}).${money}`,
      action: 'Get proof of delivery or the return receipt',
    };
  }
  // Return started, then delivered: the case that cost us money.
  if (rtoAt && deliveredAt && deliveredAt.occurredAt > rtoAt.occurredAt) {
    return {
      title: 'Delivered after the return was started',
      why: `Courier marked it Returning to seller (${when(rtoAt.occurredAt)}), then Delivered (${when(deliveredAt.occurredAt)}).${money} Confirm with the customer before closing.`,
      action: 'Get proof of delivery and confirm with the customer',
    };
  }
  // Delivered before it was ever picked up: the order of the scans is impossible.
  const pickedAt = sorted.find((s) => s.status === 'PICKED_UP');
  if (deliveredAt && pickedAt && deliveredAt.occurredAt < pickedAt.occurredAt) {
    return {
      title: 'Delivered before it was picked up',
      why: `Courier scans say Delivered (${when(deliveredAt.occurredAt)}) before Picked up (${when(pickedAt.occurredAt)}).${money}`,
      action: 'Ask the courier for the real scan times and proof of delivery',
    };
  }
  // Delivered, then moving again: a delivered parcel does not travel.
  if (deliveredAt) {
    const after = sorted.find((s) => s.occurredAt > deliveredAt.occurredAt && ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR', 'RTO_INITIATED'].includes(s.status));
    if (after) {
      return {
        title: 'Scanned again after delivery',
        why: `Delivered (${when(deliveredAt.occurredAt)}), then ${after.status.replace(/_/g, ' ').toLowerCase()} (${when(after.occurredAt)}).${money}`,
        action: 'Ask the courier which scan is true',
      };
    }
  }
  return null;
}

/**
 * Scans whose time cannot be right (K6): in the future, or more than 30 days before we got them.
 * Not a contradiction, but the status they bring is applied with medium confidence (K5):
 * no customer message and no money moves until a person or a later scan confirms it.
 */
export const FUTURE_SLACK_MS = 15 * 60_000;
export const TOO_OLD_MS = 30 * 24 * 3_600_000;
export function timeDoubt(scans: Array<{ status: string; occurredAt: Date }>, receivedAt: Date): Conflict | null {
  const future = scans.find((s) => s.occurredAt.getTime() > receivedAt.getTime() + FUTURE_SLACK_MS);
  if (future) return { title: 'Courier scan time is in the future', why: `${future.status.replace(/_/g, ' ').toLowerCase()} is dated ${when(future.occurredAt)}, after it reached us (${when(receivedAt)}).`, action: 'Ask the courier for the real scan time' };
  const old = scans.find((s) => receivedAt.getTime() - s.occurredAt.getTime() > TOO_OLD_MS);
  if (old) return { title: 'Courier scan is over 30 days old', why: `${old.status.replace(/_/g, ' ').toLowerCase()} is dated ${when(old.occurredAt)} but reached us only on ${when(receivedAt)}.`, action: 'Ask the courier whether this scan is current' };
  return null;
}

/** K5: how sure we are of a status change. HIGH applies fully; MEDIUM applies without customer messages or money; LOW is held. */
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW';
export const confidenceOf = (conflict: Conflict | null, doubt: Conflict | null): Confidence => (conflict ? 'LOW' : doubt ? 'MEDIUM' : 'HIGH');

/**
 * K6: a parcel "jumps" between far-apart cities faster than a plane plus the trucks on each end
 * could move it (over 300 km at more than 500 km/h between two scans). Usually a scan keyed
 * at the wrong hub or a wrong time. Like an odd time, it is applied with medium confidence.
 */
export const JUMP_MIN_KM = 300;
export const JUMP_MAX_KMH = 500;
export function placeJump(scans: Array<{ status: string; occurredAt: Date; location?: string | null }>, only?: Array<{ occurredAt: Date; status: string }>): Conflict | null {
  const placed = [...scans]
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
    .map((s) => ({ s, c: cityOf(s.location) }))
    .filter((x): x is { s: (typeof scans)[number]; c: NonNullable<ReturnType<typeof cityOf>> } => !!x.c);
  const isNew = (s: { occurredAt: Date; status: string }) => !only || only.some((o) => o.occurredAt.getTime() === s.occurredAt.getTime() && o.status === s.status);
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1];
    const b = placed[i];
    if (a.c.city === b.c.city || (!isNew(a.s) && !isNew(b.s))) continue;
    const km = distanceKm(a.c.at, b.c.at);
    const hours = Math.max(1 / 60, (b.s.occurredAt.getTime() - a.s.occurredAt.getTime()) / 3_600_000);
    if (km >= JUMP_MIN_KM && km / hours > JUMP_MAX_KMH) {
      const mins = Math.round(hours * 60);
      return {
        title: 'Parcel jumped between far-apart cities',
        why: `Scanned at ${a.s.location} (${when(a.s.occurredAt)}), then at ${b.s.location} (${when(b.s.occurredAt)}): ${Math.round(km)} km in ${mins < 120 ? `${mins} minutes` : `${Math.round(hours)} hours`}.`,
        action: 'Ask the courier which hub really has the parcel',
      };
    }
  }
  return null;
}
