import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { CouriersService } from './../src/couriers/couriers.service.js';
import { ReachService } from './../src/jobs/reach.service.js';
import { WatchdogService } from './../src/jobs/watchdog.service.js';
import { RoomService } from './../src/agent/room.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { brandContext } from './../src/common/brand-context.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-dec24-1234';
const run = `M${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('24 Dec: couriers cannot keep our money (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let brandId: string;
  const server = () => app.getHttpServer();
  const inBrand = <T>(fn: () => Promise<T>) => brandContext.run({ brandId }, fn);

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
    await app.get(CouriersService).simulateFailure('SHADOWFAX', null);
    await app.close();
  });

  const parcel = { customerName: 'Pooja Verma', customerPhone: '9876501234', addressLine: 'House 12, Gali 4, Rajendra Nagar', city: 'Lucknow', paymentMode: 'PREPAID', orderValue: 999, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8 };
  const book = (n: string, extra: Record<string, unknown> = {}) =>
    founder.post('/api/shipments').send({ ...parcel, orderNumber: `E2E-${run}-${n}`, idempotencyKey: `e2e-${run}-${n}`, pincode: '226004', warehouseCode: 'WHFQFV', ...extra });

  it('a parcel worth ₹50,000 or more books only with its e-way bill; a store order without one is held, then books once it is added', async () => {
    const big = { orderValue: 62000 };
    const no = await book('E1', big).expect(400);
    expect(no.body.message).toMatch(/need an e-way bill \(GST rule\)/);
    await book('E1', { ...big, ewayBill: '1234' }).expect(400);
    const ok = await book('E1', { ...big, ewayBill: '351234567890' }).expect(201);
    expect((await prisma.order.findFirstOrThrow({ where: { orderNumber: `E2E-${run}-E1` } })).ewayBill).toBe('351234567890');
    expect(ok.body.awb).toBeTruthy();

    // From the store: held with a case, not booked.
    process.env.AUTO_BOOK = 'on';
    const r = await request(server())
      .post('/api/orders/inbound')
      .set('x-order-token', 'order-token-dec24-1234')
      .send({ orderNumber: `${run}-E2`, customerName: 'Arjun Rao', customerPhone: '9812300024', addressLine: 'Flat 4B, Lake View Towers, Powai', city: 'Mumbai', state: 'Maharashtra', pincode: '400076', paymentMode: 'PREPAID', orderValue: 75000, warehouseCode: 'WHFQFV' })
      .expect(200);
    expect(r.body.result).toMatch(/needs an e-way bill/);
    const flag = await prisma.redFlag.findFirstOrThrow({ where: { orderId: r.body.orderId, type: 'EWAY_BILL_MISSING', resolvedAt: null } });
    expect(flag.waitingOn).toBe('OURS');
    await founder.patch(`/api/orders/${r.body.orderId}`).send({ ewayBill: '351234567891' }).expect(200);
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: flag.id } })).outcome).toBe('E-way bill added');
    const { InboundService } = await import('./../src/inbound/inbound.service.js');
    expect(await inBrand(() => app.get(InboundService).bookConfirmed())).toBeGreaterThanOrEqual(1);
    delete process.env.AUTO_BOOK;
    expect(await prisma.shipment.count({ where: { orderId: r.body.orderId, status: { not: 'CANCELLED' } } })).toBe(1);
  });

  it('every quote carries the courier claim limit; a booking above it says to insure', async () => {
    const q = await founder.post('/api/couriers/rates').send({ originPincode: '400064', destinationPincode: '226004', weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, paymentMode: 'PREPAID', codAmount: 0 }).expect(201);
    expect((q.body as { liabilityCap?: number }[]).every((x) => typeof x.liabilityCap === 'number' && x.liabilityCap > 0)).toBe(true);
    const b = await book('CAP', { orderValue: 25000, courierCode: 'DELHIVERY' }).expect(201);
    const ev = await prisma.trackingEvent.findFirstOrThrow({ where: { shipmentId: b.body.id, status: 'BOOKED' } });
    expect(ev.remark).toMatch(/above Delhivery's ₹[\d,]+ claim limit: insure parcels like this/);
  });

  it('a courier invoice is checked line by line: only the right amount is approved, wrong lines held in one case, promised credit matched', async () => {
    const a = await book('I1', { courierCode: 'XPRESSBEES' }).expect(201);
    const c = await book('I2', { courierCode: 'XPRESSBEES' }).expect(201);
    const cancelled = await book('I3', { courierCode: 'XPRESSBEES' }).expect(201);
    await prisma.shipment.update({ where: { id: cancelled.body.id }, data: { status: 'CANCELLED' } });
    const freight = Number((await prisma.shipment.findUniqueOrThrow({ where: { id: a.body.id } })).chargedAmount);
    // Xpressbees promised a ₹120 credit note last month.
    const credit = await prisma.redFlag.create({
      data: { brandId, courierCode: 'XPRESSBEES', type: 'CREDIT_NOTE_PENDING', severity: 'WARNING', title: `Credit ₹120 ${run}`, message: 'Credit for late pickups', amount: 120, waitingOn: 'COURIER', createdAt: new Date() },
    });
    const csv = [
      'AWB,Type,Amount',
      `${a.body.awb},FREIGHT,${freight}`, // right
      `${c.body.awb},FREIGHT,${freight + 40}`, // above the booked rate
      `${a.body.awb},FREIGHT,${freight}`, // twice
      `${cancelled.body.awb},FREIGHT,${freight}`, // cancelled before pickup
      `${a.body.awb},COD,25`, // prepaid order
      `${c.body.awb},RTO,${freight}`, // not returned
      'XB9999999999,FREIGHT,70', // not ours
      `${a.body.awb},CREDIT,-120`, // the promised credit
    ].join('\n');
    const r = await founder.post('/api/invoices/XPRESSBEES').send({ number: `XB-${run}`, csv }).expect(201);
    const held = (r.body.lines as { status: string; reason: string }[]).filter((l) => l.status === 'HELD').map((l) => l.reason);
    expect(held).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/booked at ₹/),
        'Billed twice in this invoice',
        'Cancelled before pickup: nothing to pay',
        'Prepaid order: no COD fee',
        expect.stringMatching(/^Not returned/),
        'Not a Xpressbees parcel of ours',
      ]),
    );
    expect(held).toHaveLength(6);
    const billed = freight * 5 + 40 + 25 + 70;
    expect(r.body.billed).toBeCloseTo(billed, 2);
    expect(r.body.credits).toBe(120);
    // Pay: the right freight line, plus the booked rate for the overbilled one, minus the credit.
    expect(r.body.approved).toBeCloseTo(freight * 2 - 120, 2);
    const mismatch = await prisma.redFlag.findFirstOrThrow({ where: { type: 'INVOICE_MISMATCH', title: { contains: `XB-${run}` } } });
    expect(mismatch).toMatchObject({ waitingOn: 'COURIER', courierCode: 'XPRESSBEES' });
    expect(Number(mismatch.amount)).toBeCloseTo(r.body.held, 2);
    expect(await prisma.redFlag.findUniqueOrThrow({ where: { id: credit.id } })).toMatchObject({ outcome: 'Adjusted in the invoice' });
    // The same invoice twice: refused. A freight line already paid in an earlier invoice: held.
    await founder.post('/api/invoices/XPRESSBEES').send({ number: `XB-${run}`, csv }).expect(409);
    const next = await founder.post('/api/invoices/XPRESSBEES').send({ number: `XB-${run}-2`, lines: [{ awb: a.body.awb, kind: 'FREIGHT', amount: freight }] }).expect(201);
    expect(next.body.lines[0].reason).toBe(`Already billed in invoice XB-${run}`);
    const list = await founder.get('/api/invoices').expect(200);
    expect(list.body.some((i: { number: string }) => i.number === `XB-${run}`)).toBe(true);
  });

  it("a weight charge reaches the brand's wallet only once a person decides the dispute", async () => {
    const before = await prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { billing: true } });
    await prisma.brand.update({ where: { id: brandId }, data: { billing: true } });
    try {
      const lost = await book('W1', { courierCode: 'BLUEDART' }).expect(201);
      const won = await book('W2', { courierCode: 'BLUEDART' }).expect(201);
      await founder.post('/api/weight/import').send({ csv: `AWB,Billed weight,Extra\n${lost.body.awb},2.5,80\n${won.body.awb},2.5,80` }).expect(201);
      const entries = () => prisma.walletEntry.count({ where: { shipmentId: { in: [lost.body.id, won.body.id] }, kind: 'WEIGHT_EXTRA' } });
      expect(await entries()).toBe(0);
      const f1 = await prisma.redFlag.findFirstOrThrow({ where: { type: 'WEIGHT_DISPUTE', shipmentId: lost.body.id } });
      const f2 = await prisma.redFlag.findFirstOrThrow({ where: { type: 'WEIGHT_DISPUTE', shipmentId: won.body.id } });
      await founder.post(`/api/issues/${f2.id}/act`).send({ kind: 'resolve', outcome: 'Dispute won', faultParty: 'COURIER', note: `BD-REF-${run}` }).expect(200);
      expect(await entries()).toBe(0);
      await founder.post(`/api/issues/${f1.id}/act`).send({ kind: 'resolve', outcome: 'Dispute lost', faultParty: 'NONE', note: `BD-REF-${run}-L` }).expect(200);
      const e = await prisma.walletEntry.findFirstOrThrow({ where: { shipmentId: lost.body.id, kind: 'WEIGHT_EXTRA' } });
      expect(Number(e.amount)).toBe(-80);
    } finally {
      await prisma.brand.update({ where: { id: brandId }, data: { billing: before.billing } });
    }
  });

  it("the claim clock sets each claim's deadline from the courier's window and warns two days before it closes", async () => {
    const b = await book('C1', { courierCode: 'EKART' }).expect(201);
    const now = new Date();
    const f = await prisma.redFlag.create({ data: { brandId, shipmentId: b.body.id, courierCode: 'EKART', type: 'RTO_DAMAGED', severity: 'WARNING', title: `Damaged ${run}`, message: 'Box crushed', waitingOn: 'COURIER', createdAt: now } });
    await inBrand(() => app.get(WatchdogService).run(now));
    const set = await prisma.redFlag.findUniqueOrThrow({ where: { id: f.id } });
    expect(set.claimBy).toBeTruthy();
    expect(await prisma.issueEvent.count({ where: { flagId: f.id, body: { startsWith: 'Claim with the courier by' } } })).toBe(1);
    const late = new Date(set.claimBy!.getTime() - DAY);
    await inBrand(() => app.get(WatchdogService).run(late));
    expect(await prisma.redFlag.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ severity: 'CRITICAL' });
    expect(await prisma.issueEvent.count({ where: { flagId: f.id, body: { startsWith: 'Claim window closes' } } })).toBe(1);
    const row = await founder.get(`/api/issues/${f.id}`).expect(200);
    expect(row.body.claimBy).toBeTruthy();
  });

  it('a returned box far lighter than it left opens a claim at check-in; a customer return like it gets no refund', async () => {
    const b = await book('R1', { courierCode: 'SHADOWFAX', weightGrams: 1000 }).expect(201);
    await prisma.shipment.update({ where: { id: b.body.id }, data: { status: 'RTO_DELIVERED' } });
    const r = await founder.post(`/api/rto/${b.body.id}/check-in`).send({ condition: 'OK', weightGrams: 180 }).expect(201);
    expect(r.body).toMatchObject({ short: true, claim: true });
    const f = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: b.body.id, type: 'RETURN_SHORT' } });
    expect(f.title).toMatch(/came back 18% of its weight: claim ₹999 from Shadowfax/);
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id } })).returnWeightG).toBe(180);
    // A normal weight is just checked in.
    const ok = await book('R2', { courierCode: 'SHADOWFAX', weightGrams: 1000 }).expect(201);
    await prisma.shipment.update({ where: { id: ok.body.id }, data: { status: 'RTO_DELIVERED' } });
    expect((await founder.post(`/api/rto/${ok.body.id}/check-in`).send({ condition: 'OK', weightGrams: 950 }).expect(201)).body.short).toBe(false);
  });

  it('the morning check finds a broken courier login before the bookings; it closes itself once it works', async () => {
    const couriers = app.get(CouriersService);
    await couriers.simulateFailure('SHADOWFAX', 'Courier authentication failed');
    const res = await founder.post('/api/couriers-connection/check').expect(201);
    expect(res.body.find((c: { code: string }) => c.code === 'SHADOWFAX')).toMatchObject({ ok: false, note: 'Courier authentication failed' });
    expect(res.body.find((c: { code: string }) => c.code === 'DELHIVERY').ok).toBe(true);
    const f = await prisma.redFlag.findFirstOrThrow({ where: { brandId, type: 'COURIER_DOWN', courierCode: 'SHADOWFAX', resolvedAt: null } });
    expect(f.title).toBe('Shadowfax connection failed the morning check');
    const status = await founder.get('/api/couriers-connection').expect(200);
    expect(status.body.find((c: { code: string }) => c.code === 'SHADOWFAX')).toMatchObject({ ok: false });
    await couriers.simulateFailure('SHADOWFAX', null);
    await founder.post('/api/couriers-connection/check').expect(201);
    expect(await prisma.redFlag.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ outcome: 'Bookings unblocked' });
  });

  it('group messages WhatsApp did not deliver go to the courier contacts by email', async () => {
    const contact = await prisma.courierContact.create({ data: { brandId, courierCode: 'PIKNDEL', name: `Ravi ${run}`, phone: '9811100024', email: `ravi.${run.toLowerCase()}@example.com`, role: 'HUB' } });
    const at = new Date(Date.now() - 30 * 60_000);
    await app.get(RoomService).post(brandId, 'PIKNDEL', 'CHASER', `Pickup at Star India still pending ${run}`, { toGroup: true, at });
    await prisma.chatMessage.updateMany({ where: { body: { contains: run }, courierCode: 'PIKNDEL' }, data: { outbox: 'PANEL' } });
    const sent = await inBrand(() => app.get(ReachService).emailWhenWhatsAppDown(new Date()));
    expect(sent).toBeGreaterThanOrEqual(1);
    const mail = await prisma.notification.findFirstOrThrow({ where: { to: contact.email!, kind: 'COURIER_EMAIL_FALLBACK' } });
    expect(mail.channel).toBe('EMAIL');
    expect(mail.body).toContain(`Pickup at Star India still pending ${run}`);
    expect(await prisma.chatMessage.count({ where: { body: { contains: run }, outbox: 'EMAILED' } })).toBe(1);
  });

  it('the agent calls a courier person by the name on our contact list, not by number or company', async () => {
    const room = app.get(RoomService);
    await prisma.courierContact.create({ data: { brandId, courierCode: 'BLITZ', name: `Suresh Kumar`, phone: '+91 98111 00025', role: 'HUB' } });
    expect(await room.personName(brandId, 'BLITZ', '+919811100025')).toBe('Suresh');
    expect(await room.personName(brandId, 'BLITZ', 'Blitz Hub Ops')).toBe('team');
    expect(await room.personName(brandId, 'BLITZ', '+91 90000 11111')).toBe('team');
    expect(await room.personName(brandId, 'BLITZ', 'Meena')).toBe('Meena');
  });

  it('a closed case can be reopened by the person who raised it, with what is still wrong', async () => {
    const raised = await founder.post('/api/issues').send({ type: 'OTHER', courierCode: 'BLITZ', title: `Label printer ${run}`, body: 'Labels print blank' }).expect(201);
    const id = raised.body.id as string;
    const d = await founder.get(`/api/issues/${id}`).expect(200);
    await founder.post(`/api/issues/${id}/act`).send({ kind: 'resolve', outcome: d.body.outcomes[0], faultParty: 'NONE', note: `REF-${run}` }).expect(200);
    await founder.post(`/api/issues/${id}/act`).send({ kind: 'reopen', reason: 'no' }).expect(400);
    const r = await founder.post(`/api/issues/${id}/act`).send({ kind: 'reopen', reason: 'Still printing blank labels this morning' }).expect(200);
    expect(r.body).toMatchObject({ open: true, waitingOn: 'OURS' });
    expect(r.body.events.some((e: { kind: string; body: string }) => e.kind === 'REOPENED' && e.body.includes('Still printing blank'))).toBe(true);
  });

  it('a customer request gets a reference at once and an update within 48 hours, or it goes to the manager', async () => {
    const b = await book('Q1').expect(201);
    const order = await prisma.order.findFirstOrThrow({ where: { orderNumber: `E2E-${run}-Q1` } });
    const opened = new Date(Date.now() - 49 * HOUR);
    const f = await prisma.redFlag.create({ data: { brandId, orderId: order.id, shipmentId: b.body.id, type: 'CUSTOMER_QUESTION', severity: 'WARNING', title: `Question ${run}`, message: 'Where is it', waitingOn: 'OURS', createdAt: opened } });
    await prisma.issueEvent.create({ data: { flagId: f.id, kind: 'MESSAGE', actorName: 'Pooja Verma (customer)', actorParty: 'CUSTOMER', body: 'Where is it', via: 'TRACKING_PAGE', createdAt: opened } });
    await inBrand(() => app.get(WatchdogService).customerPromise(brandId, new Date()));
    expect(await prisma.redFlag.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ severity: 'CRITICAL' });
    const sms = await prisma.notification.findFirstOrThrow({ where: { kind: 'CUSTOMER_CASE_UPDATE', dedupeKey: `case-48h:${f.id}` } });
    expect(sms.body).toContain(`C-${f.id.slice(-6).toUpperCase()}`);
    // Once only.
    await inBrand(() => app.get(WatchdogService).customerPromise(brandId, new Date()));
    expect(await prisma.issueEvent.count({ where: { flagId: f.id, kind: 'CUSTOMER_UPDATE' } })).toBe(1);
  });
});
