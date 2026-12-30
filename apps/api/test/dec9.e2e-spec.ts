import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
process.env.ORDER_WEBHOOK_TOKEN = 'order-token-test-1234';
const TOKEN = 'bridge-token-test-dec9-1234';
const run = `W${Date.now().toString(36).toUpperCase()}`;

describe('WhatsApp courier group: the agents answer each real pain point correctly (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let founder: Awaited<ReturnType<typeof signedIn>>;

  beforeAll(async () => {
    process.env.AGENT_INBOUND_TOKEN = TOKEN;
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

  /** One parcel booked on Xpressbees, optionally moved by the courier's own scans. */
  async function parcel(n: string, scans: string[] = []) {
    const r = await request(app.getHttpServer())
      .post('/api/orders/inbound')
      .set('x-order-token', 'order-token-test-1234')
      .send({ orderNumber: `${run}-${n}`, customerName: 'Asha', customerPhone: '9812355001', addressLine: 'Flat 12, Lake View Apartments, MG Road', city: 'Pune', state: 'Maharashtra', pincode: '411001', paymentMode: 'COD', orderValue: 999, warehouseCode: 'WHFQFV', items: [{ name: 'Kurti', qty: 1, price: 999 }] })
      .expect(200);
    const b = await founder.post(`/api/orders/${r.body.orderId}/book`).send({ courierCode: 'XPRESSBEES' }).expect(201);
    if (scans.length) {
      process.env[`COURIER_WEBHOOK_TOKEN_${b.body.courierCode}`] = 'courier-token-dec9-1234';
      await request(app.getHttpServer())
        .post(`/api/couriers/${b.body.courierCode}/webhook`)
        .set('x-courier-token', 'courier-token-dec9-1234')
        .send({ scans: scans.map((status, i) => ({ awb: b.body.awb, status, location: 'Transit hub', at: new Date(Date.now() - (scans.length - i) * 3_600_000).toISOString() })) })
        .expect(200);
    }
    return { awb: b.body.awb as string, courierCode: b.body.courierCode as string };
  }

  /** A message in the courier's WhatsApp group (through the bridge), and what the agents post back. */
  async function say(courierCode: string, sender: string, text: string) {
    // Only the replies to this message: the previous test's replies are a few milliseconds older.
    const seen = new Set((await prisma.chatMessage.findMany({ where: { courierCode, toGroup: true, agent: { not: null } }, select: { id: true } })).map((m) => m.id));
    await request(app.getHttpServer()).post('/api/agent/group-message').set('x-agent-token', TOKEN).send({ courierCode, sender, text }).expect(200);
    const posted = (await prisma.chatMessage.findMany({ where: { courierCode, toGroup: true, agent: { not: null }, sentAt: { gte: new Date(Date.now() - 60_000) } }, orderBy: { sentAt: 'asc' } })).filter((m) => !seen.has(m.id));
    return posted.map((m) => m.body).join(' | ');
  }

  it('"delivered, please close" on a parcel still in transit is not accepted: Proof quotes the last scan', async () => {
    const p = await parcel('DLV', ['Picked Up', 'In Transit']);
    const reply = await say(p.courierCode, 'Ravi N. (Xpressbees)', `AWB ${p.awb} delivered, please close`);
    expect(reply).toContain('not closed');
    expect(reply).toContain('in transit');
    expect(reply).toContain('POD');
    expect(reply).not.toMatch(/pickup time/);
  });

  it('a damaged parcel asks for photos, never a pickup time', async () => {
    const p = await parcel('DMG', ['Picked Up', 'In Transit', 'Delivered']);
    const reply = await say(p.courierCode, 'Ravi N. (Xpressbees)', `AWB ${p.awb} parcel damaged, box tampered`);
    expect(reply).toContain('photos of the parcel');
    expect(reply).not.toMatch(/pickup time/);
  });

  it('"kal 11 baje" is held to 11 am tomorrow; vague "aligned" gets asked for a time', async () => {
    const p = await parcel('PICK');
    await say(p.courierCode, 'Sakshi Shaw D2c', `${p.awb}\n@Haritha TO BE SCHEDULED FOR TOMORROW`);
    expect(await say(p.courierCode, '~ Isha ~ (Xpressbees)', 'pickup is aligned')).toMatch(/give a time and the executive's name/);
    expect(await say(p.courierCode, '~ Isha ~ (Xpressbees)', 'kal 11 baje tak ho jayega')).toMatch(/11:00 am/);
  });

  it('money replies ask for the bank proof: "adjusted" wants the credit note, COD by Friday wants the UTR', async () => {
    expect(await say('XPRESSBEES', '~ Haritha (Xpressbees)', '@Sakshi Shaw D2c It has been adjusted')).toContain('credit note');
    expect(await say('XPRESSBEES', '~ Haritha (Xpressbees)', 'COD remittance for last week will be done by Friday')).toMatch(/Noted .*7:00 pm.*UTR/);
  });

  it('an AWB we do not have is called out; an AWB from the switch-over is sent back to the previous platform', async () => {
    expect(await say('XPRESSBEES', 'Ravi N. (Xpressbees)', 'AWB 99887766554433 status please')).toContain('is not one of our parcels');
    // No case is left open in Issues for a parcel that is not ours.
    expect(await prisma.redFlag.count({ where: { title: { contains: '99887766554433' }, resolvedAt: null } })).toBe(0);
    // A later excuse with no AWB is not filed on that unknown number.
    await say('XPRESSBEES', 'Ravi N. (Xpressbees)', 'pickup attempted, warehouse band tha');
    expect(await prisma.redFlag.count({ where: { title: { contains: '99887766554433' }, resolvedAt: null } })).toBe(0);
    await founder.post('/api/switch-over/booked-elsewhere').send({ csv: `Order ID,AWB\n${run}-VEL,376023685631\n`, platform: 'Oldship' }).expect(201);
    expect(await say('XPRESSBEES', 'Ravi N. (Xpressbees)', 'AWB 376023685631 pickup pending?')).toContain('booked on Oldship');
  });

  it('a paid order still waiting for the customer to confirm the address is not booked by the payment alone', async () => {
    const n = `${run}-ADR`;
    const guard = process.env.PAYMENT_GUARD;
    process.env.PAYMENT_GUARD = 'enforce';
    const r = await request(app.getHttpServer())
      .post('/api/orders/inbound')
      .set('x-order-token', 'order-token-test-1234')
      .send({ orderNumber: n, customerName: 'Rahul', customerPhone: '9812355002', addressLine: 'near temple', city: 'Pune', state: 'Maharashtra', pincode: '411001', paymentMode: 'PREPAID', orderValue: 1299, warehouseCode: 'WHFQFV', items: [{ name: 'Kurti', qty: 1, price: 1299 }] })
      .expect(200);
    expect(r.body.result).toContain('confirm the address');
    // Someone tries to ship it before the money is in: refused, held for payment.
    await founder.post(`/api/orders/${r.body.orderId}/book`).send({}).expect(400);
    const imp = await founder.post('/api/payments/import').send({ csv: `Order ID,UTR,Amount,Status,Paid To,Refunded\n${n},pay_${run}ADR,1299,captured,,0` }).expect(200);
    expect(imp.body.outcomes[0].did).toContain('once the customer confirms the address');
    expect(await prisma.shipment.count({ where: { order: { orderNumber: n } } })).toBe(0);
    process.env.PAYMENT_GUARD = guard;
  });
});
