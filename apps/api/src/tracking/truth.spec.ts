import { describe, expect, it } from 'vitest';
import { confidenceOf, statusConflict, timeDoubt } from './truth.js';

const t = (h: number) => new Date(Date.UTC(2026, 10, 29, h));
const cod = { paymentMode: 'COD', codAmount: 1299 };

describe('truth check', () => {
  it('a normal journey has no conflict', () => {
    expect(statusConflict([{ status: 'PICKED_UP', occurredAt: t(1) }, { status: 'IN_TRANSIT', occurredAt: t(5) }, { status: 'DELIVERED', occurredAt: t(9) }], cod)).toBeNull();
  });

  it('RTO started, then delivered: held, with the COD money named', () => {
    const c = statusConflict([{ status: 'NDR', occurredAt: t(2) }, { status: 'RTO_INITIATED', occurredAt: t(4) }, { status: 'DELIVERED', occurredAt: t(8) }], cod);
    expect(c?.title).toBe('Delivered after the return was started');
    expect(c?.why).toMatch(/COD ₹1,299/);
  });

  it('delivered and returned both: held', () => {
    const c = statusConflict([{ status: 'DELIVERED', occurredAt: t(3) }, { status: 'RTO_DELIVERED', occurredAt: t(9) }], { paymentMode: 'PREPAID', codAmount: 0 });
    expect(c?.title).toBe('Marked both delivered and returned');
    expect(c?.why).not.toMatch(/COD/);
  });

  it('a scan after delivery: held', () => {
    expect(statusConflict([{ status: 'DELIVERED', occurredAt: t(3) }, { status: 'IN_TRANSIT', occurredAt: t(6) }], cod)?.title).toBe('Scanned again after delivery');
  });

  it('RTO then returned to seller is a normal return', () => {
    expect(statusConflict([{ status: 'RTO_INITIATED', occurredAt: t(3) }, { status: 'RTO_DELIVERED', occurredAt: t(30) }], cod)).toBeNull();
  });

  it('delivered before picked up is impossible: held', () => {
    expect(statusConflict([{ status: 'DELIVERED', occurredAt: t(2) }, { status: 'PICKED_UP', occurredAt: t(5) }], cod)?.title).toBe('Delivered before it was picked up');
  });

  it('scan times in the future or over 30 days old lower the confidence to medium', () => {
    const now = new Date('2026-12-27T06:00:00Z');
    expect(timeDoubt([{ status: 'DELIVERED', occurredAt: new Date(now.getTime() + 60 * 60_000) }], now)?.title).toMatch(/future/);
    expect(timeDoubt([{ status: 'DELIVERED', occurredAt: new Date(now.getTime() + 5 * 60_000) }], now)).toBeNull();
    expect(timeDoubt([{ status: 'IN_TRANSIT', occurredAt: new Date(now.getTime() - 31 * 86_400_000) }], now)?.title).toMatch(/30 days/);
    expect(confidenceOf(null, null)).toBe('HIGH');
    expect(confidenceOf(null, { title: '', why: '', action: '' })).toBe('MEDIUM');
    expect(confidenceOf({ title: '', why: '', action: '' }, null)).toBe('LOW');
  });
});
