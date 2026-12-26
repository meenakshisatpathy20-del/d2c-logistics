import { describe, expect, it } from 'vitest';
import { pickCase } from './triage.service.js';

const open = [
  { id: 'd', type: 'DETAILS_CHANGED', waitingOn: 'COURIER' },
  { id: 'n', type: 'NDR', waitingOn: null },
  { id: 'f', type: 'FAKE_ATTEMPT', waitingOn: 'COURIER' },
];

describe('a courier message goes to the case it is about', () => {
  it('"customer not available, RTO" lands on the customer\'s "nobody came" case', () => {
    expect(pickCase(open, '123 customer not available, RTO kar rahe hain', 'RTO_STATUS')?.id).toBe('f');
  });
  it('"address updated" lands on the change request', () => {
    expect(pickCase(open, '123 address updated in system', 'ADDRESS_CHANGE')?.id).toBe('d');
  });
  it('anything else goes to the same kind of case, else the one waiting on the courier', () => {
    expect(pickCase(open, 'reattempt tomorrow', 'NDR')?.id).toBe('n');
    expect(pickCase(open, 'checking', 'PICKUP_PENDING')?.id).toBe('d');
    expect(pickCase([], 'x', 'NDR')).toBeNull();
  });
});
