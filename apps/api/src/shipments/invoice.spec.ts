import { financialYear, invoiceNumber, invoiceTotals, stateCode } from './invoice.js';

describe('GST invoice', () => {
  it('same state: the GST inside the price is split into CGST and SGST', () => {
    const t = invoiceTotals([{ name: 'Kurta', qty: 2, price: 1050 }], 5, 'Maharashtra', 'maharashtra');
    expect(t.interState).toBe(false);
    expect(t.total).toBe(2100);
    expect(t.taxable).toBe(2000);
    expect(t.cgst + t.sgst).toBe(100);
    expect(t.cgst).toBe(50);
    expect(t.igst).toBe(0);
  });

  it('another state: IGST, with each item at its own rate and shipping as a line', () => {
    const t = invoiceTotals([{ name: 'Earrings', qty: 1, price: 1030, gstRate: 3 }, { name: 'Box', qty: 1, price: 118 }], 18, 'MH', 'Karnataka', 59);
    expect(t.interState).toBe(true);
    expect(t.lines.map((l) => l.rate)).toEqual([3, 18, 18]);
    expect(t.lines[0].taxable).toBe(1000);
    expect(t.lines[2]).toMatchObject({ name: 'Shipping', taxable: 50, tax: 9 });
    expect(t.igst).toBe(30 + 18 + 9);
    expect(t.cgst).toBe(0);
    expect(t.total).toBe(1207);
  });

  it('state names and codes match', () => {
    expect(stateCode(' Tamil  Nadu ')).toBe('TN');
    expect(stateCode('TN')).toBe('TN');
  });

  it('numbers run per financial year in India time', () => {
    expect(financialYear(new Date('2027-03-31T18:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T18:31:00Z'))).toBe('2027-28'); // 1 April, 00:01 IST
    expect(invoiceNumber('STAR', new Date('2026-12-27T06:00:00Z'), 42)).toBe('STAR/2627/00042');
    // CGST Rule 46(b): never more than 16 characters, even with the longest prefix Settings allowed before.
    expect(invoiceNumber('ABCDEFGHIJ', new Date('2026-12-27T06:00:00Z'), 99999).length).toBeLessThanOrEqual(16);
    expect(invoiceNumber('INV', new Date('2026-12-27T06:00:00Z'), 1)).toBe('INV/2627/00001');
  });
});
