import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-test-1234';
const run = Date.now().toString(36);
const slug = `glow-${run}`;
const brandToken = 'glow-order-token-1234567';
process.env[`ORDER_WEBHOOK_TOKEN_${slug.toUpperCase().replace(/-/g, '_')}`] = brandToken;
process.env.COURIER_WEBHOOK_TOKEN_XPRESSBEES = 'xb-token-brands-1234';
process.env.AGENT_INBOUND_TOKEN = 'bridge-token-brands-1234';
process.env[`SHOPIFY_WEBHOOK_SECRET_${slug.toUpperCase().replace(/-/g, '_')}`] = 'glow-shopify-secret';

describe('A platform for other brands: each brand ships with our couriers and sees only its own data (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;
  let glow: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    founder = await signedIn(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const order = (n: string) => ({
    orderNumber: n,
    customerName: 'Neha',
    customerPhone: '9812366001',
    addressLine: 'Flat 9, Sunrise Towers, Baner Road',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411045',
    paymentMode: 'COD',
    orderValue: 799,
    warehouseCode: 'GLW1',
    items: [{ name: 'Face serum', qty: 1, price: 799 }],
  });

  it('the platform team adds a brand; its admin signs in and adds a warehouse', async () => {
    const b = await founder
      .post('/api/settings/brands')
      .send({ name: 'Glow Box', slug, adminName: 'Riya', adminEmail: `riya.${run}@glowbox.test`, adminPhone: '9812366099', adminPassword: 'Glow2026pass' })
      .expect(201);
    expect(b.body.orderHook.header).toBe(`X-Brand: ${slug}`);
    glow = await signedIn(app.getHttpServer(), `riya.${run}@glowbox.test`, 'Glow2026pass');
    await glow
      .post('/api/settings/warehouses')
      .send({ code: 'GLW1', name: 'Glow Box Pune', address: 'Plot 4, Hinjewadi Phase 1', city: 'Pune', state: 'Maharashtra', pincode: '411057', contactName: 'Amit', contactPhone: '9812366098' })
      .expect(201);
    // Only the platform team adds brands.
    await glow.post('/api/settings/brands').send({ name: 'X', slug: `x-${run}`, adminName: 'Xx', adminEmail: `x.${run}@x.test`, adminPhone: '9812366097', adminPassword: 'Xx2026pass' }).expect(403);
    const list = await founder.get('/api/settings/brands').expect(200);
    expect(list.body.find((x: { slug: string }) => x.slug === slug)).toMatchObject({ team: 2, warehouses: 1 }) // the admin and the warehouse's vendor sign-in;
  });

  it('their store sends orders with their own token; nobody else sees them', async () => {
    const hook = () => request(app.getHttpServer()).post('/api/orders/inbound').set('x-brand', slug);
    await hook().set('x-order-token', 'order-token-test-1234').send(order(`GB-${run}`)).expect(401); // our token is not theirs
    const r = await hook().set('x-order-token', brandToken).send(order(`GB-${run}`)).expect(200);
    const o = await prisma.order.findUniqueOrThrow({ where: { id: r.body.orderId } });
    expect(o.brandId).toBe((await prisma.brand.findUniqueOrThrow({ where: { slug } })).id);

    const theirs = await glow.get(`/api/orders?q=GB-${run}`).expect(200);
    expect(theirs.body.rows).toHaveLength(1);
    expect((await founder.get(`/api/orders?q=GB-${run}`).expect(200)).body.rows).toHaveLength(0);
    // Our own orders are invisible to them, and theirs to us.
    const ours = await prisma.order.findFirstOrThrow({ where: { brandId: { not: o.brandId } } });
    await glow.get(`/api/orders/${ours.id}`).expect(404);
    await founder.get(`/api/orders/${o.id}`).expect(404);
    expect((await glow.get('/api/orders').expect(200)).body.rows.every((x: { orderNumber: string }) => x.orderNumber.includes(`GB-${run}`))).toBe(true);
  });

  it('they book on our couriers, the courier scans reach their parcel, and their customer tracks it', async () => {
    const o = await prisma.order.findFirstOrThrow({ where: { orderNumber: `GB-${run}` } });
    // They ship from a prepaid wallet: our team adds their transfer first.
    await founder.post(`/api/billing/brands/${o.brandId}/recharge`).send({ amount: 1000, reference: `UTR-GLOW-${run}` }).expect(200);
    const b = await glow.post(`/api/orders/${o.id}/book`).send({ courierCode: 'XPRESSBEES' }).expect(201);
    expect(b.body.courierCode).toBe('XPRESSBEES');
    // The courier pushes scans for all brands at once, with no brand named.
    await request(app.getHttpServer())
      .post('/api/couriers/XPRESSBEES/webhook')
      .set('x-courier-token', 'xb-token-brands-1234')
      .send({ scans: [{ awb: b.body.awb, status: 'Picked Up', at: new Date(Date.now() - 3_600_000).toISOString() }] })
      .expect(200);
    expect((await prisma.shipment.findFirstOrThrow({ where: { awb: b.body.awb } })).status).toBe('PICKED_UP');

    const c = request.agent(app.getHttpServer());
    const s = await c.post('/api/track/start').send({ ref: `GB-${run}`, phone: '9812366001' }).expect(200);
    const v = await c.post('/api/track/verify').send({ challenge: s.body.challenge, code: s.body.demoCode }).expect(200);
    const view = await c.get('/api/track/order').set('x-track-token', v.body.token).expect(200);
    expect(view.body.orderNumber).toBe(`GB-${run}`);
  });

  it('in the shared courier WhatsApp group, a message about their parcel is filed with their brand and answered', async () => {
    const s = await prisma.shipment.findFirstOrThrow({ where: { order: { orderNumber: `GB-${run}` } } });
    const say = (sender: string, text: string) =>
      request(app.getHttpServer()).post('/api/agent/group-message').set('x-agent-token', 'bridge-token-brands-1234').send({ courierCode: 'XPRESSBEES', sender, text }).expect(200);
    await say('Ravi N. (Xpressbees)', `AWB ${s.awb} delivered, please close`);
    const flag = await prisma.redFlag.findFirstOrThrow({ where: { shipmentId: s.id }, orderBy: { createdAt: 'desc' } });
    expect(flag.brandId).toBe(s.brandId);
    // The outbox hands out a page at a time and other tests leave messages in it, so read until it is empty.
    const out = { body: [] as { text: string }[] };
    for (let i = 0; i < 20; i++) {
      const page = await request(app.getHttpServer()).get('/api/room/bridge/outbox').set('x-agent-token', 'bridge-token-brands-1234').expect(200);
      if (!page.body.length) break;
      out.body.push(...page.body);
    }
    expect(out.body.some((m: { text: string }) => m.text.includes(s.awb) && m.text.includes('not closed'))).toBe(true);
    // Our own team does not see their case; they do.
    expect(await prisma.redFlag.count({ where: { id: flag.id, brandId: (await prisma.brand.findUniqueOrThrow({ where: { slug: 'd2c' } })).id } })).toBe(0);
  });

  it('their Shopify store sends orders signed with their own secret', async () => {
    const body = JSON.stringify({
      name: `#GBS-${run}`,
      total_price: '799.00',
      financial_status: 'pending',
      payment_gateway_names: ['Cash on Delivery (COD)'],
      total_weight: 300,
      shipping_address: { name: 'Shop Tester', phone: '9812366002', address1: 'Flat 4, Palm Grove', address2: 'Baner', city: 'Pune', province: 'Maharashtra', zip: '411045' },
      line_items: [{ title: 'Serum', sku: 'S1', quantity: 1, price: '799.00' }],
    });
    const sign = (secret: string) => createHmac('sha256', secret).update(body).digest('base64');
    const post = (sig: string) => request(app.getHttpServer()).post(`/api/orders/shopify?brand=${slug}`).set('content-type', 'application/json').set('x-shopify-hmac-sha256', sig).send(body);
    await post(sign('some-other-secret')).expect(401);
    await post(sign('glow-shopify-secret')).expect(200);
    const o = await prisma.order.findFirstOrThrow({ where: { orderNumber: `GBS-${run}` } });
    expect(o.brandId).toBe((await prisma.brand.findUniqueOrThrow({ where: { slug } })).id);
  });
});
