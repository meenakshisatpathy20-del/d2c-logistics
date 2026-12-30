import { GuardService } from './guard.service.js';
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Public } from '../auth/public.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import { AgentService, AskSchema, InboundSchema } from './agent.service.js';
import { brandContext } from '../common/brand-context.js';
import { GroupMessageSchema, TriageSchema, TriageService } from './triage.service.js';

type Req = { user?: SessionUser };

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
  return r.data;
}

const actor = (req: Req) => ({ id: req.user!.id, name: req.user!.name, role: req.user!.role });

@Controller('agent')
export class AgentController {
  constructor(
    private readonly agent: AgentService,
    private readonly triageAgent: TriageService,
    private readonly guard: GuardService,
  ) {}

  /** J3: approvals waiting for a person, evidence first; over the hourly budget they wait in the digest. */
  @Get('approvals')
  approvals() {
    return this.guard.approvals();
  }

  /** Batch triage: approve the low-risk digest items the person is looking at (each under ₹50), one audit entry each. */
  @Roles('ADMIN', 'OPS')
  @Post('approvals/batch-low-risk')
  @HttpCode(200)
  batchLowRisk(@Body() body: unknown, @Req() req: Req) {
    const b = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(50) }).safeParse(body);
    if (!b.success) throw new BadRequestException('Send the ids of the requests you looked at');
    return this.guard.batchApproveLowRisk(b.data.ids, req.user!);
  }

  /** J6: every agent decision with what it was based on. */
  @Get('decisions')
  decisions(@Query('tool') tool?: string, @Query('agent') agent?: string, @Query('page') page?: string) {
    return this.guard.log({ tool, agent, page: page ? Number(page) : 1 });
  }

  /** J7: each tool's track record and the mode it runs under now. */
  @Get('track-record')
  trackRecord() {
    return this.guard.track();
  }

  /** F3: the agents' own numbers. */
  @Get('kpis')
  kpis() {
    return this.guard.kpis();
  }

  /** J5: the sampled decisions waiting for a person's check. */
  @Get('to-check')
  toCheck() {
    return this.guard.toCheck();
  }

  @Roles('ADMIN', 'OPS')
  @Post('decisions/:id/check')
  @HttpCode(200)
  check(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    const r = z.object({ right: z.boolean() }).safeParse(body);
    if (!r.success) throw new BadRequestException('Say right or wrong');
    return this.guard.check(id, r.data.right, actor(req));
  }

  @Roles('ADMIN', 'OPS')
  @Post('decisions/:id/reverse')
  @HttpCode(200)
  reverse(@Param('id') id: string, @Req() req: Req) {
    return this.guard.reverse(id, actor(req));
  }

  @Get('feed')
  feed() {
    return this.agent.feed();
  }

  @Get('stats')
  stats() {
    return this.agent.stats();
  }

  /** Book, chase and switch change things, so only the shipping team can give the agent work. */
  @Roles('ADMIN', 'OPS', 'WAREHOUSE')
  @Post('ask')
  @HttpCode(200)
  ask(@Body() body: unknown, @Req() req: Req) {
    return this.agent.ask(parse(AskSchema, body).text, actor(req));
  }

  @Roles('ADMIN', 'OPS', 'WAREHOUSE', 'SUPPORT', 'FINANCE')
  @Post('issues/:id/chase')
  @HttpCode(200)
  chaseIssue(@Param('id') id: string, @Req() req: Req) {
    return this.agent.chaseIssue(id, actor(req));
  }

  @Roles('ADMIN', 'OPS')
  @Post('approvals/:id/confirm')
  @HttpCode(200)
  confirm(@Param('id') id: string, @Req() req: Req) {
    return this.agent.decide(id, true, actor(req));
  }

  @Roles('ADMIN', 'OPS')
  @Post('approvals/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    const reason = z.object({ reason: z.string().trim().max(300).optional() }).safeParse(body ?? {});
    return this.agent.decide(id, false, actor(req), new Date(), reason.success ? reason.data.reason : undefined);
  }

  /**
   * Where a courier's or vendor's reply comes in from the WhatsApp Business
   * number (or an SMS gateway). Signed with AGENT_INBOUND_TOKEN; off without it.
   */
  @Public()
  @Post('inbound')
  @HttpCode(200)
  inbound(@Body() body: unknown, @Headers('x-agent-token') token?: string) {
    const want = process.env.AGENT_INBOUND_TOKEN;
    if (!want || !token || token.length !== want.length || !timingSafeEqual(Buffer.from(token), Buffer.from(want))) throw new UnauthorizedException();
    const m = parse(InboundSchema, body);
    return this.agent.inbound(m.phone, m.text);
  }

  /** Paste a courier WhatsApp chat (or export it as .txt): the triage agent files every message on its case. */
  @Roles('ADMIN', 'OPS', 'WAREHOUSE', 'SUPPORT', 'FINANCE')
  @Post('triage')
  @HttpCode(200)
  triage(@Body() body: unknown, @Req() req: Req) {
    return this.triageAgent.triage(parse(TriageSchema, body), actor(req));
  }

  @Get('triage/ledger')
  ledger(@Query('courier') courier?: string) {
    return this.triageAgent.ledger(courier?.toUpperCase() || undefined);
  }

  /**
   * Live messages from a courier's WhatsApp (or Telegram) group, through the
   * bridge. Signed with AGENT_INBOUND_TOKEN, like the reply webhook.
   */
  @Public()
  @Post('group-message')
  @HttpCode(200)
  async groupMessage(@Body() body: unknown, @Headers('x-agent-token') token?: string) {
    const want = process.env.AGENT_INBOUND_TOKEN;
    if (!want || !token || token.length !== want.length || !timingSafeEqual(Buffer.from(token), Buffer.from(want))) throw new UnauthorizedException();
    const m = parse(GroupMessageSchema, body);
    const brandId = await this.triageAgent.brandOf(m);
    return brandId ? brandContext.run({ brandId }, () => this.triageAgent.groupMessage(m)) : this.triageAgent.groupMessage(m);
  }
}
