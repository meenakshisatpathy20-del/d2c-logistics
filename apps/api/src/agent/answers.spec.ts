import { describe, expect, it } from 'vitest';
import { answerLine, courierQuestion, type ParcelFacts } from './answers.js';

const p: ParcelFacts = {
  awb: '149049', status: 'IN_TRANSIT', customerName: 'Priya', customerPhone: '9812345601', address: 'Flat 2, Lake Road, Mumbai 400050',
  paymentMode: 'COD', cod: 799, weightGrams: 400, dims: '20×15×8', slot: null,
  vendor: { name: 'Star India', address: 'Malad West', contact: 'Ramesh', phone: '9800000010', hours: '10 am to 7 pm' },
};

describe('agent answers courier questions', () => {
  it('reads what is asked, in English or Hinglish', () => {
    expect(courierQuestion('149049 ka address bhejo')).toEqual(['ADDRESS']);
    expect(courierQuestion('customer number please for 149049?')).toEqual(['PHONE']);
    expect(courierQuestion('COD amount kitna hai 149049')).toEqual(['COD']);
    expect(courierQuestion('vendor address and contact pls')).toEqual(['VENDOR']);
    expect(courierQuestion('picked up 149049')).toBeNull();
  });

  it('answers from the order, and keeps the customer number back until the parcel is at the door', () => {
    expect(answerLine(['ADDRESS', 'COD'], p)).toBe('AWB 149049: deliver to Priya, Flat 2, Lake Road, Mumbai 400050; collect ₹799 COD.');
    expect(answerLine(['PHONE'], p)).toMatch(/shared once it is out for delivery/);
    expect(answerLine(['PHONE'], { ...p, status: 'OUT_FOR_DELIVERY' })).toMatch(/9812345601/);
    expect(answerLine(['COD'], { ...p, paymentMode: 'PREPAID', cod: 0 })).toMatch(/prepaid, collect nothing/);
  });
});
