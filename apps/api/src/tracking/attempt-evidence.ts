/**
 * A1: was a failed delivery a real attempt? Three signals, each in plain words:
 * the customer's own answer, the call log through the delivery number, and where the scan was made
 * against the delivery city. The rule is used for our decisions; couriers see the evidence, not the rule (A3).
 */
export type AttemptSignal = { signal: 'CUSTOMER' | 'CALL' | 'PLACE'; doubt: boolean; text: string };

export function attemptEvidence(e: {
  customerSaid?: 'CAME' | 'NOBODY_CAME' | null;
  calls?: { calls: number; answered: number; text: string } | null;
  scanLocation?: string | null;
  deliveryCity?: string | null;
}): { signals: AttemptSignal[]; doubtful: boolean; summary: string } {
  const signals: AttemptSignal[] = [];
  if (e.customerSaid) signals.push({ signal: 'CUSTOMER', doubt: e.customerSaid === 'NOBODY_CAME', text: e.customerSaid === 'NOBODY_CAME' ? 'Customer says nobody came or called' : 'Customer confirms the courier came' });
  if (e.calls) signals.push({ signal: 'CALL', doubt: e.calls.calls === 0, text: e.calls.text[0].toUpperCase() + e.calls.text.slice(1) });
  const city = e.deliveryCity?.trim().toLowerCase();
  const place = e.scanLocation?.trim().toLowerCase();
  if (city && place) {
    const near = place.includes(city) || city.includes(place.split(/[\s,_-]+/)[0] ?? '');
    signals.push({ signal: 'PLACE', doubt: !near, text: near ? `Scanned in ${e.scanLocation}, the delivery city` : `Scanned in ${e.scanLocation}, not in ${e.deliveryCity}` });
  }
  const doubts = signals.filter((s) => s.doubt);
  return {
    signals,
    doubtful: doubts.length > 0,
    summary: doubts.length ? `Doubtful attempt: ${doubts.map((d) => d.text.toLowerCase()).join('; ')}` : signals.length ? 'The attempt looks real' : 'No evidence yet',
  };
}
