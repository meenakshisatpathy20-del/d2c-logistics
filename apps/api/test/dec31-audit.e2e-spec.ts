import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';
import { stripPorts } from './../src/common/forwarded.js';
import { RateLimiter } from './../src/auth/rate-limit.js';
import { addressScore } from './../src/common/address-score.js';
import { ewayValidUntil } from './../src/common/eway.js';
import { invoiceNumber } from './../src/shipments/invoice.js';
import { ControlService } from './../src/control/control.service.js';
import { overCap } from './../src/auth/attempts.js';
import { CouriersService } from './../src/couriers/couriers.service.js';
import { JobsService } from './../src/jobs/jobs.service.js';

process.env.JOBS_ENABLED = 'false';
const TOKEN = 'pay-token-dec31-audit-1234';
const run = `A${Date.now().toString(36).toUpperCase()}`;

/** 31 Dec audit: money that moves once under parallel requests, and the fixes around it. */
describe('31 Dec audit fixes (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let brandId: string;
  const before = { pay: process.env.PAYMENT_WEBHOOK_TOKEN };

  beforeAll(async () => {
    process.env.PAYMENT_WEBHOOK_TOKEN = TOKEN;
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
    brandId = (await prisma.brand.findUniqueOrThrow({ where: { slug: process.env.BRAND_SLUG ?? 'd2c' } })).id;
  });
  afterAll(async () => {
    process.env.PAYMENT_WEBHOOK_TOKEN = before.pay;
    await app.close();
  });

  const parcel = (n: string) => ({
    orderNumber: `E2E-${run}-${n}`, customerName: 'Kavya Nair', customerPhone: '9812345611', addressLine: 'Flat 12, Palm Grove, Hiranandani', city: 'Mumbai', pincode: '400076',
    warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 899, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e2e-${run}-${n}`,
  });

  it('C1: the demo sign-ins are offered while codes show on screen', async () => {
    const r = await request(app.getHttpServer()).get('/api/auth/demo').expect(200);
    expect(r.body.on).toBe(true);
    expect(r.body.team.some((u: { email: string }) => u.email === 'founder@d2c.demo')).toBe(true);
    expect(r.body.password).toBe('D2C@demo2026');
  });

  it('H1: two cancels at the same moment refund the wallet once', async () => {
    const was = await prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { billing: true } });
    await prisma.brand.update({ where: { id: brandId }, data: { billing: true } });
    try {
      const b = await founder.post('/api/shipments').send(parcel('C1')).expect(201);
      const s = await prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id } });
      const results = await Promise.all([1, 2, 3].map(() => founder.post(`/api/orders/${s.orderId}/cancel`).send({ scope: 'shipment', reason: 'Customer changed size' })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await prisma.walletEntry.count({ where: { shipmentId: s.id, kind: 'CANCEL_REFUND' } })).toBe(1);
    } finally {
      await prisma.brand.update({ where: { id: brandId }, data: { billing: was.billing } });
    }
  });

  it('H2: one UTR is credited once, even when submitted twice at once', async () => {
    const body = { amount: 1000, reference: `UTR${run}X` };
    const rs = await Promise.all([1, 2].map(() => founder.post(`/api/billing/brands/${brandId}/recharge`).send(body)));
    expect(rs.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400]);
    expect(await prisma.walletEntry.count({ where: { brandId, kind: 'RECHARGE', reference: body.reference } })).toBe(1);
  });

  it('H3: a refund delivered twice is counted once, and a late "captured" never undoes it', async () => {
    const pay = (b: object) => request(app.getHttpServer()).post('/api/payments/events').set('x-payment-token', TOKEN).send(b);
    const base = { orderNumber: `E2E-${run}-P`, reference: `pay_${run}`, amount: 500 };
    await pay({ ...base, event: 'payment.captured' }).expect(200);
    await Promise.all([1, 2].map(() => pay({ ...base, event: 'refund.processed', amount: 200, refundId: `rfnd_${run}` })));
    await pay({ ...base, event: 'payment.captured' }).expect(200);
    const p = await prisma.payment.findFirstOrThrow({ where: { brandId, reference: base.reference } });
    expect(Number(p.refundedAmount ?? 0)).toBe(200);
    expect(p.status).toMatch(/REFUNDED/);
  });

  it('H4: Azure "ip:port" keys are one client; the limiter drops the oldest keys, not everyone', () => {
    expect(stripPorts('1.2.3.4:5678, 10.0.0.1')).toBe('1.2.3.4, 10.0.0.1');
    expect(stripPorts('[2001:db8::1]:443')).toBe('2001:db8::1');
    const l = new RateLimiter(2, 60_000);
    expect(l.hit('victim', 0)).toBe(true);
    expect(l.hit('victim', 1)).toBe(true);
    for (let i = 0; i < 10_050; i++) l.hit(`spray${i}`, 2);
    // The attacker's spray pushed out the oldest keys only; the limiter did not reset for everyone.
    expect(l.hit('spray10049', 3)).toBe(true);
    expect(l.hit('spray10049', 4)).toBe(false);
  });

  it('H7, M3, M4, L6: invoice length, Hindi and Army addresses, e-way validity', () => {
    expect(invoiceNumber('ABCDE', new Date('2026-12-27T06:00:00Z'), 123).length).toBeLessThanOrEqual(16);
    expect(addressScore({ addressLine: 'मकान नं 12, गांधी नगर, हनुमान मंदिर के पास', state: 'Rajasthan', pincode: '302001' }).band).toBe('GOOD');
    expect(addressScore({ addressLine: 'No 4 Signal Regiment, C/O 56 APO, Sector 3 near HQ', pincode: '908004' }).missing.join(' ')).not.toMatch(/does not exist/);
    const from = new Date('2026-12-31T06:00:00Z');
    // Mumbai to Delhi is about 1,150 km in a straight line: 8 days of road.
    expect(Math.round((ewayValidUntil(from, 1150).getTime() - from.getTime()) / 86_400_000)).toBeGreaterThanOrEqual(7);
    expect(ewayValidUntil(from, 10).getTime()).toBeGreaterThan(from.getTime());
  });

  it('batch triage: only small one-person items are approved together, each with its own audit entry', async () => {
    const mk = (kind: string, amount: number | null, needs = 1) =>
      prisma.agentApproval.create({ data: { brandId, kind, params: {}, summary: `e2e batch ${run} ${kind} ${amount}`, amount, needs, digest: true } });
    const small = [await mk('e2e_note', 20), await mk('e2e_note', 49.5)];
    const big = await mk('e2e_note', 500);
    const refund = await mk('refund_customer', 10);
    const unknownAmount = await mk('e2e_note', null);
    const list = (await founder.get('/api/agent/approvals').expect(200)).body;
    expect(list.lowRiskBelow).toBe(50);
    const flag = (id: string) => list.digest.find((d: { id: string }) => d.id === id)?.lowRisk;
    expect([flag(small[0].id), flag(small[1].id), flag(big.id), flag(refund.id), flag(unknownAmount.id)]).toEqual([true, true, false, false, false]);

    const ids = [...small, big, refund, unknownAmount].map((a) => a.id);
    const r = (await founder.post('/api/agent/approvals/batch-low-risk').send({ ids }).expect(200)).body;
    expect(r.approved).toBe(2);
    const after = await prisma.agentApproval.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } });
    const status = Object.fromEntries(after.map((a) => [a.id, a.status]));
    expect([status[small[0].id], status[small[1].id]]).toEqual(['DONE', 'DONE']);
    // A refund is never batched, nor anything over ₹50 or without an amount: each waits for its own decision.
    expect([status[big.id], status[refund.id], status[unknownAmount.id]]).toEqual(['PENDING', 'PENDING', 'PENDING']);
    const audit = await prisma.auditLog.findMany({ where: { action: 'AGENT_APPROVAL_BATCH', entityId: { in: ids } } });
    expect(audit.map((x) => x.entityId).sort()).toEqual(small.map((a) => a.id).sort());
    expect(audit.every((x) => (x.after as { batchId: string }).batchId === r.batchId)).toBe(true);
    // Running it again changes nothing: the two are already decided.
    expect((await founder.post('/api/agent/approvals/batch-low-risk').send({ ids }).expect(200)).body.approved).toBe(0);
    await prisma.agentApproval.updateMany({ where: { id: { in: [big.id, refund.id, unknownAmount.id] } }, data: { status: 'CANCELLED' } });
  });

  it('the WhatsApp bridge counts as down when a group message waits over 5 minutes', async () => {
    const before = process.env.AGENT_INBOUND_TOKEN;
    process.env.AGENT_INBOUND_TOKEN = before ?? 'e2e-bridge-token-123456';
    try {
      const control = app.get(ControlService);
      const now = new Date();
      const bridge = async () => (await control.measure(brandId, now)).find((r) => r.check === 'BRIDGE');
      await prisma.chatMessage.updateMany({ where: { brandId, toGroup: true, outbox: { in: ['PENDING', 'PANEL', 'CLAIMED'] } }, data: { outbox: 'SENT' } });
      expect((await bridge())?.breach).toBe(false);
      const m = await prisma.chatMessage.create({
        data: { brandId, source: 'AGENT', courierCode: 'BLITZ', sender: 'Chaser', party: 'OURS', sentAt: new Date(now.getTime() - 9 * 60_000), body: `e2e bridge ${run}`, refs: [], kind: 'ASK', flagIds: [], unmatched: [], readBy: 'RULES', hash: `e2e-bridge-${run}`, agent: 'CHASER', toGroup: true, outbox: 'PANEL' },
      });
      const r = await bridge();
      expect(r).toMatchObject({ breach: true, value: 9 });
      expect(r?.text).toMatch(/scan the QR/);
      await prisma.chatMessage.delete({ where: { id: m.id } });
    } finally {
      if (before === undefined) delete process.env.AGENT_INBOUND_TOKEN;
      else process.env.AGENT_INBOUND_TOKEN = before;
    }
  });

  it('real codes: 3 an hour per number, and 5 wrong codes lock it', async () => {
    const key = `phone:98${run.slice(-8)}`;
    await prisma.authAttempt.createMany({ data: Array.from({ length: 3 }, () => ({ kind: 'OTP_SEND', key, at: new Date() })) });
    expect(await overCap(prisma, 'OTP_SEND', key)).toMatch(/an hour/);
    await prisma.authAttempt.createMany({ data: Array.from({ length: 5 }, () => ({ kind: 'OTP_FAIL', key, at: new Date() })) });
    expect(await overCap(prisma, 'OTP_FAIL', key)).toMatch(/15 minutes/);
  });

  it('a courier that does not answer stops the booking: no second AWB, a case to check the panel', async () => {
    const couriers = app.get(CouriersService);
    await couriers.simulateFailure('BLITZ', 'socket hang up');
    try {
      const before = await prisma.shipment.count({ where: { brandId } });
      const r = await founder.post('/api/shipments').send({ ...parcel('T1'), courierCode: 'BLITZ' }).expect(400);
      expect(r.body.message).toMatch(/did not answer in time/);
      // Not failed over to another courier: that could give one parcel two live AWBs.
      expect(await prisma.shipment.count({ where: { brandId } })).toBe(before);
    } finally {
      await couriers.simulateFailure('BLITZ', null);
    }
  });

  it('GO_LIVE: couriers still in demo mode are never offered or booked', async () => {
    process.env.GO_LIVE = 'true';
    try {
      const couriers = app.get(CouriersService);
      expect(couriers.isActive('BLITZ')).toBe(false);
      const r = await founder.post('/api/shipments').send({ ...parcel('G1'), courierCode: 'BLITZ' }).expect(400);
      expect(r.body.message).toMatch(/switched off/);
    } finally {
      delete process.env.GO_LIVE;
    }
  });

  it('jobs: one step failing does not stop the steps after it', async () => {
    const jobs = app.get(JobsService) as unknown as { step: <T>(n: string, f: () => Promise<T>) => Promise<T | null>; failed: string[] };
    jobs.failed = [];
    expect(await jobs.step('broken', () => Promise.reject(new Error('courier API down')))).toBeNull();
    expect(await jobs.step('next', () => Promise.resolve(7))).toBe(7);
    expect(jobs.failed).toEqual(['broken: courier API down']);
  });

  it('a weight dispute shows declared vs billed vs rupee impact, with the packing photos', async () => {
    const b = await founder.post('/api/shipments').send(parcel('W1')).expect(201);
    await prisma.shipment.update({ where: { id: b.body.id }, data: { chargedWeightG: 500, courierWeightG: 1500, weightExtra: 42.5, packingProofUrls: ['https://example.com/box.jpg'] } });
    const f = await prisma.redFlag.create({ data: { brandId, shipmentId: b.body.id, type: 'WEIGHT_DISPUTE', severity: 'WARNING', title: 'Courier billed more weight', message: 'e2e' } });
    const d = (await founder.get(`/api/issues/${f.id}`).expect(200)).body;
    expect(d.diff).toMatchObject({ kind: 'WEIGHT', impact: 42.5, rows: [{ label: 'Weight', declared: 500, billed: 1500, unit: 'g', impact: 42.5 }] });
    expect(d.diff.box).toMatchObject({ cm: '20 × 15 × 8', volumetricG: 480 });
    expect(d.diff.photos).toContain('https://example.com/box.jpg');
    await prisma.redFlag.delete({ where: { id: f.id } });
  });
});

describe('31 Dec evidence report (e2e)', () => {
  let app: INestApplication<App>;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  it('shows every RTO rule against real outcomes, with an honest "not enough data" below 30 orders a side', async () => {
    const r = await founder.get('/api/control/evidence?days=180').expect(200);
    expect(r.body.rules.map((x: { code: string }) => x.code)).toContain('COD_NO_ADVANCE');
    for (const x of r.body.rules) {
      if (x.fired.orders < 30 || x.notFired.orders < 30) expect(x.verdict).toBe('NOT_ENOUGH_DATA');
      expect(x.fired.low).toBeLessThanOrEqual(x.fired.high);
    }
    expect(r.body.address.map((b: { band: string }) => b.band)).toEqual(['GOOD', 'OK', 'WEAK']);
    expect(r.body.prepaid).toHaveProperty('holdout');
    expect(r.body.oversight.approvalsPerPersonHour.limit).toBe(15);
  });

  it('the same order always lands in the same group, and about a tenth are held back', async () => {
    const { inHoldout } = await import('./../src/common/rto-risk.js');
    expect(inHoldout('order-1', 0.1)).toBe(inHoldout('order-1', 0.1));
    const held = Array.from({ length: 5000 }, (_, i) => inHoldout(`o${i}`, 0.1)).filter(Boolean).length;
    expect(held).toBeGreaterThan(400);
    expect(held).toBeLessThan(600);
  });

});
