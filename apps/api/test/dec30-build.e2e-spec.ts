import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { DeliveryDayService, cappedDiscount } from './../src/jobs/delivery-day.service.js';
import { callBackBy } from './../src/track/track.service.js';
import { insuranceFee } from './../src/shipments/shipments.service.js';
import { BrandService } from './../src/common/brand.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `R${Date.now().toString(36).toUpperCase()}`;
const phone = (n: number) => `96${String(Date.now()).slice(-6)}${String(n).padStart(2, '0')}`;
const DAY = 86_400_000;

describe('30 Dec: customer self-service, brand look, API keys, insurance, search, approvals and join (e2e)', () => {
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
    // Leave the demo brand as it was: no look, no key.
    const brandId = await app.get(BrandService).homeBrandId();
    await prisma.brand.update({ where: { id: brandId }, data: { logoUrl: null, brandColor: null, apiKeyHash: null, apiKeyPrefix: null, apiKeyCreatedAt: null } });
    await app.close();
  });

  const book = async (n: number, extra: Record<string, unknown> = {}) => {
    const b = await founder.post('/api/shipments').send({
      orderNumber: `E30-${run}-${n}`, customerName: 'Kavya Nair', customerPhone: phone(n), addressLine: 'Flat 12, Shanti Tower, Station Road, near HDFC Bank', city: 'Vasai', pincode: '401203',
      warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1299, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e30-${run}-${n}`, ...extra,
    });
    if (b.status !== 201) throw new Error(JSON.stringify(b.body));
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  };
  async function customer(orderNumber: string, mobile: string) {
    const start = await request(server()).post('/api/track/start').send({ ref: orderNumber, phone: mobile }).expect(200);
    return (await request(server()).post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode }).expect(200)).body.token as string;
  }

  it('I3: call-back times: within 2 hours in the day, 11 am next morning after 5 pm, 11 am the same day before 9 am', () => {
    const ist = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 4, h, m) - 5.5 * 3_600_000);
    expect(callBackBy(ist(11)).getTime()).toBe(ist(13).getTime());
    expect(callBackBy(ist(18)).getTime()).toBe(ist(11).getTime() + DAY);
    expect(callBackBy(ist(7)).getTime()).toBe(ist(11).getTime());
  });

  it('I3/I7: "Call me" opens a case for a person with a promised time; the customer sees the reference and the time', async () => {
    const s = await book(1);
    const t = await customer(s.order.orderNumber, s.order.customerPhone);
    const r = await request(server()).post('/api/track/request').set('x-track-token', t).send({ kind: 'CALL_ME' }).expect(200);
    expect(r.body.message).toMatch(/call you on ••••••\d{4} by .* reference is/);
    const flag = await prisma.redFlag.findFirstOrThrow({ where: { orderId: s.orderId, type: 'CALL_BACK' } });
    expect(flag.waitingOn).toBe('OURS');
    expect(flag.action).toMatch(/^Call the customer by/);
    expect(flag.dueAt!.getTime()).toBe(new Date(r.body.callBy).getTime());
    const v = (await request(server()).get('/api/track/order').set('x-track-token', t).expect(200)).body;
    const mine = v.requests.find((x: { call: boolean }) => x.call);
    expect(mine).toMatchObject({ ref: r.body.reference, open: true, title: 'You asked us to call you' });
    expect(new Date(mine.replyBy).getTime()).toBe(flag.dueAt!.getTime());
    // Every request shows a reference and a reply-by time.
    for (const q of v.requests) expect(q.ref).toMatch(/\w/);
  });

  it('I5/I6/M15/I4: 6 pm the day before, a risky COD parcel gets the time picker, the cash and a capped discount, by SMS and email, opening the time screen', async () => {
    expect(cappedDiscount(80, 70)).toBe(30);
    expect(cappedDiscount(65, 10)).toBe(19);
    expect(cappedDiscount(10, 40)).toBeNull();
    const s = await book(2, { orderValue: 1899 });
    const now = new Date();
    const tomorrow = new Date(new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) + 'T12:00:00+05:30');
    tomorrow.setTime(tomorrow.getTime() + DAY);
    await prisma.shipment.update({ where: { id: s.id }, data: { status: 'IN_TRANSIT', expectedDelivery: tomorrow } });
    await prisma.order.update({ where: { id: s.orderId }, data: { rtoRisk: 75, customerEmail: 'kavya@example.com' } });
    const quiet = await book(3, { orderValue: 499 });
    await prisma.shipment.update({ where: { id: quiet.id }, data: { status: 'IN_TRANSIT', expectedDelivery: tomorrow } });
    await prisma.order.update({ where: { id: quiet.orderId }, data: { rtoRisk: 10 } });
    await app.get(DeliveryDayService).evening(now, true);
    const sms = await prisma.notification.findFirstOrThrow({ where: { channel: 'SMS', kind: 'CUSTOMER_EVENING_BEFORE', dedupeKey: { contains: s.id } } });
    expect(sms.body).toMatch(/arrives tomorrow/);
    expect(sms.body).toMatch(/₹1,899/);
    expect(sms.body).toMatch(/get ₹\d+ off/);
    expect(sms.body).toMatch(/do=time/);
    const email = await prisma.notification.findFirstOrThrow({ where: { channel: 'EMAIL', to: 'kavya@example.com', kind: 'CUSTOMER_EVENING_BEFORE' } });
    expect(email.title).toBe(`Order ${s.order.orderNumber}: arrives tomorrow`);
    expect(await prisma.notification.count({ where: { kind: 'CUSTOMER_EVENING_BEFORE', dedupeKey: { contains: quiet.id } } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'PREPAID_OFFER', entityId: s.orderId } })).toBe(1);
    // Once a day only.
    await app.get(DeliveryDayService).evening(now, true);
    expect(await prisma.notification.count({ where: { channel: 'SMS', kind: 'CUSTOMER_EVENING_BEFORE', dedupeKey: { contains: s.id } } })).toBe(1);
  });

  it('M14/L15: the brand sets its logo and colour, and its customers see them; bad values are refused', async () => {
    await founder.patch('/api/settings/brand/look').send({ brandColor: 'red' }).expect(400);
    await founder.patch('/api/settings/brand/look').send({ logoUrl: 'http://shop.example/logo.png' }).expect(400);
    const saved = await founder.patch('/api/settings/brand/look').send({ logoUrl: 'https://shop.example/logo.png', brandColor: '#0a7d5a' }).expect(200);
    expect(saved.body).toMatchObject({ logoUrl: 'https://shop.example/logo.png', brandColor: '#0a7d5a' });
    const s = await book(4);
    const t = await customer(s.order.orderNumber, s.order.customerPhone);
    const v = (await request(server()).get('/api/track/order').set('x-track-token', t).expect(200)).body;
    expect(v.brand).toMatchObject({ logoUrl: 'https://shop.example/logo.png', color: '#0a7d5a' });
  });

  it('M29: an API key sends an order and reads its status; a replaced key stops working', async () => {
    expect((await founder.get('/api/settings/api-key').expect(200)).body.hasKey).toBe(false);
    const k1 = (await founder.post('/api/settings/api-key').expect(200)).body.key as string;
    expect(k1).toMatch(/^d2c_live_/);
    const info = (await founder.get('/api/settings/api-key').expect(200)).body;
    expect(info).toMatchObject({ hasKey: true, prefix: k1.slice(0, 13) });
    expect(JSON.stringify(info)).not.toContain(k1);
    const orderNumber = `API-${run}`;
    const sent = await request(server()).post('/api/orders/inbound').set('x-api-key', k1).send({
      orderNumber, customerName: 'Arjun Rao', customerPhone: phone(5), addressLine: 'Flat 3, Lake View, MG Road, near City Mall', city: 'Pune', state: 'Maharashtra', pincode: '411001',
      paymentMode: 'PREPAID', orderValue: 899, items: [{ name: 'Linen shirt', qty: 1, price: 899 }], warehouseCode: 'WHFQFV',
    }).expect(200);
    expect(sent.body.orderId).toBeTruthy();
    const st = await request(server()).get(`/api/v1/orders/${orderNumber}`).set('x-api-key', k1).expect(200);
    expect(st.body).toMatchObject({ orderNumber, paymentMode: 'PREPAID' });
    expect(JSON.stringify(st.body)).not.toMatch(/redFlags|chargedAmount|customerPhone/);
    await request(server()).get(`/api/v1/orders/NOPE-${run}`).set('x-api-key', k1).expect(404);
    await request(server()).get(`/api/v1/orders/${orderNumber}`).expect(401);
    await request(server()).get(`/api/v1/orders/${orderNumber}`).set('x-api-key', 'd2c_live_wrongwrongwrongwrong').expect(401);
    await founder.post('/api/settings/api-key').expect(200);
    await request(server()).get(`/api/v1/orders/${orderNumber}`).set('x-api-key', k1).expect(401);
  });

  it('M28: a parcel above the claim limit can be insured for the full value; the fee and value are kept for a claim', async () => {
    expect(insuranceFee(1000)).toBe(20);
    expect(insuranceFee(4500)).toBe(45);
    const s = await book(6, { paymentMode: 'PREPAID', orderValue: 4500, insure: true });
    expect(s).toMatchObject({ insured: true });
    expect(Number(s.insuranceFee)).toBe(45);
    expect(Number(s.insuredValue)).toBe(4500);
    const o = (await founder.get(`/api/orders/${s.orderId}`).expect(200)).body;
    expect(o.shipments[0].insurance).toEqual({ value: 4500, fee: 45 });
    // Below the limit the tick does nothing: there is nothing to insure.
    const small = await book(7, { orderValue: 900, insure: true });
    expect(small.insured).toBe(false);
  });

  it('L8: one box finds an order by AWB, phone or name, with its parcel, cases and money', async () => {
    const s = await book(8, { customerName: `Zoya ${run}` });
    const byAwb = (await founder.get(`/api/search?q=${s.awb}`).expect(200)).body;
    expect(byAwb[0]).toMatchObject({ id: s.orderId, parcel: { awb: s.awb }, money: { mode: 'COD', cod: 1299 } });
    expect(byAwb[0].phone).toMatch(/^••••••\d{4}$/);
    expect((await founder.get(`/api/search?q=${s.order.customerPhone}`).expect(200)).body.map((h: { id: string }) => h.id)).toContain(s.orderId);
    expect((await founder.get(`/api/search?q=${encodeURIComponent(`zoya ${run}`)}`).expect(200)).body[0].id).toBe(s.orderId);
    expect((await founder.get('/api/search?q=ab').expect(200)).body).toEqual([]);
  });

  it('L5/L9: a refusal keeps its reason; an approval can be taken back for 10 minutes', async () => {
    const brandId = await app.get(BrandService).homeBrandId();
    const pending = await prisma.agentApproval.create({ data: { brandId, kind: 'SWITCH_COURIER', params: {}, summary: `Switch test ${run}`, evidence: ['3 parcels stuck at the hub'] } });
    await founder.post(`/api/agent/approvals/${pending.id}/cancel`).send({ reason: 'Hub cleared this morning' }).expect(200);
    expect((await prisma.agentApproval.findUniqueOrThrow({ where: { id: pending.id } })).result).toBe('Refused: Hub cleared this morning');
    const d = await prisma.agentDecision.create({ data: { brandId, agent: 'CHASER', tool: 'switch_courier', mode: 'PERSON', outcome: 'DONE' } });
    const done = await prisma.agentApproval.create({ data: { brandId, kind: 'SWITCH_COURIER', params: {}, summary: `Done test ${run}`, status: 'DONE', decidedAt: new Date(), decisionId: d.id, result: 'Switched' } });
    const old = await prisma.agentApproval.create({ data: { brandId, kind: 'SWITCH_COURIER', params: {}, summary: `Old test ${run}`, status: 'DONE', decidedAt: new Date(Date.now() - 11 * 60_000), decisionId: d.id } });
    const cards = (await founder.get('/api/agent/approvals').expect(200)).body;
    expect(cards.recent.map((a: { id: string }) => a.id)).toContain(done.id);
    expect(cards.recent.map((a: { id: string }) => a.id)).not.toContain(old.id);
    await founder.post(`/api/agent/decisions/${d.id}/reverse`).expect(200);
    expect((await founder.get('/api/agent/approvals').expect(200)).body.recent.map((a: { id: string }) => a.id)).not.toContain(done.id);
  });

  it('N4: a new brand asks to join; bots and repeats are stopped; the platform team sees and marks the call', async () => {
    const mobile = `98${String(Date.now()).slice(-8)}`;
    const ask = { name: 'Meera', company: `Soft Cotton ${run}`, phone: mobile, ordersMonth: 1800, codShare: 60, note: 'Returns are 30% in UP' };
    expect((await request(server()).post('/api/join').send(ask).expect(200)).body.message).toMatch(/call you within one working day/);
    await request(server()).post('/api/join').send({ ...ask, website: 'http://spam' }).expect(200);
    await request(server()).post('/api/join').send({ ...ask, phone: '12345' }).expect(400);
    await request(server()).post('/api/join').send(ask).expect(200);
    await request(server()).post('/api/join').send(ask).expect(429);
    expect(await prisma.brandLead.count({ where: { phone: mobile } })).toBe(2);
    await request(server()).get('/api/join/requests').expect(401);
    const list = (await founder.get('/api/join/requests').expect(200)).body;
    const lead = list.find((l: { company: string }) => l.company === ask.company);
    expect(lead).toMatchObject({ ordersMonth: 1800, codShare: 60, contactedAt: null });
    expect((await founder.post(`/api/join/requests/${lead.id}/called`).expect(200)).body.contactedAt).toBeTruthy();
  });
});
