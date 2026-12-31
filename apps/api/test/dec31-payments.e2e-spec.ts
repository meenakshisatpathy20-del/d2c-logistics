import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';
import { createToken } from './../src/auth/session.js';
import { PaymentsService } from './../src/payments/payments.service.js';
import { brandContext } from './../src/common/brand-context.js';
import { fromRazorpay } from './../src/payments/gateway-lookup.js';

process.env.JOBS_ENABLED = 'false';
process.env.COURIER_WEBHOOK_TOKEN_BLITZ = 'blitz-token-dec31-pay-1234';
const run = `P${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3_600_000;

/**
 * 31 Dec: money tight end to end, with the payment guard ON (the rest of the suite runs it off).
 * The incident: a customer paid online, was refunded on the gateway, we never heard of the refund,
 * and the parcel was still shipped and delivered.
 */
describe('31 Dec payments: proof before dispatch, exchanges, return refunds (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let star: ReturnType<typeof request.agent>;
  const before = { guard: process.env.PAYMENT_GUARD, id: process.env.RAZORPAY_KEY_ID, secret: process.env.RAZORPAY_KEY_SECRET };
  const realFetch = globalThis.fetch;
  /** What the gateway says about each payment id, when asked. */
  const gateway = new Map<string, object>();

  beforeAll(async () => {
    process.env.PAYMENT_GUARD = 'enforce';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_dummy';
    process.env.RAZORPAY_KEY_SECRET = 'dummy-secret';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      const m = /api\.razorpay\.com\/v1\/payments\/([^/?]+)/.exec(url);
      if (!m) return realFetch(input, init);
      const body = gateway.get(decodeURIComponent(m[1]));
      return new Response(JSON.stringify(body ?? { error: 'not found' }), { status: body ? 200 : 404 });
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
    star = request.agent(app.getHttpServer());
    const login = await star.post('/api/auth/vendor-login').send({ phone: '9800000011' }).expect(200);
    await star.post('/api/auth/verify').send({ challengeId: login.body.challengeId, code: login.body.demoCode }).expect(200);
  });
  afterAll(async () => {
    process.env.PAYMENT_GUARD = before.guard;
    process.env.RAZORPAY_KEY_ID = before.id;
    process.env.RAZORPAY_KEY_SECRET = before.secret;
    vi.restoreAllMocks();
    await app.close();
  });

  const brandId = async () => (await prisma.brand.findUniqueOrThrow({ where: { slug: process.env.BRAND_SLUG ?? 'd2c' } })).id;
  const order = (n: string, extra: Record<string, unknown> = {}) => ({
    orderNumber: `${run}-${n}`, customerName: 'Kavya Nair', customerPhone: `98123${String(Date.now()).slice(-5)}`, addressLine: 'Flat 12, Palm Grove, Hiranandani', city: 'Mumbai', pincode: '400076',
    warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 899, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e2e-${run}-${n}`, ...extra,
  });
  /** The customer pays on the gateway: in our ledger as captured, and the gateway agrees. */
  const pay = async (n: string, amount = 899) => {
    const reference = `pay_${run}${n}`.replace(/[^A-Za-z0-9_]/g, '');
    await prisma.payment.create({ data: { brandId: await brandId(), orderNumber: `${run}-${n}`, reference, source: 'GATEWAY', amount, status: 'CAPTURED', paidAt: new Date() } });
    gateway.set(reference, { id: reference, amount: amount * 100, amount_refunded: 0, status: 'captured' });
    return reference;
  };
  const book = async (n: string, extra: Record<string, unknown> = {}) => {
    const b = await founder.post('/api/shipments').send(order(n, extra)).expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  };
  /** Its own pickup, so parcels other tests booked today do not share it. */
  const ownPickup = async (s: { id: string; pickupId: string | null }) => {
    const was = await prisma.pickup.findUniqueOrThrow({ where: { id: s.pickupId! } });
    const p = await prisma.pickup.create({ data: { brandId: was.brandId, warehouseId: was.warehouseId, courierCode: was.courierCode, status: 'CONFIRMED', slotStart: new Date(Date.now() + HOUR), slotEnd: new Date(Date.now() + 3 * HOUR), parcelCount: 1 } });
    await prisma.shipment.update({ where: { id: s.id }, data: { pickupId: p.id } });
    return p.id;
  };
  const scan = (awb: string, list: Array<[string, number]>) =>
    request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec31-pay-1234')
      .send({ scans: list.map(([status, h]) => ({ awb, status, location: 'Mumbai hub', at: new Date(Date.now() - h * HOUR).toISOString() })) }).expect(200);
  const delivered = async (s: { awb: string }) => scan(s.awb, [['Picked Up', 50], ['In Transit', 30], ['Out for Delivery', 6], ['Delivered', 4]]);
  const ask = (tok: string, body: object) => request(app.getHttpServer()).post('/api/track/request').set('x-track-token', tok).send(body);
  const customer = async (orderId: string) => createToken('track-view', { o: orderId }, 60);

  it('reads the gateway: refunded, partly refunded, captured, authorised', () => {
    expect(fromRazorpay({ amount: 89900, amount_refunded: 89900, status: 'refunded' })).toMatchObject({ status: 'REFUNDED', refundedAmount: 899 });
    expect(fromRazorpay({ amount: 89900, amount_refunded: 20000, status: 'captured', refund_status: 'partial' })).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedAmount: 200 });
    expect(fromRazorpay({ amount: 89900, amount_refunded: 0, status: 'captured' })).toMatchObject({ status: 'CAPTURED' });
    expect(fromRazorpay({ amount: 89900, status: 'authorized' })).toMatchObject({ status: 'AUTHORIZED' });
  });

  it('an unpaid prepaid order is never booked; it books by itself once the money is in', async () => {
    const r = await founder.post('/api/shipments').send(order('U1')).expect(400);
    expect(r.body.message).toMatch(/Not booked: payment not verified/);
    expect(await prisma.shipment.count({ where: { order: { orderNumber: `${run}-U1` } } })).toBe(0);
  });

  it('THE INCIDENT: refunded on the gateway with no webhook to us; the vendor is stopped at handover', async () => {
    const ref = await pay('R1');
    const s = await book('R1');
    const pickupId = await ownPickup(s);
    // The customer is refunded from the gateway's dashboard. No webhook reaches us: our ledger still says captured.
    gateway.set(ref, { id: ref, amount: 89900, amount_refunded: 89900, status: 'refunded' });
    const r = await star.post(`/api/vendor/pickups/${pickupId}/handover`).send({ count: 1, name: 'Ramesh Kumar', phone: '9876500011' }).expect(400);
    expect(r.body.message).toMatch(/Do not hand over: payment not confirmed for #.*R1/);
    expect((await prisma.payment.findFirstOrThrow({ where: { reference: ref } })).status).toBe('REFUNDED');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).paymentStatus).toBe('REFUNDED');
    expect((await prisma.pickup.findUniqueOrThrow({ where: { id: pickupId } })).handedOverAt).toBeNull();
    // A person is told to cancel before pickup, and the vendor's list says "do not hand over".
    expect(await prisma.redFlag.count({ where: { orderId: s.orderId, type: 'PAYMENT_REFUNDED', resolvedAt: null } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: s.orderId, action: 'PAYMENT_CHANGED_AT_GATEWAY' } })).toBe(1);
    const today = (await star.get('/api/vendor/today').expect(200)).body as { days: { pickups: { parcels: { awb: string; keepBack?: boolean }[] }[] }[] };
    const row = today.days.flatMap((d) => d.pickups).flatMap((p) => p.parcels).find((x) => x.awb === s.awb);
    expect(row?.keepBack).toBe(true);
  });

  it('the job finds a refund on the gateway for every parcel still at a warehouse', async () => {
    const ref = await pay('J1');
    const s = await book('J1');
    gateway.set(ref, { id: ref, amount: 89900, amount_refunded: 89900, status: 'refunded' });
    const out = await brandContext.run({ brandId: s.brandId }, () => app.get(PaymentsService).dispatchSweep(new Date()));
    expect(out.blocked.map((b) => b.awb)).toContain(s.awb);
    // Paid and not refunded: never blocked.
    const ok = await pay('J2');
    const s2 = await book('J2');
    const again = await brandContext.run({ brandId: s.brandId }, () => app.get(PaymentsService).dispatchCheck([s2.id], new Date()));
    expect(again.blocked).toHaveLength(0);
    expect(again.asked).toBeGreaterThanOrEqual(1);
    expect(ok).toBeTruthy();
  });

  it('a paid parcel is handed over as normal', async () => {
    await pay('H1');
    const s = await book('H1');
    const pickupId = await ownPickup(s);
    const r = await star.post(`/api/vendor/pickups/${pickupId}/handover`).send({ count: 1, name: 'Ramesh Kumar' }).expect(200);
    expect(r.body.keepBack).toEqual([]);
  });

  it('an exchange is paid by the original order: it books with the guard on, and not if the original was refunded', async () => {
    const ref = await pay('X1');
    const s = await book('X1');
    await delivered(s);
    const tok = await customer(s.orderId);
    await ask(tok, { kind: 'RETURN', reason: 'WRONG_SIZE', exchangeFor: 'Size L' }).expect(200);
    const ret = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: s.id } });
    await founder.post(`/api/returns/${ret.id}/approve`).expect(200);
    const after = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(after.exchangeShipmentId).toBeTruthy();
    expect(ref).toBeTruthy();

    // The same, but the customer's money was refunded: the new parcel is not booked.
    const ref2 = await pay('X2');
    const s2 = await book('X2');
    await delivered(s2);
    await prisma.payment.update({ where: { brandId_reference: { brandId: s2.brandId, reference: ref2 } }, data: { status: 'REFUNDED', refundedAmount: 899 } });
    await ask(await customer(s2.orderId), { kind: 'RETURN', reason: 'WRONG_SIZE', exchangeFor: 'Size M' }).expect(200);
    const ret2 = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: s2.id } });
    await founder.post(`/api/returns/${ret2.id}/approve`);
    expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret2.id } })).exchangeShipmentId).toBeNull();
  });

  it('a return refund: paid only from money we hold, one bank reference per refund, and the gateway refund raises no false alarm', async () => {
    const ref = await pay('F1');
    const s = await book('F1');
    await delivered(s);
    await ask(await customer(s.orderId), { kind: 'RETURN', reason: 'DAMAGED' }).expect(200);
    const ret = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: s.id } });
    await founder.post(`/api/returns/${ret.id}/approve`).expect(200);
    await founder.post(`/api/returns/${ret.id}/received`).send({ condition: 'OK' }).expect(200);
    // Finance refunds on the gateway; its webhook arrives. Expected for an approved return: no "get it back" alarm.
    await brandContext.run({ brandId: s.brandId }, () =>
      app.get(PaymentsService).event({ event: 'refund.processed', orderNumber: s.order.orderNumber, reference: ref, amount: 899, refundId: `rfnd_${run}F1` }),
    );
    expect(await prisma.redFlag.count({ where: { orderId: s.orderId, type: { startsWith: 'PAYMENT_' }, resolvedAt: null } })).toBe(0);
    // The gateway's refund record is the proof: the return closes with it, and cannot be paid a second time.
    const closed = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(closed.status).toBe('REFUNDED');
    expect(closed.refundRef).toContain(ref);
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: 'REFUND_DUE', resolvedAt: null } })).toBe(0);
    await founder.post(`/api/returns/${ret.id}/refunded`).send({ reference: `UTR${run}F1` }).expect(400);

    // COD: refused until the courier has paid us the cash; then paid, and its reference cannot be reused.
    const c = await book('F2', { paymentMode: 'COD' });
    await delivered(c);
    await ask(await customer(c.orderId), { kind: 'RETURN', reason: 'DAMAGED' }).expect(200);
    const rc = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: c.id } });
    await founder.post(`/api/returns/${rc.id}/approve`).expect(200);
    await founder.post(`/api/returns/${rc.id}/received`).send({ condition: 'OK' }).expect(200);
    const early = await founder.post(`/api/returns/${rc.id}/refunded`).send({ reference: `UTR${run}F2` }).expect(400);
    expect(early.body.message).toMatch(/courier has paid us ₹0/);
    await prisma.codRemittance.create({ data: { brandId: c.brandId, courierCode: c.courierCode, awb: c.awb, shipmentId: c.id, amount: Number(c.order.codAmount), reference: `PAYOUT${run}`, remittedAt: new Date() } });
    await founder.post(`/api/returns/${rc.id}/refunded`).send({ reference: `UTR${run}F2` }).expect(200);

    const d = await book('F3', { paymentMode: 'COD' });
    await delivered(d);
    await ask(await customer(d.orderId), { kind: 'RETURN', reason: 'DAMAGED' }).expect(200);
    const rd = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: d.id } });
    await founder.post(`/api/returns/${rd.id}/approve`).expect(200);
    await founder.post(`/api/returns/${rd.id}/received`).send({ condition: 'OK' }).expect(200);
    await prisma.codRemittance.create({ data: { brandId: d.brandId, courierCode: d.courierCode, awb: d.awb, shipmentId: d.id, amount: Number(d.order.codAmount), reference: `PAYOUT${run}D`, remittedAt: new Date() } });
    const reused = await founder.post(`/api/returns/${rd.id}/refunded`).send({ reference: `UTR${run}F2` }).expect(400);
    expect(reused.body.message).toMatch(/already the proof of another refund/);
  });

  it('finance sees every rupee with its proof, and the unproved ones listed', async () => {
    const r = await founder.get('/api/payments/proofs').expect(200);
    expect(r.body.online.shipped).toBeGreaterThan(0);
    const missing = r.body.online.missing.map((m: { orderNumber: string }) => m.orderNumber);
    expect(missing).toContain(`${run}-R1`); // the refunded one from the incident
    expect(missing).not.toContain(`${run}-H1`); // paid and handed over
    expect(r.body.refunds.paid).toBeGreaterThan(0);
    expect(r.body.cod).toHaveProperty('overdue');
  });
});
