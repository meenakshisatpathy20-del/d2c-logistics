import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AlertsService } from './../src/alerts/alerts.service.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-test-1234';
const run = `V${Date.now().toString(36).toUpperCase()}`;

describe('5 Dec: real SMS, sign-in code by SMS, no double booking during the switch-over (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    globalThis.fetch = realFetch;
    delete process.env.MSG91_AUTH_KEY;
    delete process.env.MSG91_TEMPLATE_ID;
    delete process.env.OTP_DELIVERY;
    await app.close();
  });

  /** MSG91 stand-in: records what was sent; numbers ending 00 fail. */
  const sent: { mobiles: string; text: string }[] = [];
  const msg91 = () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (!href.includes('msg91')) return realFetch(url, init);
      const r = (JSON.parse(init?.body as string) as { recipients: { mobiles: string; text: string }[] }).recipients[0];
      if (r.mobiles.endsWith('00')) return new Response(JSON.stringify({ type: 'error', message: 'Number in DND' }), { status: 200 });
      sent.push(r);
      return new Response(JSON.stringify({ type: 'success' }), { status: 200 });
    }) as typeof fetch;
    process.env.MSG91_AUTH_KEY = 'test-key';
    process.env.MSG91_TEMPLATE_ID = 'tmpl-1';
  };

  it('SMS waits as Pending, goes out once, and a failing number stops after three tries with the reason', async () => {
    msg91();
    const alerts = app.get(AlertsService);
    const brand = await prisma.brand.findUniqueOrThrow({ where: { slug: 'd2c' } });
    const ok = await prisma.notification.create({ data: { brandId: brand.id, channel: 'SMS', to: '+91 98111 22233', title: 'Out for delivery', body: `Your parcel ${run} is out for delivery`, kind: 'GENERAL', status: 'PENDING' } });
    const bad = await prisma.notification.create({ data: { brandId: brand.id, channel: 'SMS', to: '9811122200', title: 'x', body: `Bad ${run}`, kind: 'GENERAL', status: 'PENDING' } });
    await alerts.deliver();
    await alerts.deliver();
    await alerts.deliver();
    expect(sent.filter((s) => s.text.includes(run))).toEqual([{ mobiles: '919811122233', text: `Your parcel ${run} is out for delivery` }]);
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: ok.id } })).toMatchObject({ status: 'SENT', attempts: 1 });
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: bad.id } })).toMatchObject({ status: 'FAILED', attempts: 3, error: 'Number in DND' });
  });

  it('with OTP_DELIVERY=sms the sign-in code goes to the phone and is never shown on screen', async () => {
    msg91();
    process.env.OTP_DELIVERY = 'sms';
    try {
      const a = request.agent(app.getHttpServer());
      const login = await a.post('/api/auth/login').send({ email: 'founder@d2c.demo', password: process.env.DEMO_PASSWORD ?? 'D2C@demo2026' }).expect(200);
      expect(login.body.demoCode).toBeUndefined();
      expect(login.body.sentTo).toMatch(/^\+91 \d\d••••••\d\d$/);
      const code = /^(\d{6}) is your D2C Logistics sign-in code/.exec(sent[sent.length - 1].text)?.[1];
      expect(code).toBeTruthy();
      await a.post('/api/auth/verify').send({ challengeId: login.body.challengeId, code }).expect(200);
    } finally {
      process.env.OTP_DELIVERY = 'demo';
    }
  });

  it('orders already booked on Velocity are never booked again here, and a double booking is listed', async () => {
    const server = app.getHttpServer();
    // One order we already booked ourselves (it will show as a double booking).
    const ours = await founder.post('/api/shipments').send({
      orderNumber: `#${run}-OURS`, customerName: 'Asha', customerPhone: '9812345601', addressLine: 'Flat 2, Lake View, Andheri East', pincode: '400069',
      warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 999, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, idempotencyKey: `${run}-ours`,
    });
    expect(ours.status).toBeLessThan(300);
    const csv = `Order ID,AWB\n${run}-OLD,VEL123\n#${run}-OURS,VEL124\n\n`;
    const r = await founder.post('/api/switch-over/booked-elsewhere').send({ csv, platform: 'Velocity' }).expect(201);
    expect(r.body).toMatchObject({ platform: 'VELOCITY', added: 2 });
    expect(r.body.doubleBooked).toHaveLength(1);
    expect(r.body.doubleBooked[0]).toContain(`#${run}-OURS`);

    // The store sends the old order again (with '#'): not taken in, not booked.
    const again = await request(server).post('/api/orders/inbound').set('x-order-token', 'order-token-test-1234').send({
      orderNumber: `#${run}-OLD`, customerName: 'Ravi', customerPhone: '9812345602', addressLine: 'Flat 3, Lake View, Andheri East', city: 'Mumbai', state: 'Maharashtra',
      pincode: '400069', paymentMode: 'COD', orderValue: 799, warehouseCode: 'WHFQFV', items: [{ name: 'Ring', qty: 1, price: 799 }],
    }).expect(200);
    expect(again.body.result).toBe('Already booked on VELOCITY; not taken in again');
    // Booking it by hand is refused too.
    const hand = await founder.post('/api/shipments').send({
      orderNumber: `${run}-OLD`, customerName: 'Ravi', customerPhone: '9812345602', addressLine: 'Flat 3, Lake View, Andheri East', pincode: '400069',
      warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 799, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, idempotencyKey: `${run}-old`,
    }).expect(409);
    expect(hand.body.message).toContain('already booked on VELOCITY (AWB VEL123)');
    const list = await founder.get('/api/switch-over/booked-elsewhere').expect(200);
    expect(list.body.find((x: { platform: string }) => x.platform === 'VELOCITY').orders).toBeGreaterThanOrEqual(2);
  });
});
