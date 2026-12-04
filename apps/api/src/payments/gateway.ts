/**
 * Payment gateway health. A storm of failed checkouts is usually one cause:
 * one gateway down (switch to the backup) or the checkout itself broken (every
 * gateway failing: switching would not help). Rules decide; confidence is
 * High only when two independent signs agree, and too little data means no
 * incident at all, never a guess.
 */
export type GatewayEvent = {
  gateway: string;
  status: string;
  errorCode: string | null;
  amount: number;
  at: Date;
};
export type GatewayDiagnosis = {
  cause: 'GATEWAY_DOWN' | 'CHECKOUT_BROKEN';
  gateway: string | null;
  backup: string | null;
  confidence: 'HIGH' | 'MEDIUM' | 'NOT_SURE';
  evidence: string[];
  attempts: number;
  failed: number;
  valueFailed: number;
};

export const WINDOW_MIN = () => Number(process.env.GATEWAY_WINDOW_MIN ?? 15);
const MIN_ATTEMPTS = () => Number(process.env.GATEWAY_MIN_ATTEMPTS ?? 8);
const BAD_RATE = () => Number(process.env.GATEWAY_BAD_RATE ?? 0.4);
const OK_RATE = 0.15;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function gatewayStats(events: GatewayEvent[]) {
  const by = new Map<
    string,
    {
      attempts: number;
      failed: number;
      valueFailed: number;
      codes: Map<string, number>;
    }
  >();
  for (const e of events) {
    if (!['CAPTURED', 'FAILED', 'AUTHORIZED'].includes(e.status)) continue;
    const g = by.get(e.gateway) ?? {
      attempts: 0,
      failed: 0,
      valueFailed: 0,
      codes: new Map(),
    };
    g.attempts++;
    if (e.status === 'FAILED') {
      g.failed++;
      g.valueFailed += e.amount;
      if (e.errorCode) g.codes.set(e.errorCode, (g.codes.get(e.errorCode) ?? 0) + 1);
    }
    by.set(e.gateway, g);
  }
  return by;
}

/** One diagnosis for the last window of payments, or null when nothing is wrong (or there is too little to say). */
export function diagnoseGateways(events: GatewayEvent[], tickets: number): GatewayDiagnosis | null {
  const stats = gatewayStats(events);
  const rate = (g: { attempts: number; failed: number }) => (g.attempts ? g.failed / g.attempts : 0);
  const bad = [...stats.entries()].filter(([, g]) => g.attempts >= MIN_ATTEMPTS() && rate(g) >= BAD_RATE()).sort((a, b) => b[1].failed - a[1].failed);
  if (!bad.length) return null;
  const healthy = [...stats.entries()].filter(([, g]) => g.attempts >= 3 && rate(g) < OK_RATE);
  const others = [...stats.entries()].filter(([name]) => !bad.some(([b]) => b === name));
  const sum = (k: 'attempts' | 'failed' | 'valueFailed') => bad.reduce((n, [, g]) => n + g[k], 0);
  const ticketLine = tickets ? [`${tickets} customer message${tickets > 1 ? 's' : ''} about payment failing in the same window`] : [];

  // Every gateway with traffic is failing: the checkout (or the store) is broken, not one gateway.
  if (bad.length >= 2 && !healthy.length) {
    return {
      cause: 'CHECKOUT_BROKEN',
      gateway: null,
      backup: null,
      confidence: tickets ? 'MEDIUM' : 'NOT_SURE',
      evidence: [
        ...bad.map(([n, g]) => `${n}: ${g.failed} of ${g.attempts} payments failed (${pct(rate(g))})`),
        'Every gateway is failing at once, so switching gateway would not help',
        ...ticketLine,
      ],
      attempts: sum('attempts'),
      failed: sum('failed'),
      valueFailed: sum('valueFailed'),
    };
  }
  const [name, g] = bad[0];
  const codes = [...g.codes.entries()].sort((a, b) => b[1] - a[1]);
  const topCode = codes[0];
  const backup = healthy.find(([n]) => n !== name)?.[0] ?? null;
  const evidence = [
    `${name}: ${g.failed} of ${g.attempts} payments failed in ${WINDOW_MIN()} min (${pct(rate(g))})`,
    ...(topCode ? [`Mostly error ${topCode[0]} (${topCode[1]} of ${g.failed})`] : []),
    ...(backup
      ? [`${backup} is working normally: ${stats.get(backup)!.failed} of ${stats.get(backup)!.attempts} failed, so it is not a checkout bug`]
      : others.length
        ? []
        : ['No other gateway had payments in the window to compare with']),
    ...ticketLine,
  ];
  // Two independent signs: another gateway is fine (rules out the checkout) or customers say so too.
  const signs = (backup ? 1 : 0) + (tickets ? 1 : 0) + (topCode && topCode[1] >= g.failed * 0.6 ? 1 : 0);
  return {
    cause: 'GATEWAY_DOWN',
    gateway: name,
    backup,
    confidence: backup && signs >= 2 ? 'HIGH' : signs >= 1 ? 'MEDIUM' : 'NOT_SURE',
    evidence,
    attempts: g.attempts,
    failed: g.failed,
    valueFailed: g.valueFailed,
  };
}

/** The fix worked when new payments succeed again: at least this many, at this rate. */
export function gatewayRecovered(after: GatewayEvent[], okRate = Number(process.env.GATEWAY_OK_RATE ?? 0.9), min = 5) {
  const tried = after.filter((e) => ['CAPTURED', 'FAILED', 'AUTHORIZED'].includes(e.status));
  const ok = tried.filter((e) => e.status !== 'FAILED').length;
  return {
    tried: tried.length,
    ok,
    rate: tried.length ? ok / tried.length : 0,
    recovered: tried.length >= min && ok / tried.length >= okRate,
  };
}
