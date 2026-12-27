import { BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Public } from '../auth/public.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RoomService } from './room.service.js';
import { TriageService } from './triage.service.js';

type Req = { user?: SessionUser };

const PanelSchema = z
  .object({
    sender: z.string().trim().min(1).max(80),
    text: z.string().trim().max(2000).default(''),
    photo: z.string().max(8_000_000).optional(),
  })
  .refine((m) => m.text.length > 0 || !!m.photo, 'Write a message or add a photo');

function tokenOk(token?: string) {
  const want = process.env.AGENT_INBOUND_TOKEN;
  return !!want && !!token && token.length === want.length && timingSafeEqual(Buffer.from(token), Buffer.from(want));
}

/** Resolve Hub: the courier WhatsApp groups and the agents working in them. */
@Controller('room')
export class RoomController {
  constructor(
    private readonly room: RoomService,
    private readonly triage: TriageService,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  rooms() {
    return this.room.rooms();
  }

  /** The WhatsApp bridge collects what the agents say in each group. Signed with AGENT_INBOUND_TOKEN. */
  @Public()
  @Get('bridge/outbox')
  outbox(@Headers('x-agent-token') token?: string) {
    if (!tokenOk(token)) throw new UnauthorizedException();
    return this.room.outbox();
  }

  /** The bridge confirms what it really sent (or why it could not). Only then is a message SENT. */
  @Public()
  @Post('bridge/ack')
  @HttpCode(200)
  ack(@Body() body: unknown, @Headers('x-agent-token') token?: string) {
    if (!tokenOk(token)) throw new UnauthorizedException();
    const r = z.object({ items: z.array(z.object({ id: z.string().min(1).max(40), gen: z.number().int().min(1), ok: z.boolean(), error: z.string().max(300).optional() })).max(50) }).safeParse(body);
    if (!r.success) throw new BadRequestException('items: [{ id, gen, ok }]');
    return this.room.ack(r.data.items);
  }

  /** Group messages the bridge could not send after 3 tries, with the reason. */
  @Get('bridge/dead')
  dead() {
    return this.room.dead();
  }

  @Roles('ADMIN', 'OPS')
  @Post('bridge/dead/:id/replay')
  @HttpCode(200)
  replay(@Param('id') id: string, @Req() req: { user?: { name?: string } }) {
    return this.room.replay(id, req.user?.name ?? 'Team');
  }

  @Get('stats')
  stats() {
    return this.room.stats();
  }

  /**
   * One click for a first look: a short courier conversation goes through the
   * real agents (demo couriers only). Nothing about the agents' answers is staged.
   */
  @Roles('ADMIN', 'OPS')
  @Post('demo-chat')
  @HttpCode(200)
  async demoChat() {
    if (process.env.DEMO_SCENARIOS === 'off') throw new BadRequestException('Demo scenarios are off');
    let s = await this.prisma.shipment.findFirst({ where: { courierCode: 'XPRESSBEES', status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, courier: { mode: 'DEMO' } }, orderBy: { createdAt: 'desc' } });
    if (!s) {
      await this.incidents.demoScenario();
      s = await this.prisma.shipment.findFirst({ where: { courierCode: 'XPRESSBEES', status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } }, orderBy: { createdAt: 'desc' } });
    }
    if (!s) throw new BadRequestException('No Xpressbees parcel waiting for pickup');
    const lines: Array<[string, string]> = [
      ['Sakshi (D2C Logistics)', `@Ravi kindly update on status of pickup, shipment is ready (AWB ${s.awb})`],
      ['Ravi N.', 'pickup attempted, warehouse band tha'],
      ['Ravi N.', 'checking'],
      ['Ravi N.', 'kal 11 baje tak ho jayega'],
    ];
    const t0 = Date.now();
    for (const [i, [sender, text]] of lines.entries()) {
      await this.triage.groupMessage({ courierCode: 'XPRESSBEES', sender, text }, new Date(t0 + i * 1000), 'PANEL');
    }
    return { ok: true, awb: s.awb };
  }

  @Get('photos/:id')
  async photo(@Param('id') id: string, @Res() res: { setHeader: (k: string, v: string) => void; end: (b: Buffer) => void }) {
    const p = await this.room.photo(id);
    if (!p) throw new NotFoundException();
    res.setHeader('content-type', p.mime);
    res.setHeader('cache-control', 'private, max-age=86400');
    res.end(Buffer.from(p.data));
  }

  @Get(':code')
  feed(@Param('code') code: string) {
    return this.room.feed(code.toUpperCase());
  }

  /**
   * The in-app WhatsApp panel: a message posted into a courier's group from
   * the app (used when no WhatsApp number is linked, and for demos). It goes
   * through exactly the same agents as a message from the real group.
   */
  @Roles('ADMIN', 'OPS', 'WAREHOUSE', 'SUPPORT')
  @Post(':code/message')
  @HttpCode(200)
  async message(@Param('code') code: string, @Body() body: unknown, @Req() req: Req) {
    const r = PanelSchema.safeParse(body);
    if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
    void req;
    return this.triage.groupMessage({ courierCode: code.toUpperCase(), sender: r.data.sender, text: r.data.text, photo: r.data.photo }, new Date(), 'PANEL');
  }
}
