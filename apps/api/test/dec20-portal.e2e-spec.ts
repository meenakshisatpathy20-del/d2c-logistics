import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `C${Date.now().toString(36).toUpperCase()}`;
// A mobile number only this run uses.
const mine = `9${String(Date.now()).slice(-9)}`;
const other = `8${String(Date.now()).slice(-9)}`;

/** Words from our side that a customer must never see. */
const BACKEND = /triage|chaser|proof|jarvis|clock|whatsapp|freight|remittance|weight dispute|owner|courierCode|flagId|waitingOn|vendor|warehouse|velocity|aggregator/i;

describe('20 Dec: customer portal, all orders by mobile number (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  async function booked(n: string, phone: string, paymentMode = 'COD') {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Priya Customer', customerPhone: phone, addressLine: 'Flat 2, Sea View, Bandra', city: 'Mumbai', pincode: '400050', warehouseCode: 'WHFQFV', paymentMode, orderValue: 1299, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'XPRESSBEES', idempotencyKey: `e2e-${run}-${n}` })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  }

  async function signIn(phone: string) {
    const s = await request(app.getHttpServer()).post('/api/track/phone/start').send({ phone: `+91 ${phone}` }).expect(200);
    expect(s.body.sentTo).toMatch(/••••••/);
    const v = await request(app.getHttpServer()).post('/api/track/phone/verify').send({ challenge: s.body.challenge, code: s.body.demoCode }).expect(200);
    return v.body.token as string;
  }

  it('the mobile number and a code show every order on that number, and only those', async () => {
    const a = await booked('A', mine);
    const b = await booked('B', mine, 'PREPAID');
    const c = await booked('C', other);
    await request(app.getHttpServer()).post('/api/track/phone/start').send({ phone: '7000000001' }).expect(404);
    const s = await request(app.getHttpServer()).post('/api/track/phone/start').send({ phone: mine }).expect(200);
    await request(app.getHttpServer()).post('/api/track/phone/verify').send({ challenge: s.body.challenge, code: s.body.demoCode === '000000' ? '111111' : '000000' }).expect(401);
    const token = await signIn(mine);
    await request(app.getHttpServer()).get('/api/track/orders').expect(401);
    const list = (await request(app.getHttpServer()).get('/api/track/orders').set('x-track-token', token).expect(200)).body;
    const numbers = list.map((o: { orderNumber: string }) => o.orderNumber);
    expect(numbers).toEqual(expect.arrayContaining([a.order.orderNumber, b.order.orderNumber]));
    expect(numbers).not.toContain(c.order.orderNumber);
    const rowA = list.find((o: { orderNumber: string }) => o.orderNumber === a.order.orderNumber);
    expect(rowA.payOnDelivery).toBe(1299);
    expect(list.find((o: { orderNumber: string }) => o.orderNumber === b.order.orderNumber).payOnDelivery).toBe(0);
    expect(JSON.stringify(list)).not.toMatch(BACKEND);

    // Opening one of them gives the usual order view; someone else's order is refused.
    await request(app.getHttpServer()).post(`/api/track/orders/${c.orderId}/open`).set('x-track-token', token).expect(404);
    const opened = await request(app.getHttpServer()).post(`/api/track/orders/${a.orderId}/open`).set('x-track-token', token).expect(200);
    const view = (await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', opened.body.token).expect(200)).body;
    expect(view.orderNumber).toBe(a.order.orderNumber);
    // An order token is not a phone token.
    await request(app.getHttpServer()).get('/api/track/orders').set('x-track-token', opened.body.token).expect(401);
  });

  it('late, pay online and damaged become cases for our team, and the customer sees them on the order', async () => {
    const d = await booked('D', mine);
    const token = await signIn(mine);
    const t = (await request(app.getHttpServer()).post(`/api/track/orders/${d.orderId}/open`).set('x-track-token', token).expect(200)).body.token;
    const ask = (kind: string, text?: string) => request(app.getHttpServer()).post('/api/track/request').set('x-track-token', t).send({ kind, text });

    expect((await ask('LATE').expect(200)).body.message).toMatch(/asked the courier/);
    expect((await ask('LATE').expect(200)).body.message).toMatch(/already have this/);
    expect((await ask('PAY_ONLINE').expect(200)).body.message).toMatch(/payment link/);
    await ask('DAMAGED', 'Box was torn').expect(400);

    const flags = await prisma.redFlag.findMany({ where: { orderId: d.orderId, resolvedAt: null } });
    expect(flags.map((f) => f.type).sort()).toEqual(['DELAYED', 'PAY_ONLINE']);
    expect(flags.find((f) => f.type === 'PAY_ONLINE')!.waitingOn).toBe('OURS');

    await prisma.shipment.update({ where: { id: d.id }, data: { status: 'DELIVERED' } });
    await ask('PAY_ONLINE').expect(400);
    expect((await ask('DAMAGED', 'Box was torn, one item missing').expect(200)).body.message).toMatch(/photos/);
    const damaged = await prisma.redFlag.findFirstOrThrow({ where: { orderId: d.orderId, type: 'DAMAGED' } });
    expect(damaged.severity).toBe('CRITICAL');
    expect(damaged.waitingOn).toBe('OURS');

    const view = (await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', t).expect(200)).body;
    expect(view.requests.length).toBeGreaterThanOrEqual(3);
    // Plain words only: nothing from our side of the platform.
    expect(JSON.stringify(view)).not.toMatch(BACKEND);
  });
});
