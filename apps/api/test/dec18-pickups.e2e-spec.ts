import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { WatchdogService } from './../src/jobs/watchdog.service.js';
import { AgentService } from './../src/agent/agent.service.js';
import { closedReason, istAt } from './../src/common/ist.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `P${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3600_000;

describe('18 Dec: pickup handover, false scans, far-off excuses, morning list (e2e)', () => {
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

  async function booked(n: string, courierCode = 'XPRESSBEES') {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Pickup Tester', customerPhone: '9812345677', addressLine: 'Flat 4, Lake Road, Bandra', city: 'Mumbai', pincode: '400050', warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 699, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode, idempotencyKey: `e2e-${run}-${n}` })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id } });
  }

  it('the vendor records the handover; with no pickup scan 3 hours later the watchdog raises a case with the proof', async () => {
    const s = await booked('A');
    await star.post(`/api/vendor/pickups/${s.pickupId}/handover`).send({ count: 999, name: 'Raju' }).expect(400);
    await star.post(`/api/vendor/pickups/${s.pickupId}/handover`).send({ count: 1, name: 'Raju Kumar', phone: '9876543210' }).expect(200);
    const today = (await star.get('/api/vendor/today').expect(200)).body;
    const p = today.days.flatMap((d: { pickups: { id: string }[] }) => d.pickups).find((x: { id: string }) => x.id === s.pickupId);
    expect(p.handedCount).toBe(1);
    expect(p.handedTo).toBe('Raju Kumar, 9876543210');
    expect(p.canHandOver).toBe(false);

    const watchdog = app.get(WatchdogService);
    await watchdog.run(new Date(Date.now() + HOUR));
    expect(await prisma.redFlag.count({ where: { type: 'PICKED_NOT_SCANNED', pickupId: s.pickupId!, resolvedAt: null } })).toBe(0);
    await watchdog.run(new Date(Date.now() + 3.5 * HOUR));
    const f = await prisma.redFlag.findFirstOrThrow({ where: { type: 'PICKED_NOT_SCANNED', pickupId: s.pickupId!, resolvedAt: null } });
    expect(f.message).toMatch(/Raju Kumar/);
    expect(f.message).toContain(s.awb);
  });

  it('"still with us" on a parcel the courier scanned as picked up opens one case per pickup', async () => {
    const s = await booked('B');
    await star.post(`/api/vendor/shipments/${s.id}/still-here`).expect(400);
    await prisma.shipment.update({ where: { id: s.id }, data: { status: 'PICKED_UP' } });
    const first = await star.post(`/api/vendor/shipments/${s.id}/still-here`).expect(200);
    expect(first.body.created).toBe(true);
    const again = await star.post(`/api/vendor/shipments/${s.id}/still-here`).expect(200);
    expect(again.body).toEqual({ id: first.body.id, created: false });
    const f = await prisma.redFlag.findUniqueOrThrow({ where: { id: first.body.id } });
    expect(f.type).toBe('SCANNED_NOT_PICKED');
    expect(f.message).toContain(s.awb);
    // Another brand's vendor cannot report it.
    const laxmi = request.agent(app.getHttpServer());
    const l = await laxmi.post('/api/auth/vendor-login').send({ phone: '9800000012' }).expect(200);
    await laxmi.post('/api/auth/verify').send({ challengeId: l.body.challengeId, code: l.body.demoCode }).expect(200);
    await laxmi.post(`/api/vendor/shipments/${s.id}/still-here`).expect(404);
  });

  it('"too far, drop at the hub" gets a firm reply: the executive collects from the vendor', async () => {
    const s = await booked('C');
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Sakshi Shaw D2c', text: `update on pickup ${s.awb}?` }).expect(200);
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Ravi N.', text: 'location is far off, please drop them at the hub' }).expect(200);
    const feed = (await founder.get('/api/room/XPRESSBEES').expect(200)).body;
    const reply = feed.messages.find((m: { agent: string | null; body: string }) => m.agent === 'CHASER' && /we do not drop at a hub/.test(m.body));
    expect(reply?.toGroup).toBe(true);
    expect(reply.body).toMatch(/Star India/);
  });

  it('the 9 am routine posts one numbered pending-pickup list per courier in the group', async () => {
    const s = await booked('D', 'BLUEDART');
    // A working day well ahead (other tests simulate the next few days' routines), at 9:05 am IST.
    let at = istAt(new Date(Date.now() + 45 * 24 * HOUR), 9);
    while (closedReason(at)) at = new Date(at.getTime() + 24 * HOUR);
    at = new Date(at.getTime() + 5 * 60_000);
    try {
      await checkList(at, s.awb);
    } finally {
      // Messages dated in the future would show up in other tests' group feeds.
      await prisma.chatMessage.deleteMany({ where: { sentAt: { gte: at } } });
      await prisma.agentMessage.deleteMany({ where: { createdAt: { gte: at } } });
    }
  });

  async function checkList(at: Date, awb: string) {
    const ran = await app.get(AgentService).routines(at);
    const list = await prisma.chatMessage.findFirst({ where: { courierCode: 'BLUEDART', agent: 'CLOCK', body: { contains: 'pending pickups' }, sentAt: at } });
    expect(list, `no morning list was posted: ${JSON.stringify({ ran, at })?.slice(0, 400)}`).toBeTruthy();
    // Each vendor shows its oldest 15 AWBs and "and N more", so check the count rather than this one AWB.
    const pending = await prisma.shipment.count({ where: { courierCode: 'BLUEDART', status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, order: { pickupWarehouse: { code: 'WHFQFV' } }, pickup: { slotStart: { lt: istAt(at, 24) }, status: { in: ['SCHEDULED', 'CONFIRMED', 'MISSED'] } } } });
    expect(list!.body).toMatch(new RegExp(`\\d\\. Star India, Mumbai: ${pending} parcels?`));
    if (pending <= 15) expect(list!.body).toContain(awb);
    // Running it again in the same hour does not post twice.
    await app.get(AgentService).routines(new Date(at.getTime() + 10 * 60_000));
    expect(await prisma.chatMessage.count({ where: { courierCode: 'BLUEDART', agent: 'CLOCK', body: { contains: 'pending pickups' }, sentAt: { gte: at } } })).toBe(1);
  }
});
