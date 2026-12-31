import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { InboundService } from './../src/inbound/inbound.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-test-1234';
const run = `G${Date.now().toString(36).toUpperCase()}`;
const tok = { 'x-order-token': 'order-token-test-1234' };

describe('Gaps closed: address check, weight disputes, customer returns (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    delete process.env.AUTO_BOOK;
    await app.close();
  });

  const order = (n: string, phone: string, extra: Record<string, unknown> = {}) => ({
    orderNumber: `#${run}-${n}`,
    customerName: 'Neha Test',
    customerPhone: phone,
    addressLine: 'Flat 9, Lake View, Andheri East',
    city: 'Mumbai',
    state: 'Maharashtra',
    pincode: '400069',
    paymentMode: 'COD',
    orderValue: 999,
    warehouseCode: 'WHFQFV',
    items: [{ name: 'Jhumka earrings', qty: 1, price: 999 }],
    ...extra,
  });

  /** The customer opens the tracking page: order number + mobile, then the code. */
  async function customer(ref: string, phone: string) {
    const c = request.agent(app.getHttpServer());
    const s = await c.post('/api/track/start').send({ ref, phone }).expect(200);
    const v = await c.post('/api/track/verify').send({ challenge: s.body.challenge, code: s.body.demoCode }).expect(200);
    const token = v.body.token as string;
    return {
      view: async () => (await c.get('/api/track/order').set('x-track-token', token).expect(200)).body,
      ask: (body: Record<string, unknown>) => c.post('/api/track/request').set('x-track-token', token).send(body),
    };
  }

  async function deliver(orderId: string) {
    const s = await prisma.shipment.findFirstOrThrow({ where: { orderId } });
    process.env[`COURIER_WEBHOOK_TOKEN_${s.courierCode}`] = 'courier-token-test-1234';
    const at = new Date(Date.now() - 3_600_000).toISOString();
    await request(app.getHttpServer())
      .post(`/api/couriers/${s.courierCode}/webhook`)
      .set('x-courier-token', 'courier-token-test-1234')
      .send({ scans: [{ awb: s.awb, status: 'Picked Up', at: new Date(Date.now() - 30 * 3_600_000).toISOString() }, { awb: s.awb, status: 'Delivered', at }] })
      .expect(200);
    return prisma.shipment.findUniqueOrThrow({ where: { id: s.id } });
  }

  it('an address the courier may not find is held, the customer confirms it with a landmark, and it books', async () => {
    const r = await request(app.getHttpServer()).post('/api/orders/inbound').set(tok).send(order('A', '9812300001', { addressLine: 'Opposite the big temple, main market road, Andheri' })).expect(200);
    expect(r.body.result).toMatch(/asked the customer to confirm the address \(no house, flat or building number\)/);
    const flag = await prisma.redFlag.findFirstOrThrow({ where: { orderId: r.body.orderId, type: 'ADDRESS_UNCLEAR' } });
    expect(flag.waitingOn).toBe('CUSTOMER');
    expect(await prisma.notification.count({ where: { kind: 'CUSTOMER_ADDRESS_CHECK', to: '+91 9812300001' } })).toBe(1);

    const c = await customer(`${run}-A`, '9812300001');
    expect((await c.view()).addressCheck).toBe('no house, flat or building number');
    await c.ask({ kind: 'CONFIRM_ADDRESS', text: 'Shop 4, next to SBI ATM' }).expect(200);
    const o = await prisma.order.findUniqueOrThrow({ where: { id: r.body.orderId } });
    expect(o.addressLine).toBe('Opposite the big temple, main market road, Andheri, Shop 4, next to SBI ATM');
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: flag.id } })).outcome).toBe('Customer confirmed the address');

    process.env.AUTO_BOOK = 'on';
    expect(await app.get(InboundService).bookConfirmed()).toBeGreaterThanOrEqual(1);
    delete process.env.AUTO_BOOK;
    expect(await prisma.shipment.count({ where: { orderId: o.id } })).toBe(1);
  });

  it('a pin code from another state is caught before booking', async () => {
    const r = await request(app.getHttpServer()).post('/api/orders/inbound').set(tok).send(order('B', '9812300002', { state: 'Karnataka' })).expect(200);
    expect(r.body.result).toContain('pin code 400069 is not in Karnataka');
  });

  it("the courier's weight file opens a written dispute for every overcharge, once", async () => {
    const r = await request(app.getHttpServer()).post('/api/orders/inbound').set(tok).send(order('W', '9812300003')).expect(200);
    const b = await founder.post(`/api/orders/${r.body.orderId}/book`).expect(201);
    const csv = `AWB,Billed weight,Extra\n${b.body.awb},2.5\nNOTOURS123,1.0`;
    const w = await founder.post('/api/weight/import').send({ csv }).expect(201);
    expect(w.body).toMatchObject({ rows: 2, matched: 1, disputes: 1 });
    expect(w.body.extra).toBeGreaterThan(0);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { type: 'WEIGHT_DISPUTE', shipment: { awb: b.body.awb } } });
    expect(f.message).toContain('billed 2.5 kg; we declared 0.5 kg, box 20×15×8 cm');
    expect(f.message).toContain('No photo of the packed parcel yet');
    const again = await founder.post('/api/weight/import').send({ csv }).expect(201);
    expect(again.body.disputes).toBe(0);
    expect(again.body.outcomes[0].result).toBe('Already disputed');
    const sum = await founder.get('/api/weight/summary').expect(200);
    expect(sum.body.openAmount).toBeGreaterThan(0);
  });

  it('a customer returns a delivered order: approved, picked up, checked, refunded by finance (never automatically)', async () => {
    const r = await request(app.getHttpServer()).post('/api/orders/inbound').set(tok).send(order('R', '9812300004')).expect(200);
    await founder.post(`/api/orders/${r.body.orderId}/book`).expect(201);
    const c = await customer(`${run}-R`, '9812300004');
    expect((await c.view()).canReturn).toBe(false); // not delivered yet
    await c.ask({ kind: 'RETURN', reason: 'WRONG_SIZE' }).expect(400);
    await deliver(r.body.orderId);
    expect((await c.view()).canReturn).toBe(true);
    await c.ask({ kind: 'RETURN', reason: 'WRONG_SIZE', text: 'Too big' }).expect(200);
    await c.ask({ kind: 'RETURN', reason: 'WRONG_SIZE' }).expect(409);

    const list = await founder.get('/api/returns?status=REQUESTED').expect(200);
    const row = list.body.rows.find((x: { orderNumber: string }) => x.orderNumber === `${run}-R`);
    expect(row).toMatchObject({ reason: 'Wrong size or fit', note: 'Too big', product: 'Jhumka earrings', value: 999 });

    // Nothing to refund before it is back.
    await founder.post(`/api/returns/${row.id}/refunded`).send({ reference: 'UPI123456' }).expect(400);
    const a = await founder.post(`/api/returns/${row.id}/approve`).expect(200);
    expect(a.body.status).toBe('PICKUP_BOOKED');
    expect(a.body.reverseAwb).toBeTruthy();
    expect(await prisma.notification.count({ where: { kind: 'CUSTOMER_RETURN_APPROVED', to: '+91 9812300004' } })).toBe(1);
    expect((await c.view()).return).toMatchObject({ status: 'PICKUP_BOOKED', reverseAwb: a.body.reverseAwb });

    // The courier pushes the return pickup scan: the return moves at once and the delivered parcel is untouched.
    const fwd = await prisma.shipment.findFirstOrThrow({ where: { orderId: r.body.orderId } });
    process.env[`COURIER_WEBHOOK_TOKEN_${a.body.courierCode}`] = 'courier-token-test-1234';
    const pushed = await request(app.getHttpServer())
      .post(`/api/couriers/${a.body.courierCode}/webhook`)
      .set('x-courier-token', 'courier-token-test-1234')
      .send({ scans: [{ awb: a.body.reverseAwb, status: 'Picked Up', at: new Date().toISOString() }] })
      .expect(200);
    expect(pushed.body.returnPickups).toBe(1);
    expect((await c.view()).return).toMatchObject({ status: 'PICKED_UP' });
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: fwd.id } })).status).toBe(fwd.status);

    await founder.post(`/api/returns/${row.id}/received`).send({ condition: 'OK' }).expect(200);
    const due = await prisma.redFlag.findFirstOrThrow({ where: { type: 'REFUND_DUE', orderId: r.body.orderId } });
    expect(due.title).toBe(`Refund ₹999 for the return of #${run}-R`);
    expect(due.resolvedAt).toBeNull();

    // Paid only from money we hold: for COD, the cash the courier has paid us for this parcel.
    // Before the courier pays, the refund is refused.
    await founder.post(`/api/returns/${row.id}/refunded`).send({ reference: 'UPI123456' }).expect(400);
    await prisma.codRemittance.create({ data: { brandId: fwd.brandId, courierCode: fwd.courierCode, awb: fwd.awb, shipmentId: fwd.id, amount: 999, reference: `UTR${run}`, remittedAt: new Date() } });
    const done = await founder.post(`/api/returns/${row.id}/refunded`).send({ reference: 'UPI123456' }).expect(200);
    expect(done.body.status).toBe('REFUNDED');
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: due.id } })).outcome).toBe('Refunded (UPI123456)');
    expect((await c.view()).return).toMatchObject({ status: 'REFUNDED', refundAmount: 999 });
  });

  it('a return can be rejected with a reason the customer sees', async () => {
    const r = await request(app.getHttpServer()).post('/api/orders/inbound').set(tok).send(order('X', '9812300005')).expect(200);
    await founder.post(`/api/orders/${r.body.orderId}/book`).expect(201);
    await deliver(r.body.orderId);
    const c = await customer(`${run}-X`, '9812300005');
    await c.ask({ kind: 'RETURN', reason: 'CHANGED_MIND' }).expect(200);
    const row = (await founder.get('/api/returns?status=ALL').expect(200)).body.rows.find((x: { orderNumber: string }) => x.orderNumber === `${run}-X`);
    await founder.post(`/api/returns/${row.id}/reject`).send({ reason: 'Earrings cannot be returned once worn' }).expect(200);
    expect((await c.view()).return).toMatchObject({ status: 'REJECTED', rejectReason: 'Earrings cannot be returned once worn' });
  });
});
