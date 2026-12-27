import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';
import { createToken } from './../src/auth/session.js';
import { CouriersService } from './../src/couriers/couriers.service.js';
import { ReturnsService } from './../src/returns/returns.service.js';
import { brandContext } from './../src/common/brand-context.js';

process.env.JOBS_ENABLED = 'false';
process.env.COURIER_WEBHOOK_TOKEN_BLITZ = 'blitz-token-dec27-1234';
const run = `Q${Date.now().toString(36).toUpperCase()}`;

describe('27 Dec: short handovers, misconduct to the manager, booking-team tools, customer exchange (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let star: ReturnType<typeof request.agent>;

  beforeAll(async () => {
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
    await app.close();
  });

  const parcel = (n: string, extra: Record<string, unknown> = {}) => ({
    orderNumber: `E2E-${run}-${n}`, customerName: 'Kavya Nair', customerPhone: '9812345611', addressLine: 'Flat 12, Palm Grove, Hiranandani', city: 'Mumbai', pincode: '400076',
    warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 899, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e2e-${run}-${n}`, ...extra,
  });
  const book = async (n: string, extra: Record<string, unknown> = {}) => {
    const b = await founder.post('/api/shipments').send(parcel(n, extra)).expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  };

  it('the executive takes fewer parcels than booked: a case on the pickup with how many were left', async () => {
    const a = await book('H1');
    await book('H2');
    await book('H3');
    const waiting = await prisma.shipment.count({ where: { pickupId: a.pickupId, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } } });
    const r = await star.post(`/api/vendor/pickups/${a.pickupId}/handover`).send({ count: waiting - 2, name: 'Sunil Yadav', phone: '9876500011' }).expect(200);
    expect(r.body).toMatchObject({ left: 2 });
    const f = await prisma.redFlag.findUniqueOrThrow({ where: { id: r.body.caseId } });
    expect(f).toMatchObject({ type: 'MANIFEST_MISMATCH', pickupId: a.pickupId, waitingOn: 'COURIER' });
    expect(f.title).toMatch(new RegExp(`2 of ${waiting} parcels not taken`));
    expect(f.message).toMatch(/Sunil Yadav .*took/);
    // Handed over again (the executive came back for one): the same case, updated.
    const again = await star.post(`/api/vendor/pickups/${a.pickupId}/handover`).send({ count: waiting - 1, name: 'Sunil Yadav' }).expect(200);
    expect(again.body.caseId).toBe(f.id);
    await prisma.redFlag.update({ where: { id: f.id }, data: { resolvedAt: new Date(), outcome: 'Picked up' } });
  });

  it("misconduct by a courier's staff goes to that courier's regional manager, as critical", async () => {
    const s = await book('C1');
    const brandId = s.brandId;
    await prisma.courierContact.create({ data: { brandId, courierCode: 'BLITZ', name: `Regional ${run}`, role: 'REGIONAL_MANAGER', phone: '9811100077' } });
    await prisma.courierContact.create({ data: { brandId, courierCode: 'BLITZ', name: `Account ${run}`, role: 'ACCOUNT_MANAGER', phone: '9811100078' } });
    const r = await founder.post('/api/issues').send({ type: 'EXECUTIVE_CONDUCT', orderId: s.order.orderNumber, body: 'Delivery person asked the customer for ₹50 extra and was rude' }).expect(201);
    const f = await prisma.redFlag.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(f.severity).toBe('CRITICAL');
    const to = await prisma.courierContact.findUniqueOrThrow({ where: { id: f.courierContactId! } });
    expect(to).toMatchObject({ courierCode: 'BLITZ', role: 'REGIONAL_MANAGER' });
    await prisma.redFlag.update({ where: { id: f.id }, data: { resolvedAt: new Date(), outcome: 'Executive warned or changed' } });
    await prisma.courierContact.updateMany({ where: { name: { endsWith: run } }, data: { active: false } });
  });

  const pdf = (url: string) => founder.get(url).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });

  it('GST invoice: tax details from settings, one number per order that never changes, printed with the labels', async () => {
    await founder.patch('/api/settings/brand/tax').send({ gstin: 'BAD' }).expect(400);
    await founder.patch('/api/settings/brand/tax').send({ gstRate: 7 }).expect(400);
    const tax = await founder.patch('/api/settings/brand/tax').send({ legalName: 'D2C Ecommerce Pvt Ltd', gstin: '27abcde1234f1z5', gstRate: 5 }).expect(200);
    expect(tax.body).toMatchObject({ gstin: '27ABCDE1234F1Z5', legalName: 'D2C Ecommerce Pvt Ltd' });

    const s = await book('I1', { items: [{ name: 'Cotton kurta', qty: 2, price: 449.5 }] });
    const r = await pdf(`/api/shipments/${s.id}/invoice.pdf`).expect(200).expect('content-type', /pdf/);
    expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const first = (await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).invoiceNumber;
    expect(first).toMatch(/^INV\/20\d\d-\d\d\/\d{5}$/);
    await pdf(`/api/shipments/${s.id}/invoice.pdf`).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).invoiceNumber).toBe(first);

    // Another order gets the next number; both print on one A4 sheet, invoices included.
    const t = await book('I2');
    const sheet = await pdf(`/api/labels.pdf?ids=${s.id},${t.id}&format=a4&invoice=1`).expect(200);
    expect((sheet.body as Buffer).length).toBeGreaterThan(2000);
    const second = (await prisma.order.findUniqueOrThrow({ where: { id: t.orderId } })).invoiceNumber!;
    expect(Number(second.slice(-5))).toBeGreaterThan(Number(first!.slice(-5)));
    // A label-only print gives no new number.
    const u = await book('I3');
    await pdf(`/api/labels.pdf?ids=${u.id}`).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: u.orderId } })).invoiceNumber).toBeNull();
  });

  const scan = (awb: string, list: Array<[string, number]>) =>
    request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec27-1234')
      .send({ scans: list.map(([status, h]) => ({ awb, status, location: 'Mumbai hub', at: new Date(Date.now() - h * 3_600_000).toISOString() })) }).expect(200);

  it('bulk actions: reattempt failed deliveries, return parcels, cancel unpicked ones, each reported on its own', async () => {
    const f1 = await book('B1', { paymentMode: 'COD' });
    const f2 = await book('B2');
    const moving = await book('B3');
    const fresh = await book('B4');
    for (const s of [f1, f2]) await scan(s.awb, [['Picked Up', 30], ['Out for Delivery', 6], ['Undelivered - Customer not available', 5]]);
    await scan(moving.awb, [['Picked Up', 30], ['In Transit', 10]]);

    await founder.post('/api/shipments/bulk-action').send({ action: 'REATTEMPT', ids: [], reason: 'x' }).expect(400);
    const tomorrow = new Date(Date.now() + 24 * 3_600_000);
    const re = await founder.post('/api/shipments/bulk-action').send({ action: 'REATTEMPT', ids: [f1.id, f2.id, moving.id], reason: 'Customer confirmed on call', on: tomorrow.toISOString() }).expect(201);
    expect(re.body).toMatchObject({ done: 2, failed: 1 });
    expect(re.body.results.find((r: { id: string }) => r.id === moving.id).result).toMatch(/no failed delivery/);
    const flag = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: f1.id, type: 'REATTEMPT_REQUESTED', resolvedAt: null } });
    expect(flag.waitingOn).toBe('COURIER');
    expect(flag.message).toMatch(/collect Rs\. 899/);
    // Asked again: no second case.
    const again = await founder.post('/api/shipments/bulk-action').send({ action: 'REATTEMPT', ids: [f1.id], reason: 'Customer confirmed on call' }).expect(201);
    expect(again.body.results[0].result).toBe('Already asked');

    const back = await founder.post('/api/shipments/bulk-action').send({ action: 'RTO', ids: [moving.id, fresh.id], reason: 'Customer cancelled' }).expect(201);
    expect(back.body).toMatchObject({ done: 1, failed: 1 });
    expect(await prisma.redFlag.count({ where: { shipmentId: moving.id, type: 'RTO_REQUESTED' } })).toBe(1);

    const cancel = await founder.post('/api/shipments/bulk-action').send({ action: 'CANCEL', ids: [fresh.id, moving.id], reason: 'Out of stock' }).expect(201);
    expect(cancel.body.results.find((r: { id: string }) => r.id === fresh.id)).toMatchObject({ ok: true, result: 'Cancelled' });
    expect(cancel.body.results.find((r: { id: string }) => r.id === moving.id).ok).toBe(false);
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe('CANCELLED');
  });

  it('one order in 3 boxes: an AWB per box and a label per box, marked box 1 of 3 and so on', async () => {
    await founder.post('/api/shipments').send(parcel('M0', { boxes: 11 })).expect(400);
    const s = await book('M1', { boxes: 3, weightGrams: 4500, lengthCm: 40, breadthCm: 30, heightCm: 30 });
    expect(s.boxCount).toBe(3);
    expect(s.childAwbs).toHaveLength(2);
    expect(new Set([s.awb, ...s.childAwbs]).size).toBe(3);
    const labels = await pdf(`/api/labels.pdf?ids=${s.id}`).expect(200);
    const pages = (labels.body as Buffer).toString('latin1').match(/\/Type \/Page\b/g) ?? [];
    expect(pages).toHaveLength(3);
    // With the invoice: 3 labels, then one invoice for the order.
    const withInvoice = await pdf(`/api/labels.pdf?ids=${s.id}&invoice=1`).expect(200);
    expect((withInvoice.body as Buffer).toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(4);
  });

  // The customer's signed-in token (the one-time code sign-in itself is tested elsewhere; it is rate limited per IP).
  const customer = async (orderNumber: string) => createToken('track-view', { o: (await prisma.order.findFirstOrThrow({ where: { orderNumber } })).id }, 60);
  const ask = (tok: string, body: object) => request(app.getHttpServer()).post('/api/track/request').set('x-track-token', tok).send(body);
  const delivered = async (n: string, extra: Record<string, unknown> = {}) => {
    const s = await book(n, { customerPhone: `98123${String(Date.now()).slice(-5)}`, ...extra });
    await scan(s.awb, [['Picked Up', 50], ['In Transit', 30], ['Out for Delivery', 6], ['Delivered', 4]]);
    return s;
  };

  it('size exchange: the customer asks, a person approves, the return pickup and the new parcel are booked together; no refund', async () => {
    const s = await delivered('X1');
    const tok = await customer(s.order.orderNumber);
    const r = await ask(tok, { kind: 'RETURN', reason: 'WRONG_SIZE', exchangeFor: 'Size L' }).expect(200);
    expect(r.body.message).toMatch(/exchange request for Size L/);
    const ret = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: s.id } });
    expect(ret).toMatchObject({ kind: 'EXCHANGE', exchangeFor: 'Size L', status: 'REQUESTED' });
    expect((await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'RETURN_REQUESTED' } })).title).toMatch(/Exchange asked: .* for Size L/);

    await founder.post(`/api/returns/${ret.id}/approve`).expect(200);
    const after = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(after.status).toBe('PICKUP_BOOKED');
    expect(after.reverseAwb).toBeTruthy();
    const swap = await prisma.shipment.findUniqueOrThrow({ where: { id: after.exchangeShipmentId! }, include: { order: true } });
    expect(swap.order.orderNumber).toBe(`${s.order.orderNumber}-EX`);
    expect(swap.order.paymentMode).toBe('PREPAID');
    const view = (await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', tok).expect(200)).body;
    expect(view.return).toMatchObject({ kind: 'EXCHANGE', exchangeFor: 'Size L', exchangeAwb: swap.awb });

    // The old one comes back fine: an exchange owes no refund.
    await founder.post(`/api/returns/${ret.id}/received`).send({ condition: 'OK' }).expect(200);
    expect(Number((await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } })).refundAmount)).toBe(0);
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: 'REFUND_DUE' } })).toBe(0);
  });

  it('refund status on the customer page: amount, then the bank reference once paid', async () => {
    const s = await delivered('R1');
    const tok = await customer(s.order.orderNumber);
    await ask(tok, { kind: 'RETURN', reason: 'DAMAGED' }).expect(200);
    const ret = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: s.id } });
    await founder.post(`/api/returns/${ret.id}/approve`).expect(200);
    await founder.post(`/api/returns/${ret.id}/received`).send({ condition: 'OK' }).expect(200);
    let view = (await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', tok).expect(200)).body;
    expect(view.return).toMatchObject({ status: 'RECEIVED', refundAmount: 899, refundRef: null });
    await founder.post(`/api/returns/${ret.id}/refunded`).send({ reference: 'UTR123456789' }).expect(200);
    view = (await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', tok).expect(200)).body;
    expect(view.return).toMatchObject({ status: 'REFUNDED', refundRef: 'UTR123456789' });
    expect(view.return.refundedAt).toBeTruthy();
  });

  it('a return pickup not done in 48 hours opens a case on the courier at once', async () => {
    const s = await delivered('P1');
    const tok = await customer(s.order.orderNumber);
    await ask(tok, { kind: 'RETURN', reason: 'CHANGED_MIND' }).expect(200);
    const ret = await prisma.returnRequest.findUniqueOrThrow({ where: { shipmentId: s.id } });
    await founder.post(`/api/returns/${ret.id}/approve`).expect(200);
    await prisma.returnRequest.update({ where: { id: ret.id }, data: { decidedAt: new Date(Date.now() - 50 * 3_600_000) } });
    const returns = app.get(ReturnsService);
    // The courier shows no scan at all on the return pickup (the demo courier would otherwise make one up as time passes).
    const quiet = vi.spyOn(app.get(CouriersService).get('BLITZ'), 'track').mockResolvedValue([]);
    await brandContext.run({ brandId: s.brandId }, () => returns.track(new Date()));
    const f = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'REVERSE_PICKUP_PENDING', resolvedAt: null } });
    expect(f.waitingOn).toBe('COURIER');
    // The next run does not raise it again.
    await brandContext.run({ brandId: s.brandId }, () => returns.track(new Date()));
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: 'REVERSE_PICKUP_PENDING' } })).toBe(1);
    quiet.mockRestore();
  });

  it('delivery rating once per parcel; a low rating without a call first becomes a case', async () => {
    const s = await delivered('S1');
    const tok = await customer(s.order.orderNumber);
    expect((await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', tok)).body.canRate).toBe(true);
    await request(app.getHttpServer()).post('/api/track/rate').set('x-track-token', tok).send({ stars: 9 }).expect(400);
    await request(app.getHttpServer()).post('/api/track/rate').set('x-track-token', tok).send({ stars: 2, calledFirst: false, note: 'Left at the gate' }).expect(200);
    const again = await request(app.getHttpServer()).post('/api/track/rate').set('x-track-token', tok).send({ stars: 5 }).expect(200);
    expect(again.body.message).toMatch(/already/);
    expect(await prisma.deliveryRating.count({ where: { shipmentId: s.id } })).toBe(1);
    expect((await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'LOW_RATING' } })).title).toMatch(/2★.*no call first/);
    expect((await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', tok)).body.canRate).toBe(false);
  });

  it('high-value prepaid parcels get a delivery code: on the customer page and in the out-for-delivery message, never on the label', async () => {
    const big = await book('D1', { orderValue: 7999, customerPhone: `98124${String(Date.now()).slice(-5)}` });
    const small = await book('D2', { orderValue: 499 });
    const cod = await book('D3', { orderValue: 7999, paymentMode: 'COD' });
    expect(big.deliveryCode).toMatch(/^\d{4}$/);
    expect(small.deliveryCode).toBeNull();
    expect(cod.deliveryCode).toBeNull();
    const tok = await customer(big.order.orderNumber);
    expect((await request(app.getHttpServer()).get('/api/track/order').set('x-track-token', tok)).body.deliveryCode).toBe(big.deliveryCode);
    await scan(big.awb, [['Picked Up', 20], ['Out for Delivery', 1]]);
    const sms = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_OUT_FOR_DELIVERY', body: { contains: big.order.orderNumber } } });
    expect(sms.body).toContain(`Delivery code ${big.deliveryCode}`);
    const label = (await pdf(`/api/shipments/${big.id}/label.pdf`).expect(200)).body as Buffer;
    expect(label.toString('latin1')).not.toContain(big.deliveryCode!);
  });

  it("a customer's third request in a week goes to a person who calls within 2 hours", async () => {
    const s = await book('T1', { customerPhone: `98125${String(Date.now()).slice(-5)}` });
    await scan(s.awb, [['Picked Up', 20], ['In Transit', 10]]);
    const tok = await customer(s.order.orderNumber);
    const one = await ask(tok, { kind: 'QUESTION', text: 'When will it come?' }).expect(200);
    expect(one.body.person).toBeUndefined();
    await ask(tok, { kind: 'QUESTION', text: 'Any update?' }).expect(200);
    const three = await ask(tok, { kind: 'QUESTION', text: 'Still nothing' }).expect(200);
    expect(three.body).toMatchObject({ person: true });
    expect(three.body.message).toMatch(/call you within 2 hours/);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { orderId: s.orderId, title: { startsWith: 'Asked 3 times' } } });
    expect(f).toMatchObject({ severity: 'CRITICAL', waitingOn: 'OURS' });
  });
});
