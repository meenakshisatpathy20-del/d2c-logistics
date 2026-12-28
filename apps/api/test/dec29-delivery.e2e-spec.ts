import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { DeliveryDayService } from './../src/jobs/delivery-day.service.js';
import { CouriersService } from './../src/couriers/couriers.service.js';
import { contractChecklist } from './../src/couriers/contract-checklist.js';
import { krScore, nps } from './../src/control/goals.service.js';
import { zoneType } from './../src/common/zone.js';
import { promiseFrom, withZoneDay } from './../src/shipments/shipments.service.js';
import { attemptEvidence } from './../src/tracking/attempt-evidence.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-dec29-1234';
process.env.COURIER_WEBHOOK_TOKEN_BLITZ = 'blitz-token-dec29-1234';
const run = `Q${Date.now().toString(36).toUpperCase()}`;
const phone = (n: number) => `97${String(Date.now()).slice(-6)}${String(n).padStart(2, '0')}`.replace(/^97000/, '97100');

describe('29 Dec: first-attempt delivery, return risk, courier choice and the inbound gaps (e2e)', () => {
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

  const book = async (n: string, extra: Record<string, unknown> = {}) => {
    const b = await founder.post('/api/shipments').send({
      orderNumber: `E2E-${run}-${n}`, customerName: 'Ritu Das', customerPhone: phone(Number(n.replace(/\D/g, '') || 1)), addressLine: 'House 4, Lachit Nagar, near the temple', city: 'Vasai', pincode: '401203',
      warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1299, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e2e-${run}-${n}`, ...extra,
    });
    if (b.status !== 201) throw new Error(JSON.stringify(b.body));
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  };
  const scan = (awb: string, list: Array<[string, number, string?]>) =>
    request(server()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec29-1234')
      .send({ scans: list.map(([status, h, remark]) => ({ awb, status, remark: remark ?? '', location: 'Vasai hub', at: new Date(Date.now() - h * 3_600_000).toISOString() })) }).expect(200);
  async function customer(orderNumber: string, mobile: string) {
    const start = await request(server()).post('/api/track/start').send({ ref: orderNumber, phone: mobile }).expect(200);
    return (await request(server()).post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode }).expect(200)).body.token as string;
  }

  it('D4/D6: booking saves an address score with what is missing, and the order page explains both scores', async () => {
    const s = await book('1', { addressLine: 'Ritu home Vasai' });
    expect(s.order.addressScore).toBeLessThan(60);
    expect(s.order.addressMissing).toEqual(expect.arrayContaining(['house or flat number']));
    const o = (await founder.get(`/api/orders/${s.orderId}`).expect(200)).body;
    expect(o.address).toMatchObject({ band: 'WEAK' });
    expect(o.rtoRisk.reasons.join(' ')).toMatch(/Weak address/);
    expect(o.shipments[0].attempts).toEqual({ scanned: 0, disputed: 0, counted: 0 });
  });

  it('D6/D5: at intake a hard-to-find address is confirmed first; COD above ₹2,000 is confirmed or paid online', async () => {
    const order = (n: string, extra: Record<string, unknown>) => ({
      orderNumber: `IN-${run}-${n}`, customerName: 'Neha', customerPhone: phone(40 + n.length), addressLine: 'Flat 9, Sunrise Towers, Baner Road, near Sai Mandir', city: 'Pune', state: 'Maharashtra', pincode: '411045',
      paymentMode: 'COD', orderValue: 799, items: [{ name: 'Face serum', qty: 1, price: 799 }], warehouseCode: 'WHFQFV', ...extra,
    });
    const weak = await request(server()).post('/api/orders/inbound').set('x-order-token', 'order-token-dec29-1234').send(order('W', { addressLine: 'Neha home Pune' })).expect(200);
    expect(weak.body.result).toMatch(/confirm the address/);
    const big = await request(server()).post('/api/orders/inbound').set('x-order-token', 'order-token-dec29-1234').send(order('BIG', { orderValue: 2499, items: [{ name: 'Face serum set', qty: 1, price: 2499 }] })).expect(200);
    expect(big.body.result).toMatch(/risky COD.*COD above ₹2,000|High-value COD/);
    const ok = await request(server()).post('/api/orders/inbound').set('x-order-token', 'order-token-dec29-1234').send(order('OK', {})).expect(200);
    expect(ok.body.result).not.toMatch(/confirm/);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: ok.body.orderId } })).addressScore).toBeGreaterThanOrEqual(80);
  });

  it('A1/A2/A3: failed attempts are counted; a disputed one is taken off, carries the evidence, and shows on the courier scorecard', async () => {
    const s = await book('2');
    await scan(s.awb, [['PICKED_UP', 20], ['OUT_FOR_DELIVERY', 4], ['NDR', 3, 'Customer not available']]);
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).attemptCount).toBe(1);
    const sms = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_NDR', body: { contains: s.order.orderNumber } } });
    await request(server()).post('/api/track/attempt').send({ token: decodeURIComponent(sms.link!.split('t=')[1]), came: false, note: 'I was home' }).expect(200);
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } });
    expect(after).toMatchObject({ attemptCount: 1, disputedAttempts: 1 });
    const fake = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'FAKE_ATTEMPT' } });
    expect(fake.message).toMatch(/Evidence: ✗ Customer says nobody came/);
    expect(fake.message).toMatch(/does not count toward the three \(counted so far: 0\)/);
    const o = (await founder.get(`/api/orders/${s.orderId}`).expect(200)).body;
    expect(o.shipments[0].attempts).toEqual({ scanned: 1, disputed: 1, counted: 0 });
    const cards = (await founder.get('/api/scorecards?days=30').expect(200)).body as { code: string; disputes: { attempts: number; disputed: number } }[];
    const blitz = cards.find((c) => c.code === 'BLITZ')!;
    expect(blitz.disputes.disputed).toBeGreaterThanOrEqual(1);
    expect(blitz.disputes.attempts).toBeGreaterThanOrEqual(blitz.disputes.disputed);
  });

  it('A1: the three signals read plainly; a scan far from the delivery city is doubtful', () => {
    const e = attemptEvidence({ customerSaid: 'CAME', calls: { calls: 0, answered: 0, text: 'no call to the customer through the delivery number before this attempt' }, scanLocation: 'Bhiwandi hub', deliveryCity: 'Vasai' });
    expect(e.doubtful).toBe(true);
    expect(e.signals.map((x) => x.signal)).toEqual(['CUSTOMER', 'CALL', 'PLACE']);
    expect(e.summary).toMatch(/no call.*not in vasai/i);
    expect(attemptEvidence({ customerSaid: 'CAME', scanLocation: 'Vasai hub', deliveryCity: 'Vasai' }).doubtful).toBe(false);
  });

  it('A4: at 8 am the customer due today is asked "will you be home?" with the COD amount, once a day', async () => {
    const s = await book('3');
    await scan(s.awb, [['PICKED_UP', 10], ['OUT_FOR_DELIVERY', 1]]);
    const svc = app.get(DeliveryDayService);
    const at8 = new Date();
    expect(await svc.morning(at8, true)).toBeGreaterThanOrEqual(1);
    const n = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_MORNING_CHECK', body: { contains: s.order.orderNumber } } });
    expect(n.body).toMatch(/Will you be home\?/);
    expect(n.body).toMatch(/Keep ₹1,299 ready/);
    await svc.morning(at8, true);
    expect(await prisma.notification.count({ where: { kind: 'CUSTOMER_MORNING_CHECK', body: { contains: s.order.orderNumber } } })).toBe(1);
  });

  it('A5: the customer picks a delivery time and a second address; the courier is asked once, the team sees it', async () => {
    const s = await book('4');
    await scan(s.awb, [['PICKED_UP', 5]]);
    const tok = await customer(s.order.orderNumber, s.order.customerPhone);
    const r = await request(server()).post('/api/track/preferences').set('x-track-token', tok).send({ slot: 'EVENING', altAddress: 'Office: 3rd floor, Kalpataru Point, Vasai West' }).expect(200);
    expect(r.body.message).toMatch(/told the courier/);
    await request(server()).post('/api/track/preferences').set('x-track-token', tok).send({ slot: 'MORNING' }).expect(200);
    const flags = await prisma.redFlag.findMany({ where: { shipmentId: s.id, type: 'DELIVERY_PREFERENCE' } });
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ waitingOn: 'COURIER' });
    expect(flags[0].message).toMatch(/morning.*second address: Office/);
    const view = (await request(server()).get('/api/track/order').set('x-track-token', tok).expect(200)).body;
    expect(view).toMatchObject({ deliverySlot: 'MORNING', altAddress: 'Office: 3rd floor, Kalpataru Point, Vasai West' });
    // The customer never sees the internal case.
    expect(view.requests.some((q: { title: string }) => /delivery time/.test(q.title))).toBe(false);
    const o = (await founder.get(`/api/orders/${s.orderId}`).expect(200)).body;
    expect(o.deliverySlot).toBe('MORNING');
    await request(server()).post('/api/track/preferences').set('x-track-token', tok).send({ slot: 'NIGHT' }).expect(400);
  });

  it('N1: "would you recommend?" after delivery; a detractor opens a case, a promoter gets a share link', async () => {
    const a = await book('5');
    await scan(a.awb, [['PICKED_UP', 10], ['DELIVERED', 1]]);
    const ta = await customer(a.order.orderNumber, a.order.customerPhone);
    const happy = await request(server()).post('/api/track/rate').set('x-track-token', ta).send({ stars: 5, recommend: 10 }).expect(200);
    expect(happy.body.share.text).toMatch(/arrived on time/);
    const b = await book('6');
    await scan(b.awb, [['PICKED_UP', 10], ['DELIVERED', 1]]);
    const tb = await customer(b.order.orderNumber, b.order.customerPhone);
    await request(server()).post('/api/track/rate').set('x-track-token', tb).send({ stars: 4, recommend: 3, note: 'Took too long' }).expect(200);
    const d = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: b.id, type: 'DETRACTOR' } });
    expect(d.title).toMatch(/would not recommend the shop \(3\/10\)/);
    const g = (await founder.get('/api/control/goals').expect(200)).body;
    expect(g.nps.customers.promoters).toBeGreaterThanOrEqual(1);
    expect(g.nps.customers.detractors).toBeGreaterThanOrEqual(1);
    expect(g.nps.detractorNotes.some((x: { note: string }) => x.note === 'Took too long')).toBe(true);
  });

  it('N1: brand admins answer once a month; a promoter is asked for a referral', async () => {
    const me = (await founder.get('/api/auth/me').expect(200)).body;
    await prisma.brandSurvey.deleteMany({ where: { userId: me.id } });
    expect((await founder.get('/api/control/survey').expect(200)).body.due).toBe(true);
    const r = (await founder.post('/api/control/survey').send({ score: 9, note: 'Saves us hours' }).expect(200)).body;
    expect(r.referral).toBe(true);
    expect((await founder.get('/api/control/survey').expect(200)).body.due).toBe(false);
    await founder.post('/api/control/survey').send({ score: 11 }).expect(400);
  });

  it('N2: objectives with key results, targets an admin sets, owners and 0-1 scores', async () => {
    await founder.post('/api/control/goals/RTO').send({ target: 8, owner: 'Sakshi' }).expect(200);
    const g = (await founder.get('/api/control/goals').expect(200)).body;
    const rto = g.objectives.flatMap((o: { keyResults: unknown[] }) => o.keyResults).find((k: { key: string }) => k.key === 'RTO');
    expect(rto).toMatchObject({ target: 8, owner: 'Sakshi', targetSet: true, better: 'DOWN' });
    expect(g.objectives.length).toBeGreaterThanOrEqual(3);
    expect(g.zones.map((z: { zone: string }) => z.zone)).toEqual(['PLANNED', 'UNPLANNED']);
    await founder.post('/api/control/goals/NOPE').send({ target: 1 }).expect(400);
    // A 10-point miss on first-attempt delivery is not on track (0.6), and 25% RTO against 10% is far off.
    expect(krScore('FIRST_ATTEMPT', 75, 85)).toBeCloseTo(0.6, 5);
    expect(krScore('RTO', 25, 10)).toBe(0.25);
    expect(krScore('RTO', 6, 8)).toBe(1);
    expect(krScore('NPS', 10, 40)).toBe(0.5);
    expect(nps([10, 9, 8, 7, 3])).toMatchObject({ promoters: 2, passives: 2, detractors: 1, nps: 20 });
  });

  it('D3/D8: rupees lost to returns, cost per delivered order, and parcels the reattempt saved', async () => {
    const r = await book('7');
    await scan(r.awb, [['PICKED_UP', 30], ['NDR', 20, 'Customer refused'], ['RTO_INITIATED', 10]]);
    const ok = await book('8');
    await scan(ok.awb, [['PICKED_UP', 30], ['NDR', 20, 'Customer not available'], ['DELIVERED', 2]]);
    const m = (await founder.get('/api/control/money?days=7').expect(200)).body;
    expect(m.rto.parcels).toBeGreaterThanOrEqual(1);
    expect(m.rto.logisticsLost).toBeGreaterThanOrEqual(2 * Number(r.chargedAmount) + 40);
    expect(m.reattempts.saved).toBeGreaterThanOrEqual(1);
    expect(m.costPerDelivered).toBeGreaterThan(0);
  });

  it('E1/E2/A6: courier choice keeps the promise first; the promise uses the slow-case days; unplanned areas get a day more', () => {
    const c = app.get(CouriersService);
    const quotes = c.compareRates({ originPincode: '401203', destinationPincode: '110001', weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, paymentMode: 'PREPAID', codAmount: 0 });
    const ok = quotes.filter((q) => q.serviceable && q.pickupOnTimePct >= 85);
    const cheap = [...ok].sort((a, b) => (a.effectiveCost ?? a.total) - (b.effectiveCost ?? b.total))[0];
    // Give the cheapest courier a poor on-time record here, and another a good one.
    const other = ok.find((q) => q.courierCode !== cheap.courierCode)!;
    c.setLaneStats({ [`${cheap.courierCode}:110`]: { delivered: 20, rto: 0, tried: 20, onTime: 10, p50: 3, p90: 6 }, [`${other.courierCode}:110`]: { delivered: 20, rto: 0, tried: 20, onTime: 19, p50: 2, p90: 3 } });
    const again = c.compareRates({ originPincode: '401203', destinationPincode: '110001', weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, paymentMode: 'PREPAID', codAmount: 0 });
    const pick = again.find((q) => q.recommended)!;
    expect(pick.courierCode).not.toBe(cheap.courierCode);
    expect(again.find((q) => q.courierCode === other.courierCode)).toMatchObject({ onTimePct: 95, daysTypical: 2, daysSlow: 3 });
    c.setLaneStats({});
    const now = new Date('2026-12-29T06:00:00Z');
    expect(promiseFrom(new Date('2026-12-30T06:00:00Z'), 2.4, now)?.toISOString()).toBe('2027-01-01T06:00:00.000Z');
    expect(promiseFrom(new Date('2027-01-05T06:00:00Z'), 2.4, now)?.toISOString()).toBe('2027-01-05T06:00:00.000Z');
    expect(zoneType('Gali no 4, Chhatarpur village')).toBe('UNPLANNED');
    expect(zoneType('Flat 302, Sai Krupa Apartments, Sector 21')).toBe('PLANNED');
    expect(withZoneDay(new Date('2026-12-30T06:00:00Z'), 'Gali no 4, Chhatarpur village')?.toISOString()).toBe('2026-12-31T06:00:00.000Z');
  });

  it('E3/E4: each courier contract lists what is agreed and what is still to agree; an aggregator is a backup only', async () => {
    const lines = contractChecklist('DELHIVERY');
    expect(lines.find((l) => l.item.startsWith('Lost or damaged'))).toMatchObject({ status: 'IN_CONTRACT', value: '₹2,500 per parcel' });
    expect(lines.find((l) => l.item.startsWith('A disputed attempt'))?.status).toBe('TO_AGREE');
    const rows = (await founder.get('/api/couriers/contracts').expect(200)).body;
    expect(rows.length).toBeGreaterThan(1);
    process.env.AGGREGATOR_CODES = 'BLITZ';
    try {
      const q = app.get(CouriersService).compareRates({ originPincode: '401203', destinationPincode: '401203', weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, paymentMode: 'PREPAID', codAmount: 0 });
      expect(q.find((x) => x.courierCode === 'BLITZ')?.recommended).toBe(false);
      expect((await founder.get('/api/couriers/contracts').expect(200)).body.find((r: { code: string }) => r.code === 'BLITZ').backupOnly).toBe(true);
    } finally {
      delete process.env.AGGREGATOR_CODES;
    }
  });
});
