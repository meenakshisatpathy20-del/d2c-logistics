import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';
import { ProofService } from './../src/control/proof.service.js';
import { securityHeaders } from './../src/common/security-headers.js';
import { readIntent } from './../src/agent/agent.service.js';

process.env.JOBS_ENABLED = 'false';
process.env.COURIER_WEBHOOK_TOKEN_BLITZ = 'blitz-token-dec28p-1234';
const run = `P${Date.now().toString(36).toUpperCase()}`;
const DAY = 86_400_000;

describe('28 Dec: tamper-proof history, data quality, KPIs and the audit fixes (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let brandId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.use(securityHeaders);
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
    brandId = (await prisma.brand.findUniqueOrThrow({ where: { slug: 'd2c' } })).id;
  });
  afterAll(async () => {
    await app.close();
  });

  const book = async (n: string, extra: Record<string, unknown> = {}) => {
    const b = await founder.post('/api/shipments').send({
      orderNumber: `E2E-${run}-${n}`, customerName: 'Ritu Das', customerPhone: '9812345633', addressLine: 'House 4, Lachit Nagar, near the temple', city: 'Vasai', pincode: '401203',
      warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1299, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e2e-${run}-${n}`, ...extra,
    });
    if (b.status !== 201) throw new Error(JSON.stringify(b.body));
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  };
  const scan = (awb: string, list: Array<[string, number]>) =>
    request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec28p-1234')
      .send({ scans: list.map(([status, h]) => ({ awb, status, location: 'Vasai hub', at: new Date(Date.now() - h * 3_600_000).toISOString() })) }).expect(200);

  it('each scan is chained to the one before; an edit is refused and a deleted scan is caught', async () => {
    const s = await book('CHAIN');
    await scan(s.awb, [['PICKED_UP', 5], ['IN_TRANSIT', 3], ['OUT_FOR_DELIVERY', 1]]);
    const ok = (await founder.get(`/api/control/proof/${s.id}/check`).expect(200)).body;
    expect(ok).toMatchObject({ ok: true, brokenAt: null });
    expect(ok.scans).toBeGreaterThanOrEqual(3);

    const events = await prisma.trackingEvent.findMany({ where: { shipmentId: s.id }, orderBy: { chainSeq: 'asc' } });
    expect(events.every((e) => e.hash && e.chainSeq !== null)).toBe(true);
    expect(events[1].prevHash).toBe(events[0].hash);
    // Nobody can quietly change what the courier said, not even straight in the database.
    await expect(prisma.$executeRaw`UPDATE "TrackingEvent" SET "remark" = 'edited' WHERE "id" = ${events[1].id}`).rejects.toThrow(/tamper-proof/);

    // The dispute pack carries every scan with its hash and the check.
    const pack = (await founder.get(`/api/control/proof/${s.id}`).expect(200)).body;
    expect(pack.check.ok).toBe(true);
    expect(pack.scans.length).toBe(events.length);
    expect(pack.scans[0].hash).toBe(events[0].hash);
    expect(pack.howToCheck).toBeTruthy();

    // Deleting a scan in the middle breaks the chain at the next one.
    await prisma.$executeRaw`DELETE FROM "TrackingEvent" WHERE "id" = ${events[1].id}`;
    const bad = (await founder.get(`/api/control/proof/${s.id}/check`).expect(200)).body;
    expect(bad.ok).toBe(false);
    expect(bad.reason).toMatch(/removed or replaced/);
  });

  it('a day is sealed with one hash, once; old courier messages are cleared but kept as a hash', async () => {
    const proof = app.get(ProofService);
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const a = await proof.sealDay(brandId, day);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    const again = await proof.sealDay(brandId, day);
    expect(again.hash).toBe(a.hash); // a seal is never rewritten
    expect((await founder.get('/api/control/day-seals').expect(200)).body.some((x: { day: string }) => x.day === day)).toBe(true);

    const old = await prisma.carrierEventRaw.create({ data: { brandId, courierCode: 'BLITZ', source: 'WEBHOOK', payload: { awb: 'OLD1', note: 'old' }, payloadHash: `old-${run}`, receivedAt: new Date(Date.now() - 200 * DAY) } });
    const fresh = await prisma.carrierEventRaw.create({ data: { brandId, courierCode: 'BLITZ', source: 'WEBHOOK', payload: { awb: 'NEW1' }, payloadHash: `new-${run}`, receivedAt: new Date(Date.now() - 10 * DAY) } });
    await prisma.authAttempt.create({ data: { kind: 'LOGIN_FAIL', key: `old-${run}`, at: new Date(Date.now() - 3 * DAY) } });
    const r = await proof.retention(brandId);
    expect(r.rawCleared).toBeGreaterThanOrEqual(1);
    const o = await prisma.carrierEventRaw.findUniqueOrThrow({ where: { id: old.id } });
    expect(o.payload).toMatchObject({ purged: true });
    expect(o.purgedAt).not.toBeNull();
    expect(o.payloadHash).toBe(`old-${run}`);
    expect((await prisma.carrierEventRaw.findUniqueOrThrow({ where: { id: fresh.id } })).payload).toEqual({ awb: 'NEW1' });
    expect(await prisma.authAttempt.count({ where: { key: `old-${run}` } })).toBe(0);
  });

  it('data quality per courier and the KPI page, each with a plain definition', async () => {
    const q = (await founder.get('/api/control/data-quality').expect(200)).body;
    const blitz = q.find((r: { courierCode: string }) => r.courierCode === 'BLITZ');
    expect(blitz).toBeTruthy();
    expect(blitz.score).toBeGreaterThanOrEqual(0);
    expect(blitz.score).toBeLessThanOrEqual(100);
    const k = (await founder.get('/api/control/kpis').expect(200)).body;
    expect(k).toMatchObject({ days: 30, backlog: expect.objectContaining({ total: expect.any(Number) }) });
    expect(k.backlog.under1d + k.backlog.d1to3 + k.backlog.d3to7 + k.backlog.over7d).toBe(k.backlog.total);
    expect(Object.keys(k.definitions)).toEqual(expect.arrayContaining(['dataQuality', 'casePrecision']));
    // The KPI page is for the team only, never the customer portal.
    await request(app.getHttpServer()).get('/api/control/kpis').expect(401);
  });

  it('audit #13: a brand portal shows only that brand’s orders for the number', async () => {
    const phone = `98${String(Date.now()).slice(-8)}`;
    const other = await prisma.brand.upsert({ where: { slug: 'other-e2e' }, update: {}, create: { name: 'Other Shop', slug: 'other-e2e' } });
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { code: 'WHFQFV' } });
    const base = { customerName: 'Asha', customerPhone: phone, addressLine: 'Flat 2, Lake Road', city: 'Vasai', state: 'Maharashtra', pincode: '401203', paymentMode: 'PREPAID' as const, orderValue: 500, weightGrams: 300, lengthCm: 10, breadthCm: 10, heightCm: 5, items: [{ name: 'Mug', qty: 1 }], pickupWarehouseId: wh.id };
    const mine = await prisma.order.create({ data: { ...base, brandId, orderNumber: `E2E-${run}-MINE` } });
    const theirs = await prisma.order.create({ data: { ...base, brandId: other.id, orderNumber: `E2E-${run}-THEIRS` } });
    const signIn = async (brand?: string) => {
      const s = await request(app.getHttpServer()).post('/api/track/phone/start').send({ phone, ...(brand ? { brand } : {}) }).expect(200);
      const v = await request(app.getHttpServer()).post('/api/track/phone/verify').send({ challenge: s.body.challenge, code: s.body.demoCode }).expect(200);
      return v.body.token as string;
    };
    const list = async (t: string) => (await request(app.getHttpServer()).get('/api/track/orders').set('x-track-token', t).expect(200)).body.map((o: { orderNumber: string }) => o.orderNumber);
    expect(await list(await signIn())).toEqual(expect.arrayContaining([mine.orderNumber, theirs.orderNumber]));
    const scoped = await signIn('d2c');
    expect(await list(scoped)).toEqual([mine.orderNumber]);
    await request(app.getHttpServer()).post(`/api/track/orders/${theirs.id}/open`).set('x-track-token', scoped).expect(404);
    await request(app.getHttpServer()).post('/api/track/phone/start').send({ phone, brand: 'no-such-shop' }).expect(404);
  });

  it('audit #14: wrong tries are counted in the database per account, whatever the IP', async () => {
    const email = `nobody-${run.toLowerCase()}@d2c.demo`;
    await prisma.authAttempt.createMany({ data: Array.from({ length: 10 }, () => ({ kind: 'LOGIN_FAIL', key: `email:${email}`, at: new Date() })) });
    const r = await request(app.getHttpServer()).post('/api/auth/login').set('X-Forwarded-For', '10.9.8.7').send({ email, password: 'whatever-123' }).expect(429);
    expect(r.body.message).toMatch(/Too many tries/);
    // A real wrong password adds a row.
    const email2 = `nobody2-${run.toLowerCase()}@d2c.demo`;
    await request(app.getHttpServer()).post('/api/auth/login').send({ email: email2, password: 'whatever-123' }).expect(401);
    expect(await prisma.authAttempt.count({ where: { key: `email:${email2}` } })).toBe(1);
  });

  it('audit #15: browser protections on every answer', async () => {
    const r = await request(app.getHttpServer()).get('/api/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['content-security-policy']).toMatch(/default-src 'none'/);
  });

  it('audit #16: the COD due is saved at booking, and payouts match on courier and AWB', async () => {
    const s = await book('COD');
    expect(Number(s.codDue)).toBe(1299);
    await scan(s.awb, [['PICKED_UP', 30], ['DELIVERED', 20]]);
    const wrong = (await founder.post('/api/cod/import').send({ csv: `AWB,Amount,UTR\n${s.awb},1299,UTR-${run}-W`, courierCode: 'DELHIVERY' }).expect(200)).body;
    expect(wrong.outcomes[0].result).toMatch(/with this courier/);
    const right = (await founder.post('/api/cod/import').send({ csv: `AWB,Amount,UTR\n${s.awb},1299,UTR-${run}-R`, courierCode: 'BLITZ' }).expect(200)).body;
    expect(right.outcomes[0].result).toBe('Paid in full');
  });

  it('audit #17: the parcel and the order move together', async () => {
    const s = await book('TX');
    await scan(s.awb, [['PICKED_UP', 2], ['OUT_FOR_DELIVERY', 1]]);
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { order: true } });
    expect(after.status).toBe('OUT_FOR_DELIVERY');
    expect(after.order.status).toBe('IN_TRANSIT');
    expect(await prisma.shipmentTransition.count({ where: { shipmentId: s.id, to: 'OUT_FOR_DELIVERY' } })).toBe(1);
  });

  it('audit: the agent ranks couriers, answers COD and deliveries (also in Hinglish), and refuses refunds', async () => {
    const now = new Date();
    expect(readIntent('which courier is worst this week', now).kind).toBe('couriers');
    expect(readIntent('how much COD is stuck', now).kind).toBe('cod');
    expect(readIntent('kitne parcel aaj deliver hue', now).kind).toBe('delivered');
    expect(readIntent('refund order 18911', now)).toMatchObject({ kind: 'refuse', tool: 'refund_customer', refs: ['18911'] });
    expect(readIntent('cancel 18911', now)).toMatchObject({ kind: 'refuse', tool: 'cancel_order' });
    expect(readIntent('chase Delhivery', now).kind).toBe('chase');

    const ask = async (text: string) => (await founder.post('/api/agent/ask').send({ text }).expect(200)).body;
    const s = await book('AGENT');
    await scan(s.awb, [['PICKED_UP', 3], ['DELIVERED', 0.1]]);
    expect((await ask('which courier is worst this week')).body).toMatch(/Worst this week|Only .* carried/);
    expect((await ask('how much COD is stuck')).body).toMatch(/COD/);
    expect((await ask('kitne parcel aaj deliver hue')).body).toMatch(/\d+ parcels? delivered today/);
    const r = await ask(`refund order ${s.order.orderNumber}`);
    expect(r.body).toMatch(/always a person's decision/);
    const logged = await prisma.agentDecision.findFirstOrThrow({ where: { tool: 'refund_customer', outcome: 'REFUSED', subjectId: s.orderId } });
    expect(logged.mode).toBe('PERSON');
    // Nothing about the order changed.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } })).status).not.toBe('CANCELLED');
  });
});
