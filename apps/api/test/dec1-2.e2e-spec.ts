import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { CodService } from './../src/cod/cod.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `D${Date.now().toString(36).toUpperCase()}`;
const DAY = 24 * 3600_000;

describe('1–2 Dec: COD payouts, agent answers, deliver again, J.A.R.V.I.S. (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  async function booked(n: string, phone = '9812345602', courierCode = 'XPRESSBEES') {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Dec Tester', customerPhone: phone, addressLine: 'Flat 4, Sea View, Bandra', city: 'Mumbai', pincode: '400050', warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1200, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode, idempotencyKey: `e2e-${run}-${n}` })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  }

  it('COD: a delivered parcel not paid in time opens a case on the courier; the payout file settles it', async () => {
    const s = await booked('COD', '9812345602', 'SHADOWFAX');
    const cod = Number(s.order.codAmount);
    await prisma.trackingEvent.create({ data: { shipmentId: s.id, status: 'DELIVERED', occurredAt: new Date(Date.now() - 10 * DAY) } });
    await prisma.shipment.update({ where: { id: s.id }, data: { status: 'DELIVERED' } });

    const st = (await founder.get('/api/cod').expect(200)).body;
    expect(st.open.find((o: { awb: string }) => o.awb === s.awb)?.state).toBe('OVERDUE');
    await app.get(CodService).run(new Date(Date.now() + 3600_000));
    const late = await prisma.redFlag.findFirstOrThrow({ where: { type: 'COD_REMITTANCE_LATE', courierCode: 'SHADOWFAX', resolvedAt: null } });
    expect(late.waitingOn).toBe('COURIER');
    expect(late.message).toContain(s.awb);

    const short = await founder.post('/api/cod/import').send({ csv: `Waybill,COD Amount,UTR No,Date\n${s.awb},${cod - 100},UTR-${run}-1,2026-11-28\nNOTOURS1,500,UTR-X,2026-11-28` }).expect(200);
    expect(short.body.outcomes).toEqual(expect.arrayContaining([{ awb: s.awb, result: 'Short by ₹100' }, { awb: 'NOTOURS1', result: 'Not one of our AWBs' }]));
    expect(await prisma.redFlag.findFirst({ where: { type: 'COD_REMITTANCE_SHORT', courierCode: 'SHADOWFAX', resolvedAt: null } })).toBeTruthy();

    const full = await founder.post('/api/cod/import').send({ csv: `AWB,Amount,UTR\n${s.awb},100,UTR-${run}-2` }).expect(200);
    expect(full.body.outcomes[0].result).toBe('Paid in full');
    const after = (await founder.get('/api/cod').expect(200)).body;
    expect(after.open.find((o: { awb: string }) => o.awb === s.awb)).toBeUndefined();
  });

  it('a courier asking for an address and COD in the group is answered from our data; the phone waits until the door', async () => {
    const s = await booked('ASK');
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Ravi N.', text: `${s.awb} ka address aur cod amount batao` }).expect(200);
    const answer = async (has: string) => {
      const feed = (await founder.get('/api/room/XPRESSBEES').expect(200)).body;
      return feed.messages.filter((m: { agent: string; body: string }) => m.agent === 'TRIAGE' && m.body.includes(s.awb) && m.body.includes(has)).at(-1);
    };
    let last = await answer('deliver to');
    expect(last.toGroup).toBe(true);
    expect(last.body).toContain('Sea View');
    expect(last.body).toMatch(/collect ₹/);

    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Ravi N.', text: `customer number please ${s.awb}?` }).expect(200);
    last = await answer('customer number');
    expect(last.body).not.toContain('9812345602');
    expect(last.body).toMatch(/out for delivery/);
  });

  it('after a failed delivery the customer can say "deliver again": a critical case on the courier, not a return', async () => {
    const s = await booked('NDR', '9812345603');
    await prisma.shipment.update({ where: { id: s.id }, data: { status: 'NDR' } });
    const start = await request(app.getHttpServer()).post('/api/track/start').send({ ref: s.order.orderNumber, phone: '9812345603' }).expect(200);
    const v = await request(app.getHttpServer()).post('/api/track/verify').send({ challenge: start.body.challenge, code: start.body.demoCode }).expect(200);
    await request(app.getHttpServer()).post('/api/track/request').set('x-track-token', v.body.token).send({ kind: 'REATTEMPT' }).expect(200);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { orderId: s.orderId, type: 'REATTEMPT_REQUESTED' } });
    expect(f.severity).toBe('CRITICAL');
    expect(f.waitingOn).toBe('COURIER');
  });

  it('J.A.R.V.I.S. ranks what needs a person by money, and answers "aaj kya atka hai" in Ask AI', async () => {
    const b = (await founder.get('/api/jarvis/briefing').expect(200)).body;
    expect(typeof b.text).toBe('string');
    expect(Array.isArray(b.items)).toBe(true);
    const amounts = b.items.map((i: { amount: number }) => i.amount);
    expect([...amounts].sort((x: number, y: number) => y - x)).toEqual(amounts);
    const ask = (await founder.post('/api/agent/ask').send({ text: 'Jarvis, aaj kya atka hai?' }).expect(200)).body;
    expect(ask.body).toMatch(/^J\.A\.R\.V\.I\.S\./);
    const t = (await founder.get('/api/jarvis/trust').expect(200)).body;
    expect(Array.isArray(t.people)).toBe(true);
  });
});
