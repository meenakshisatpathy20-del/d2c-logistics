import { parseWhen } from './when.js';
import { read } from './triage.js';
import { needFor } from './room.service.js';

// Wed 9 Dec 2026, 8 am IST
const now = new Date('2026-12-09T02:30:00Z');
const ist = (d: Date | null) => d?.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: 'numeric', minute: '2-digit' });

describe('Reading the day a courier names', () => {
  it('a weekday with no time is the end of that working day', () => {
    expect(ist(parseWhen('will be done by friday', now))).toBe('Fri, 7:00 pm');
    expect(ist(parseWhen('monday tak ho jayega', now))).toBe('Mon, 7:00 pm');
  });
  it('a weekday with a time, "parso", and today meaning next week once past', () => {
    expect(ist(parseWhen('friday 11 am', now))).toBe('Fri, 11:00 am');
    expect(ist(parseWhen('parso', now))).toBe('Fri, 7:00 pm');
    expect(ist(parseWhen('wednesday 7 am', now))).toBe('Wed, 7:00 am');
    expect(parseWhen('wednesday 7 am', now)!.getTime() - now.getTime()).toBeGreaterThan(6 * 24 * 3600_000);
  });
  it('a COD remittance promise is money owed, with its date', () => {
    const r = read('COD remittance for last week will be done by Friday', now);
    expect(r).toMatchObject({ kind: 'MONEY', type: 'COD_REMITTANCE_LATE' });
    expect(ist(r.promiseAt)).toBe('Fri, 7:00 pm');
  });
});

describe('What the agent asks the courier for', () => {
  it('matches the problem, never a pickup time on a delivery problem', () => {
    expect(needFor('NOT_RECEIVED', '123')).toContain('delivery proof');
    expect(needFor('DAMAGED', '123')).toContain('photos');
    expect(needFor('DELAYED', '123')).toContain('current location');
    expect(needFor('COD_REMITTANCE_LATE', '')).toContain('UTR');
    expect(needFor('PICKUP_PENDING', '123')).toContain("executive's name");
  });
});

describe('Hinglish times and money replies', () => {
  it('"kal 11 baje" is 11 am tomorrow, "4 baje" is 4 pm', () => {
    expect(ist(parseWhen('kal 11 baje tak ho jayega', now))).toBe('Thu, 11:00 am');
    expect(ist(parseWhen('4 baje tak', now))).toBe('Wed, 4:00 pm');
  });
  it('"it has been adjusted" and "finance team is on leave" are about money, not a pickup', () => {
    expect(read('@Sakshi It has been adjusted', now)).toMatchObject({ kind: 'MONEY', type: 'CREDIT_NOTE_PENDING' });
    expect(read('Finance team is on leave today, I have informed them', now)).toMatchObject({ kind: 'MONEY' });
    expect(needFor('CREDIT_NOTE_PENDING', '')).toContain('credit note');
  });
  it('"please let me arrange pickup" is a promise that still needs a time', () => {
    expect(read('please let me arrange pickup', now)).toMatchObject({ kind: 'PROMISE', promiseAt: null });
  });
});
