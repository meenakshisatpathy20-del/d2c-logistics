import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { WatchdogService } from './../src/jobs/watchdog.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-test-1234';
const run = Date.now().toString(36);
const slug = `pay-${run}`;
const brandToken = 'pay-order-token-1234567';
process.env[`ORDER_WEBHOOK_TOKEN_${slug.toUpperCase().replace(/-/g, '_')}`] = brandToken;
process.env.COURIER_WEBHOOK_TOKEN_XPRESSBEES = 'xb-token-dec10-1234';

describe('Brand wallet, COD payout and the warehouse check of returned parcels (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let brand: Awaited<ReturnType<typeof signedIn>>;
  let brandId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
    const b = await founder
      .post('/api/settings/brands')
      .send({ name: 'Pay Brand', slug, adminName: 'Kiran', adminEmail: `kiran.${run}@pay.test`, adminPhone: '9812377099', adminPassword: 'Pay2026pass', platformFee: 10 })
      .expect(201);
    brandId = b.body.id;
    brand = await signedIn(app.getHttpServer(), `kiran.${run}@pay.test`, 'Pay2026pass');
    await brand
      .post('/api/settings/warehouses')
      .send({ code: 'PAY1', name: 'Pay Brand Pune', address: 'Plot 4, Hinjewadi Phase 1', city: 'Pune', state: 'Maharashtra', pincode: '411057', contactName: 'Amit', contactPhone: '9812377098' })
      .expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  const order = (n: string, phone = '9812377001') => ({
    orderNumber: n,
    customerName: 'Neha',
    customerPhone: phone,
    addressLine: 'Flat 9, Sunrise Towers, Baner Road',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411045',
    paymentMode: 'COD',
    orderValue: 799,
    items: [{ name: 'Face serum', qty: 1, price: 799 }],
  });
  const storeOrder = async (n: string) =>
    (await request(app.getHttpServer()).post('/api/orders/inbound').set('x-brand', slug).set('x-order-token', brandToken).send({ ...order(n), warehouseCode: 'PAY1' }).expect(200)).body.orderId as string;
  const scans = (awb: string, list: Array<[string, number]>) =>
    request(app.getHttpServer())
      .post('/api/couriers/XPRESSBEES/webhook')
      .set('x-courier-token', 'xb-token-dec10-1234')
      .send({ scans: list.map(([status, hoursAgo]) => ({ awb, status, at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString() })) })
      .expect(200);

  it('a short wallet never stops a packed order: it ships on grace credit and a recharge case opens; past the grace it stops with the exact amount', async () => {
    const id0 = await storeOrder(`PB-${run}-0`);
    await brand.post(`/api/orders/${id0}/book`).send({ courierCode: 'XPRESSBEES' }).expect(201);
    const low = await prisma.redFlag.findFirstOrThrow({ where: { brandId, type: 'WALLET_LOW', resolvedAt: null } });
    expect(low.title).toMatch(/Wallet at ₹-[\d.]+: shipping on grace credit/);
    expect(low.severity).toBe('CRITICAL');
    // The grace used up: booking stops and says exactly how much to add.
    await prisma.brand.update({ where: { id: brandId }, data: { graceCredit: 0 } });
    const no = await brand.post(`/api/orders/${await storeOrder(`PB-${run}-00`)}/book`).send({ courierCode: 'XPRESSBEES' }).expect(400);
    expect(no.body.message).toMatch(/Wallet balance ₹-[\d.]+ is not enough for this parcel's ₹[\d.]+ .*Add at least ₹[\d.]+ to book/);
    await brand.post(`/api/orders/${id0}/cancel`).send({ scope: 'shipment', reason: 'Wallet test' }).expect(201);
    await prisma.brand.update({ where: { id: brandId }, data: { graceCredit: 1000 } });
  });

  it('our team adds the transfer; each parcel is charged freight + fee, and given back if cancelled', async () => {
    const id = await storeOrder(`PB-${run}-1`);

    await brand.post(`/api/billing/brands/${brandId}/recharge`).send({ amount: 500, reference: `UTR${run}` }).expect(403); // a brand cannot top itself up
    await founder.post(`/api/billing/brands/${brandId}/recharge`).send({ amount: 500, reference: `UTR${run}` }).expect(200);
    await founder.post(`/api/billing/brands/${brandId}/recharge`).send({ amount: 500, reference: `UTR${run}` }).expect(400); // same transfer twice

    const b = await brand.post(`/api/orders/${id}/book`).send({ courierCode: 'XPRESSBEES' }).expect(201);
    const charged = Number(b.body.chargedAmount) + 10;
    let w = (await brand.get('/api/billing/wallet').expect(200)).body;
    expect(w.balance).toBeCloseTo(500 - charged, 2);
    expect(w.entries[0]).toMatchObject({ kind: 'SHIPMENT', amount: -charged });

    await brand.post(`/api/orders/${id}/cancel`).send({ scope: 'shipment', reason: 'Customer changed address' }).expect(201);
    w = (await brand.get('/api/billing/wallet').expect(200)).body;
    expect(w.balance).toBeCloseTo(500, 2);
    expect(w.entries[0]).toMatchObject({ kind: 'CANCEL_REFUND', amount: charged });
  });

  it('COD is paid out to the brand only after the courier has paid us, never more', async () => {
    const id = await storeOrder(`PB-${run}-2`);
    const b = await brand.post(`/api/orders/${id}/book`).send({ courierCode: 'XPRESSBEES' }).expect(201);
    await scans(b.body.awb, [['Picked Up', 30], ['In Transit', 10], ['Delivered', 1]]);
    let cod = (await brand.get('/api/billing/wallet').expect(200)).body.cod;
    expect(cod).toMatchObject({ collected: 799, withCourier: 799, payable: 0 });
    await founder.post(`/api/billing/brands/${brandId}/cod-payout`).send({ amount: 799, method: 'BANK', reference: `NEFT${run}` }).expect(400);

    // The courier's remittance for that parcel reaches us.
    await prisma.codRemittance.create({ data: { brandId, courierCode: 'XPRESSBEES', awb: b.body.awb, shipmentId: b.body.id, amount: 799, reference: `XB-REM-${run}`, remittedAt: new Date() } });
    cod = (await brand.get('/api/billing/wallet').expect(200)).body.cod;
    expect(cod).toMatchObject({ withCourier: 0, received: 799, payable: 799 });
    await founder.post(`/api/billing/brands/${brandId}/cod-payout`).send({ amount: 900, method: 'WALLET' }).expect(400);
    await founder.post(`/api/billing/brands/${brandId}/cod-payout`).send({ amount: 300, method: 'BANK' }).expect(400); // a bank transfer needs its UTR
    const before = (await brand.get('/api/billing/wallet').expect(200)).body.balance;
    const paid = await founder.post(`/api/billing/brands/${brandId}/cod-payout`).send({ amount: 799, method: 'WALLET' }).expect(200);
    expect(paid.body).toMatchObject({ paidOut: 799, payable: 0 });
    expect(paid.body.wallet.balance).toBeCloseTo(before + 799, 2);

    const all = (await founder.get('/api/billing/brands').expect(200)).body;
    expect(all.find((x: { slug: string }) => x.slug === slug)).toMatchObject({ parcels30d: 3, platformFee: 10 }) // the grace-credit parcel too (booked, then cancelled);
    await brand.get('/api/billing/brands').expect(403);
  });

  it('a parcel the courier says is back is checked in at the warehouse; damaged becomes a claim on the courier', async () => {
    const r = await request(app.getHttpServer()).post('/api/orders/inbound').set('x-order-token', 'order-token-test-1234').send({ ...order(`RTO-${run}`, '9812377002'), warehouseCode: 'WHFQFV' }).expect(200);
    const b = await founder.post(`/api/orders/${r.body.orderId}/book`).send({ courierCode: 'XPRESSBEES' }).expect(201);
    await scans(b.body.awb, [['Picked Up', 200], ['RTO Initiated', 150], ['RTO Delivered', 72]]);

    // 2 days after "returned" with nobody checking it in: an urgent issue.
    await app.get(WatchdogService).run(new Date());
    const flag = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: b.body.id, type: 'RTO_NOT_RECEIVED', resolvedAt: null } });
    expect(flag.severity).toBe('CRITICAL');

    const list = (await founder.get('/api/rto').expect(200)).body;
    expect(list.rows.find((x: { awb: string }) => x.awb === b.body.awb)).toMatchObject({ status: 'BACK', value: 799 });
    await founder.post(`/api/rto/${b.body.id}/check-in`).send({ condition: 'DAMAGED' }).expect(400); // say what was wrong
    const done = await founder.post(`/api/rto/${b.body.id}/check-in`).send({ condition: 'DAMAGED', note: 'Box crushed, serum bottle broken' }).expect(201);
    expect(done.body).toMatchObject({ claim: true });
    expect((await prisma.redFlag.findUniqueOrThrow({ where: { id: flag.id } })).outcome).toMatch(/Checked in: came back damaged/);
    const claim = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: b.body.id, type: 'RTO_DAMAGED' } });
    expect(claim).toMatchObject({ waitingOn: 'COURIER', severity: 'CRITICAL' });
    expect(claim.title).toContain('claim ₹799 from Xpressbees');
    await founder.post(`/api/rto/${b.body.id}/check-in`).send({ condition: 'OK' }).expect(400); // only once
    // Another brand cannot see or check in our returns.
    expect((await brand.get('/api/rto').expect(200)).body.rows.find((x: { awb: string }) => x.awb === b.body.awb)).toBeUndefined();
    await brand.post(`/api/rto/${b.body.id}/check-in`).send({ condition: 'OK' }).expect(404);
  });
});
