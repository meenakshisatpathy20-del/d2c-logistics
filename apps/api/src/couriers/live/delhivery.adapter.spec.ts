import { vi } from 'vitest';
import { DEMO_COURIERS } from '../demo/profiles.js';
import { DelhiveryAdapter, delhiveryStatus } from './delhivery.adapter.js';

const profile = DEMO_COURIERS.find((p) => p.code === 'DELHIVERY')!;
const req = {
  originPincode: '400097',
  destinationPincode: '110017',
  weightGrams: 450,
  lengthCm: 20,
  breadthCm: 15,
  heightCm: 8,
  paymentMode: 'COD' as const,
  codAmount: 899,
  orderNumber: '1042',
  idempotencyKey: 'order:abc12345',
  consignee: { name: 'Asha K', phone: '9812345678', address: 'Flat 2, Lake View, Saket', city: 'Delhi', state: 'Delhi', pincode: '110017' },
  pickupLocation: 'Star India',
  orderValue: 899,
};

type Call = { url: string; init: RequestInit };
function mockFetch(reply: (c: Call) => unknown, status = 200) {
  const calls: Call[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const c = { url: typeof url === 'string' ? url : url instanceof URL ? url.href : url.url, init: init ?? {} };
    calls.push(c);
    return new Response(JSON.stringify(reply(c)), { status });
  }) as typeof fetch;
  return calls;
}

describe('Delhivery live adapter', () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });

  it('books with our token and the customer details, and returns the waybill', async () => {
    const calls = mockFetch(() => ({ success: true, packages: [{ waybill: '1234567890123', status: 'Success' }] }));
    const a = new DelhiveryAdapter(profile, 'tok-123', 'https://staging.example');
    const r = await a.book(req, new Date('2026-12-08T04:00:00Z'));
    expect(r.awb).toBe('1234567890123');
    expect(a.mode).toBe('LIVE');
    expect(calls[0].url).toBe('https://staging.example/api/cmu/create.json');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Token tok-123');
    const data = JSON.parse(decodeURIComponent((calls[0].init.body as string).replace(/^format=json&data=/, ''))) as { shipments: Record<string, unknown>[]; pickup_location: { name: string } };
    expect(data.pickup_location.name).toBe('Star India');
    expect(data.shipments[0]).toMatchObject({ name: 'Asha K', pin: '110017', phone: '9812345678', payment_mode: 'COD', cod_amount: 899, order: '1042', weight: 450 });
  });

  it('says why Delhivery refused, so the booking fails over to the next courier', async () => {
    mockFetch(() => ({ success: false, rmk: 'ClientWarehouse matching query does not exist', packages: [] }));
    await expect(new DelhiveryAdapter(profile, 't', 'https://x').book(req)).rejects.toThrow('Delhivery refused the booking: ClientWarehouse matching query does not exist');
    mockFetch(() => ({ detail: 'bad token' }), 401);
    await expect(new DelhiveryAdapter(profile, 't', 'https://x').book(req)).rejects.toThrow('authentication failed');
    await expect(new DelhiveryAdapter(profile, 't', 'https://x').book({ ...req, consignee: undefined })).rejects.toThrow('Customer name, phone and address');
  });

  it('a return pickup is booked as Pickup, with no COD', async () => {
    const calls = mockFetch(() => ({ success: true, packages: [{ waybill: 'R999', status: 'Success' }] }));
    await new DelhiveryAdapter(profile, 't', 'https://x').bookReturn(req);
    const data = JSON.parse(decodeURIComponent((calls[0].init.body as string).replace(/^format=json&data=/, ''))) as { shipments: Record<string, unknown>[] };
    expect(data.shipments[0]).toMatchObject({ payment_mode: 'Pickup', cod_amount: 0, order: '1042-R' });
  });

  it('turns Delhivery scans into our statuses, oldest first, with failed attempts as NDR', async () => {
    const scan = (Scan: string, ScanType: string, at: string, extra: Record<string, string> = {}) => ({ ScanDetail: { Scan, ScanType, ScanDateTime: at, ScannedLocation: 'Delhi_Hub', ...extra } });
    mockFetch(() => ({
      ShipmentData: [
        {
          Shipment: {
            Scans: [
              scan('Pending', 'UD', '2026-12-10T19:00:00', { StatusCode: 'EOD-74', Instructions: 'Consignee Unavailable' }),
              scan('Manifested', 'UD', '2026-12-08T10:00:00'),
              scan('In Transit', 'UD', '2026-12-08T15:00:00', { Instructions: 'Shipment picked up' }),
              scan('Dispatched', 'UD', '2026-12-10T09:00:00'),
              scan('Delivered', 'DL', '2026-12-11T13:00:00'),
            ],
          },
        },
      ],
    }));
    const t = await new DelhiveryAdapter(profile, 't', 'https://x').track('123');
    expect(t.map((x) => x.status)).toEqual(['BOOKED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'NDR', 'DELIVERED']);
    expect(t[3].remark).toBe('Consignee Unavailable');
  });

  it('tracks 60 AWBs in two calls of up to 50, each answer kept by its own AWB', async () => {
    const calls = mockFetch((c) => {
      const awbs = decodeURIComponent(new URL(c.url).searchParams.get('waybill')!).split(',');
      return { ShipmentData: awbs.map((awb) => ({ Shipment: { AWB: awb, Scans: [{ ScanDetail: { Scan: 'Dispatched', ScanType: 'UD', ScanDateTime: '2026-12-26T09:00:00', ScannedLocation: awb } }] } })) };
    });
    const awbs = Array.from({ length: 60 }, (_, i) => `9${String(i).padStart(12, '0')}`);
    const got = await new DelhiveryAdapter(profile, 't', 'https://x').trackMany(awbs);
    expect(calls).toHaveLength(2);
    expect(got.size).toBe(60);
    expect(got.get(awbs[59])![0]).toMatchObject({ status: 'OUT_FOR_DELIVERY', location: awbs[59] });
  });

  it('maps returns and cancellations', () => {
    expect(delhiveryStatus({ Scan: 'In Transit', ScanType: 'RT', ScanDateTime: '' })).toBe('RTO_INITIATED');
    expect(delhiveryStatus({ Scan: 'RTO', ScanType: 'DL', ScanDateTime: '' })).toBe('RTO_DELIVERED');
    expect(delhiveryStatus({ Scan: 'Canceled', ScanType: 'CN', ScanDateTime: '' })).toBeNull();
    expect(delhiveryStatus({ Scan: 'Pending', ScanType: 'UD', ScanDateTime: '', Instructions: 'Shipment received at facility' })).toBe('IN_TRANSIT');
  });

  it('cancels before pickup', async () => {
    const calls = mockFetch(() => ({ status: true, remark: 'Shipment has been cancelled' }));
    expect(await new DelhiveryAdapter(profile, 't', 'https://x').cancel('123')).toEqual({ cancelled: true });
    expect(JSON.parse((calls[0].init.body as string))).toEqual({ waybill: '123', cancellation: 'true' });
  });
});
