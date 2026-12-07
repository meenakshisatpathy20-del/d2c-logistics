import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { scanStatus } from './../src/inbound/inbound.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-test-1234';
process.env.SHOPIFY_WEBHOOK_SECRET = 'shopify-secret-test';
process.env.COURIER_WEBHOOK_TOKEN_XPRESSBEES = 'xb-token-test-1234';
const run = `R${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3600_000;

describe('4 Dec: real-time orders from the store and scans from couriers (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const order = (n: string, extra: Record<string, unknown> = {}) => ({
    orderNumber: `#IN-${run}-${n}`,
    customerName: 'Live Tester',
    customerPhone: '+91 98123 45699',
    addressLine: 'Flat 9, Lake View, Andheri East',
    city: 'Mumbai',
    state: 'Maharashtra',
    pincode: '400069',
    paymentMode: 'COD',
    orderValue: 899,
    warehouseCode: 'WHFQFV',
    items: [{ name: 'Earrings', qty: 1, price: 899 }],
    ...extra,
  });

  it('an order from the store lands once, waits in New orders, and books in one click', async () => {
    const server = app.getHttpServer();
    await request(server).post('/api/orders/inbound').send(order('A')).expect(401);
    const r = await request(server).post('/api/orders/inbound').set('x-order-token', 'order-token-test-1234').send(order('A')).expect(200);
    expect(r.body.result).toBe('Received; waiting in New orders');
    // The store retries: no second order.
    const again = await request(server).post('/api/orders/inbound').set('x-order-token', 'order-token-test-1234').send(order('A')).expect(200);
    expect(again.body.result).toBe('Already received');
    const o = await prisma.order.findFirstOrThrow({
      where: { orderNumber: `IN-${run}-A` },
    });
    expect(o.customerPhone).toBe('9812345699');
    expect(o.status).toBe('NEW');
    expect(Number(o.codAmount)).toBe(899);

    const b = await founder.post(`/api/orders/${o.id}/book`).expect(201);
    expect(b.body.awb).toBeTruthy();
    // A double click is the same booking, not a second one.
    const b2 = await founder.post(`/api/orders/${o.id}/book`).expect(201);
    expect(b2.body.awb).toBe(b.body.awb);
    expect(await prisma.shipment.count({ where: { orderId: o.id } })).toBe(1);
    // The store's item list survives booking (labels and the vendor's pick list show the real product).
    expect((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).items).toEqual([{ name: 'Earrings', qty: 1, price: 899 }]);
  });

  it('an order with no phone or a bad pin code opens an issue at once, and booking says what to fix', async () => {
    const r = await request(app.getHttpServer())
      .post('/api/orders/inbound')
      .set('x-order-token', 'order-token-test-1234')
      .send(order('B', { customerPhone: '', pincode: '4000' }))
      .expect(200);
    expect(r.body.result).toMatch(/needs details/);
    const f = await prisma.redFlag.findFirstOrThrow({
      where: { type: 'ORDER_INCOMPLETE', orderId: r.body.orderId },
    });
    expect(f.message).toMatch(/mobile/);
    expect(f.message).toMatch(/pin code/);
    const fail = await founder.post(`/api/orders/${r.body.orderId}/book`).expect(400);
    expect(fail.body.message).toMatch(/Fix the order first/);
    // Fixed on the order, then booked: the issue closes by itself.
    await founder.patch(`/api/orders/${r.body.orderId}`).send({ customerPhone: '9812345698', pincode: '400069' }).expect(200);
    await founder.post(`/api/orders/${r.body.orderId}/book`).expect(201);
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: f.id } })).resolvedAt).toBeTruthy();
  });

  it('Shopify: signed orders only; COD only when the customer chose it', async () => {
    const server = app.getHttpServer();
    const body = (name: string, gateways: string[], financial: string) =>
      JSON.stringify({
        name,
        total_price: '1499.00',
        financial_status: financial,
        payment_gateway_names: gateways,
        total_weight: 350,
        shipping_address: {
          name: 'Shop Tester',
          phone: '9812345697',
          address1: '12 Palm Grove',
          address2: 'Juhu',
          city: 'Mumbai',
          province: 'Maharashtra',
          zip: '400049',
        },
        line_items: [{ title: 'Ring', sku: 'R1', quantity: 1, price: '1499.00' }],
      });
    const sign = (b: string) => createHmac('sha256', 'shopify-secret-test').update(b).digest('base64');
    const cod = body(`#SH-${run}-1`, ['Cash on Delivery (COD)'], 'pending');
    await request(server).post('/api/orders/shopify').set('content-type', 'application/json').set('x-shopify-hmac-sha256', 'bad').send(cod).expect(401);
    await request(server).post('/api/orders/shopify').set('content-type', 'application/json').set('x-shopify-hmac-sha256', sign(cod)).send(cod).expect(200);
    const a = await prisma.order.findFirstOrThrow({
      where: { orderNumber: `SH-${run}-1` },
    });
    expect(a.paymentMode).toBe('COD');
    expect(a.weightGrams).toBe(350);

    const pending = body(`#SH-${run}-2`, ['razorpay'], 'pending');
    await request(server).post('/api/orders/shopify').set('content-type', 'application/json').set('x-shopify-hmac-sha256', sign(pending)).send(pending).expect(200);
    expect(
      (
        await prisma.order.findFirstOrThrow({
          where: { orderNumber: `SH-${run}-2` },
        })
      ).paymentMode,
    ).toBe('PREPAID');
  });

  it('courier pushes scans: applied at once, repeats ignored, unknown words reported, wrong token refused', async () => {
    const server = app.getHttpServer();
    const o = (await request(server).post('/api/orders/inbound').set('x-order-token', 'order-token-test-1234').send(order('C')).expect(200)).body;
    const s = (await founder.post(`/api/orders/${o.orderId}/book`).send({}).expect(201)).body;
    const ship = await prisma.shipment.findFirstOrThrow({
      where: { awb: s.awb },
    });
    const url = `/api/couriers/${ship.courierCode}/webhook`;
    process.env[`COURIER_WEBHOOK_TOKEN_${ship.courierCode}`] = 'courier-token-test-1';
    const t0 = Date.now() - 10 * HOUR;
    const scans = [
      {
        awb: s.awb,
        status: 'Picked Up',
        location: 'Mumbai',
        at: new Date(t0).toISOString(),
      },
      {
        awb: s.awb,
        status: 'In-Transit',
        location: 'Mumbai hub',
        at: new Date(t0 + 2 * HOUR).toISOString(),
      },
      {
        awb: s.awb,
        status: 'OFD',
        location: 'Andheri',
        at: new Date(t0 + 6 * HOUR).toISOString(),
      },
      {
        awb: s.awb,
        status: 'Teleported',
        location: '?',
        at: new Date(t0 + 7 * HOUR).toISOString(),
      },
      {
        awb: 'NOTOURS999',
        status: 'Delivered',
        at: new Date(t0 + 7 * HOUR).toISOString(),
      },
    ];
    await request(server).post(url).set('x-courier-token', 'wrong-token-test-1').send({ scans }).expect(401);
    const r = await request(server).post(url).set('x-courier-token', 'courier-token-test-1').send({ scans }).expect(200);
    expect(r.body.unknown).toEqual([`${s.awb}: "Teleported"`]);
    expect(r.body.outcomes).toEqual(
      expect.arrayContaining([
        { awb: s.awb, result: '2 new scans applied' },
        { awb: 'NOTOURS999', result: 'Not one of our AWBs with this courier' },
      ]),
    );
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: ship.id } })).status).toBe('OUT_FOR_DELIVERY');
    // The courier retries the same push: nothing changes.
    const again = await request(server)
      .post(url)
      .set('x-courier-token', 'courier-token-test-1')
      .send({ scans: scans.slice(0, 3) })
      .expect(200);
    expect(again.body.outcomes[0].result).toBe('Nothing new');
    expect(
      await prisma.trackingEvent.count({
        where: {
          shipmentId: ship.id,
          status: { in: ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'] },
        },
      }),
    ).toBe(3);

    // Return started, then delivered: the truth check holds it, the same as pulled scans.
    await request(server)
      .post(url)
      .set('x-courier-token', 'courier-token-test-1')
      .send({
        scans: [
          {
            awb: s.awb,
            status: 'RTO Initiated',
            at: new Date(t0 + 8 * HOUR).toISOString(),
          },
          {
            awb: s.awb,
            status: 'Delivered',
            at: new Date(t0 + 9 * HOUR).toISOString(),
          },
        ],
      })
      .expect(200);
    expect(
      await prisma.redFlag.findFirst({
        where: {
          shipmentId: ship.id,
          type: 'STATUS_CONFLICT',
          resolvedAt: null,
        },
      }),
    ).toBeTruthy();
    expect((await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } })).status).toBe('NEEDS_ATTENTION');
  });

  it('status words: known ones mapped, unknown ones refused', () => {
    expect(scanStatus('Out For Delivery')).toBe('OUT_FOR_DELIVERY');
    expect(scanStatus('Returned to Origin')).toBe('RTO_DELIVERED');
    expect(scanStatus('Undelivered')).toBe('NDR');
    expect(scanStatus('lost in space')).toBeNull();
  });
});
