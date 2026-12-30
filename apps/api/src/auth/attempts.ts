import type { PrismaService } from '../prisma/prisma.service.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/**
 * Audit #14: limits counted in the database, so they hold across restarts and servers, and per
 * account or phone whatever IP the tries come from (the in-memory per-IP limit stays in front).
 *  LOGIN_FAIL  wrong password for one account
 *  OTP_SEND    real SMS codes sent to one phone or account (each one costs money)
 *  OTP_FAIL    wrong codes for one account, order or phone
 */
export const CAPS: Record<string, Array<{ ms: number; max: number; wait: string }>> = {
  LOGIN_FAIL: [
    { ms: 15 * MIN, max: 10, wait: '15 minutes' },
    { ms: DAY, max: 30, wait: 'tomorrow' },
  ],
  // Real SMS to one number: 3 an hour, 10 a day (stops SMS bombing; each one costs money).
  OTP_SEND: [
    { ms: 60 * MIN, max: 3, wait: 'an hour' },
    { ms: DAY, max: 10, wait: 'tomorrow' },
  ],
  // 5 wrong codes lock that account, order or phone for 15 minutes.
  OTP_FAIL: [{ ms: 15 * MIN, max: 5, wait: '15 minutes' }],
};

/** The message to show when the key is over a cap, or null. */
export async function overCap(prisma: PrismaService, kind: keyof typeof CAPS, key: string, now = new Date()) {
  for (const c of CAPS[kind]) {
    const n = await prisma.authAttempt.count({ where: { kind, key, at: { gte: new Date(now.getTime() - c.ms) } } });
    if (n >= c.max) return `Too many tries. Please try again ${c.wait === 'tomorrow' ? 'tomorrow' : `in ${c.wait}`}.`;
  }
  return null;
}

export function recordAttempt(prisma: PrismaService, kind: keyof typeof CAPS, key: string, now = new Date()) {
  return prisma.authAttempt.create({ data: { kind, key, at: now } });
}

/** SMS that really goes out costs money; demo codes shown on screen do not. */
export const realSms = () => process.env.OTP_DELIVERY === 'sms';
