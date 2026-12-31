import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { PickupsService } from './../src/pickups/pickups.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `W${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3_600_000;

/** 31 Dec walkthrough: what booking, the courier group and the customer page showed in a full run. */
describe('31 Dec walkthrough fixes (e2e)', () => {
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

  const parcel = (n: string) => ({
    orderNumber: `E2E-${run}-${n}`, customerName: 'Kavya Nair', customerPhone: '9812345611', addressLine: 'Flat 12, Palm Grove, Hiranandani', city: 'Mumbai', pincode: '400076',
    warehouseCode: 'WHFQFV', paymentMode: 'PREPAID', orderValue: 899, weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 8, courierCode: 'BLITZ', idempotencyKey: `e2e-${run}-${n}`,
  });

  it('confirming a pickup never pulls back a parcel the courier already scanned', async () => {
    const b = await founder.post('/api/shipments').send(parcel('P1')).expect(201);
    const s = await prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id } });
    // The scans came in before the confirmation: delivered already, pickup still "scheduled".
    await prisma.shipment.update({ where: { id: s.id }, data: { status: 'DELIVERED' } });
    const was = await prisma.pickup.findUniqueOrThrow({ where: { id: s.pickupId! } });
    // Its own pickup, so other parcels booked today do not share it.
    const own = await prisma.pickup.create({ data: { brandId: was.brandId, warehouseId: was.warehouseId, courierCode: was.courierCode, status: 'SCHEDULED', slotStart: new Date(Date.now() + HOUR), slotEnd: new Date(Date.now() + 3 * HOUR), parcelCount: 1 } });
    await prisma.shipment.update({ where: { id: s.id }, data: { pickupId: own.id } });
    await app.get(PickupsService).run(new Date());
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('DELIVERED');
    expect((await prisma.pickup.findUniqueOrThrow({ where: { id: own.id } })).status).toBe('PICKED_UP');
  });

  it('a hand-made order is offered the next free order number', async () => {
    const r = await founder.get('/api/orders/next-number').expect(200);
    expect(r.body.next).toMatch(/^\d+$/);
    const used = await prisma.order.findFirst({ where: { orderNumber: r.body.next } });
    expect(used).toBeNull();
  });

  it('the recommended courier says why, in one line', async () => {
    const r = await founder.post('/api/couriers/rates').send({ originPincode: '110020', destinationPincode: '400076', weightGrams: 800, paymentMode: 'COD', codAmount: 1299, lengthCm: 20, breadthCm: 15, heightCm: 8 }).expect(201);
    const rec = (r.body as { recommended: boolean; why?: string }[]).filter((q) => q.recommended);
    expect(rec).toHaveLength(1);
    expect(rec[0].why).toMatch(/faster|Lowest cost/);
  });

  it('"kal tak OFD" for a parcel with no pickup scan is refused in the group, and no promise is kept', async () => {
    process.env.AGENT_INBOUND_TOKEN = 'bridge-dec31-walk-1234';
    const b = await founder.post('/api/shipments').send({ ...parcel('O1'), courierCode: 'XPRESSBEES', pincode: '226016', idempotencyKey: `e2e-${run}-O1` }).expect(201);
    const s = await prisma.shipment.findUniqueOrThrow({ where: { id: b.body.id } });
    await request(app.getHttpServer()).post('/api/agent/group-message').set('x-agent-token', 'bridge-dec31-walk-1234')
      .send({ courierCode: 'XPRESSBEES', sender: 'Ravi XB', text: `${s.awb} kal tak OFD ho jayega` }).expect(200);
    const said = await prisma.chatMessage.findFirstOrThrow({ where: { courierCode: 'XPRESSBEES', toGroup: true, agent: 'PROOF' }, orderBy: { createdAt: 'desc' } });
    expect(said.body).toMatch(/not accepted\. There is no pickup scan for AWB/);
    expect(said.body).toContain(s.awb);
  });
});
