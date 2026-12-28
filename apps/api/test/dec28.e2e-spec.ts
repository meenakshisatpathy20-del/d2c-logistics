import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { randomUUID } from 'node:crypto';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';
import { CouriersService } from './../src/couriers/couriers.service.js';
import { TrackingService } from './../src/tracking/tracking.service.js';
import { IncidentsService } from './../src/incidents/incidents.service.js';
import { ControlService } from './../src/control/control.service.js';
import { RoomService } from './../src/agent/room.service.js';
import { brandContext } from './../src/common/brand-context.js';
import { GuardService } from './../src/agent/guard.service.js';

process.env.JOBS_ENABLED = 'false';
process.env.COURIER_WEBHOOK_TOKEN_BLITZ = 'blitz-token-dec28-1234';
const run = `R${Date.now().toString(36).toUpperCase()}`;

describe('28 Dec: control tower (e2e)', () => {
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

  const parcel = (n: string, extra: Record<string, unknown> = {}) => ({
    orderNumber: `E2E-${run}-${n}`, customerName: 'Ritu Das', customerPhone: '9812345622', addressLine: 'House 4, Lachit Nagar, near the temple', city: 'Vasai', pincode: '401203',
    warehouseCode: 'WHFQFV', paymentMode: 'COD', orderValue: 1299, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e2e-${run}-${n}`, ...extra,
  });
  const book = async (n: string, extra: Record<string, unknown> = {}) => {
    const b = await founder.post('/api/shipments').send(parcel(n, extra));
    if (b.status !== 201) throw new Error(JSON.stringify(b.body));
    return prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { order: true } });
  };
  const scan = (awb: string, list: Array<[string, number]>) =>
    request(app.getHttpServer()).post('/api/couriers/BLITZ/webhook').set('x-courier-token', 'blitz-token-dec28-1234')
      .send({ scans: list.map(([status, h]) => ({ awb, status, location: 'Vasai hub', at: new Date(Date.now() - h * 3_600_000).toISOString() })) }).expect(200);

  /** Earlier runs on the same database leave cases and health state behind: start from a clean slate for Blitz. */
  beforeEach(async () => {
    const now = new Date();
    await prisma.incident.updateMany({ where: { kind: 'SCAN', key: { startsWith: 'scan:BLITZ:401:' }, status: { in: ['OPEN', 'VERIFYING'] } }, data: { status: 'RESOLVED', resolvedAt: now } });
    await prisma.redFlag.updateMany({ where: { resolvedAt: null, OR: [{ shipment: { courierCode: 'BLITZ', order: { pincode: { startsWith: '401' } } } }, { type: { in: ['COURIER_HEALTH', 'COURIER_CALL_FAILED'] }, courierCode: 'BLITZ' }] }, data: { resolvedAt: now } });
    await prisma.courierHealth.deleteMany({ where: { courierCode: 'BLITZ' } });
    await prisma.courierDowntime.deleteMany({});
    await prisma.courierRetry.updateMany({ where: { courierCode: 'BLITZ', doneAt: null }, data: { doneAt: now, outcome: 'OK' } });
  });

  it('one incident per cause: same courier, area and reason become one incident; a new case joins it; one chase; drill-through; close closes all', async () => {
    const ships = [await book('S1'), await book('S2'), await book('S3')];
    for (const s of ships) await scan(s.awb, [['Picked Up', 30], ['Out for Delivery', 4], ['Undelivered - Customer not available', 3]]);
    const incidents = app.get(IncidentsService);
    const brandId = ships[0].brandId;
    await brandContext.run({ brandId }, () => incidents.detectScans(new Date()));
    const inc = await prisma.incident.findFirstOrThrow({ where: { brandId, kind: 'SCAN', key: 'scan:BLITZ:401:CUSTOMER_UNAVAILABLE', status: 'OPEN' } });
    expect(inc.parcels).toBe(3);
    expect(inc.title).toMatch(/PIN area 401xxx: 3 parcels/);

    // A fourth parcel with the same cause joins the open incident, not a new one.
    const late = await book('S4');
    await scan(late.awb, [['Picked Up', 30], ['Undelivered - Customer not available', 1]]);
    await brandContext.run({ brandId }, () => incidents.detectScans(new Date()));
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } })).parcels).toBe(4);
    expect(await prisma.incident.count({ where: { brandId, key: inc.key, status: 'OPEN' } })).toBe(1);

    // H6: each parcel with its scans, the explaining scan first, the courier's original message and where it came from.
    const drill = (await founder.get(`/api/incidents/${inc.id}/drill`).expect(200)).body;
    expect(drill.parcels).toHaveLength(4);
    const p = drill.parcels[0];
    expect(p.plain.label).toMatch(/^Delivery failed: customer not available/);
    expect(p.scans[0].explains).toBe(true);
    expect(p.scans[0].source).toBe('Courier pushed it');
    expect(p.scans[0].original).toBeTruthy();

    // H5: one approval asks about every parcel; the autopilot sends them as one numbered message.
    await founder.post(`/api/incidents/${inc.id}/approve`).expect(200);
    const flags = await prisma.redFlag.findMany({ where: { incidentId: inc.id } });
    expect(flags.every((f) => f.waitingOn === 'COURIER')).toBe(true);
    await brandContext.run({ brandId }, () => app.get(RoomService).clockTick(new Date()));
    const msg = await prisma.chatMessage.findFirst({ where: { brandId, courierCode: 'BLITZ', agent: 'CHASER', flagIds: { hasEvery: flags.map((f) => f.id) } } });
    expect(msg?.body).toMatch(/\d+ problems need you/);
    for (const sh of [...ships, late]) expect(msg?.body).toContain(sh.awb);

    // Closing the incident closes all its cases.
    const refused = await founder.post(`/api/incidents/${inc.id}/close`).send({ outcome: 'Delivered' }).expect(400);
    expect(refused.body.message).toMatch(/no delivered scan yet/);
    await founder.post(`/api/incidents/${inc.id}/close`).send({ outcome: 'Attempt recorded' }).expect(200);
    expect(await prisma.redFlag.count({ where: { incidentId: inc.id, resolvedAt: null } })).toBe(0);
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } })).status).toBe('RESOLVED');
  });

  it('impact score and levels sort the case list; the life cycle moves New → Triaged → Under review → Accepted, and "wrong" is routed', async () => {
    const r = (await founder.get('/api/issues').expect(200)).body;
    expect(r.rows.length).toBeGreaterThan(1);
    const scores = r.rows.map((x: { impact: { score: number } }) => x.impact.score);
    expect([...scores].sort((a: number, b: number) => b - a)).toEqual(scores);
    expect(['P1', 'P2', 'P3', 'P4']).toContain(r.rows[0].impact.level);

    const s = await book('L1');
    await scan(s.awb, [['Picked Up', 30], ['Undelivered - Address incomplete', 1]]);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id, type: 'NDR' } });
    let d = (await founder.get(`/api/issues/${f.id}`).expect(200)).body;
    expect(d.stage).toBe('NEW');
    d = (await founder.post(`/api/issues/${f.id}/act`).send({ kind: 'ack' }).expect(200)).body;
    expect(d.stage).toBe('TRIAGED');
    d = (await founder.post(`/api/issues/${f.id}/act`).send({ kind: 'message', body: 'Calling the customer for the house number' }).expect(200)).body;
    expect(d.stage).toBe('UNDER_REVIEW');
    await founder.post(`/api/issues/${f.id}/act`).send({ kind: 'verdict', verdict: 'WRONG', note: 'The address was complete' }).expect(200);
    expect(await prisma.notification.count({ where: { kind: 'CASE_MARKED_WRONG', title: { contains: f.title } } })).toBeGreaterThan(0);
    await founder.post(`/api/issues/${f.id}/act`).send({ kind: 'resolve', outcome: 'Attempt recorded', faultParty: 'CUSTOMER' }).expect(200);
    d = (await founder.post(`/api/issues/${f.id}/act`).send({ kind: 'verdict', verdict: 'AGREED' }).expect(200)).body;
    expect(d.stage).toBe('ACCEPTED');
  });

  it('courier health against its own normal: two breaches in a row alert, not inside a holiday window; back to normal closes it', async () => {
    const s = await book('H1');
    const now = new Date();
    const ev = (receivedAgoH: number, lagMin: number) => ({
      id: randomUUID(), shipmentId: s.id, status: 'IN_TRANSIT' as const, location: 'Vasai hub', remark: 'In transit', source: 'WEBHOOK' as const,
      occurredAt: new Date(now.getTime() - receivedAgoH * 3_600_000 - lagMin * 60_000), receivedAt: new Date(now.getTime() - receivedAgoH * 3_600_000), lagMs: lagMin * 60_000, fingerprint: randomUUID(),
    });
    await prisma.trackingEvent.createMany({ data: [...Array.from({ length: 30 }, (_, i) => ev(24 + i, 10)), ...Array.from({ length: 60 }, (_, i) => ev(i / 20, 600))] });
    const control = app.get(ControlService);
    const t = (m: number) => new Date(now.getTime() + m * 60_000);
    const open = () => prisma.redFlag.count({ where: { brandId: s.brandId, type: 'COURIER_HEALTH', courierCode: 'BLITZ', resolvedAt: null, title: { startsWith: 'Scans reaching us later' } } });
    const first = await brandContext.run({ brandId: s.brandId }, () => control.healthRun(t(0), true));
    expect(first?.breaches).toBeGreaterThan(0);
    expect(await open()).toBe(0); // one breach is not enough
    const holiday = await founder.post('/api/control/downtime').send({ from: t(-5).toISOString(), until: t(20).toISOString(), reason: 'Public holiday' }).expect(201);
    await brandContext.run({ brandId: s.brandId }, () => control.healthRun(t(15), true));
    expect(await open()).toBe(0); // second breach, but inside the holiday
    await prisma.courierDowntime.update({ where: { id: holiday.body.id }, data: { until: t(16) } });
    await brandContext.run({ brandId: s.brandId }, () => control.healthRun(t(30), true));
    expect(await open()).toBe(1);
    const board = (await founder.get('/api/control/health').expect(200)).body;
    const lag = board.checks.find((c: { courierCode: string; check: string }) => c.courierCode === 'BLITZ' && c.check === 'LAG');
    expect(lag.ok).toBe(false);
    expect(lag.value).toBeGreaterThan(lag.normal);
    // Back to normal: the slow scans age out of the last 6 hours.
    await prisma.trackingEvent.updateMany({ where: { shipment: { brandId: s.brandId, courierCode: 'BLITZ' }, receivedAt: { gte: new Date(now.getTime() - 7 * 3_600_000) } }, data: { lagMs: 5 * 60_000 } });
    await brandContext.run({ brandId: s.brandId }, () => control.healthRun(t(45), true));
    expect(await open()).toBe(0);
  });

  it('a courier call that fails is retried 3 times, 5 minutes apart, then goes to a person; the sync keeps going', async () => {
    const s = await book('R1');
    await scan(s.awb, [['Picked Up', 10]]);
    const blitz = app.get(CouriersService).get('BLITZ');
    const mode = Object.getOwnPropertyDescriptor(blitz, 'mode');
    Object.defineProperty(blitz, 'mode', { value: 'LIVE', configurable: true });
    const spy = vi.spyOn(blitz, 'track').mockRejectedValue(new Error('timeout after 20000 ms'));
    try {
      const tracking = app.get(TrackingService);
      const t0 = Date.now();
      const at = (m: number) => new Date(t0 + m * 60_000);
      const retry = () => prisma.courierRetry.findFirst({ where: { brandId: s.brandId, courierCode: 'BLITZ', awb: s.awb }, orderBy: { createdAt: 'desc' } });
      await brandContext.run({ brandId: s.brandId }, () => tracking.sync(at(0)));
      expect((await retry())?.tries).toBe(1);
      await brandContext.run({ brandId: s.brandId }, () => tracking.sync(at(1)));
      expect((await retry())?.tries).toBe(1); // waits 5 minutes
      for (const m of [6, 12, 18]) await brandContext.run({ brandId: s.brandId }, () => tracking.sync(at(m)));
      const r = await retry();
      expect(r?.outcome).toBe('TO_PERSON');
      expect(await prisma.redFlag.count({ where: { brandId: s.brandId, type: 'COURIER_CALL_FAILED', courierCode: 'BLITZ', resolvedAt: null } })).toBe(1);
    } finally {
      spy.mockRestore();
      if (mode) Object.defineProperty(blitz, 'mode', mode);
      else delete (blitz as { mode?: string }).mode;
    }
  });

  describe('agent safety limits', () => {
    const brand = async () => (await prisma.brand.findFirstOrThrow({ orderBy: { createdAt: 'asc' } })).id;
    const guard = () => app.get(GuardService);
    const act = (brandId: string, o: Partial<Parameters<GuardService['act']>[0]> & { tool: string }) =>
      brandContext.run({ brandId }, () => guard().act({ brandId, agent: 'PROOF', why: 'test', now: new Date(), run: async () => 'ran', ...o }));

    it('money above Rs 5,000 needs two different people; one person cannot approve twice', async () => {
      const brandId = await brand();
      const r = await act(brandId, { tool: 'raise_claim', amount: 6500, confidence: 'HIGH', evidence: ['COD Rs 6,500 delivered on 20 Dec, not in the remittance'], rule: 'COD short' });
      expect(r.done).toBe(false);
      if (r.done) return;
      expect(r.outcome).toBe('DRAFTED');
      const card = (await founder.get('/api/agent/approvals').expect(200)).body;
      const mine = [...card.now, ...card.digest].find((a: { id: string }) => a.id === r.approvalId);
      expect(mine.needs).toBe(2);
      expect(mine.evidence[0]).toMatch(/not in the remittance/);
      expect(mine.undo).toMatch(/Withdraw/);
      const first = await founder.post(`/api/agent/approvals/${r.approvalId}/confirm`).expect(200);
      expect(JSON.stringify(first.body)).toMatch(/second person must approve/);
      const again = await founder.post(`/api/agent/approvals/${r.approvalId}/confirm`).expect(400);
      expect(again.body.message).toMatch(/second, different person/);
      const ops = await signedIn(app.getHttpServer(), 'ops@d2c.demo');
      await ops.post(`/api/agent/approvals/${r.approvalId}/confirm`).expect(200);
      expect((await prisma.agentApproval.findUniqueOrThrow({ where: { id: r.approvalId! } })).status).toBe('DONE');
    });

    it('not sure enough: the agent abstains and a person decides; refunds are never automatic', async () => {
      const brandId = await brand();
      const ran = vi.fn(async () => 'moved');
      const r = await act(brandId, { tool: 'postpone_pickup', confidence: 'NOT_SURE', run: ran });
      expect(r.done).toBe(false);
      expect(!r.done && r.outcome).toBe('ABSTAINED');
      expect(ran).not.toHaveBeenCalled();
      const refund = await act(brandId, { tool: 'refund_customer', confidence: 'HIGH', run: ran });
      expect(!refund.done && refund.outcome).toBe('DRAFTED');
      const unknown = await act(brandId, { tool: 'delete_everything', confidence: 'HIGH', run: ran });
      expect(!unknown.done && unknown.outcome).toBe('REFUSED');
      expect(ran).not.toHaveBeenCalled();
    });

    it('circuit breaker: over 1 in 10 reversed, the tool drafts for a person; the track record says so', async () => {
      const brandId = await brand();
      await prisma.agentDecision.deleteMany({ where: { brandId, tool: 'close_case_on_confirm' } });
      const now = new Date();
      await prisma.agentDecision.createMany({ data: Array.from({ length: 10 }, (_, i) => ({ brandId, agent: 'CHASER', tool: 'close_case_on_confirm', mode: 'AUTO', outcome: 'DONE', createdAt: new Date(now.getTime() - (i + 1) * 3_600_000), ...(i < 2 ? { reversedAt: now, reversedBy: 'Test' } : {}) })) });
      const ran = vi.fn(async () => 'closed');
      const r = await act(brandId, { tool: 'close_case_on_confirm', confidence: 'HIGH', run: ran });
      expect(!r.done && r.outcome).toBe('DRAFTED');
      expect(ran).not.toHaveBeenCalled();
      const track = (await founder.get('/api/agent/track-record').expect(200)).body.find((t: { tool: string }) => t.tool === 'close_case_on_confirm');
      expect(track.modeNow).toBe('DRAFT');
      expect(track.text).toMatch(/^Right \d+ of \d+$/);
      expect(await prisma.notification.count({ where: { kind: 'AGENT_BREAKER' } })).toBeGreaterThan(0);
      await prisma.agentDecision.deleteMany({ where: { brandId, tool: 'close_case_on_confirm' } });
    });

    it('a courier group gets at most 20 unprompted agent messages an hour; the rest wait as drafts; answers are not held', async () => {
      const brandId = await brand();
      const room = app.get(RoomService);
      const at = new Date(Date.UTC(2031, 0, 5, 6)); // a quiet hour of its own
      await prisma.agentApproval.deleteMany({ where: { brandId, kind: 'chase_in_group', summary: { contains: 'Reminder 21' } } });
      await prisma.agentDecision.deleteMany({ where: { brandId, tool: 'chase_in_group', createdAt: { gte: at, lt: new Date(at.getTime() + 3_600_000) } } });
      await prisma.chatMessage.deleteMany({ where: { brandId, createdAt: { gte: at, lt: new Date(at.getTime() + 3_600_000) } } });
      await prisma.chatMessage.deleteMany({ where: { brandId, body: 'Reminder 21' } });
      for (let i = 0; i < 20; i++) await brandContext.run({ brandId }, () => room.post(brandId, 'BLITZ', 'CHASER', `Reminder ${i}`, { toGroup: true, proactive: true, at: new Date(at.getTime() + i * 1000) }));
      const over = await brandContext.run({ brandId }, () => room.post(brandId, 'BLITZ', 'CHASER', 'Reminder 21', { toGroup: true, proactive: true, reason: 'Clock passed', at: new Date(at.getTime() + 30_000) }));
      expect(over).toBeNull();
      const answer = await brandContext.run({ brandId }, () => room.post(brandId, 'BLITZ', 'TRIAGE', 'Answer to the courier', { toGroup: true, at: new Date(at.getTime() + 31_000) }));
      expect(answer).not.toBeNull();
      const draft = await prisma.agentApproval.findFirstOrThrow({ where: { brandId, kind: 'chase_in_group', summary: { contains: 'Reminder 21' } } });
      expect(draft.rule).toMatch(/hourly message limit/);
      await prisma.agentDecision.deleteMany({ where: { brandId, tool: 'chase_in_group', createdAt: { gte: at, lt: new Date(at.getTime() + 3_600_000) } } });
      await founder.post(`/api/agent/approvals/${draft.id}/confirm`).expect(200);
      expect(await prisma.chatMessage.count({ where: { brandId, body: 'Reminder 21', toGroup: true } })).toBe(1);
    });

    it('over the hourly attention budget, approvals wait in the digest; decisions are logged and sampled for a check', async () => {
      const brandId = await brand();
      const people = await prisma.user.count({ where: { brandId, active: true, role: { in: ['ADMIN', 'OPS'] } } });
      const now = new Date();
      const have = await prisma.agentApproval.count({ where: { brandId, digest: false, createdAt: { gte: new Date(now.getTime() - 3_600_000), lte: now } } });
      const fill = Math.max(0, 15 * people - have);
      await prisma.agentApproval.createMany({ data: Array.from({ length: fill }, () => ({ brandId, kind: 'raise_claim', params: {}, summary: 'filler', status: 'CANCELLED', createdAt: now })) });
      const r = await act(brandId, { tool: 'raise_claim', amount: 100, confidence: 'HIGH', why: 'Claim Rs 100 short' });
      expect((await prisma.agentApproval.findUniqueOrThrow({ where: { id: (r as { approvalId: string }).approvalId } })).digest).toBe(true);
      await prisma.agentApproval.deleteMany({ where: { brandId, summary: 'filler' } });

      const log = (await founder.get('/api/agent/decisions').expect(200)).body;
      expect(log.total).toBeGreaterThan(0);
      expect(log.rows[0]).toHaveProperty('label');
      const picked = await brandContext.run({ brandId }, () => guard().sampleWeek(new Date()));
      expect(picked).toBeGreaterThanOrEqual(0);
      const toCheck = (await founder.get('/api/agent/to-check').expect(200)).body;
      if (toCheck.length) await founder.post(`/api/agent/decisions/${toCheck[0].id}/check`).send({ right: true }).expect(200);
      const k = (await founder.get('/api/agent/kpis').expect(200)).body;
      expect(k.agents.length).toBeGreaterThan(0);
      expect(k.agents[0]).toHaveProperty('reversalPct');
    });

    it('each case shows its playbook', async () => {
      const f = await prisma.redFlag.findFirstOrThrow({ where: { type: 'NDR' }, orderBy: { createdAt: 'desc' } });
      const d = (await founder.get(`/api/issues/${f.id}`).expect(200)).body;
      expect(d.playbook.title).toBe('Delivery failed');
      expect(d.playbook.personOnly).toContain('Refund');
    });
  });
});
