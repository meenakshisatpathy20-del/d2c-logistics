/**
 * GST tax invoice lines. Prices from the store include GST (as an MRP does), so each
 * line is split back into taxable value and tax. Same state for seller and buyer:
 * CGST + SGST, half each; different states: IGST.
 */
export type InvoiceItem = { name: string; sku?: string; qty: number; price: number; hsn?: string; gstRate?: number };

export type InvoiceLine = InvoiceItem & { rate: number; taxable: number; tax: number; total: number };

export type InvoiceTotals = {
  lines: InvoiceLine[];
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  interState: boolean;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Indian states by name, so "Maharashtra", "MH" and "maharashtra " match. */
const STATE_CODES: Record<string, string> = {
  'andhra pradesh': 'AP', 'arunachal pradesh': 'AR', assam: 'AS', bihar: 'BR', chhattisgarh: 'CG', goa: 'GA', gujarat: 'GJ', haryana: 'HR',
  'himachal pradesh': 'HP', jharkhand: 'JH', karnataka: 'KA', kerala: 'KL', 'madhya pradesh': 'MP', maharashtra: 'MH', manipur: 'MN',
  meghalaya: 'ML', mizoram: 'MZ', nagaland: 'NL', odisha: 'OD', orissa: 'OD', punjab: 'PB', rajasthan: 'RJ', sikkim: 'SK', 'tamil nadu': 'TN',
  telangana: 'TS', tripura: 'TR', 'uttar pradesh': 'UP', uttarakhand: 'UK', 'west bengal': 'WB', delhi: 'DL', 'new delhi': 'DL',
  'jammu and kashmir': 'JK', ladakh: 'LA', puducherry: 'PY', chandigarh: 'CH', 'andaman and nicobar islands': 'AN', lakshadweep: 'LD',
  'dadra and nagar haveli and daman and diu': 'DN',
};
export const stateCode = (s: string | null | undefined) => {
  const k = (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return STATE_CODES[k] ?? k.toUpperCase();
};

export function invoiceTotals(items: InvoiceItem[], defaultRate: number, sellerState: string, buyerState: string, shipping = 0): InvoiceTotals {
  const interState = !!buyerState && stateCode(sellerState) !== stateCode(buyerState);
  const all: InvoiceItem[] = shipping > 0 ? [...items, { name: 'Shipping', qty: 1, price: shipping, hsn: '996812' }] : items;
  const lines = all.map((it) => {
    const rate = it.gstRate ?? defaultRate;
    const total = r2(it.qty * it.price);
    const taxable = r2(total / (1 + rate / 100));
    return { ...it, rate, taxable, tax: r2(total - taxable), total };
  });
  const taxable = r2(lines.reduce((a, l) => a + l.taxable, 0));
  const tax = r2(lines.reduce((a, l) => a + l.tax, 0));
  const half = r2(tax / 2);
  return {
    lines,
    taxable,
    cgst: interState ? 0 : half,
    sgst: interState ? 0 : r2(tax - half),
    igst: interState ? tax : 0,
    total: r2(lines.reduce((a, l) => a + l.total, 0)),
    interState,
  };
}

/** Indian financial year (April to March) in IST, e.g. "2026-27". */
export function financialYear(at: Date) {
  const ist = new Date(at.getTime() + 330 * 60_000);
  const y = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

/**
 * Audit H7: CGST Rule 46(b) allows at most 16 characters, unique within the financial year.
 * "STAR/2627/00042" (15): prefix up to 5, the year as 4 digits, a 5-digit running number.
 */
export const INVOICE_MAX = 16;
export const invoiceNumber = (prefix: string, at: Date, seq: number) => {
  const fy = financialYear(at).replace('-', '').slice(2); // "2026-27" -> "2627"
  const run = String(seq).padStart(5, '0');
  const room = INVOICE_MAX - fy.length - run.length - 2;
  return `${prefix.slice(0, Math.max(1, room))}/${fy}/${run}`.slice(0, INVOICE_MAX);
};
