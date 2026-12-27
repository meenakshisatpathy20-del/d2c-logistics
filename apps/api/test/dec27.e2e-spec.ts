import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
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
});
