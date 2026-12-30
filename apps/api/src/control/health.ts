/**
 * H3: each courier measured against its own normal, not one fixed number. A check breaches
 * when today is clearly worse than the courier's own last 14 days; an alert goes out only after
 * two breaches in a row, and never inside a declared holiday or courier downtime window.
 */
export type Check = 'LAG' | 'SILENT' | 'SYNC' | 'UNREADABLE' | 'BRIDGE';

export const p95 = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)];
};
export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Lag: the last 6 hours' p95 above the courier's own 14-day p95 (at least 5 scans in each). */
export function lagBreach(recentMin: number[], normalMin: number[]) {
  const now = p95(recentMin);
  const normal = p95(normalMin);
  if (now === null || normal === null || recentMin.length < 5 || normalMin.length < 5) return { breach: false, value: now, normal };
  return { breach: now > Math.max(normal, 15), value: now, normal };
}

/** Silent: no webhook for twice the courier's usual gap between webhooks (and at least an hour). */
export function silentBreach(arrivals: Date[], now: Date) {
  const t = [...arrivals].map((d) => d.getTime()).sort((a, b) => a - b);
  if (t.length < 5) return { breach: false, value: null, normal: null };
  const gaps = t.slice(1).map((x, i) => (x - t[i]) / 60_000).filter((g) => g > 0);
  const usual = median(gaps);
  const since = (now.getTime() - t[t.length - 1]) / 60_000;
  if (usual === null) return { breach: false, value: since, normal: null };
  return { breach: since > Math.max(2 * usual, 60), value: Math.round(since), normal: Math.round(usual) };
}

/** Unreadable: today's unreadable-scan cases more than twice the usual day, and at least 3. */
export function unreadableBreach(today: number, perDayNormal: number) {
  return { breach: today >= 3 && today > 2 * perDayNormal, value: today, normal: Math.round(perDayNormal * 10) / 10 };
}

export const CHECK_LABEL: Record<Check, string> = {
  LAG: 'Scans reaching us later than usual',
  SILENT: 'Courier updates have gone quiet',
  SYNC: 'Tracking calls to the courier are failing',
  UNREADABLE: 'More scans we cannot read than usual',
  BRIDGE: 'WhatsApp bridge is not sending',
};

/** Minutes a message for a courier group may wait before the bridge counts as down. */
export const BRIDGE_STALE_MIN = 5;
