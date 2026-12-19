import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { IncidentsService } from './../src/incidents/incidents.service.js';
import { PaymentsService } from './../src/payments/payments.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test-rzp-secret';
const run = `G${Date.now().toString(36).toUpperCase()}`;
const MIN = 60_000;

describe('3 Dec: payment gateway incidents, Razorpay webhook, money with no order (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let brandId: string;
  // A clock well clear of other tests' payments.
  const T = new Date(Date.now() + 40 * 24 * 3600_000);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
    brandId = (await prisma.brand.findUniqueOrThrow({ where: { slug: 'd2c' } })).id;
  });
  afterAll(async () => {
    await app.close();
  });

  async function pay(n: number, gateway: string, status: 'CAPTURED' | 'FAILED', at: Date, errorCode?: string) {
    for (let i = 0; i < n; i++) {
      await prisma.payment.create({
        data: {
          brandId,
          orderNumber: `GW-${run}-${gateway}-${status}-${at.getTime()}-${i}`,
          reference: `pay_${run}_${gateway}_${status}_${at.getTime()}_${i}`,
          source: 'WEBHOOK',
          amount: 999,
          status,
          gateway,
          errorCode,
          paidAt: at,
        },
      });
    }
  }

  it('one gateway failing becomes one incident with a backup; the fix is checked by new payments', async () => {
    const inc = app.get(IncidentsService);
    await pay(12, 'RAZORPAY', 'FAILED', new Date(T.getTime() - 5 * MIN), 'GATEWAY_ERROR');
    await pay(2, 'RAZORPAY', 'CAPTURED', new Date(T.getTime() - 5 * MIN));
    await pay(9, 'CASHFREE', 'CAPTURED', new Date(T.getTime() - 4 * MIN));

    expect(await inc.detectGateways(T)).toBe(1);
    // Running again does not make a second incident.
    expect(await inc.detectGateways(new Date(T.getTime() + MIN))).toBe(0);
    const open = await prisma.incident.findFirstOrThrow({
      where: { key: 'gateway:RAZORPAY', status: 'OPEN' },
    });
    expect(open.kind).toBe('GATEWAY');
    expect(open.cause).toBe('GATEWAY_DOWN');
    expect(open.action).toContain('CASHFREE');
    expect(Number(open.valueHeld)).toBe(12 * 999);

    const view = (await founder.get(`/api/incidents/${open.id}`).expect(200)).body;
    expect(view.kind).toBe('GATEWAY');
    expect(view.backup).toBe('CASHFREE');

    // Approve; a double click is refused.
    await founder.post(`/api/incidents/${open.id}/approve`).expect(200);
    await founder.post(`/api/incidents/${open.id}/approve`).expect(400);
    const approved = await prisma.incident.findUniqueOrThrow({
      where: { id: open.id },
    });
    expect(approved.status).toBe('VERIFYING');
    expect(approved.result).toContain('CASHFREE');

    // Undo puts it back to waiting; approve again.
    await founder.post(`/api/incidents/${open.id}/undo`).expect(200);
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: open.id } })).status).toBe('OPEN');
    await founder.post(`/api/incidents/${open.id}/approve`).expect(200);
    const approvedAt = (await prisma.incident.findUniqueOrThrow({ where: { id: open.id } })).approvedAt!;

    // New payments go through: resolved by the data.
    await pay(6, 'CASHFREE', 'CAPTURED', new Date(approvedAt.getTime() + MIN));
    expect(await inc.verifyGateways(new Date(approvedAt.getTime() + 10 * MIN))).toBe(1);
    const done = await prisma.incident.findUniqueOrThrow({
      where: { id: open.id },
    });
    expect(done.status).toBe('RESOLVED');
    expect(done.result).toMatch(/6 of 6 new payments/);

    // The old failures are not raised a second time after it closed.
    expect(await inc.detectGateways(new Date(approvedAt.getTime() + 11 * MIN))).toBe(0);
  });

  it('every gateway failing is a broken checkout, not a gateway switch', async () => {
    const at = new Date(T.getTime() + 3 * 3600_000);
    await pay(9, 'RAZORPAY', 'FAILED', at, 'BAD_REQUEST_ERROR');
    await pay(9, 'CASHFREE', 'FAILED', at, 'BAD_REQUEST_ERROR');
    expect(await app.get(IncidentsService).detectGateways(new Date(at.getTime() + MIN))).toBe(1);
    const inc = await prisma.incident.findFirstOrThrow({
      where: { key: 'gateway:CHECKOUT', status: 'OPEN' },
    });
    expect(inc.cause).toBe('CHECKOUT_BROKEN');
    expect(inc.action).toMatch(/No gateway switch/);
    await prisma.incident.update({
      where: { id: inc.id },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(at.getTime() + 2 * MIN),
      },
    });
  });

  it('Razorpay webhook: unsigned is refused; a signed capture lands in the ledger; an authorisation alone is not money', async () => {
    const server = app.getHttpServer();
    const order = `RZ-${run}`;
    const body = (event: string, id: string, extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        event,
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          payment: {
            entity: {
              id,
              amount: 129900,
              method: 'upi',
              notes: { order_number: order },
              ...extra,
            },
          },
        },
      });
    const sign = (b: string) => createHmac('sha256', 'test-rzp-secret').update(b).digest('hex');

    const auth = body('payment.authorized', `pay_${run}A`);
    await request(server).post('/api/payments/razorpay').set('content-type', 'application/json').send(auth).expect(401);
    await request(server).post('/api/payments/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', 'f'.repeat(64)).send(auth).expect(401);
    await request(server).post('/api/payments/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sign(auth)).send(auth).expect(200);
    expect(
      (
        await prisma.payment.findFirstOrThrow({
          where: { reference: `pay_${run}A` },
        })
      ).status,
    ).toBe('AUTHORIZED');

    const cap = body('payment.captured', `pay_${run}A`);
    await request(server).post('/api/payments/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sign(cap)).send(cap).expect(200);
    const p = await prisma.payment.findFirstOrThrow({
      where: { reference: `pay_${run}A` },
    });
    expect(p.status).toBe('CAPTURED');
    expect(p.gateway).toBe('RAZORPAY');
    expect(Number(p.amount)).toBe(1299);

    // A late "authorized" retry never downgrades captured money.
    await request(server).post('/api/payments/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sign(auth)).send(auth).expect(200);
    expect(
      (
        await prisma.payment.findFirstOrThrow({
          where: { reference: `pay_${run}A` },
        })
      ).status,
    ).toBe('CAPTURED');

    // Events we do not use are acknowledged, so Razorpay stops retrying.
    const other = JSON.stringify({ event: 'order.paid', payload: {} });
    expect((await request(server).post('/api/payments/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sign(other)).send(other).expect(200)).body).toEqual({
      ignored: true,
    });
  });

  it('money with no order: one issue for finance after 30 minutes, never a refund by itself', async () => {
    const pays = app.get(PaymentsService);
    const at = new Date(Date.now() - 2 * 3600_000);
    await prisma.payment.create({
      data: {
        brandId,
        orderNumber: `NOSUCH-${run}`,
        reference: `pay_${run}_orphan`,
        source: 'WEBHOOK',
        amount: 2499,
        status: 'CAPTURED',
        gateway: 'RAZORPAY',
        paidAt: at,
      },
    });
    expect(await pays.orphans()).toBeGreaterThanOrEqual(1);
    const before = await prisma.redFlag.count({
      where: { type: 'MONEY_WITHOUT_ORDER' },
    });
    await pays.orphans();
    expect(await prisma.redFlag.count({ where: { type: 'MONEY_WITHOUT_ORDER' } })).toBe(before);
    const f = await prisma.redFlag.findFirstOrThrow({
      where: {
        type: 'MONEY_WITHOUT_ORDER',
        message: { contains: `pay_${run}_orphan` },
      },
    });
    expect(f.action).toMatch(/Create the order, or refund/);
    expect(
      (
        await prisma.payment.findFirstOrThrow({
          where: { reference: `pay_${run}_orphan` },
        })
      ).status,
    ).toBe('CAPTURED');
  });
});
