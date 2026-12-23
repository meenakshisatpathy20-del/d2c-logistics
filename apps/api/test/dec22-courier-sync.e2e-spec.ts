import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { RoomService } from './../src/agent/room.service.js';
import { WatchdogService } from './../src/jobs/watchdog.service.js';
import { createToken } from './../src/auth/session.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-dec22-1234';
process.env.COURIER_WEBHOOK_TOKEN_XPRESSBEES = 'xb-token-dec22-1234';
const run = `S${Date.now().toString(36).toUpperCase()}`;
const phone = (n: number) => `98${String(Date.now()).slice(-6)}${String(n).padStart(2, '0')}`;

describe('22 Dec: what changes after booking reaches the courier; failed deliveries checked with the customer (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(server());
  });
  afterAll(async () => {
    await app.close();
  });

  async function booked(n: string, courierCode = 'XPRESSBEES', mode: 'COD' | 'PREPAID' = 'COD', mobile = phone(1)) {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Pooja Verma', customerPhone: mobile, addressLine: 'House 12, Gali 4, Rajendra Nagar', city: 'Lucknow', pincode: '226004', warehouseCode: 'WHFQFV', paymentMode: mode, orderValue: 1299, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode, idempotencyKey: `e2e-${run}-${n}` })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  }
  const scans = (awb: string, list: Array<[string, number, string?]>) =>
    request(server())
      .post('/api/couriers/XPRESSBEES/webhook')
      .set('x-courier-token', 'xb-token-dec22-1234')
      .send({ scans: list.map(([status, hoursAgo, remark]) => ({ awb, status, remark: remark ?? '', at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString() })) })
      .expect(200);
  async function customer(orderNumber: string, mobile: string) {
    const start = await request(server()).post('/api/track/start').send({ ref: orderNumber, phone: mobile }).expect(200);
    return (await request(server()).post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode }).expect(200)).body.token as string;
  }
  const ask = (tok: string, body: object) => request(server()).post('/api/track/request').set('x-track-token', tok).send(body);

  it('a new address after pickup goes to the courier: by API for Delhivery, otherwise its group is asked to confirm', async () => {
    const s = await booked('A', 'XPRESSBEES', 'COD', phone(2));
    await scans(s.awb, [['Picked Up', 5]]);
    const tok = await customer(s.order.orderNumber, s.order.customerPhone);
    // A new pin code cannot be changed on a live booking.
    expect((await ask(tok, { kind: 'ADDRESS', address: 'Flat 3B, Shanti Apartments, Aliganj', pincode: '226024' }).expect(400)).body.message).toMatch(/new booking/);
    const r = await ask(tok, { kind: 'ADDRESS', address: 'Flat 3B, Shanti Apartments, Aliganj', text: 'Hanuman mandir', lat: 26.8467, lng: 80.9462 }).expect(200);
    expect(r.body.message).toMatch(/sent your new address to the courier/);
    const o = await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } });
    expect(o.addressLine).toBe('Flat 3B, Shanti Apartments, Aliganj, near Hanuman mandir');
    expect(o.digipin).toMatch(/^[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{4}$/);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'DETAILS_CHANGED', resolvedAt: null } });
    expect(f.waitingOn).toBe('COURIER');
    expect(f.message).toContain(`DIGIPIN ${o.digipin}`);
    await app.get(RoomService).clockTick(new Date());
    // Asked in the courier's group (alone, or as one item of a numbered list for that courier).
    const said = await prisma.chatMessage.findFirst({ where: { flagIds: { has: f.id }, toGroup: true } });
    expect(said?.body).toContain(s.awb);

    // Another number for the delivery person.
    expect((await ask(tok, { kind: 'PHONE', phone: '12345' }).expect(400)).body.message).toMatch(/10-digit/);
    await ask(tok, { kind: 'PHONE', phone: '9123456780' }).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).altPhone).toBe('9123456780');
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: 'DETAILS_CHANGED', resolvedAt: null } })).toBe(1); // the newer change replaces the older one
    // The customer sees only the last 4 digits back.
    expect((await request(server()).get('/api/track/order').set('x-track-token', tok).expect(200)).body.altPhone).toBe('••••••6780');

    const d = await booked('B', 'DELHIVERY', 'COD', phone(3));
    await scans(d.awb, [['Picked Up', 5]]).catch(() => null);
    const tok2 = await customer(d.order.orderNumber, d.order.customerPhone);
    expect((await ask(tok2, { kind: 'ADDRESS', address: 'Flat 9, Lotus Residency, Gomti Nagar' }).expect(200)).body.message).toMatch(/courier has your new address/);
    expect(await prisma.redFlag.count({ where: { shipmentId: d.id, type: 'DETAILS_CHANGED', resolvedAt: null } })).toBe(0);
  });

  it('our team can change the phone after pickup too (it used to be refused), and it reaches the courier', async () => {
    const s = await booked('C', 'XPRESSBEES', 'COD', phone(4));
    await scans(s.awb, [['Picked Up', 5]]);
    await founder.patch(`/api/orders/${s.orderId}`).send({ customerName: 'P Verma' }).expect(400);
    await founder.patch(`/api/orders/${s.orderId}`).send({ customerPhone: '9988776655' }).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).customerPhone).toBe('9988776655');
    const f = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'DETAILS_CHANGED' } });
    expect(f.message).toMatch(/Our team changed the phone to 9988776655/);
  });

  it('a return we asked for: a return scan closes it; a delivery instead becomes a claim on the courier', async () => {
    const s = await booked('D', 'XPRESSBEES', 'COD', phone(5));
    await founder.post(`/api/shipments/${s.id}/rto-request`).send({ reason: 'Customer refunded' }).expect(400); // not picked up yet: cancel instead
    await scans(s.awb, [['Picked Up', 30], ['In Transit', 20]]);
    await founder.post(`/api/shipments/${s.id}/rto-request`).send({ reason: 'x' }).expect(400);
    const r = await founder.post(`/api/shipments/${s.id}/rto-request`).send({ reason: 'Customer was refunded' }).expect(201);
    expect((await founder.post(`/api/shipments/${s.id}/rto-request`).send({ reason: 'Customer was refunded' }).expect(201)).body.already).toBe(true);
    const asked = await prisma.redFlag.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(asked.message).toMatch(/Do not deliver it and do not collect cash/);
    await scans(s.awb, [['Delivered', 1]]);
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: asked.id } })).outcome).toBe('Delivered instead of returned');
    const claim = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'DELIVERED_AFTER_RTO' } });
    expect(claim.waitingOn).toBe('COURIER');
    expect(claim.message).toMatch(/order value ₹1,299/);

    const t = await booked('E', 'XPRESSBEES', 'PREPAID', phone(6));
    await scans(t.awb, [['Picked Up', 30], ['In Transit', 20]]);
    const r2 = await founder.post(`/api/shipments/${t.id}/rto-request`).send({ reason: 'Fraud order' }).expect(201);
    await scans(t.awb, [['RTO Initiated', 1]]);
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: r2.body.id } })).outcome).toBe('Courier started the return');
  });

  it('after a failed delivery the customer is asked in one tap; "nobody came" is a fake-attempt case and counts against the courier', async () => {
    const s = await booked('F', 'XPRESSBEES', 'COD', phone(7));
    await scans(s.awb, [['Picked Up', 40], ['Out for Delivery', 3], ['Undelivered', 2, 'Customer not available']]);
    const sms = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_NDR', link: { contains: '/track/attempt?t=' }, body: { contains: s.order.orderNumber } } });
    expect(sms.body).toMatch(/Did the courier really come\?/);
    const token = decodeURIComponent(sms.link!.split('t=')[1]);
    const info = (await request(server()).post('/api/track/attempt/info').send({ token }).expect(200)).body;
    expect(info).toMatchObject({ orderNumber: s.order.orderNumber, remark: 'Customer not available', answered: null });
    const a = await request(server()).post('/api/track/attempt').send({ token, came: false, note: 'I was home all day, no call' }).expect(200);
    expect(a.body.token).toBeTruthy(); // lands on the order to pick a day
    const fake = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'FAKE_ATTEMPT' } });
    expect(fake.waitingOn).toBe('COURIER');
    expect(fake.message).toMatch(/I was home all day/);
    // Answering twice does not open a second case.
    await request(server()).post('/api/track/attempt').send({ token, came: false }).expect(200);
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: 'FAKE_ATTEMPT' } })).toBe(1);
    await app.get(RoomService).clockTick(new Date());
    expect((await prisma.chatMessage.findFirst({ where: { flagIds: { has: fake.id }, toGroup: true } }))?.body).toMatch(new RegExp(`${s.awb}: customer says nobody came`));
    // A forged or expired link is refused.
    await request(server()).post('/api/track/attempt').send({ token: createToken('attempt-check', { shipmentId: s.id, at: new Date().toISOString() }, -1), came: false }).expect(401);
  });

  it('in the courier group: "customer not available, RTO" is refused with the customer\'s answer; "updated" closes the change; pickup talk with no AWB asks which pickup', async () => {
    process.env.AGENT_INBOUND_TOKEN = 'bridge-dec22-1234';
    const s = await booked('W', 'XPRESSBEES', 'COD', phone(11));
    await scans(s.awb, [['Picked Up', 8]]);
    const tok = await customer(s.order.orderNumber, s.order.customerPhone);
    await ask(tok, { kind: 'ADDRESS', address: 'Flat 3B, Shanti Apartments, Rajendra Nagar' }).expect(200);
    await scans(s.awb, [['Undelivered', 1, 'Customer not available']]);
    const sms = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_NDR', body: { contains: s.order.orderNumber } } });
    await request(server()).post('/api/track/attempt').send({ token: decodeURIComponent(sms.link!.split('t=')[1]), came: false, note: 'I was home, no call' }).expect(200);
    const group = (text: string) => request(server()).post('/api/agent/group-message').set('x-agent-token', 'bridge-dec22-1234').send({ courierCode: 'XPRESSBEES', sender: 'Ravi XB', text }).expect(200);
    const lastSaid = async () => (await prisma.chatMessage.findFirstOrThrow({ where: { courierCode: 'XPRESSBEES', toGroup: true, body: { contains: s.awb } }, orderBy: { createdAt: 'desc' } })).body;

    await group(`${s.awb} customer not available, RTO kar rahe hain`);
    expect(await lastSaid()).toMatch(new RegExp(`not accepted for AWB ${s.awb}.*nobody came or called: "I was home, no call".*do not mark it RTO`));
    const fake = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'FAKE_ATTEMPT', resolvedAt: null } });
    expect(await prisma.issueEvent.count({ where: { flagId: fake.id, body: { startsWith: 'Excuse not accepted' } } })).toBe(1);

    await group(`${s.awb} address updated in system`);
    expect(await lastSaid()).toBe(`Thanks @Ravi, noted: AWB ${s.awb} is updated.`);
    expect((await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'DETAILS_CHANGED' }, orderBy: { createdAt: 'desc' } })).outcome).toBe('Confirmed by Ravi XB in the Xpressbees group');

    await group('pickup kal hoga, warehouse band tha');
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: { startsWith: 'PICKUP' } } })).toBe(0); // never on a parcel already picked up
  });

  it('a failed delivery with no action is raised after 12 hours, and is urgent from 24', async () => {
    const s = await booked('G', 'XPRESSBEES', 'COD', phone(8));
    await scans(s.awb, [['Picked Up', 60], ['Undelivered', 26, 'Address not found']]);
    await app.get(WatchdogService).run(new Date());
    // The parcel's open "delivery failed" case carries the clock.
    const f = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'NDR', resolvedAt: null } });
    expect(f.severity).toBe('CRITICAL');
    expect(f.title).toMatch(/26 hours ago, no action: 10 hours before it usually returns/);
    expect(await prisma.issueEvent.count({ where: { flagId: f.id, body: { startsWith: '24 hours since the failed delivery' } } })).toBe(1);
    // The customer answers: the clock stops.
    const sms = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_NDR', body: { contains: s.order.orderNumber } } });
    await request(server()).post('/api/track/attempt').send({ token: decodeURIComponent(sms.link!.split('t=')[1]), came: true }).expect(200);
    await app.get(WatchdogService).run(new Date());
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: f.id } })).title).toBe(f.title); // no further countdown once the customer answered
    expect(await prisma.issueEvent.count({ where: { flagId: f.id, body: { contains: 'Customer confirms the courier came' } } })).toBe(1);
  });

  it('a risky COD order from the store waits for the customer: confirm, or "not my order" goes to a person', async () => {
    // Refused before on this number + high value + short address: risky.
    const mobile = phone(9);
    const old = await booked('H0', 'XPRESSBEES', 'COD', mobile);
    await scans(old.awb, [['Picked Up', 90], ['RTO Initiated', 80]]);
    const send = (n: string) =>
      request(server()).post('/api/orders/inbound').set('x-order-token', 'order-token-dec22-1234')
        .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Pooja Verma', customerPhone: mobile, addressLine: 'House 12, Gali 4, Rajendra Nagar', city: 'Lucknow', state: 'Uttar Pradesh', pincode: '226004', paymentMode: 'COD', orderValue: 2499, warehouseCode: 'WHFQFV', items: [{ name: 'Kurta set', qty: 1, price: 2499 }] })
        .expect(200);
    const r = await send('H');
    expect(r.body.result).toMatch(/risky COD .*Refused 1 order before.*customer asked to confirm or pay online/);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { orderId: r.body.orderId, type: 'COD_CONFIRM', resolvedAt: null } });
    expect(f.waitingOn).toBe('CUSTOMER');
    expect(await prisma.notification.count({ where: { kind: 'CUSTOMER_COD_CHECK', body: { contains: `E2E-${run}-H` } } })).toBe(1);
    // The customer sees the question on the order page and confirms.
    const tok = await (async () => {
      const start = await request(server()).post('/api/track/start').send({ ref: `E2E-${run}-H`, phone: mobile }).expect(200);
      return (await request(server()).post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode }).expect(200)).body.token as string;
    })().catch(async () => {
      // No shipment yet, so the demo code is shown only if every shipment is demo (none): read it from the message log instead.
      const start = await request(server()).post('/api/track/start').send({ ref: `E2E-${run}-H`, phone: mobile }).expect(200);
      const code = (await prisma.notification.findFirstOrThrow({ where: { kind: 'TRACK_CODE', body: { contains: `E2E-${run}-H` } }, orderBy: { createdAt: 'desc' } })).body.slice(0, 6);
      return (await request(server()).post('/api/track/verify').send({ challenge: start.body.challenge, code }).expect(200)).body.token as string;
    });
    expect((await request(server()).get('/api/track/order').set('x-track-token', tok).expect(200)).body.codCheck).toBe(true);
    await ask(tok, { kind: 'CONFIRM_COD' }).expect(200);
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: f.id } })).outcome).toBe('Customer confirmed cash on delivery');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: r.body.orderId } })).codConfirmed).toBe(true);

    const r2 = await send('I');
    const f2 = await prisma.redFlag.findFirstOrThrow({ where: { orderId: r2.body.orderId, type: 'COD_CONFIRM', resolvedAt: null } });
    // "Ship" while the customer is still being asked: refused, unless someone gives a reason.
    const row = { orderNumber: `E2E-${run}-I`, customerName: 'Pooja Verma', customerPhone: mobile, addressLine: 'House 12, Gali 4, Rajendra Nagar', city: 'Lucknow', pincode: '226004', paymentMode: 'COD', orderValue: 2499, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, warehouseCode: 'WHFQFV', idempotencyKey: `e2e-${run}-I-ship` };
    const held = await founder.post('/api/shipments').send(row).expect(409);
    expect(held.body.message).toMatch(/customer has not confirmed this risky cash-on-delivery order yet .*give a reason to ship anyway/);
    await founder.post('/api/shipments').send({ ...row, shipAnyway: 'ok' }).expect(400);
    await prisma.redFlag.update({ where: { id: f2.id }, data: {} });
    const view = createToken('track-view', { o: r2.body.orderId }, 30);
    expect((await ask(view, { kind: 'NOT_MY_ORDER' }).expect(200)).body.message).toMatch(/will not be shipped/);
    const after = await prisma.redFlag.findUniqueOrThrow({ where: { id: f2.id } });
    expect(after).toMatchObject({ waitingOn: 'OURS', resolvedAt: null, action: 'Cancel the order (do not ship)' });
    // Nothing is cancelled by itself: a person decides.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: r2.body.orderId } })).status).toBe('NEW');
    expect((await founder.post('/api/shipments').send(row).expect(409)).body.message).toMatch(/says they did not place this order/);
    // A person checked on a call and ships it: the reason closes the case.
    await founder.post('/api/shipments').send({ ...row, shipAnyway: 'Customer confirmed on a call: sister placed it' }).expect(201);
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: f2.id } })).outcome).toBe("Shipped without the customer's answer: Customer confirmed on a call: sister placed it");
  });

  it('messages go out in Hindi once the customer picks it', async () => {
    const s = await booked('J', 'XPRESSBEES', 'COD', phone(10));
    const tok = await customer(s.order.orderNumber, s.order.customerPhone);
    await request(server()).post('/api/track/language').set('x-track-token', tok).send({ language: 'xx' }).expect(400);
    await request(server()).post('/api/track/language').set('x-track-token', tok).send({ language: 'hi' }).expect(200);
    await scans(s.awb, [['Picked Up', 10], ['Out for Delivery', 1]]);
    const sms = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_OUT_FOR_DELIVERY', body: { contains: s.order.orderNumber } } });
    expect(sms.body).toMatch(/आज पहुँचेगा/);
    expect(sms.body).toMatch(/₹1,299 तैयार रखें/);
  });
});
