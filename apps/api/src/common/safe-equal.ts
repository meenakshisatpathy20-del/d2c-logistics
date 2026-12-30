import { timingSafeEqual } from 'node:crypto';

/**
 * Constant-time compare of two secrets, on their bytes. Comparing string lengths first is not enough:
 * a non-ASCII header with the same number of characters has more bytes, and timingSafeEqual would throw (a 500).
 */
export function safeEqual(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
