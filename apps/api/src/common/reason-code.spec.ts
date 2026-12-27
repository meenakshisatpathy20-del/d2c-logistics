import { describe, expect, it } from 'vitest';
import { reasonCode } from './reason-code.js';

describe('reason codes for failed deliveries and returns', () => {
  it.each([
    ['Consignee not available', 'CUSTOMER_UNAVAILABLE'],
    ['Door locked', 'CUSTOMER_UNAVAILABLE'],
    ['Customer asked for future date delivery', 'CUSTOMER_UNAVAILABLE'],
    ['Phone switched off', 'CUSTOMER_UNAVAILABLE'],
    ['Customer refused to accept', 'REFUSED'],
    ['COD amount not ready', 'REFUSED'],
    ['Consignee refused, address wrong', 'REFUSED'],
    ['Address incomplete, house number missing', 'ADDRESS_INCOMPLETE'],
    ['Unable to locate address', 'ADDRESS_NOT_FOUND'],
    ['Out of delivery area', 'ADDRESS_NOT_FOUND'],
    ['Shipment not attempted due to heavy rain', 'COURIER_OPERATIONAL'],
    ['Delivered to security guard', 'DELIVERED_ELSEWHERE'],
    ['Box damaged in transit', 'DAMAGED'],
    ['Something unusual', 'OTHER'],
  ])('%s → %s', (remark, code) => expect(reasonCode(remark)).toBe(code));

  it("Delhivery's own codes come first, then the words", () => {
    expect(reasonCode('Customer refused', 'EOD-74'.replace('-', '_'))).toBe('CUSTOMER_UNAVAILABLE');
    expect(reasonCode('', 'EOD_6')).toBe('ADDRESS_NOT_FOUND');
    expect(reasonCode(null)).toBe('CUSTOMER_UNAVAILABLE');
  });
});
