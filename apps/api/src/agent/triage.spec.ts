import { chatRefs, numberedParts, parseChat, read } from './triage.js';

// Thu 27 Nov 2026, 3 pm IST
const now = new Date('2026-11-27T09:30:00Z');

describe('Triage: reading a courier WhatsApp chat', () => {
  it('splits an Android export into messages, joining wrapped lines', () => {
    const chat = [
      '26/11/26, 2:34 pm - Sakshi Shaw D2c: @~Isha ~ @~Haritha',
      ' 1. kindly update on status of pickup',
      'Shipment is ready(AWB-375683391562)',
      ' 2. RTO OF AWB - 80200394713',
      '26/11/26, 5:46 pm - ~ Isha ~: 80200394713 - is it not yet marked rto getting it update soon',
      '26/11/26, 5:47 pm - Sakshi Shaw D2c: Kindly get this done and update tomorrow',
      '26/11/26, 5:48 pm - Sakshi Shaw D2c: <Media omitted>',
    ].join('\n');
    const lines = parseChat(chat, now, 'Me');
    expect(lines).toHaveLength(3);
    expect(lines[0].sender).toBe('Sakshi Shaw D2c');
    expect(lines[0].body).toContain('375683391562');
    expect(lines[1].sender).toBe('Isha');
    expect(lines[1].sentAt.toISOString()).toBe('2026-11-26T12:16:00.000Z');
  });

  it('reads iOS exports and WhatsApp Web copies', () => {
    expect(parseChat('[27/11/2026, 7:04:10 PM] Sakshi Shaw D2c: Aligned for tomorrow.', now, 'Me')[0]).toMatchObject({ sender: 'Sakshi Shaw D2c', body: 'Aligned for tomorrow.' });
    expect(parseChat('[11:41 am, 27/11/2026] Sakshi Shaw D2c: 375723939877 RSM', now, 'Me')[0].sentAt.toISOString()).toBe('2026-11-27T06:11:00.000Z');
  });

  it('plain pasted text is one message from the person pasting it', () => {
    expect(parseChat('375731260024\n375731164629\nAligned for tomorrow.', now, 'Meenakshi')).toEqual([{ sender: 'Meenakshi', sentAt: now, body: '375731260024\n375731164629\nAligned for tomorrow.' }]);
  });

  it('finds AWBs, not phone numbers or pin codes', () => {
    expect(chatRefs('Isha +91 90710 42287: 80200394713, Noida 201307, AWB-375683391562, call 9071042287')).toEqual(['80200394713', '375683391562']);
  });

  it('knows an ask, a promise with a time, an excuse, a done and money', () => {
    expect(read('kindly update on status of pickup 375683391562', now)).toMatchObject({ kind: 'ASK', type: 'PICKUP_PENDING' });
    expect(read('what is the status of this RTO shipment?', now)).toMatchObject({ kind: 'ASK', type: 'RTO_STATUS' });
    const aligned = read('Aligned for tomorrow.', now);
    expect(aligned.kind).toBe('PROMISE');
    expect(aligned.promiseAt?.toISOString()).toBe('2026-11-28T06:30:00.000Z'); // tomorrow, midday IST
    expect(read('pickup attempted, warehouse closed', now)).toMatchObject({ kind: 'CLAIM', type: 'PICKUP_CLAIM' });
    expect(read('375731164629 picked up', now).kind).toBe('DONE');
    expect(read('is it not yet marked rto getting it update soon', now)).toMatchObject({ kind: 'PROMISE', promiseAt: null });
    expect(read('₹1,788 will be adjusted in next cycle', now)).toMatchObject({ kind: 'MONEY', type: 'CREDIT_NOTE_PENDING', amount: 1788 });
    expect(read('business with you is on hold until these AWBs are picked', now)).toMatchObject({ kind: 'BLOCKED', type: 'BOOKING_BLOCKED' });
  });
});

describe('numberedParts: answers to a numbered list', () => {
  it('splits a reply by item number', () => {
    expect(numberedParts('1 - Ramesh 4 pm, 2 - delivered', 3)).toEqual([
      { n: 1, text: 'Ramesh 4 pm' },
      { n: 2, text: 'delivered' },
    ]);
    expect(numberedParts('1) kal 11 baje tak\n2) done\n3. Suresh aaj 6 baje', 3).map((p) => p.n)).toEqual([1, 2, 3]);
  });
  it('does not take times or other numbers for item numbers', () => {
    expect(numberedParts('1. Ramesh 4.30 pm', 2)).toEqual([{ n: 1, text: 'Ramesh 4.30 pm' }]);
    expect(numberedParts('will pick up by 4. done', 3)).toEqual([]);
    expect(numberedParts('checking', 3)).toEqual([]);
  });
  it('refuses a number that is not on the list, or the same number twice', () => {
    expect(numberedParts('1 - ok, 5 - done', 3)).toEqual([]);
    expect(numberedParts('1 - ok, 1 - done', 3)).toEqual([]);
  });
});

describe('26 Dec: chat exports from a phone set to US English', () => {
  it('reads month-first dates ([11/13/26, 12:27:34 PM]) as 13 Nov, not 11 Jan', async () => {
    const { parseChat } = await import('./triage.js');
    const lines = parseChat('[11/13/26, 12:27:34 PM] Sakshi Shaw D2c: 77280550314 NDR\n[11/14/26, 10:52:03 AM] Sakshi Shaw D2c: 375156729410 - Pickup not done', new Date('2026-12-26T06:00:00Z'), 'Ops');
    expect(lines).toHaveLength(2);
    expect(lines[0].sentAt.toISOString()).toBe('2026-11-13T06:57:00.000Z');
  });
  it('still reads Indian day-first dates', async () => {
    const { parseChat } = await import('./triage.js');
    const lines = parseChat('28/11/26, 5:46 pm - Isha: 80200394713 noted\n03/12/26, 10:36 am - Isha: done', new Date('2026-12-26T06:00:00Z'), 'Ops');
    expect(lines[0].sentAt.toISOString()).toBe('2026-11-28T12:16:00.000Z');
    expect(lines[1].sentAt.toISOString()).toBe('2026-12-03T05:06:00.000Z');
  });
  it('does not take a date in a message for an AWB', async () => {
    const { chatRefs } = await import('./triage.js');
    expect(chatRefs('16-Nov-26 Aggregator Payment.pdf 77285459375')).toEqual(['77285459375']);
  });
});

describe('26 Dec: courier replies from the aggregator chat', () => {
  const at = new Date('2026-11-27T09:30:00Z');
  it.each(['Pickups are done', '375723939877 375724071903 Pickups are done', 'both shipments has been sacnned', 'it is done'])('"%s" says it is done', (m) => expect(read(m, at).kind).toBe('DONE'));
  it('a pickup attempt told in the past is an excuse, not a promise', () => {
    const r = read('Saturday pickup has been attempted, but your warehouse was closed', at);
    expect(r.kind).toBe('CLAIM');
    expect(r.promiseAt).toBeNull();
  });
});
