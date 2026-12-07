import { describe, expect, it } from 'vitest';
import { statusConflict } from './truth.js';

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
});
