import { checkAddress, statesForPin } from './address-check.js';

describe('address check', () => {
  it('passes a normal Indian address', () => {
    expect(checkAddress({ addressLine: 'Flat 302, Sai Krupa CHS, Link Road, Malad West', city: 'Mumbai', state: 'Maharashtra', pincode: '400064' })).toEqual({ ok: true, warnings: [] });
    expect(checkAddress({ addressLine: 'H.No 12, Gali 4, Shastri Nagar', state: 'Delhi', pincode: '110052' }).ok).toBe(true);
  });

  it('catches the addresses that come back as RTO', () => {
    expect(checkAddress({ addressLine: 'near temple', pincode: '400064' }).warnings).toContain('the address is too short: add house number, street and area');
    expect(checkAddress({ addressLine: 'Opposite the big temple, main market road, Malad', pincode: '400064' }).warnings).toEqual(['no house, flat or building number']);
    expect(checkAddress({ addressLine: 'test test', pincode: '400064' }).warnings).toContain('the address looks like a placeholder');
    expect(checkAddress({ addressLine: 'aaaaaaa street 4 sector 9', pincode: '400064' }).warnings).toContain('the address has repeated letters');
  });

  it('a pin code from another state is flagged; short state names are understood', () => {
    expect(checkAddress({ addressLine: 'Flat 2, Lake View, Andheri East', state: 'Karnataka', pincode: '400069' }).warnings).toEqual(['pin code 400069 is not in Karnataka']);
    expect(checkAddress({ addressLine: 'Flat 2, Lake View, Andheri East', state: 'MH', pincode: '400069' }).ok).toBe(true);
    expect(checkAddress({ addressLine: 'Flat 2, Lake View, Andheri East', state: 'Some Region', pincode: '400069' }).ok).toBe(true);
    expect(checkAddress({ addressLine: 'Flat 2, Lake View, Andheri East', pincode: '990001' }).warnings).toEqual(['pin code 990001 does not exist']);
    expect(statesForPin('560001')).toEqual(['karnataka']);
  });
});
