import { describe, expect, it } from 'vitest';
import { scanStatus } from './inbound.service.js';

describe('courier status text', () => {
  it.each([
    ['Undelivered - Customer not available', 'NDR'],
    ['Delivery attempted - Address incomplete', 'NDR'],
    ['Consignee refused to accept', 'NDR'],
    ['Customer not reachable', 'NDR'],
    ['Shipment Delivered', 'DELIVERED'],
    ['Delivered to consignee', 'DELIVERED'],
    ['Out For Delivery', 'OUT_FOR_DELIVERY'],
    ['Shipment out for delivery', 'OUT_FOR_DELIVERY'],
    ['Pickup Done', 'PICKED_UP'],
    ['Shipment picked up from seller', 'PICKED_UP'],
    ['In Transit - Reached Hub Mumbai', 'IN_TRANSIT'],
    ['Arrived at destination hub', 'IN_TRANSIT'],
    ['RTO In Transit', 'RTO_INITIATED'],
    ['Return to origin initiated', 'RTO_INITIATED'],
    ['RTO Delivered', 'RTO_DELIVERED'],
    ['Returned to shipper', 'RTO_DELIVERED'],
    ['DLVD', 'DELIVERED'],
    ['NDR', 'NDR'],
  ])('%s → %s', (raw, want) => expect(scanStatus(raw)).toBe(want));

  it('leaves text it cannot read rather than guessing', () => {
    expect(scanStatus('Manifest generated')).toBeNull();
    expect(scanStatus('Label printed')).toBeNull();
  });
});
