/** Small in-memory limiter: at most `max` hits per key per window. */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Records a hit; returns false when the key is over the limit. */
  hit(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    recent.push(now);
    // Audit H4: re-inserted so the oldest keys are dropped first; never clear everyone's counts at once.
    this.hits.delete(key);
    this.hits.set(key, recent);
    while (this.hits.size > 10_000) this.hits.delete(this.hits.keys().next().value!);
    return recent.length <= this.max;
  }
}
