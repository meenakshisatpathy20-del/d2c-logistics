/** GST rule: goods worth this much or more travel with an e-way bill (₹50,000 by default; set EWAY_BILL_LIMIT for a state's own limit). */
export const ewayLimit = () => Number(process.env.EWAY_BILL_LIMIT ?? 50_000);
/** An e-way bill number is 12 digits. */
export const EWAY_RE = /^\d{12}$/;
export const needsEway = (value: number, ewayBill?: string | null) => value >= ewayLimit() && !ewayBill;
export const ewayMessage = (value: number) =>
  `Orders of ₹${ewayLimit().toLocaleString('en-IN')} or more need an e-way bill (GST rule); this one is ₹${value.toLocaleString('en-IN')}. Add the 12-digit e-way bill number to book it, or the parcel can be held on the way.`;

/**
 * Audit L6: an e-way bill is valid 1 day for every 200 km (GST Rule 138(10)), counted from when the goods leave.
 * Road distance is taken as 1.3 times the straight line; with no distance known, 3 days (a cross-country lane).
 */
export function ewayValidUntil(from: Date, straightKm: number | null) {
  const days = straightKm == null ? 3 : Math.max(1, Math.ceil((straightKm * 1.3) / 200));
  // Valid till midnight of the last day.
  const end = new Date(from.getTime() + days * 86_400_000);
  return new Date(Math.ceil((end.getTime() + 5.5 * 3_600_000) / 86_400_000) * 86_400_000 - 5.5 * 3_600_000 - 1);
}
