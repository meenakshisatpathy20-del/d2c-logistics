import { reasonText } from '../common/reason-code.js';

/**
 * H1: open transit cases that share a cause become one incident. The cause key is the courier,
 * the destination area (3-digit PIN prefix), the courier's status or reason code and a 6-hour
 * window, so "Ekart, 1100xx, customer not available" across five parcels is one problem with one
 * fix, not five rooms. A new case with the same courier, area and code joins the open incident.
 */
export const SCAN_TYPES = ['NO_SCAN_48H', 'NOT_AT_HUB', 'NDR', 'OFD_NO_RESULT', 'SCAN_PLACE_ODD', 'SCAN_TIME_ODD', 'DELAYED', 'MISROUTED'];
export const MIN_SCAN_CASES = 3;
export const WINDOW_MS = 6 * 3_600_000;

export type ScanCase = { id: string; type: string; createdAt: Date; courierCode: string; pincode: string; code: string | null };

/** The cause, without the time window: an open incident with this cause takes new cases at any time. */
export const causeOf = (c: ScanCase) => `scan:${c.courierCode}:${c.pincode.slice(0, 3)}:${c.code ?? c.type}`;

export function groupScanCases(cases: ScanCase[]) {
  const groups = new Map<string, ScanCase[]>();
  for (const c of cases) {
    const k = `${causeOf(c)}:${Math.floor(c.createdAt.getTime() / WINDOW_MS)}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  return groups;
}

/** Plain words for the cause: the reason code's label, or the case type. */
export function causeLabel(code: string | null, type: string) {
  if (code && /^[A-Z_]+$/.test(code) && code !== type) return reasonText(code);
  const T: Record<string, string> = {
    NO_SCAN_48H: 'No scan for 2 days',
    NOT_AT_HUB: 'Not reached the destination hub',
    NDR: 'Delivery failed',
    OFD_NO_RESULT: 'Out for delivery with no result',
    SCAN_PLACE_ODD: 'Scans jump between far-apart cities',
    SCAN_TIME_ODD: 'Scan times cannot be right',
    DELAYED: 'Delivery date passed',
    MISROUTED: 'Sent to the wrong city or hub',
  };
  return code && !/^[A-Z_]+$/.test(code) ? `Courier code ${code}` : (T[type] ?? type);
}
