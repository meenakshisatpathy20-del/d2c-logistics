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
