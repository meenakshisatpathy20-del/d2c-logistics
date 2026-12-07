import { describe, expect, it } from 'vitest';
import { personOf, promiseResults, trustScore } from './trust.js';

const t = (h: number) => new Date(Date.UTC(2026, 11, 1, h));

describe('Courier Trust Score', () => {
  it('names the person behind a promise', () => {
    expect(personOf('Ravi N. (WhatsApp group)')).toBe('Ravi N.');
    expect(personOf('Suresh (logged by Ops Executive)')).toBe('Suresh');
  });

  it('a promise followed by a broken mark is broken; one that held is kept; a future one is pending', () => {
    const r = promiseResults(
      [
        { flagId: 'f', kind: 'PARTNER_REPLY', at: t(1), promiseAt: t(4), actorName: 'Ravi N. (WhatsApp group)', actorParty: 'COURIER' },
        { flagId: 'f', kind: 'PROMISE_BROKEN', at: t(4), promiseAt: null, actorName: 'D2C Logistics', actorParty: 'SYSTEM' },
        { flagId: 'f', kind: 'PARTNER_REPLY', at: t(5), promiseAt: t(7), actorName: 'Ravi N. (WhatsApp group)', actorParty: 'COURIER' },
        { flagId: 'f', kind: 'PARTNER_REPLY', at: t(8), promiseAt: t(20), actorName: 'Suresh (WhatsApp group)', actorParty: 'COURIER' },
      ],
      null,
      t(9),
    );
    expect(r).toEqual([
      { person: 'Ravi N.', result: 'BROKEN' },
      { person: 'Ravi N.', result: 'KEPT' },
      { person: 'Suresh', result: 'PENDING' },
    ]);
  });

  it('needs 3 promises before it scores', () => {
    expect(trustScore(1, 1)).toBeNull();
    expect(trustScore(1, 3)).toBe(25);
  });
});
