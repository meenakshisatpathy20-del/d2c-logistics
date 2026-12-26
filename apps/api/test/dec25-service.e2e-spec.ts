import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { signedIn } from './sign-in.js';

process.env.JOBS_ENABLED = 'false';
const run = `S${Date.now().toString(36).toUpperCase()}`;
const HOUR = 3_600_000;

describe('25 Dec: the same service for every brand (e2e)', () => {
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
  afterAll(() => app.close());

  it("the platform sees each brand's case speed next to the platform's, and a brand served slower is marked", async () => {
    const slug = `slow-${run.toLowerCase()}`;
    await founder.post('/api/settings/brands').send({ name: `Slow ${run}`, slug, adminName: 'Asha Rao', adminEmail: `asha.${run.toLowerCase()}@slow.test`, adminPhone: '9812366025', adminPassword: 'Slow2026pass' }).expect(201);
    const slow = await prisma.brand.findUniqueOrThrow({ where: { slug } });
    const fast = await prisma.brand.findUniqueOrThrow({ where: { id: (await prisma.warehouse.findFirstOrThrow({ where: { code: 'WHFQFV' } })).brandId } });
    const now = Date.now();
    const cases = (brandId: string, hours: number, n: number) =>
      prisma.redFlag.createMany({
        data: Array.from({ length: n }, (_, i) => ({ brandId, type: 'OTHER', severity: 'WARNING' as const, title: `${run} ${i}`, message: 'x', createdAt: new Date(now - (hours + 1) * HOUR), resolvedAt: new Date(now - HOUR), dueAt: new Date(now - (hours - 3) * HOUR), outcome: 'Done' })),
      });
    await cases(fast.id, 2, 12);
    await cases(slow.id, 40, 6);
    const r = await founder.get('/api/settings/brands').expect(200);
    type Row = { slug: string; service: { closed: number; medianHours: number; onTimePct: number; behind: boolean; note: string | null; platformMedianHours: number } };
    const s = (r.body as Row[]).find((b) => b.slug === slug)!.service;
    expect(s).toMatchObject({ closed: 6, medianHours: 40, onTimePct: 0, behind: true });
    expect(s.note).toMatch(/Cases take 40 h to close here, against [\d.]+ h across the platform/);
    const home = (r.body as Row[]).find((b) => b.slug === fast.slug)!.service;
    expect(home.behind).toBe(false);
    expect(home.closed).toBeGreaterThanOrEqual(12);
  });
});
