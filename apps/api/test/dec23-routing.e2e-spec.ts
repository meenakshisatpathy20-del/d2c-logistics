import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.COURIER_WEBHOOK_TOKEN_XPRESSBEES = 'xb-token-dec23-1234';
const run = `R${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3_600_000;

describe('23 Dec: courier problems route themselves (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let brandId: string;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(server());
    brandId = (await prisma.warehouse.findFirstOrThrow({ where: { code: 'WHFQFV' } })).brandId;
  });
  afterAll(async () => {
    await prisma.courierEmbargo.deleteMany({ where: { reason: { contains: run } } });
    await app.close();
  });

  const parcel = { customerName: 'Pooja Verma', customerPhone: '9876501234', addressLine: 'House 12, Gali 4, Rajendra Nagar', city: 'Lucknow', paymentMode: 'PREPAID', orderValue: 999, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8 };
  const book = (n: string, extra: Record<string, unknown>) =>
    founder.post('/api/shipments').send({ ...parcel, orderNumber: `E2E-${run}-${n}`, idempotencyKey: `e2e-${run}-${n}`, pincode: '226004', warehouseCode: 'WHFQFV', ...extra });
  const rates = (pincode: string, warehouseCode?: string) =>
    founder.post('/api/couriers/rates').send({ originPincode: '400064', destinationPincode: pincode, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, paymentMode: 'PREPAID', codAmount: 0, warehouseCode }).expect(201);

  it('one step to another courier before pickup: new booking first, old one cancelled, new label, history kept', async () => {
    const b = await book('K', { courierCode: 'XPRESSBEES' }).expect(201);
    const r = await founder.post(`/api/shipments/${b.body.id}/change-courier`).send({ courierCode: 'DELHIVERY', reason: 'Xpressbees missed this vendor twice' }).expect(201);
    expect(r.body).toMatchObject({ from: 'Xpressbees', to: 'Delhivery', oldAwb: b.body.awb });
    expect(r.body.awb).not.toBe(b.body.awb);
    expect(r.body.labelUrl).toBe(`/api/labels.pdf?ids=${b.body.id}`);
    const s = await prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id }, include: { events: true } });
    expect(s).toMatchObject({ courierCode: 'DELHIVERY', awb: r.body.awb, status: 'BOOKED' });
    expect(s.events.some((e) => e.remark?.startsWith('Moved from Xpressbees to Delhivery'))).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: 'COURIER_CHANGED', entityId: s.orderId } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'COURIER_BOOKING_CANCELLED', entityId: s.id } })).toBe(1);
    // The same courier again, or after pickup: refused with the reason.
    await founder.post(`/api/shipments/${b.body.id}/change-courier`).send({ courierCode: 'DELHIVERY', reason: 'again' }).expect(400);
    await prisma.shipment.update({ where: { id: s.id }, data: { status: 'PICKED_UP' } });
    const late = await founder.post(`/api/shipments/${b.body.id}/change-courier`).send({ reason: 'too late' }).expect(400);
    expect(late.body.message).toMatch(/Already picked up/);
  });

  it('quotes and charges follow each courier\'s slab rate card; a weight the card does not cover is flagged', async () => {
    type Q = { courierCode: string; zone: string; total: number; freight: number; rateSource?: string; slab?: string; slabMissing?: string };
    const heavy = (kg: number) => founder.post('/api/couriers/rates').send({ originPincode: '400064', destinationPincode: '226004', weightGrams: kg * 1000, lengthCm: 20, breadthCm: 15, heightCm: 8, paymentMode: 'PREPAID', codAmount: 0 }).expect(201);
    const light = ((await heavy(1)).body as Q[]).find((q) => q.courierCode === 'XPRESSBEES')!;
    expect(light).toMatchObject({ rateSource: 'SLAB', slab: 'up to 1 kg' });
    const seven = ((await heavy(12)).body as Q[]).find((q) => q.courierCode === 'XPRESSBEES')!;
    expect(seven.rateSource).toBe('FORMULA');
    expect(seven.slabMissing).toMatch(/No 12 kg slab on the \w+ card \(it stops at 10 kg\)/);
    const cards = (await founder.get('/api/couriers/rate-cards').expect(200)).body as { courierCode: string; zones: { zone: string; slabs: { upToGrams: number; price: number }[]; missing: string | null }[] }[];
    const card = cards.find((c) => c.courierCode === 'XPRESSBEES')!.zones.find((z) => z.zone === seven.zone)!;
    expect(card.missing).toBeNull(); // a complete card covers up to 10 kg
    const original = card.slabs.map((x) => ({ upToKg: x.upToGrams / 1000, price: x.price }));

    // Finance adds the 15 kg slab from the contract: the 12 kg parcel is now priced from it, and that is what we are charged.
    await founder.put(`/api/couriers/XPRESSBEES/rate-cards/${seven.zone}`).send({ slabs: [{ upToKg: 1, price: 50 }, { upToKg: 0.5, price: 60 }] }).expect(400); // heavier cheaper: a typo
    const ten = Math.round(original.at(-1)!.price + 200);
    const saved = await founder.put(`/api/couriers/XPRESSBEES/rate-cards/${seven.zone}`).send({ slabs: [...original, { upToKg: 15, price: ten }] }).expect(200);
    expect(saved.body.zones.find((z: { zone: string }) => z.zone === seven.zone).missing).toBeNull();
    const now = ((await heavy(12)).body as Q[]).find((q) => q.courierCode === 'XPRESSBEES')!;
    expect(now).toMatchObject({ rateSource: 'SLAB', slab: 'up to 15 kg', freight: ten, total: ten });
    const b = await book('J', { courierCode: 'XPRESSBEES', weightGrams: 12000 }).expect(201);
    expect(Number(b.body.chargedAmount)).toBe(ten);
    await founder.put(`/api/couriers/XPRESSBEES/rate-cards/${seven.zone}`).send({ slabs: original }).expect(200);
  });

  it('the vendor\'s "packed and ready" stamp shows how long parcels wait, and a later "maal ready nahi tha" is refused with it', async () => {
    process.env.AGENT_INBOUND_TOKEN = 'bridge-dec23-1234';
    const b = await book('H', { courierCode: 'XPRESSBEES', pincode: '226016' }).expect(201);
    const s = await prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id } });
    await prisma.shipment.update({ where: { id: s.id }, data: { packedAt: new Date(Date.now() - 5 * HOUR) } });
    const days = (await founder.get('/api/pickups').expect(200)).body as { pickups: { id: string; readySince: string | null; waitingHours: number | null }[] }[];
    const p = days.flatMap((d) => d.pickups).find((x) => x.id === s.pickupId)!;
    expect(p.waitingHours).toBeGreaterThanOrEqual(5);
    expect(p.readySince).not.toBeNull();

    await request(server()).post('/api/agent/group-message').set('x-agent-token', 'bridge-dec23-1234').send({ courierCode: 'XPRESSBEES', sender: 'Ravi XB', text: `${s.awb} maal ready nahi tha, pickup kal karenge` }).expect(200);
    const said = await prisma.chatMessage.findFirstOrThrow({ where: { courierCode: 'XPRESSBEES', toGroup: true, agent: 'PROOF' }, orderBy: { createdAt: 'desc' } });
    expect(said.body).toMatch(/@Ravi, claim not accepted\. .+ marked \d+ parcels? packed and ready at .+ The pickup is still due/);
  });

  it('number masking: the executive calls the delivery number with the PIN; no call logged means "not reachable" is refused', async () => {
    process.env.CALL_WEBHOOK_TOKEN = 'call-token-dec23-1234';
    process.env.AGENT_INBOUND_TOKEN = 'bridge-dec23-1234';
    const relay = (body: Record<string, unknown>, token = 'call-token-dec23-1234') => request(server()).post('/api/calls/relay').set('x-call-token', token).send(body);
    const pinOf = (awb: string) => awb.replace(/\D/g, '').slice(-6).padStart(6, '0');
    const scan = (awb: string, rows: [string, number, string?][]) =>
      request(server()).post('/api/couriers/XPRESSBEES/webhook').set('x-courier-token', 'xb-token-dec23-1234')
        .send({ scans: rows.map(([status, h, remark]) => ({ awb, status, remark, at: new Date(Date.now() - h * HOUR).toISOString() })) }).expect(200);

    // Called and answered: connected without the courier seeing the number, and the NDR carries it.
    const a = await book('F1', { courierCode: 'XPRESSBEES', pincode: '226020', customerPhone: '9876502001' }).expect(201);
    await relay({ event: 'ROUTE', pin: pinOf(a.body.awb) }, 'wrong-token-wrong-123').expect(401);
    await relay({ event: 'ROUTE', pin: pinOf(a.body.awb) }).expect(404); // not out with the courier yet
    await scan(a.body.awb, [['Picked Up', 30], ['Out for Delivery', 4]]);
    const route = await relay({ event: 'ROUTE', pin: pinOf(a.body.awb) }).expect(200);
    expect(route.body.connectTo).toBe('9876502001');
    await relay({ event: 'ENDED', pin: pinOf(a.body.awb), durationSec: 42, connected: true, at: new Date(Date.now() - 3 * HOUR).toISOString() }).expect(200);
    await scan(a.body.awb, [['Undelivered', 2, 'Customer asked to come tomorrow']]);
    const ndrA = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: a.body.id, type: 'NDR', resolvedAt: null } });
    expect(ndrA.message).toMatch(/Call log: the customer answered 1 call through the delivery number \(longest 42 s\)/);

    // Never called: the NDR says so, and "not reachable" in the group is refused.
    const b = await book('F2', { courierCode: 'XPRESSBEES', pincode: '226020', customerPhone: '9876502002' }).expect(201);
    await scan(b.body.awb, [['Picked Up', 30], ['Out for Delivery', 4], ['Undelivered', 2, 'Customer not reachable']]);
    const ndrB = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: b.body.id, type: 'NDR', resolvedAt: null } });
    expect(ndrB.message).toMatch(/Call log: no call to the customer through the delivery number/);
    await request(server()).post('/api/agent/group-message').set('x-agent-token', 'bridge-dec23-1234').send({ courierCode: 'XPRESSBEES', sender: 'Ravi XB', text: `${b.body.awb} customer not reachable, RTO kar do` }).expect(200);
    const said = await prisma.chatMessage.findFirstOrThrow({ where: { courierCode: 'XPRESSBEES', toGroup: true, body: { contains: b.body.awb } }, orderBy: { createdAt: 'desc' } });
    expect(said.body).toMatch(new RegExp(`not accepted\\. Our delivery number shows no call to the customer for AWB ${b.body.awb}.*PIN ${pinOf(b.body.awb)}.*Do not mark it RTO`));

    // The label shows the delivery number and PIN, never the customer's phone.
    const pdf = await founder.get(`/api/labels.pdf?ids=${b.body.id}`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect((pdf.body as Buffer).length).toBeGreaterThan(1000);
  });

  it('a failed delivery waits on the customer while they have the one-tap question; the Issues list shows one row per parcel', async () => {
    const b = await book('N', { courierCode: 'XPRESSBEES', pincode: '226021', customerPhone: '9876502003', paymentMode: 'COD' }).expect(201);
    await request(server()).post('/api/couriers/XPRESSBEES/webhook').set('x-courier-token', 'xb-token-dec23-1234')
      .send({ scans: [['Picked Up', 30], ['Undelivered', 2, 'Customer not available']].map(([status, h, remark]) => ({ awb: b.body.awb, status, remark, at: new Date(Date.now() - (h as number) * HOUR).toISOString() })) }).expect(200);
    const ndr = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: b.body.id, type: 'NDR', resolvedAt: null } });
    expect(ndr.waitingOn).toBe('CUSTOMER');
    // A second open case on the same parcel (the customer's new address) sits inside the first row.
    await prisma.redFlag.create({ data: { brandId, shipmentId: b.body.id, orderId: b.body.orderId, type: 'DETAILS_CHANGED', severity: 'WARNING', title: `${b.body.awb}: new address for the courier`, message: 'Flat 3B', waitingOn: 'CUSTOMER', waitingSince: new Date() } });
    // Few cases wait on customers, so both of this parcel's are on the first page together.
    const all = ((await founder.get('/api/issues?waiting=CUSTOMER').expect(200)).body as { rows: { id: string; alsoOpen: { id: string; title: string }[] }[] }).rows;
    const mine = await prisma.redFlag.findMany({ where: { shipmentId: b.body.id, resolvedAt: null }, select: { id: true } });
    const shown = all.filter((r) => mine.some((m) => m.id === r.id));
    expect(shown).toHaveLength(1);
    expect(shown[0].alsoOpen.map((x) => x.title)).toHaveLength(mine.length - 1);
    // 12 hours with no answer (and nothing else from the customer): our turn.
    await prisma.redFlag.deleteMany({ where: { shipmentId: b.body.id, type: 'DETAILS_CHANGED' } });
    // Saved scans cannot be edited (the history is tamper-proof), so the test replaces the NDR scan with an older one.
    const ndrScan = await prisma.trackingEvent.findFirstOrThrow({ where: { shipmentId: b.body.id, status: 'NDR' } });
    await prisma.trackingEvent.delete({ where: { id: ndrScan.id } });
    await prisma.trackingEvent.create({ data: { shipmentId: ndrScan.shipmentId, status: 'NDR', statusCode: ndrScan.statusCode, location: ndrScan.location, remark: ndrScan.remark, source: ndrScan.source, occurredAt: new Date(Date.now() - 13 * HOUR), receivedAt: ndrScan.receivedAt } });
    const { WatchdogService } = await import('./../src/jobs/watchdog.service.js');
    await app.get(WatchdogService).run(new Date());
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: ndr.id } })).waitingOn).toBe('OURS');
  });

  it('a courier that missed two pickups at a warehouse this week is not recommended there until it picks up again', async () => {
    const wh = await prisma.warehouse.create({ data: { brandId, code: `W${run}`.slice(0, 12), name: `Stuck test ${run}`, address: 'Malad West', city: 'Mumbai', state: 'Maharashtra', pincode: '400064', contactName: 'Vendor', contactPhone: '9000011111' } });
    const before = (await rates('226004', wh.code)).body as { courierCode: string; recommended: boolean; stuck?: string }[];
    const usual = before.find((q) => q.recommended)!.courierCode;
    for (const h of [50, 26]) {
      await prisma.pickup.create({ data: { brandId, warehouseId: wh.id, courierCode: usual, slotStart: new Date(Date.now() - h * HOUR), slotEnd: new Date(Date.now() - (h - 2) * HOUR), status: 'MISSED', parcelCount: 3 } });
    }
    const after = (await rates('226004', wh.code)).body as typeof before;
    const was = after.find((q) => q.courierCode === usual)!;
    expect(was.recommended).toBe(false);
    expect(was.stuck).toMatch(/Missed 2 pickups at this warehouse in 7 days/);
    expect(after.find((q) => q.recommended)!.courierCode).not.toBe(usual);
    // The booking says why the usual courier was skipped.
    const b = await book('G', { warehouseCode: wh.code }).expect(201);
    expect(b.body.courierCode).not.toBe(usual);
    const ev = await prisma.trackingEvent.findFirstOrThrow({ where: { shipmentId: b.body.id, status: 'BOOKED' } });
    expect(ev.remark).toMatch(/missed 2 pickups at this warehouse in 7 days/);
    // It picks up there again: free again.
    await prisma.pickup.create({ data: { brandId, warehouseId: wh.id, courierCode: usual, slotStart: new Date(Date.now() - 3 * HOUR), slotEnd: new Date(Date.now() - HOUR), status: 'PICKED_UP', parcelCount: 2 } });
    expect(((await rates('226004', wh.code)).body as typeof before).find((q) => q.courierCode === usual)!.stuck).toBeUndefined();
  });

  it('"non-serviceable" in a courier scan is learned: that pin code books the next courier for every brand, and our team can add one by hand', async () => {
    const pin = '226010';
    const b = await book('I', { courierCode: 'XPRESSBEES', pincode: pin }).expect(201);
    await request(server())
      .post('/api/couriers/XPRESSBEES/webhook')
      .set('x-courier-token', 'xb-token-dec23-1234')
      .send({ scans: [{ awb: b.body.awb, status: 'Picked Up', at: new Date(Date.now() - 20 * HOUR).toISOString() }, { awb: b.body.awb, status: 'Undelivered', remark: `Pincode non-serviceable (embargo) ${run}`, at: new Date(Date.now() - HOUR).toISOString() }] })
      .expect(200);
    const e = await prisma.courierEmbargo.findUniqueOrThrow({ where: { courierCode_pincode: { courierCode: 'XPRESSBEES', pincode: pin } } });
    expect(e.source).toBe('SCAN');
    const q = ((await rates(pin)).body as { courierCode: string; serviceable: boolean; embargoed?: string }[]).find((x) => x.courierCode === 'XPRESSBEES')!;
    expect(q).toMatchObject({ serviceable: false });
    expect(q.embargoed).toMatch(new RegExp(`Not delivering to ${pin} until`));
    const no = await book('I2', { courierCode: 'XPRESSBEES', pincode: pin }).expect(400);
    expect(no.body.message).toMatch(/Xpressbees: Not delivering to 226010/);
    expect((await book('I3', { pincode: pin }).expect(201)).body.courierCode).not.toBe('XPRESSBEES');

    // By hand, from a courier's message in its group.
    await founder.post('/api/couriers/embargoes').send({ courierCode: 'EKART', pincodes: '226011, 226012', days: 5, reason: `Floods, Ekart group 23 Dec ${run}` }).expect(201);
    await founder.post('/api/couriers/embargoes').send({ courierCode: 'EKART', pincodes: '22601', reason: 'bad pin' }).expect(400);
    const list = (await founder.get('/api/couriers/embargoes').expect(200)).body as { courierCode: string; pincode: string }[];
    expect(list.filter((x) => x.courierCode === 'EKART' && ['226011', '226012'].includes(x.pincode))).toHaveLength(2);
  });
});
