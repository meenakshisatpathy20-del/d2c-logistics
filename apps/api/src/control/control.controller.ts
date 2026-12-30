import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { ControlService } from './control.service.js';
import { KpiService } from './kpi.service.js';
import { EvidenceService } from './evidence.service.js';
import { GoalsService } from './goals.service.js';
import { ProofService } from './proof.service.js';

type Req = { user?: SessionUser };

const DowntimeSchema = z.object({
  courierCode: z.string().trim().min(2).max(30).nullable().optional(),
  from: z.coerce.date(),
  until: z.coerce.date(),
  reason: z.string().trim().min(3).max(200),
});

/** The control tower: courier health against each courier's own normal, and quiet windows. */
@Controller('control')
export class ControlController {
  constructor(
    private readonly control: ControlService,
    private readonly proof: ProofService,
    private readonly kpi: KpiService,
    private readonly goalsSvc: GoalsService,
    private readonly evidence: EvidenceService,
  ) {}

  /** K9: does this parcel's scan history still match its hashes? */
  @Get('proof/:shipmentId/check')
  verifyChain(@Param('shipmentId') id: string) {
    return this.proof.verifyMine(id);
  }

  /** K9: the dispute pack: every scan, the courier's own messages, the chain check and the day seals. */
  @Roles('ADMIN', 'OPS', 'FINANCE')
  @Get('proof/:shipmentId')
  pack(@Param('shipmentId') id: string) {
    return this.proof.disputePack(id);
  }

  @Get('day-seals')
  seals() {
    return this.proof.seals();
  }

  /** K14: each courier's data quality score, week by week. */
  @Get('data-quality')
  quality() {
    return this.kpi.dataQuality(4);
  }

  /** G: the KPI page. */
  /** D3, D8: rupees lost to returns, cost per delivered order, parcels the reattempt saved. */
  @Get('money')
  money(@Query('days') days?: string) {
    return this.goalsSvc.money(Math.min(365, Math.max(1, Number(days) || 30)));
  }

  /** N2: objectives and key results, scored 0 to 1 against the targets. A6 zones and N1 NPS alongside. */
  @Get('goals')
  async goals() {
    const [okr, zones, nps] = await Promise.all([this.goalsSvc.goals(), this.goalsSvc.zones(), this.goalsSvc.npsAll()]);
    return { ...okr, zones, nps };
  }

  @Roles('ADMIN')
  @Post('goals/:key')
  @HttpCode(200)
  setTarget(@Param('key') key: string, @Body() body: unknown, @Req() req: { user: SessionUser }) {
    const b = z.object({ target: z.number().min(-100).max(1000), owner: z.string().trim().max(80).optional() }).safeParse(body);
    if (!b.success) throw new BadRequestException(b.error.issues[0]?.message ?? 'Check the values');
    return this.goalsSvc.setTarget(key, b.data.target, b.data.owner, req.user.name ?? req.user.email);
  }

  /** N1: the monthly "would you recommend us?" question for brand admins. */
  @Roles('ADMIN')
  @Get('survey')
  survey(@Req() req: { user: SessionUser }) {
    return this.goalsSvc.surveyDue(req.user.id);
  }

  @Roles('ADMIN')
  @Post('survey')
  @HttpCode(200)
  answer(@Body() body: unknown, @Req() req: { user: SessionUser }) {
    const b = z.object({ score: z.number().int().min(0).max(10), note: z.string().trim().max(500).optional() }).safeParse(body);
    if (!b.success) throw new BadRequestException(b.error.issues[0]?.message ?? 'Check the values');
    return this.goalsSvc.answerSurvey(req.user.id, b.data.score, b.data.note);
  }

  /** Evidence audit: each RTO rule, the address bands, the prepaid discount and the oversight limits against real outcomes. */
  @Roles('ADMIN', 'OPS', 'FINANCE')
  @Get('evidence')
  evidenceReport(@Query('days') days?: string) {
    const d = Number(days ?? 180);
    return this.evidence.report(Number.isFinite(d) ? Math.min(365, Math.max(14, d)) : 180);
  }

  @Get('kpis')
  kpis() {
    return this.kpi.kpis();
  }

  @Get('health')
  health() {
    return this.control.health();
  }

  @Roles('ADMIN', 'OPS')
  @Post('health/check')
  @HttpCode(200)
  check() {
    return this.control.healthRun(new Date(), true);
  }

  @Get('downtime')
  downtime() {
    return this.control.listDowntime();
  }

  /** A public holiday (no courier) or a courier's announced downtime: health alerts stay quiet inside it. */
  @Roles('ADMIN', 'OPS')
  @Post('downtime')
  addDowntime(@Body() body: unknown, @Req() req: Req) {
    const r = DowntimeSchema.safeParse(body);
    if (!r.success) throw new BadRequestException(r.error.issues[0]?.message ?? 'Check the dates and reason');
    return this.control.addDowntime(r.data, { id: req.user!.id, name: req.user!.name });
  }
}
