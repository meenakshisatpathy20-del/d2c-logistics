import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { inflateSync } from 'node:zlib';
import { signedIn } from './sign-in.js';
import { createToken } from './../src/auth/session.js';
import { CouriersService } from './../src/couriers/couriers.service.js';
import { TrackingService } from './../src/tracking/tracking.service.js';
import { ReturnsService } from './../src/returns/returns.service.js';
import { brandContext } from './../src/common/brand-context.js';

process.env.JOBS_ENABLED = 'false';
process.env.COURIER_WEBHOOK_TOKEN_BLITZ = 'blitz-token-dec27-1234';
process.env.AGENT_INBOUND_TOKEN = 'bridge-token-dec27-1234';
const run = `Q${Date.now().toString(36).toUpperCase()}`;

/** The words printed on a PDF page: content streams inflated, PDFKit's hex text strings decoded. */
function pdfText(buf: Buffer) {
  const raw = buf.toString('latin1');
  let out = '';
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const t of body.matchAll(/<([0-9a-fA-F]+)>/g)) out += Buffer.from(t[1], 'hex').toString('latin1');
    for (const t of body.matchAll(/\(((?:\\.|[^\\)])*)\)/g)) out += t[1];
    out += '\n';
  }
  return out;
}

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
    // Audit H7: CGST Rule 46(b) allows 16 characters at most.
    expect(first).toMatch(/^INV\/\d{4}\/\d{5}$/);
    expect(first!.length).toBeLessThanOrEqual(16);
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
    await prisma.payment.create({ data: { brandId: s.brandId, orderNumber: s.order.orderNumber, reference: `pay_${run}R1`, source: 'GATEWAY', amount: 899, status: 'CAPTURED', paidAt: new Date() } });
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
    const label = pdfText((await pdf(`/api/shipments/${big.id}/label.pdf`).expect(200)).body as Buffer);
    expect(label).toContain('DELIVER ONLY WITH THE CUSTOMER');
    expect(label).toContain(big.awb);
    expect(label).not.toContain(big.deliveryCode!);
  });

  it("a customer asking about the same thing a third time in a week goes to a person who calls within 2 hours", async () => {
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

  it('every failed delivery and return gets one reason code with its fix; RTO% is counted one fixed way', async () => {
    const s = await book('RC1', { paymentMode: 'COD' });
    const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    await request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec27-1234')
      .send({ scans: [{ awb: s.awb, status: 'Picked Up', location: 'Mumbai hub', at: at(30) }, { awb: s.awb, status: 'Undelivered', location: 'Pune', remark: 'Unable to locate address, customer phone off', at: at(4) }] }).expect(200);
    let ship = await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } });
    expect(ship.status).toBe('NDR');
    expect(ship.failReason).toBe('ADDRESS_NOT_FOUND');
    expect((await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'NDR' } })).message).toMatch(/Reason: Address not found → Ask the customer for a map pin/);
    await request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec27-1234')
      .send({ scans: [{ awb: s.awb, status: 'RTO Initiated', location: 'Pune', remark: 'Customer refused delivery', at: at(1) }] }).expect(200);
    ship = await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } });
    expect(ship.failReason).toBe('REFUSED');
    expect((await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'RTO' } })).message).toMatch(/Customer refused →/);

    const r = (await founder.get('/api/scorecards/rto-rate').expect(200)).body;
    expect(r.rule).toMatch(/ends 14 days ago/);
    expect(r.cod).toHaveProperty('ended');
    expect(r.byValue).toHaveLength(5);
  });

  it('bridge outbox: claimed once under a lock, SENT only on confirmation, retried, then dead with the reason and a replay', async () => {
    const brandId = (await prisma.brand.findUniqueOrThrow({ where: { slug: 'd2c' } })).id;
    const msg = (n: string) =>
      prisma.chatMessage.create({ data: { brandId, source: 'AGENT', courierCode: 'BLITZ', sender: 'Chaser agent', party: 'AGENT', sentAt: new Date(), body: `${run} ${n}`, refs: [], kind: 'ASK', flagIds: [], unmatched: [], readBy: 'RULES', hash: `${run}-${n}`, agent: 'CHASER', toGroup: true, outbox: 'PENDING' } });
    const a = await msg('ok');
    const b = await msg('fails');
    const bridge = (path: string) => request(app.getHttpServer()).get(path).set('x-agent-token', 'bridge-token-dec27-1234');
    const ack = (items: object[]) => request(app.getHttpServer()).post('/api/room/bridge/ack').set('x-agent-token', 'bridge-token-dec27-1234').send({ items }).expect(200);
    const drain = async () => {
      const got: Array<{ id: string; gen: number }> = [];
      for (let i = 0; i < 30; i++) {
        const page = (await bridge('/api/room/bridge/outbox').expect(200)).body as Array<{ id: string; gen: number }>;
        if (!page.length) break;
        got.push(...page);
      }
      return got;
    };
    // Two bridges asking at the same moment never get the same message.
    const [p1, p2] = await Promise.all([bridge('/api/room/bridge/outbox'), bridge('/api/room/bridge/outbox')]);
    const ids = [...p1.body, ...p2.body].map((m: { id: string }) => m.id);
    expect(ids.length).toBe(new Set(ids).size);
    const first = [...p1.body, ...p2.body, ...(await drain())].filter((m: { id: string }) => [a.id, b.id].includes(m.id));
    expect(first.map((m: { gen: number }) => m.gen)).toEqual([1, 1]);
    expect((await prisma.chatMessage.findUniqueOrThrow({ where: { id: a.id } })).outbox).toBe('CLAIMED');
    // Not confirmed: handed out again after the gap, with a new claim number.
    await prisma.chatMessage.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { claimedAt: new Date(Date.now() - 3 * 60_000) } });
    const second = (await drain()).filter((m) => [a.id, b.id].includes(m.id));
    expect(second.map((m) => m.gen)).toEqual([2, 2]);
    // A late confirmation of the first claim changes nothing; the current one marks it SENT.
    expect((await ack([{ id: a.id, gen: 1, ok: true }])).body.applied).toBe(0);
    expect((await ack([{ id: a.id, gen: 2, ok: true }])).body.applied).toBe(1);
    expect((await prisma.chatMessage.findUniqueOrThrow({ where: { id: a.id } })).outbox).toBe('SENT');
    // The other keeps failing: third try, then dead with the reason.
    await ack([{ id: b.id, gen: 2, ok: false, error: 'No WhatsApp group found for BLITZ' }]);
    await prisma.chatMessage.update({ where: { id: b.id }, data: { claimedAt: new Date(Date.now() - 5 * 60_000) } });
    const third = (await drain()).find((m) => m.id === b.id)!;
    expect(third.gen).toBe(3);
    await ack([{ id: b.id, gen: 3, ok: false, error: 'No WhatsApp group found for BLITZ' }]);
    const dead = await prisma.chatMessage.findUniqueOrThrow({ where: { id: b.id } });
    expect(dead).toMatchObject({ outbox: 'DEAD', outboxTries: 3, outboxError: 'No WhatsApp group found for BLITZ' });
    expect((await drain()).some((m) => m.id === b.id)).toBe(false);
    expect((await founder.get('/api/room/bridge/dead').expect(200)).body.some((m: { id: string }) => m.id === b.id)).toBe(true);
    // A person replays it once the group is fixed.
    await founder.post(`/api/room/bridge/dead/${b.id}/replay`).expect(200);
    expect((await drain()).find((m) => m.id === b.id)?.gen).toBe(4);
    await founder.post(`/api/room/bridge/dead/${a.id}/replay`).expect(400);
  });

  it('nightly reconciliation: a delivery the webhook never sent is found from the courier record and applied once (source RECON)', async () => {
    const s = await book('NR1');
    await scan(s.awb, [['Picked Up', 30], ['In Transit', 20]]);
    const blitz = app.get(CouriersService).get('BLITZ') as { mode: string };
    const mode = blitz.mode;
    Object.defineProperty(blitz, 'mode', { value: 'LIVE', configurable: true });
    const at = (h: number) => new Date(Date.now() - h * 3_600_000);
    const spy = vi.spyOn(app.get(CouriersService).get('BLITZ'), 'track').mockImplementation(async (awb: string) =>
      awb === s.awb
        ? [
            { status: 'PICKED_UP', location: 'Mumbai hub', remark: '', occurredAt: at(30) },
            { status: 'OUT_FOR_DELIVERY', location: 'Powai', remark: '', occurredAt: at(5) },
            { status: 'DELIVERED', location: 'Powai', remark: 'Delivered to consignee', occurredAt: at(3) },
          ]
        : [],
    );
    try {
      const tracking = app.get(TrackingService);
      const r = await brandContext.run({ brandId: s.brandId }, () => tracking.reconcile(new Date()));
      expect(r.differences).toBeGreaterThanOrEqual(1);
      expect((await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('DELIVERED');
      expect(await prisma.trackingEvent.count({ where: { shipmentId: s.id, source: 'RECON' } })).toBe(2);
      // Run again: nothing new.
      const again = await brandContext.run({ brandId: s.brandId }, () => tracking.reconcile(new Date()));
      expect(await prisma.trackingEvent.count({ where: { shipmentId: s.id, source: 'RECON' } })).toBe(2);
      expect(again.fixed).toBe(0);
      expect(await prisma.auditLog.count({ where: { action: 'NIGHTLY_RECON', brandId: s.brandId } })).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
      Object.defineProperty(blitz, 'mode', { value: mode, configurable: true });
    }
    // Lag per courier is reported for real courier sources.
    const lag = (await founder.get('/api/scorecards/lag').expect(200)).body as Array<{ courierCode: string; days: Array<{ p95Min: number }> }>;
    expect(lag.find((x) => x.courierCode === 'BLITZ')?.days.length).toBeGreaterThan(0);
  });

  it('a scan dated in the future is applied with medium confidence: no customer message, no money, a case on the courier', async () => {
    const s = await book('TF1', { customerPhone: `98126${String(Date.now()).slice(-5)}` });
    await scan(s.awb, [['Picked Up', 20]]);
    await scan(s.awb, [['Out for Delivery', -2]]); // two hours ahead of now
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('OUT_FOR_DELIVERY');
    expect((await prisma.shipmentTransition.findFirstOrThrow({ where: { shipmentId: s.id, to: 'OUT_FOR_DELIVERY' } })).confidence).toBe('MEDIUM');
    expect(await prisma.notification.count({ where: { kind: 'CUSTOMER_OUT_FOR_DELIVERY', body: { contains: s.order.orderNumber } } })).toBe(0);
    expect((await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'SCAN_TIME_ODD' } })).waitingOn).toBe('COURIER');
  });

  it('the courier moves the delivery date: saved, the customer told once per new day, never during a contradiction', async () => {
    const s = await book('ND1', { customerPhone: `98127${String(Date.now()).slice(-5)}` });
    const hook = (scans: Array<Record<string, unknown>>) =>
      request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec27-1234').send({ scans }).expect(200);
    const was = (await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).expectedDelivery!;
    const later = new Date(was.getTime() + 2 * 86_400_000);
    const iso = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    await hook([{ awb: s.awb, status: 'Picked Up', location: 'Mumbai hub', at: iso(20) }]);
    await hook([{ awb: s.awb, status: 'In Transit', location: 'Mumbai hub', at: iso(10), edd: later.toISOString() }]);
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).expectedDelivery?.toISOString()).toBe(later.toISOString());
    const sent = await prisma.notification.findMany({ where: { kind: 'CUSTOMER_NEW_DATE', body: { contains: s.order.orderNumber } } });
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatch(/will now arrive by .*\(earlier .*\)/);
    // The same date again (another scan, a pull): nothing more.
    await hook([{ awb: s.awb, status: 'In Transit', location: 'Mumbai hub', at: iso(8), edd: new Date(later.getTime() + 3_600_000).toISOString() }]);
    expect(await prisma.notification.count({ where: { kind: 'CUSTOMER_NEW_DATE', body: { contains: s.order.orderNumber } } })).toBe(1);
  });

  it('a parcel that jumps between far-apart cities in minutes: applied with medium confidence, a case on the courier', async () => {
    const s = await book('JMP1');
    const iso = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    await request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec27-1234')
      .send({ scans: [
        { awb: s.awb, status: 'Picked Up', location: 'Delhi hub', at: iso(20) },
        { awb: s.awb, status: 'In Transit', location: 'Gurgaon_Bilaspur_HB (Haryana)', at: iso(10) },
        { awb: s.awb, status: 'In Transit', location: 'Kolkata_Hub (West Bengal)', at: iso(9.5) },
      ] }).expect(200);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'SCAN_PLACE_ODD' } });
    expect(f.waitingOn).toBe('COURIER');
    expect(f.message).toMatch(/km in 30 minutes/);
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: 'SCAN_TIME_ODD' } })).toBe(0);
  });

  it('exception-first home: open cases grouped by cause and courier, costliest first, the rest summed up', async () => {
    const r = (await founder.get('/api/today/attention').expect(200)).body;
    expect(r.items.length).toBeGreaterThan(0);
    const scores = r.items.map((i: { score: number }) => i.score);
    expect([...scores].sort((a: number, b: number) => b - a)).toEqual(scores);
    const keys = r.items.map((i: { key: string }) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(r.items[0].headline).toMatch(/ · \d+ (order|case|pickup)s? /);
    expect(typeof r.onTrack).toBe('number');
    expect(r.allClear).toBe(false);
  });

  it('guided setup: 5 steps worked out from real data, skip and resume', async () => {
    let r = (await founder.get('/api/settings/setup').expect(200)).body;
    expect(r.total).toBe(5);
    expect(r.steps.map((x: { key: string }) => x.key)).toEqual(['BRAND', 'WAREHOUSE', 'STORE', 'COURIERS', 'TEST_PARCEL']);
    expect(r.steps.find((x: { key: string }) => x.key === 'WAREHOUSE').done).toBe(true);
    expect(r.steps.find((x: { key: string }) => x.key === 'TEST_PARCEL').done).toBe(true);
    const open = r.steps.find((x: { done: boolean }) => !x.done);
    if (open) {
      r = (await founder.post(`/api/settings/setup/${open.key}/skip`).send({ skip: true }).expect(200)).body;
      expect(r.steps.find((x: { key: string }) => x.key === open.key).skipped).toBe(true);
      r = (await founder.post(`/api/settings/setup/${open.key}/skip`).send({ skip: false }).expect(200)).body;
      expect(r.steps.find((x: { key: string }) => x.key === open.key).skipped).toBe(false);
    }
    await founder.post('/api/settings/setup/NOPE/skip').send({}).expect(400);
  });
});
