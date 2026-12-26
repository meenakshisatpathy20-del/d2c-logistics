/** GST rule: goods worth this much or more travel with an e-way bill (₹50,000 by default; set EWAY_BILL_LIMIT for a state's own limit). */
export const ewayLimit = () => Number(process.env.EWAY_BILL_LIMIT ?? 50_000);
/** An e-way bill number is 12 digits. */
export const EWAY_RE = /^\d{12}$/;
export const needsEway = (value: number, ewayBill?: string | null) => value >= ewayLimit() && !ewayBill;
export const ewayMessage = (value: number) =>
  `Orders of ₹${ewayLimit().toLocaleString('en-IN')} or more need an e-way bill (GST rule); this one is ₹${value.toLocaleString('en-IN')}. Add the 12-digit e-way bill number to book it, or the parcel can be held on the way.`;
