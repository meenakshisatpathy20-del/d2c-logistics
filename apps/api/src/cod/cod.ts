import { cells, money } from '../payments/payment-guard.js';

/** Days a courier has to pay us a delivered parcel's COD (COD_REMIT_DAYS; most pay weekly). */
export const remitDays = () => Number(process.env.COD_REMIT_DAYS ?? 7);

export type CollectedVia = 'CASH' | 'UPI';
export type PayoutRow = { awb: string; amount: number; reference: string; remittedAt: Date | null; mode: CollectedVia | null };

/**
 * Cash or the delivery agent's UPI QR, from a payout file cell or a delivered scan's remark. Couriers
 * often settle UPI collections on a different day from cash, so Finance looks at them apart.
 */
export function collectedVia(text: string | null | undefined): CollectedVia | null {
  const t = (text ?? '').toLowerCase();
  if (/\b(upi|qr|bhim|gpay|google pay|phonepe|paytm|online|digital|card|pos)\b/.test(t)) return 'UPI';
  if (/\bcash\b/.test(t)) return 'CASH';
  return null;
}

const HEADERS = {
  awb: ['awb', 'awb no', 'awb number', 'waybill', 'tracking number', 'tracking id'],
  amount: ['amount', 'cod amount', 'cod', 'remitted amount', 'remittance amount', 'net amount', 'collected amount'],
  reference: ['utr', 'utr no', 'reference', 'ref', 'remittance id', 'payout id', 'batch', 'transaction id'],
  remittedAt: ['date', 'remitted on', 'remittance date', 'payout date', 'paid on', 'credited on'],
  mode: ['payment mode', 'collection mode', 'collection type', 'mode', 'cod mode', 'paid via', 'payment type'],
};

/** A courier's COD payout file: one row per AWB. The first line is the header. */
export function parsePayout(csv: string): { rows: PayoutRow[]; errors: string[] } {
  const lines = csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], errors: ['The file has no rows under the header'] };
  const head = cells(lines[0]).map((h) => h.toLowerCase().replace(/^"|"$/g, '').trim());
  const idx = Object.fromEntries(Object.entries(HEADERS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))])) as Record<keyof typeof HEADERS, number>;
  const missing = (['awb', 'amount', 'reference'] as const).filter((k) => idx[k] < 0);
  if (missing.length) return { rows: [], errors: [`Columns not found: ${missing.map((k) => HEADERS[k][0].toUpperCase()).join(', ')}. The first line must be the header.`] };
  const rows: PayoutRow[] = [];
  const errors: string[] = [];
  lines.slice(1).forEach((line, i) => {
    const c = cells(line);
    const awb = (c[idx.awb] ?? '').replace(/^'|"/g, '').trim();
    const amount = money(c[idx.amount]);
    const reference = (c[idx.reference] ?? '').trim();
    if (!awb || !reference || !(amount > 0)) {
      errors.push(`Row ${i + 2}: needs an AWB, an amount and a UTR or reference`);
      return;
    }
    const d = idx.remittedAt >= 0 && c[idx.remittedAt] ? new Date(c[idx.remittedAt]) : null;
    rows.push({ awb, amount, reference, remittedAt: d && !Number.isNaN(d.getTime()) ? d : null, mode: idx.mode >= 0 ? collectedVia(c[idx.mode]) : null });
  });
  return { rows, errors };
}

export type CodState = 'RECEIVED' | 'SHORT' | 'DUE' | 'OVERDUE';

/** Where one delivered COD parcel's money stands. */
export function codState(p: { cod: number; remitted: number; deliveredAt: Date }, now: Date): { state: CodState; dueAt: Date; missing: number } {
  const dueAt = new Date(p.deliveredAt.getTime() + remitDays() * 24 * 3600_000);
  const missing = Math.round((p.cod - p.remitted) * 100) / 100;
  if (missing <= 0) return { state: 'RECEIVED', dueAt, missing: 0 };
  if (p.remitted > 0) return { state: 'SHORT', dueAt, missing };
  return { state: now > dueAt ? 'OVERDUE' : 'DUE', dueAt, missing };
}
