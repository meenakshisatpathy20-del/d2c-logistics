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
