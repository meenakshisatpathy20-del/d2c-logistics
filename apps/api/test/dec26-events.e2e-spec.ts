import 'dotenv/config';
import { createHmac } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedOk } from './../src/inbound/inbound.controller.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.COURIER_WEBHOOK_TOKEN_XPRESSBEES = 'xb-token-dec26e-1234';
process.env.COURIER_WEBHOOK_SECRET_SHADOWFAX = 'sfx-secret-dec26e-1234';
const run = `V${Date.now().toString(36).toUpperCase()}`;
const phone = (n: number) => `97${String(Date.now()).slice(-6)}${String(n).padStart(2, '0')}`;

describe('26 Dec: courier scans saved once, late scans kept, status forward only, money held on conflict (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(server());
  });
  afterAll(async () => {
    await app.close();
  });

  async function booked(n: string, extra: Record<string, unknown> = {}, courierCode = 'XPRESSBEES') {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Anita Rao', customerPhone: phone(Number(n.replace(/\D/g, '')) || 1), addressLine: 'Flat 4B, Lake View Apartments, MG Road', city: 'Bengaluru', pincode: '560001', warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1299, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode, idempotencyKey: `e2e-${run}-${n}`, ...extra })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  }
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const push = (awb: string, list: Array<[string, number, string?]>) =>
    request(server())
      .post('/api/couriers/XPRESSBEES/webhook')
      .set('x-courier-token', 'xb-token-dec26e-1234')
      .send({ scans: list.map(([status, hoursAgo, location]) => ({ awb, status, location: location ?? 'Bengaluru hub', at: at(hoursAgo) })) })
      .expect(200);

  it('the same scan pushed twice at once, and again later, is saved once', async () => {
    const s = await booked('1');
    await push(s.awb, [['Picked Up', 10]]);
    // The exact same message, sent three times at once and once more later.
    const body = { scans: [{ awb: s.awb, status: 'In Transit', location: 'Bengaluru hub', at: at(5) }] };
    const send = () => request(server()).post('/api/couriers/XPRESSBEES/webhook').set('x-courier-token', 'xb-token-dec26e-1234').send(body).expect(200);
    await Promise.all([send(), send(), send()]);
    await send();
    const rows = await prisma.trackingEvent.findMany({ where: { shipmentId: s.id, status: 'IN_TRANSIT' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe('WEBHOOK');
    expect(rows[0].fingerprint).toMatch(/^[0-9a-f]{64}$/);
    // The courier message is kept as it came, once, with how often it was sent.
    const raw = await prisma.carrierEventRaw.findUniqueOrThrow({ where: { id: rows[0].rawId! } });
    expect(raw.seenCount).toBe(4);
    expect(JSON.stringify(raw.payload)).toContain(s.awb);
  });

  it('a failed attempt uploaded late is saved and counted, without moving the status back', async () => {
    const s = await booked('2');
    await push(s.awb, [['Picked Up', 30], ['In Transit', 20], ['Out for Delivery', 3]]);
    // The rider's attempt from yesterday arrives now, after the newer "out for delivery".
    const r = await push(s.awb, [['Undelivered - Customer not available', 8]]);
    expect(JSON.stringify(r.body)).toMatch(/1 late: kept in the history, status unchanged/);
    const attempt = await prisma.trackingEvent.findFirstOrThrow({ where: { shipmentId: s.id, status: 'NDR' } });
    expect(attempt.late).toBe(true);
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('OUT_FOR_DELIVERY');
  });

  it('a stray "in transit" after delivery does not move the parcel back', async () => {
    const s = await booked('3', { paymentMode: 'PREPAID' });
    await push(s.awb, [['Picked Up', 30], ['In Transit', 20], ['Delivered', 4]]);
    await push(s.awb, [['In Transit', 2, 'Hosur hub']]);
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { order: true } });
    expect(after.status).toBe('DELIVERED');
    // The contradiction is still a case for a person.
    expect(after.order.status).toBe('NEEDS_ATTENTION');
    expect(await prisma.redFlag.count({ where: { shipmentId: s.id, type: 'STATUS_CONFLICT', resolvedAt: null } })).toBe(1);
    const moves = await prisma.shipmentTransition.findMany({ where: { shipmentId: s.id }, orderBy: { at: 'asc' } });
    // Every recorded move goes forward and the last one is to delivered.
    expect(moves.at(-1)?.to).toBe('DELIVERED');
    expect(moves.some((m) => m.from === 'DELIVERED')).toBe(false);
  });

  it('scans that say both delivered and returned hold the order and leave the COD advance alone', async () => {
    const s = await booked('4', { codAdvance: 200 });
    expect(s.order.advanceStatus).toBe('PAID');
    await push(s.awb, [['Picked Up', 40], ['In Transit', 30], ['RTO Delivered', 6]]);
    // The return scan settled the advance as kept by the seller... only if the scans agree.
    // Now the courier also says delivered: a contradiction.
    await push(s.awb, [['Delivered', 5]]);
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { order: true } });
    expect(after.status).toBe('RTO_DELIVERED');
    expect(after.order.status).toBe('NEEDS_ATTENTION');
    expect(after.order.advanceStatus).not.toBe('ADJUSTED');
  });

  it('a delivered-after-return-started contradiction never settles the advance', async () => {
    const s = await booked('5', { codAdvance: 150 });
    await push(s.awb, [['Picked Up', 40], ['RTO Initiated', 20], ['Delivered', 4]]);
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { order: true } });
    expect(after.order.status).toBe('NEEDS_ATTENTION');
    expect(after.order.advanceStatus).toBe('PAID');
  });

  it('a courier time without a zone is read as India time', async () => {
    const s = await booked('6');
    await request(server())
      .post('/api/couriers/XPRESSBEES/webhook')
      .set('x-courier-token', 'xb-token-dec26e-1234')
      .send({ scans: [{ awb: s.awb, status: 'Picked Up', location: 'Bengaluru hub', at: '2026-12-26 10:05:00', code: 'PKD' }] })
      .expect(200);
    const e = await prisma.trackingEvent.findFirstOrThrow({ where: { shipmentId: s.id, status: 'PICKED_UP' } });
    expect(e.occurredAt.toISOString()).toBe('2026-12-26T04:35:00.000Z');
    expect(e.statusCode).toBe('PKD');
  });

  it('a scan for an AWB no brand has is kept as received and never filed under our brand', async () => {
    const awb = `NOPE${run}`;
    const r = await push(awb, [['In Transit', 1]]);
    expect(JSON.stringify(r.body)).toMatch(/Not one of our AWBs/);
    const raw = await prisma.carrierEventRaw.findFirstOrThrow({ where: { courierCode: 'XPRESSBEES', payload: { path: ['scans', '0', 'awb'], equals: awb } } });
    expect(raw.brandId).toBeNull();
  });

  it('a signed courier webhook: right signature accepted; wrong, missing or old ones refused', async () => {
    const s = await booked('7', {}, 'SHADOWFAX');
    const body = JSON.stringify({ scans: [{ awb: s.awb, status: 'Picked Up', location: 'Bengaluru hub', at: at(2) }] });
    const sign = (t: number) => `t=${t},v1=${createHmac('sha256', process.env.COURIER_WEBHOOK_SECRET_SHADOWFAX!).update(`${t}.${body}`).digest('hex')}`;
    const now = Math.floor(Date.now() / 1000);
    const post = (sig?: string) => {
      const r = request(server()).post('/api/couriers/SHADOWFAX/webhook').set('content-type', 'application/json');
      return (sig ? r.set('x-signature', sig) : r).send(body);
    };
    await post().expect(401);
    await post(`t=${now},v1=${'0'.repeat(64)}`).expect(401);
    await post(sign(now - 600)).expect(401); // a copied request from 10 minutes ago
    await post(sign(now)).expect(200);
    const raw = await prisma.carrierEventRaw.findFirstOrThrow({ where: { courierCode: 'SHADOWFAX', brandId: s.brandId }, orderBy: { receivedAt: 'desc' } });
    expect(raw.signed).toBe(true);
    // A token alone does not get past a courier that signs.
    expect(signedOk('x', undefined, Buffer.from(body))).toBe(false);
  });

  it('two bookings of the same order at once make one shipment', async () => {
    const n = `E2E-${run}-8`;
    const payload = (k: string) => ({ orderNumber: n, customerName: 'Anita Rao', customerPhone: phone(8), addressLine: 'Flat 4B, Lake View Apartments, MG Road', city: 'Bengaluru', pincode: '560001', warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 999, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'XPRESSBEES', idempotencyKey: k });
    const [a, b] = await Promise.all([founder.post('/api/shipments').send(payload(`k1-${run}`)), founder.post('/api/shipments').send(payload(`k2-${run}`))]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 409]);
    expect(await prisma.shipment.count({ where: { order: { orderNumber: n } } })).toBe(1);
    expect(await prisma.bookingLock.count({ where: { orderNumber: n } })).toBe(0);
  });
});
