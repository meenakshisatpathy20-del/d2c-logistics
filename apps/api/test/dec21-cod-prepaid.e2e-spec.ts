import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { RoomService } from './../src/agent/room.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const TOKEN = 'test-payment-token-dec21';
process.env.PAYMENT_WEBHOOK_TOKEN = TOKEN;
const run = `Q${Date.now().toString(36).toUpperCase()}`;

describe('21 Dec: cash on delivery paid online becomes prepaid everywhere (e2e)', () => {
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

  async function booked(n: string, courierCode = 'XPRESSBEES') {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Ritu Buyer', customerPhone: `97${String(Date.now()).slice(-8)}`, addressLine: 'Flat 7, Palm Court, Andheri', city: 'Mumbai', pincode: '400053', warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1499, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode, idempotencyKey: `e2e-${run}-${n}` })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  }
  const pay = (orderNumber: string, amount: number, ref: string) =>
    request(app.getHttpServer()).post('/api/payments/events').set('x-payment-token', TOKEN).send({ event: 'payment.captured', orderNumber, reference: ref, amount, gateway: 'RAZORPAY' }).expect(200);

  it('paid in full online: the order turns prepaid, the "pay online" request closes and the courier is told in its group', async () => {
    const s = await booked('A');
    // The customer asks to pay online from the customer portal.
    const start = await request(app.getHttpServer()).post('/api/track/start').send({ ref: s.order.orderNumber, phone: s.order.customerPhone }).expect(200);
    const tok = (await request(app.getHttpServer()).post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode }).expect(200)).body.token;
    await request(app.getHttpServer()).post('/api/track/request').set('x-track-token', tok).send({ kind: 'PAY_ONLINE' }).expect(200);

    // A part payment changes nothing.
    await pay(s.order.orderNumber, 500, `pay_${run}_A1`);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).paymentMode).toBe('COD');

    await pay(s.order.orderNumber, 999, `pay_${run}_A2`);
    const o = await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } });
    expect(o.paymentMode).toBe('PREPAID');
    expect(Number(o.codAmount)).toBe(0);
    expect(o.paymentNote).toMatch(/instead of ₹1,499 cash on delivery/);
    expect(await prisma.redFlag.count({ where: { orderId: s.orderId, type: 'PAY_ONLINE', resolvedAt: null } })).toBe(0);
    const ask = await prisma.redFlag.findFirstOrThrow({ where: { orderId: s.orderId, type: 'COD_TO_PREPAID' } });
    expect(ask.waitingOn).toBe('COURIER');
    expect(ask.title).toContain(s.awb);

    // The customer sees nothing to pay on delivery.
    const view = (await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', tok).expect(200)).body;
    expect(view.payOnDelivery).toBe(0);

    // The watch clock asks the courier's group not to collect cash.
    await app.get(RoomService).clockTick(new Date());
    const said = await prisma.chatMessage.findFirst({ where: { flagIds: { has: ask.id }, toGroup: true, agent: { in: ['CHASER', 'CLOCK'] } } });
    expect(said?.body).toMatch(/do not collect ₹1,499/);
    // Alone, or as one numbered item when other cases wait on the same courier.
    expect(said?.body).toMatch(/confirm here once the booking shows prepaid|Please confirm each one here|executive's name and a time for each AWB/);
  });

  it('a courier with an API is changed directly, with no group message needed', async () => {
    const s = await booked('B', 'DELHIVERY');
    await pay(s.order.orderNumber, 1499, `pay_${run}_B`);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).paymentMode).toBe('PREPAID');
    expect(await prisma.redFlag.count({ where: { orderId: s.orderId, type: 'COD_TO_PREPAID' } })).toBe(0);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: s.orderId, action: 'COD_TO_PREPAID' } });
    expect((log.after as { courierUpdated: boolean }).courierUpdated).toBe(true);
  });

  it('paid online after a cash delivery: finance decides the refund, nothing is refunded or changed by itself', async () => {
    const s = await booked('C');
    await prisma.shipment.update({ where: { id: s.id }, data: { status: 'DELIVERED' } });
    await pay(s.order.orderNumber, 1499, `pay_${run}_C`);
    const o = await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } });
    expect(o.paymentMode).toBe('COD');
    const f = await prisma.redFlag.findFirstOrThrow({ where: { orderId: s.orderId, type: 'PAID_TWICE' } });
    expect(f.waitingOn).toBe('OURS');
    expect(f.action).toMatch(/refund the customer one payment/);
    // A second payment event does not open a second case.
    await pay(s.order.orderNumber, 1499, `pay_${run}_C`);
    expect(await prisma.redFlag.count({ where: { orderId: s.orderId, type: 'PAID_TWICE' } })).toBe(1);
  });
});
