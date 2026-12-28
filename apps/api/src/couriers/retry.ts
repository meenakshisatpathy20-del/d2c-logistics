/**
 * Audit #18: a courier read (tracking, serviceability, labels) that times out or gets a 5xx or 429
 * is tried again, waiting a little longer each time. A wrong request (4xx) is not retried, and
 * neither is a booking: sending it twice could book twice (a booking that times out becomes a
 * "booking unknown" case for a person instead).
 */
export class RetryableError extends Error {}

export async function withRetry<T>(fn: () => Promise<T>, o: { tries?: number; baseMs?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<T> {
  const tries = o.tries ?? 3;
  const base = o.baseMs ?? 500;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const retryable = e instanceof RetryableError || (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError' || e instanceof TypeError; // fetch network failures are TypeErrors
      if (!retryable || i === tries - 1) throw e;
      await sleep(base * 3 ** i);
    }
  }
  throw last;
}
