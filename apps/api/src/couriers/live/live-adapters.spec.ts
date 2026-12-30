import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookingRequest } from '../courier.types.js';
import { DEMO_COURIERS } from '../demo/profiles.js';
import { AmazonShippingAdapter } from './amazon.adapter.js';
import { BlueDartAdapter, bluedartTime } from './bluedart.adapter.js';
import { EkartAdapter } from './ekart.adapter.js';
import { istTime, statusByMeaning } from './live-base.js';
import { LIVE_KEYS, liveAdapter, liveCouriers } from './registry.js';
import { ShadowfaxAdapter } from './shadowfax.adapter.js';
import { XpressbeesAdapter } from './xpressbees.adapter.js';

const profile = (code: string) => DEMO_COURIERS.find((p) => p.code === code)!;
const req: BookingRequest = {
  originPincode: '400001',
  destinationPincode: '110001',
  weightGrams: 600,
  lengthCm: 20,
  breadthCm: 15,
  heightCm: 8,
  paymentMode: 'COD',
  codAmount: 899,
  orderValue: 899,
  orderNumber: '1042',
  idempotencyKey: 'key-1042-abcdef',
  productName: 'Cotton kurta',
  consignee: { name: 'Aman', phone: '9800000001', address: 'Flat 4, Sector 15', city: 'New Delhi', state: 'Delhi', pincode: '110001' },
  pickup: { name: 'Star Warehouse', phone: '9800000002', address: 'Unit 7, Andheri East', city: 'Mumbai', state: 'Maharashtra', pincode: '400001' },
  pickupLocation: 'Star India',
};

/** A fake courier server: answers each call in order and records what we sent. */
function server(...replies: { status?: number; body: unknown }[]) {
  const sent: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => {
      sent.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body && init.body.startsWith('{') ? JSON.parse(init.body) : init.body });
      const r = replies.shift() ?? { status: 500, body: {} };
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe('live couriers: switched on only by their keys', () => {
  it('a courier with every key books live; one key missing keeps it in demo', () => {
    expect(liveAdapter(profile('SHADOWFAX'), { SHADOWFAX_API_TOKEN: 't' })?.mode).toBe('LIVE');
    expect(liveAdapter(profile('BLUEDART'), { BLUEDART_CLIENT_ID: 'a', BLUEDART_CLIENT_SECRET: 'b' })).toBeNull();
    expect(liveAdapter(profile('BLITZ'), {})).toBeNull();
    expect(liveCouriers({ DELHIVERY_API_TOKEN: 'x', XPRESSBEES_EMAIL: 'e', XPRESSBEES_PASSWORD: 'p' })).toEqual(['DELHIVERY', 'XPRESSBEES']);
    expect(Object.keys(LIVE_KEYS)).toEqual(['DELHIVERY', 'XPRESSBEES', 'SHADOWFAX', 'EKART', 'BLUEDART', 'AMAZON']);
  });

  it('a booking without the warehouse address is refused before any call', async () => {
    const sent = server();
    await expect(new ShadowfaxAdapter(profile('SHADOWFAX'), 't').book({ ...req, pickup: undefined })).rejects.toThrow(/warehouse address/);
    expect(sent).toHaveLength(0);
  });
});

describe('Xpressbees', () => {
  it('logs in once, books with the token and reads the AWB', async () => {
    const sent = server({ body: { status: true, data: 'tok-1' } }, { body: { status: true, data: { awb_number: 'XB123' } } });
    const r = await new XpressbeesAdapter(profile('XPRESSBEES'), 'ops@brand.in', 'pw').book(req);
    expect(r.awb).toBe('XB123');
    expect(sent[0].url).toMatch(/\/api\/users\/login$/);
    expect(sent[1].headers.Authorization).toBe('Bearer tok-1');
    expect(sent[1].body).toMatchObject({ order_number: '1042', payment_type: 'cod', collectable_amount: 899, consignee: { pincode: '110001' }, pickup: { pincode: '400001' } });
  });

  it('a refused booking says why', async () => {
    server({ body: { status: true, data: 'tok' } }, { body: { status: false, message: 'Pincode not serviceable' } });
    await expect(new XpressbeesAdapter(profile('XPRESSBEES'), 'e', 'p').book(req)).rejects.toThrow('Xpressbees refused the booking: Pincode not serviceable');
  });

  it('status codes map to ours, cancelled scans are dropped', () => {
    const s = XpressbeesAdapter.scans([
      { status_code: 'OFD', message: 'Out for delivery', event_time: '2026-12-30 09:10:00', location: 'Delhi' },
      { status_code: 'PUD', message: 'Picked up', event_time: '2026-12-28 17:00:00' },
      { status_code: 'UD', message: 'Customer not available', event_time: '2026-12-30 14:00:00' },
      { status_code: 'CN', message: 'Cancelled', event_time: '2026-12-31 10:00:00' },
    ]);
    expect(s.map((x) => x.status)).toEqual(['PICKED_UP', 'OUT_FOR_DELIVERY', 'NDR']);
    expect(s[0].occurredAt.toISOString()).toBe('2026-12-28T11:30:00.000Z');
  });
});

describe('Shadowfax', () => {
  it('books a forward order with the token and reads the AWB', async () => {
    const sent = server({ body: { message: 'Success', data: { awb_number: 'SF555' } } });
    const r = await new ShadowfaxAdapter(profile('SHADOWFAX'), 'abc').book(req);
    expect(r.awb).toBe('SF555');
    expect(sent[0].headers.Authorization).toBe('Token abc');
    expect(sent[0].body).toMatchObject({ order_details: { client_order_id: '1042', payment_mode: 'COD', cod_amount: 899 }, customer_details: { pincode: 110001 }, return_type: 'RTO' });
  });

  it('a wrong token is a plain login error', async () => {
    server({ status: 401, body: { detail: 'Invalid token' } });
    await expect(new ShadowfaxAdapter(profile('SHADOWFAX'), 'bad').book(req)).rejects.toThrow('Shadowfax login failed: check its API keys');
  });

  it('tracking ids map to ours', () => {
    const s = ShadowfaxAdapter.scans([
      { status_id: 'delivered', remarks: 'Delivered', created: '2026-12-31T12:00:00+05:30' },
      { status_id: 'nc', remarks: 'Customer not contactable', created: '2026-12-30T12:00:00+05:30' },
      { status_id: 'rts', remarks: 'Return to seller', created: '2027-01-01T12:00:00+05:30' },
    ]);
    expect(s.map((x) => x.status)).toEqual(['NDR', 'DELIVERED', 'RTO_INITIATED']);
  });
});

describe('Ekart', () => {
  it('gets a bearer token with the client id, then books', async () => {
    const sent = server({ body: { access_token: 'ek-tok', expires_in: 3600 } }, { body: { tracking_id: 'EK777' } });
    const r = await new EkartAdapter(profile('EKART'), 'CL1', 'user', 'pw').book(req);
    expect(r.awb).toBe('EK777');
    expect(sent[0].url).toMatch(/\/integrations\/v2\/auth\/token\/CL1$/);
    expect(sent[1].method).toBe('PUT');
    expect(sent[1].headers.Authorization).toBe('Bearer ek-tok');
  });
});

describe('Blue Dart', () => {
  it('gets a JWT, books a COD waybill and reads the AWB', async () => {
    const sent = server({ body: { JWTToken: 'jwt-1' } }, { body: { GenerateWayBillResult: { AWBNo: '7700112233', IsError: false } } });
    const r = await new BlueDartAdapter(profile('BLUEDART'), 'id', 'secret', 'LOGIN', 'LIC', 'CUST').book(req);
    expect(r.awb).toBe('7700112233');
    expect(sent[1].headers.JWTToken).toBe('jwt-1');
    expect(sent[1].body).toMatchObject({ Request: { Services: { SubProductCode: 'C', CollectableAmount: 899 }, Consignee: { ConsigneePincode: '110001' } }, Profile: { LoginID: 'LOGIN' } });
  });

  it('a refused waybill says why', async () => {
    server({ body: { JWTToken: 'j' } }, { body: { GenerateWayBillResult: { IsError: true, Status: [{ StatusInformation: 'Invalid pincode' }] } } });
    await expect(new BlueDartAdapter(profile('BLUEDART'), 'i', 's', 'l', 'k', 'c').book(req)).rejects.toThrow('Blue Dart refused the booking: Invalid pincode');
  });

  it('reads its dates and tells a failed attempt from transit', () => {
    expect(bluedartTime('30-Dec-2026', '14:05').toISOString()).toBe('2026-12-30T08:35:00.000Z');
    const s = BlueDartAdapter.scans([
      { ScanType: 'UD', Scan: 'Shipment in transit', ScanDate: '29-Dec-2026', ScanTime: '10:00' },
      { ScanType: 'UD', Scan: 'Consignee not available', ScanDate: '30-Dec-2026', ScanTime: '15:00' },
      { ScanType: 'DL', Scan: 'Shipment delivered', ScanDate: '31-Dec-2026', ScanTime: '12:00' },
    ]);
    expect(s.map((x) => x.status)).toEqual(['IN_TRANSIT', 'NDR', 'DELIVERED']);
  });
});

describe('Amazon Shipping', () => {
  it('logs in with the refresh token, books one-click with COD, and keeps the shipment id to cancel', async () => {
    const sent = server(
      { body: { access_token: 'amz-tok', expires_in: 3600 } },
      { body: { payload: { shipmentId: 'shp-9', packageDocumentDetails: [{ trackingId: '3637XYZ' }] } } },
      { body: {} },
    );
    const a = new AmazonShippingAdapter(profile('AMAZON'), 'cid', 'sec', 'refresh');
    const r = await a.book(req);
    expect(r).toMatchObject({ awb: '3637XYZ', courierRef: 'shp-9' });
    expect(sent[0].body).toContain('grant_type=refresh_token');
    expect(sent[1].headers['x-amz-access-token']).toBe('amz-tok');
    expect(sent[1].headers['x-amzn-shipping-business-id']).toBe('AmazonShipping_IN');
    expect(sent[1].body).toMatchObject({ shipTo: { postalCode: '110001', countryCode: 'IN' }, valueAddedServiceDetails: [{ id: 'CollectOnDelivery', amount: { value: 899 } }] });
    expect(await a.cancel('3637XYZ', 'shp-9')).toEqual({ cancelled: true });
    expect(sent[2]).toMatchObject({ method: 'PUT' });
    expect(sent[2].url).toMatch(/\/shipping\/v2\/shipments\/shp-9\/cancel$/);
  });

  it('without the shipment id it does not pretend to cancel', async () => {
    server();
    expect(await new AmazonShippingAdapter(profile('AMAZON'), 'c', 's', 'r').cancel('3637XYZ')).toEqual({ cancelled: false });
  });

  it('event codes map to ours', () => {
    const s = AmazonShippingAdapter.scans([
      { eventCode: 'OutForDelivery', eventTime: '2026-12-30T04:00:00Z' },
      { eventCode: 'DeliveryAttempted', eventTime: '2026-12-30T10:00:00Z' },
      { eventCode: 'ReturnedToSeller', eventTime: '2027-01-03T10:00:00Z' },
    ]);
    expect(s.map((x) => x.status)).toEqual(['OUT_FOR_DELIVERY', 'NDR', 'RTO_DELIVERED']);
  });
});

describe('status by meaning (any courier)', () => {
  it('reads common words, and never takes "not delivered" as delivered', () => {
    expect(statusByMeaning(undefined, 'Shipment not delivered: door locked')).toBe('NDR');
    expect(statusByMeaning(undefined, 'Delivered to consignee')).toBe('DELIVERED');
    expect(statusByMeaning(undefined, 'RTO delivered to shipper')).toBe('RTO_DELIVERED');
    expect(statusByMeaning(undefined, 'Arrived at hub')).toBe('IN_TRANSIT');
    expect(statusByMeaning(undefined, 'Order cancelled')).toBeNull();
    expect(istTime('2026-12-30').toISOString()).toBe('2026-12-29T18:30:00.000Z');
  });
});
