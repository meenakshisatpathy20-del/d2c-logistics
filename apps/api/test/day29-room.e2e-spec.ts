import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const TOKEN = 'test-agent-token-29xx';
const run = `R${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3600_000;

describe('Day 29: Resolve Hub room and incidents (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    process.env.AGENT_INBOUND_TOKEN = TOKEN;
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

  async function booked(n: string, courierCode = 'XPRESSBEES') {
    const b = await founder
      .post('/api/shipments')
      .send({ orderNumber: `E2E-${run}-${n}`, customerName: 'Room Tester', customerPhone: '9812345676', addressLine: 'Flat 9, Hill Road, Bandra', city: 'Mumbai', pincode: '400050', warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 899, weightGrams: 400, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode, idempotencyKey: `e2e-${run}-${n}` })
      .expect(201);
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id } });
  }

  it('a courier excuse in the group is filed by Triage, checked by Proof and answered in the group', async () => {
    const s = await booked('A');
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Sakshi Shaw D2c', text: `kindly update on pickup ${s.awb}` }).expect(200);
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Ravi N.', text: 'pickup attempted, warehouse closed' }).expect(200);
    const feed = (await founder.get('/api/room/XPRESSBEES').expect(200)).body;
    const agents = feed.messages.filter((m: { party: string }) => m.party === 'AGENT');
    expect(agents.map((m: { agent: string }) => m.agent)).toEqual(expect.arrayContaining(['TRIAGE', 'CHASER', 'PROOF']));
    // This parcel's Proof reply (the group feed is shared with other tests).
    const proof = agents.find((m: { agent: string; refs?: string[]; body: string; reason?: string }) => m.agent === 'PROOF' && ((m.refs ?? []).includes(s.awb) || m.body.includes(s.awb) || /Star India is open/.test(m.reason ?? '')));
    expect(proof.toGroup).toBe(true);
    expect(proof.reason).toMatch(/Star India is open/);
    expect(proof.confidence).toBeTruthy();
    expect(feed.cases.length).toBeGreaterThan(0);
  });

  it('"checking" gets the Chaser asking for a name and a time, in the group', async () => {
    const s = await booked('B');
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Sakshi Shaw D2c', text: `status of pickup ${s.awb}?` }).expect(200);
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Ravi N.', text: 'checking' }).expect(200);
    const feed = (await founder.get('/api/room/XPRESSBEES').expect(200)).body;
    // The reply to "checking" (other tests leave simulated future reminders in this room, so not simply the last message).
    const last = feed.messages.find((m: { agent: string | null; body: string }) => m.agent === 'CHASER' && m.body.includes(s.awb) && /name and a pickup time/.test(m.body));
    expect(last?.agent).toBe('CHASER');
    expect(last.body).toMatch(/name and a pickup time/);
  });

  it('the bridge collects what the agents say, once', async () => {
    await request(app.getHttpServer()).get('/api/room/bridge/outbox').expect(401);
    const first = await request(app.getHttpServer()).get('/api/room/bridge/outbox').set('x-agent-token', TOKEN).expect(200);
    expect(first.body.length).toBeGreaterThan(0);
    expect(first.body[0].text).toMatch(/D2C Logistics/);
    const again = await request(app.getHttpServer()).get('/api/room/bridge/outbox').set('x-agent-token', TOKEN).expect(200);
    expect(again.body.map((m: { id: string }) => m.id)).not.toContain(first.body[0].id);
  });

  it('14 stuck parcels become one incident with a cause; the fix is approved and the scans verify it', async () => {
    const r = await founder.post('/api/incidents/demo/scenario').expect(200);
    expect(r.body.parcels).toBe(14);
    expect(r.body.incidentId).toBeTruthy();
    const inc = (await founder.get(`/api/incidents/${r.body.incidentId}`).expect(200)).body;
    expect(inc.cause).toBe('COURIER_HUB');
    expect(inc.confidence).toBe('HIGH');
    expect(inc.evidence[0].text).toMatch(/packed/);
    expect(inc.parcels).toHaveLength(14);
    expect(inc.valueHeld).toBeGreaterThan(0);

    await founder.post(`/api/incidents/${inc.id}/demo-scans`).expect(400); // not before approval
    const ok = (await founder.post(`/api/incidents/${inc.id}/approve`).expect(200)).body;
    expect(ok.status).toBe('VERIFYING');
    await founder.post(`/api/incidents/${inc.id}/approve`).expect(400); // never twice
    const moved = await prisma.shipment.findMany({ where: { id: { in: inc.parcels.map((p: { id: string }) => p.id) } } });
    expect(moved.every((m) => m.courierCode !== 'XPRESSBEES')).toBe(true);

    const done = (await founder.post(`/api/incidents/${inc.id}/demo-scans`).expect(200)).body;
    expect(done.status).toBe('RESOLVED');
    expect(done.result).toMatch(/Verified: all 14 parcels/);
  });

  it('a fix that the scans do not confirm is Escalated, never Resolved', async () => {
    const r = await founder.post('/api/incidents/demo/scenario').expect(200);
    await founder.post(`/api/incidents/${r.body.incidentId}/approve`).expect(200);
    const { IncidentsService } = await import('./../src/incidents/incidents.service.js');
    await app.get(IncidentsService).verify(new Date(Date.now() + 5 * HOUR));
    const inc = (await founder.get(`/api/incidents/${r.body.incidentId}`).expect(200)).body;
    expect(inc.status).toBe('ESCALATED');
    expect(inc.result).toMatch(/still not scanned/);
  });
  it('a problem the platform finds itself is chased in the courier group with nobody typing', async () => {
    const s = await booked('AUTO');
    // A weekday at 11 am IST, inside the hours couriers are chased.
    const at = new Date();
    at.setUTCHours(5, 30, 0, 0);
    while ([0].includes(new Date(at.getTime() + 5.5 * HOUR).getUTCDay())) at.setTime(at.getTime() + 24 * HOUR);
    const flag = await prisma.redFlag.create({ data: { brandId: s.brandId, shipmentId: s.id, type: 'NO_SCAN_48H', severity: 'CRITICAL', title: `No scan for 2 days on ${s.awb}`, message: 'Last scan at the hub 48 h ago.', createdAt: at } });
    const { IssuesService } = await import('./../src/issues/issues.service.js');
    const { RoomService } = await import('./../src/agent/room.service.js');
    await app.get(IssuesService).run(at);
    await prisma.issueEvent.updateMany({ where: { flagId: flag.id }, data: { createdAt: new Date() } });
    expect(await app.get(RoomService).clockTick(new Date())).toBeGreaterThan(0);
    const feed = (await founder.get('/api/room/XPRESSBEES').expect(200)).body;
    type M = { flagIds: string[]; agent: string; toGroup: boolean; body: string; refs: string[] };
    const ask = feed.messages.find((m: M) => m.flagIds.includes(flag.id) && m.agent === 'CHASER');
    expect(ask.toGroup).toBe(true);
    expect(ask.body).toMatch(/executive's name and a time/);
    expect(ask.refs).toContain(s.awb);
    // Said once, not again on the next tick.
    await app.get(RoomService).clockTick(new Date());
    const again = (await founder.get('/api/room/XPRESSBEES').expect(200)).body.messages.filter((m: M) => m.flagIds.includes(flag.id) && m.agent === 'CHASER');
    expect(again).toHaveLength(1);
    // The courier answers in the group and it lands on the same case.
    await founder.post('/api/room/XPRESSBEES/message').send({ sender: 'Ravi N.', text: `${s.awb} kal 11 baje tak deliver ho jayega` }).expect(200);
    const after = await prisma.redFlag.findUniqueOrThrow({ where: { id: flag.id } });
    expect(after.promiseAt).toBeTruthy();
  });

  it('several problems for one courier go out as one numbered message, not a flood', async () => {
    const a = await booked('BATCH1', 'SHADOWFAX');
    const b = await booked('BATCH2', 'SHADOWFAX');
    const at = new Date();
    at.setUTCHours(5, 30, 0, 0);
    while (new Date(at.getTime() + 5.5 * HOUR).getUTCDay() === 0) at.setTime(at.getTime() + 24 * HOUR);
    const mk = (s: typeof a) => prisma.redFlag.create({ data: { brandId: s.brandId, shipmentId: s.id, type: 'NO_SCAN_48H', severity: 'CRITICAL', title: `No scan for 2 days on ${s.awb}`, message: 'Last scan at the hub 48 h ago.', createdAt: at } });
    const [f1, f2] = [await mk(a), await mk(b)];
    const { IssuesService } = await import('./../src/issues/issues.service.js');
    const { RoomService } = await import('./../src/agent/room.service.js');
    await app.get(IssuesService).run(at);
    await prisma.issueEvent.updateMany({ where: { flagId: { in: [f1.id, f2.id] } }, data: { createdAt: new Date() } });
    await app.get(RoomService).clockTick(new Date());
    const msgs = (await founder.get('/api/room/SHADOWFAX').expect(200)).body.messages.filter((m: { flagIds: string[]; agent: string }) => m.agent === 'CHASER' && (m.flagIds.includes(f1.id) || m.flagIds.includes(f2.id)));
    expect(msgs).toHaveLength(1);
    expect(msgs[0].flagIds).toEqual(expect.arrayContaining([f1.id, f2.id]));
    expect(msgs[0].body).toMatch(/problems need you: 1\. .* 2\. /);
    expect(msgs[0].refs).toEqual(expect.arrayContaining([a.awb, b.awb]));
    expect(msgs[0].toGroup).toBe(true);
  });

  it('a courier answers the numbered message by item number and each answer lands on its own parcel', async () => {
    const ships = [await booked('NUM1', 'BLITZ'), await booked('NUM2', 'BLITZ'), await booked('NUM3', 'BLITZ')];
    const at = new Date();
    at.setUTCHours(5, 30, 0, 0);
    while (new Date(at.getTime() + 5.5 * HOUR).getUTCDay() === 0) at.setTime(at.getTime() + 24 * HOUR);
    const flags = [];
    for (const s of ships) flags.push(await prisma.redFlag.create({ data: { brandId: s.brandId, shipmentId: s.id, type: 'NO_SCAN_48H', severity: 'CRITICAL', title: `No scan for 2 days on ${s.awb}`, message: 'Last scan at the hub 48 h ago.', createdAt: at } }));
    const ids = flags.map((f) => f.id);
    const { IssuesService } = await import('./../src/issues/issues.service.js');
    const { RoomService } = await import('./../src/agent/room.service.js');
    await app.get(IssuesService).run(at);
    await prisma.issueEvent.updateMany({ where: { flagId: { in: ids } }, data: { createdAt: new Date() } });
    await app.get(RoomService).clockTick(new Date());
    type M = { flagIds: string[]; agent: string; body: string; sender: string };
    const list = (await founder.get('/api/room/BLITZ').expect(200)).body.messages.find((m: M) => m.agent === 'CHASER' && ids.every((id) => m.flagIds.includes(id)));
    expect(list.body).toMatch(/3 problems need you: 1\. /);
    // The item numbers follow the list's own order.
    const n = (id: string) => list.flagIds.indexOf(id) + 1;
    const [first, second, third] = [...ids].sort((a, b) => n(a) - n(b));
    await founder.post('/api/room/BLITZ/message').send({ sender: 'Ravi N.', text: '1 - Ramesh kal 11 baje tak, 2 - checking' }).expect(200);
    const get = (id: string) => prisma.redFlag.findUniqueOrThrow({ where: { id } });
    expect((await get(first)).promiseAt).toBeTruthy();
    // Only item 1 got a time: the others are not marked as promised.
    expect((await get(second)).promiseAt).toBeNull();
    expect((await get(third)).promiseAt).toBeNull();
    const feed = (await founder.get('/api/room/BLITZ').expect(200)).body.messages as M[];
    const noted = feed.find((m) => m.agent === 'CHASER' && m.body.startsWith('Noted @Ravi') && m.flagIds.includes(first));
    expect(noted!.body).toMatch(/1\. AWB \S+: by /);
    expect(noted!.body).toMatch(/2\. AWB \S+: still needs a time/);
    expect(noted!.body).toMatch(/Still waiting on 3/);
    const reply = feed.find((m) => m.sender === 'Ravi N.' && m.body.startsWith('1 - Ramesh') && m.flagIds.includes(first));
    expect(reply!.flagIds).toEqual([first, second]);
  });

  it('one click plays a demo chat through the real agents', async () => {
    const r = await founder.post('/api/room/demo-chat').expect(200);
    expect(r.body.awb).toBeTruthy();
    const feed = (await founder.get('/api/room/XPRESSBEES').expect(200)).body;
    const agents = feed.messages.filter((m: { party: string }) => m.party === 'AGENT').map((m: { agent: string }) => m.agent);
    expect(agents).toEqual(expect.arrayContaining(['TRIAGE', 'CHASER', 'PROOF']));
  });
});
