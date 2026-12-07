import { describe, expect, it } from 'vitest';
import { codState, parsePayout } from './cod.js';

describe('COD payouts', () => {
  it('reads a courier payout file with its own column names', () => {
    const r = parsePayout('Waybill,COD Amount,UTR No,Remittance Date\n1490496633752,"1,299",UTR778899,2026-11-28\n,500,UTR1,2026-11-28');
    expect(r.rows).toEqual([{ awb: '1490496633752', amount: 1299, reference: 'UTR778899', remittedAt: new Date('2026-11-28') }]);
    expect(r.errors).toHaveLength(1);
  });

  it('says which columns are missing', () => {
    expect(parsePayout('AWB,Amount\n1,2').errors[0]).toMatch(/UTR/);
  });

  it('delivered COD: due, then overdue, short, or received', () => {
    const delivered = new Date('2026-11-20T10:00:00Z');
    expect(codState({ cod: 999, remitted: 0, deliveredAt: delivered }, new Date('2026-11-24')).state).toBe('DUE');
    expect(codState({ cod: 999, remitted: 0, deliveredAt: delivered }, new Date('2026-11-29')).state).toBe('OVERDUE');
    expect(codState({ cod: 999, remitted: 900, deliveredAt: delivered }, new Date('2026-11-29'))).toMatchObject({ state: 'SHORT', missing: 99 });
    expect(codState({ cod: 999, remitted: 999, deliveredAt: delivered }, new Date('2026-11-29')).state).toBe('RECEIVED');
  });
});
