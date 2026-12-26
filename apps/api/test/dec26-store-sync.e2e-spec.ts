import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.WOOCOMMERCE_WEBHOOK_SECRET = 'woo-secret-dec26-1234';
process.env.PAYMENT_WEBHOOK_TOKEN = 'pay-token-dec26-1234';
process.env.AGENT_INBOUND_TOKEN = 'agent-token-dec26-1234';
const run = `W${Date.now().toString(36).toUpperCase().slice(-6)}`;

/** A WooCommerce order like 18908-1 in the courier chat. */
const woo = (n: string, over: Record<string, unknown> = {}) => ({
  id: 18908,
  number: n,
  status: 'processing',
  total: '1499.00',
  payment_method: 'cod',
  date_paid: null,
  billing: { first_name: 'Ritu', last_name: 'Menon', phone: '9812300261', email: 'ritu@example.com', address_1: 'Villa 17, Villa Elysian, East Coast Road', city: 'Chennai', state: 'TN', postcode: '603112' },
  shipping: { first_name: 'Ritu', last_name: 'Menon', address_1: 'Villa 17, Villa Elysian, East Coast Road', city: 'Chennai', state: 'TN', postcode: '603112', phone: '9812300261' },
  line_items: [{ name: 'Silk saree', sku: 'SS-1', quantity: 1, price: 1499 }],
  ...over,
});

describe('26 Dec: store changes reach the courier, courier text is read (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ops: Awaited<ReturnType<typeof signedIn>>;
  const send = (body: unknown) => {
    const raw = JSON.stringify(body);
    return request(app.getHttpServer())
      .post('/api/orders/woocommerce')
      .set('content-type', 'application/json')
      .set('x-wc-webhook-signature', createHmac('sha256', process.env.WOOCOMMERCE_WEBHOOK_SECRET!).update(raw).digest('base64'))
      .send(raw);
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    ops = await signedIn(app.getHttpServer(), 'ops@d2c.demo');
  });
  afterAll(() => app.close());

  it('refuses an unsigned WooCommerce call', async () => {
    await request(app.getHttpServer()).post('/api/orders/woocommerce').send(woo(`${run}-0`)).expect(401);
  });

  it('a COD order paid later in the store becomes prepaid once the money is in, and the courier is told not to collect', async () => {
    const n = `${run}-1`;
    await send(woo(n)).expect(200);
    const order = await prisma.order.findFirstOrThrow({ where: { orderNumber: n } });
    expect(order.paymentMode).toBe('COD');
    await ops.post(`/api/orders/${order.id}/book`).expect(201);

    // The store says paid, but no money yet: it stays COD and a person is told.
    const early = await send(woo(n, { date_paid: '2026-11-23T17:00:00' })).expect(200);
    expect(early.body.result).toMatch(/money is not in our account yet/);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentMode).toBe('COD');

    // The money arrives: prepaid everywhere, the courier asked not to collect cash.
    await request(app.getHttpServer()).post('/api/payments/events').set('x-payment-token', process.env.PAYMENT_WEBHOOK_TOKEN!).send({ event: 'payment.captured', orderNumber: n, reference: `pay_${run}1`, amount: 1499, method: 'upi', gateway: 'razorpay' }).expect(200);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.paymentMode).toBe('PREPAID');
    expect(Number(after.codAmount)).toBe(0);
    const told = await prisma.redFlag.findFirst({ where: { orderId: order.id, type: 'COD_TO_PREPAID' } });
    const audit = await prisma.auditLog.findFirst({ where: { entityId: order.id, action: 'COD_TO_PREPAID' } });
    expect(told || audit).toBeTruthy();
  });

  it('a new phone and address from the store reach the order and the courier', async () => {
    const n = `${run}-2`;
    await send(woo(n)).expect(200);
    const order = await prisma.order.findFirstOrThrow({ where: { orderNumber: n } });
    await ops.post(`/api/orders/${order.id}/book`).expect(201);
    const shipping = { ...woo(n).shipping, phone: '9812300262', address_1: 'Villa 18, Villa Elysian, Thiruvidanthai village' };
    const r = await send(woo(n, { shipping })).expect(200);
    expect(r.body.result).toMatch(/new phone and new address saved/);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.customerPhone).toBe('9812300262');
    expect(after.addressLine).toContain('Villa 18');
    // Sending the same order again changes nothing.
    expect((await send(woo(n, { shipping })).expect(200)).body.result).toBe('Already received');
  });

  it('a cancellation or new pincode in the store goes to a person, never done by itself', async () => {
    const n = `${run}-3`;
    await send(woo(n)).expect(200);
    const order = await prisma.order.findFirstOrThrow({ where: { orderNumber: n } });
    await send(woo(n, { status: 'cancelled' })).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).not.toBe('CANCELLED');
    const f = await prisma.redFlag.findFirstOrThrow({ where: { orderId: order.id, type: 'STORE_CHANGE' } });
    expect(f.message).toMatch(/cancelled/);
    expect(f.severity).toBe('CRITICAL');
  });

  it('the agent files the chat, reads "pickups are done", and the case closes only when every parcel is scanned', async () => {
    const shipped: { awb: string; courierCode: string; pickupId: string | null }[] = [];
    for (const k of ['4', '5']) {
      const n = `${run}-${k}`;
      await send(woo(n, { billing: { ...woo(n).billing, postcode: '110017', city: 'Delhi', state: 'DL' }, shipping: { ...woo(n).shipping, postcode: '110017', city: 'Delhi', state: 'DL' } })).expect(200);
      const o = await prisma.order.findFirstOrThrow({ where: { orderNumber: n } });
      await ops.post(`/api/orders/${o.id}/book`).expect(201);
      shipped.push(await prisma.shipment.findFirstOrThrow({ where: { orderId: o.id }, select: { awb: true, courierCode: true, pickupId: true } }));
    }
    const [a, b] = shipped;
    expect(a.pickupId).toBe(b.pickupId);
    const msg = (sender: string, text: string) =>
      request(app.getHttpServer()).post('/api/agent/group-message').set('x-agent-token', process.env.AGENT_INBOUND_TOKEN!).send({ courierCode: a.courierCode, sender, text }).expect(200);
    const asked = await msg('Sakshi Shaw D2c', `${a.awb}\n${b.awb}\nPickup not done, awb ageing since 2 days. Kindly align pickup today`);
    expect(asked.body.opened + asked.body.updated).toBeGreaterThan(0);
    const done = await msg('Isha', `${a.awb} ${b.awb} Pickups are done`);
    expect(done.body.items[0].kind).toBe('DONE');
    const open = () => prisma.redFlag.findMany({ where: { resolvedAt: null, type: 'PICKUP_PENDING', OR: [{ pickupId: a.pickupId }, { shipment: { awb: { in: [a.awb, b.awb] } } }] } });
    // "Done" in the chat is not proof: still open until the scans come.
    expect((await open()).length).toBeGreaterThan(0);
    const scan = (awb: string) =>
      request(app.getHttpServer()).post(`/api/couriers/${a.courierCode}/webhook`).set('x-courier-token', 'scan-token-dec26-1234').send({ scans: [{ awb, status: 'Shipment picked up from seller', location: 'Delhi', at: new Date().toISOString() }] }).expect(200);
    process.env[`COURIER_WEBHOOK_TOKEN_${a.courierCode}`] = 'scan-token-dec26-1234';
    await scan(a.awb);
    expect((await open()).length).toBeGreaterThan(0);
    // Other parcels waiting in the same pickup keep it open until they too are collected.
    const rest = await prisma.shipment.findMany({ where: { pickupId: a.pickupId, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, awb: { not: b.awb } } });
    for (const r of rest) await scan(r.awb);
    expect((await open()).length).toBeGreaterThan(0);
    await scan(b.awb);
    expect(await open()).toHaveLength(0);
  });

  it('a failed delivery in courier words reaches Needs attention', async () => {
    const n = `${run}-6`;
    await send(woo(n)).expect(200);
    const o = await prisma.order.findFirstOrThrow({ where: { orderNumber: n } });
    await ops.post(`/api/orders/${o.id}/book`).expect(201);
    const s = await prisma.shipment.findFirstOrThrow({ where: { orderId: o.id } });
    process.env[`COURIER_WEBHOOK_TOKEN_${s.courierCode}`] = 'scan-token-dec26-1234';
    await request(app.getHttpServer()).post(`/api/couriers/${s.courierCode}/webhook`).set('x-courier-token', 'scan-token-dec26-1234').send({ scans: [
      { awb: s.awb, status: 'Pickup Done', location: 'Hub', at: new Date(Date.now() - 5 * 3600e3).toISOString() },
      { awb: s.awb, status: 'Undelivered - Customer not available', location: 'DC', at: new Date(Date.now() - 3600e3).toISOString() },
    ] }).expect(200);
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('NDR');
    const r = await ops.get(`/api/orders?tab=ATTENTION&q=${n}`).expect(200);
    expect(r.body.total).toBe(1);
  });
});

