import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `H${Date.now().toString(36).toUpperCase()}`;

describe('Day 30: Customer Delivery Hub and customer updates (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  const orderNumber = `E2E-${run}-HUB`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
    await founder
      .post('/api/shipments')
      .send({ orderNumber, customerName: 'Hub Tester', customerPhone: '9812345601', addressLine: 'Flat 2, Lake Road', city: 'Mumbai', pincode: '400050', warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 799, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, idempotencyKey: `e2e-${run}-hub` })
      .expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  const api = () => request(app.getHttpServer());

  it('booking sends the customer the tracking link, once', async () => {
    const sent = await prisma.notification.findMany({ where: { kind: 'CUSTOMER_BOOKED', to: '+91 9812345601', body: { contains: orderNumber } } });
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatch(/\/track\?o=/);
  });

  it('the customer finds the order with order number + mobile and a one-time code', async () => {
    await api().post('/api/track/start').send({ ref: orderNumber, phone: '9000000000' }).expect(404);
    const start = await api().post('/api/track/start').send({ ref: orderNumber, phone: '+91 98123 45601' }).expect(200);
    expect(start.body.demoCode).toMatch(/^\d{6}$/);
    await api().post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode === '000000' ? '111111' : '000000' }).expect(401);
    const v = await api().post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode }).expect(200);
    await api().get('/api/track/order').expect(401);
    const view = await api().get('/api/track/order').set('x-track-token', v.body.token).expect(200);
    expect(view.body.orderNumber).toBe(orderNumber);
    expect(view.body.canChange).toBe(true);
    expect(view.body.payOnDelivery).toBeGreaterThan(0);
    // A tracking token is not a team session.
    await api().get('/api/orders').set('Cookie', `d2c_session=${v.body.token}`).expect(401);

    // Another day: an issue with an owner, the courier's turn, so the agents chase it.
    await api().post('/api/track/request').set('x-track-token', v.body.token).send({ kind: 'RESCHEDULE', date: '2026-12-05' }).expect(200);
    const flag = await prisma.redFlag.findFirstOrThrow({ where: { order: { orderNumber }, type: 'ADDRESS_CHANGE' }, include: { events: true } });
    expect(flag.waitingOn).toBe('COURIER');
    expect(flag.ownerId).toBeTruthy();
    expect(flag.events[0].actorParty).toBe('CUSTOMER');
    expect(flag.message).toMatch(/2026-12-05/);

    // "Not received" only makes sense once it shows delivered.
    await api().post('/api/track/request').set('x-track-token', v.body.token).send({ kind: 'NOT_RECEIVED' }).expect(400);
    const again = await api().get('/api/track/order').set('x-track-token', v.body.token).expect(200);
    expect(again.body.requests[0].open).toBe(true);
  });
});
