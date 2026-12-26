import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `S${Date.now().toString(36).toUpperCase()}`;
const DEMO = process.env.DEMO_PASSWORD ?? 'D2C@demo2026';

type Line = { key: string; amount: number; count: number; how: string };
type Savings = { saved: number; protected: number; total: number; fee: number; lines: Line[] };
const line = (s: Savings, key: string) => s.lines.find((l) => l.key === key)!;

describe('13 Dec: Money saved report (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;

  async function teamAgent(email: string) {
    const a = request.agent(app.getHttpServer());
    const login = await a.post('/api/auth/login').send({ email, password: DEMO }).expect(200);
    await a.post('/api/auth/verify').send({ challengeId: login.body.challengeId, code: login.body.demoCode }).expect(200);
    return a;
  }

  async function booked(n: string) {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Savings Tester', customerPhone: '9812345676', addressLine: 'Flat 9, Hill Road, Bandra', city: 'Mumbai', pincode: '400050', warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1000, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'XPRESSBEES', idempotencyKey: `e2e-${run}-${n}` })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    await founder.patch('/api/jarvis/savings/fee').send({ fee: 0 });
    await app.close();
  });

  it('asks for the aggregator fee before counting it as saved', async () => {
    await founder.patch('/api/jarvis/savings/fee').send({ fee: 0 }).expect(200);
    const s: Savings = (await founder.get('/api/jarvis/savings').expect(200)).body;
    expect(line(s, 'FEE').amount).toBe(0);
    expect(line(s, 'FEE').how).toMatch(/Set the per-parcel fee/);
  });

  it('counts the fee avoided and the money the checks held back, each from real records', async () => {
    await founder.patch('/api/jarvis/savings/fee').send({ fee: 25 }).expect(200);
    const before: Savings = (await founder.get('/api/jarvis/savings?days=30').expect(200)).body;

    const a = await booked('A');
    const b = await booked('B');
    // Weight overcharge caught on A, damaged return claimed on B.
    await prisma.shipment.update({ where: { id: a.id }, data: { weightExtra: 120 } });
    await prisma.redFlag.create({ data: { brandId: a.brandId, shipmentId: a.id, type: 'WEIGHT_DISPUTE', severity: 'WARNING', title: 'Weight dispute', message: 'Billed 1 kg, shipped 0.4 kg' } });
    await prisma.redFlag.create({ data: { brandId: b.brandId, shipmentId: b.id, type: 'RTO_DAMAGED', severity: 'CRITICAL', title: 'Return came back empty', message: 'Empty box at check-in' } });
    // A wrong-QR payment the guard held: the order never shipped.
    const { id: _id, createdAt: _c, updatedAt: _u, ...o } = a.order;
    await prisma.order.create({ data: { ...o, items: o.items ?? [], orderNumber: `E2E-${run}-HELD`, paymentStatus: 'MISMATCH', orderValue: 2500 } });

    const after: Savings = (await founder.get('/api/jarvis/savings?days=30').expect(200)).body;
    expect(after.fee).toBe(25);
    expect(line(after, 'FEE').count - line(before, 'FEE').count).toBe(2);
    expect(line(after, 'FEE').amount - line(before, 'FEE').amount).toBe(50);
    expect(line(after, 'FEE').how).toMatch(/booked direct × ₹25/);
    expect(line(after, 'WEIGHT').amount - line(before, 'WEIGHT').amount).toBe(120);
    expect(line(after, 'RTO').amount - line(before, 'RTO').amount).toBe(1000);
    expect(line(after, 'PAYMENT').amount - line(before, 'PAYMENT').amount).toBe(2500);
    expect(after.total).toBe(after.saved + after.protected);
    expect(after.saved).toBe(line(after, 'FEE').amount);
  });

  it('only admin and finance set the fee, and bad values are refused', async () => {
    await founder.patch('/api/jarvis/savings/fee').send({ fee: -5 }).expect(400);
    await founder.patch('/api/jarvis/savings/fee').send({}).expect(400);
    await founder.get('/api/jarvis/savings?days=0').expect(400);
    const support = await teamAgent('support@d2c.demo');
    await support.patch('/api/jarvis/savings/fee').send({ fee: 10 }).expect(403);
    await support.get('/api/jarvis/savings').expect(403);
    const finance = await teamAgent('finance@d2c.demo');
    await finance.patch('/api/jarvis/savings/fee').send({ fee: 30 }).expect(200);
    expect((await finance.get('/api/jarvis/savings').expect(200)).body.fee).toBe(30);
  });
});
