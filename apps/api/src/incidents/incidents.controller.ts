import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { IncidentsService } from './incidents.service.js';

type Req = { user?: SessionUser };

/** Many stuck parcels, one cause, one approved fix that the scans check. */
@Controller('incidents')
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  list() {
    return this.incidents.list();
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.incidents.detail(id);
  }

  /** H6: every parcel of the incident with each scan, the courier's original message and where it came from. */
  @Get(':id/drill')
  drill(@Param('id') id: string) {
    return this.incidents.drill(id);
  }

  /** H6 for one parcel: its scans, the ones that explain its status first. */
  @Get('parcel/:shipmentId/scans')
  scans(@Param('shipmentId') id: string) {
    return this.incidents.scansOf(id);
  }

  /** Closing a transit incident closes every case in it with the same outcome. */
  @Roles('ADMIN', 'OPS')
  @Post(':id/close')
  @HttpCode(200)
  close(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    const r = z.object({ outcome: z.string().trim().min(2).max(120) }).safeParse(body);
    if (!r.success) throw new BadRequestException('Pick what actually solved it');
    return this.incidents.close(id, r.data.outcome, { id: req.user!.id, name: req.user!.name });
  }

  /** Only a manager or the founder can approve a fix that moves parcels. */
  @Roles('ADMIN', 'OPS')
  @Post(':id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Req() req: Req) {
    return this.incidents.approve(id, { id: req.user!.id, name: req.user!.name });
  }

  /** Undo an approved payment-gateway switch (the only reversible fix). */
  @Roles('ADMIN', 'OPS')
  @Post(':id/undo')
  @HttpCode(200)
  undo(@Param('id') id: string, @Req() req: Req) {
    return this.incidents.undo(id, { id: req.user!.id, name: req.user!.name });
  }

  @Roles('ADMIN')
  @Post('demo/scenario')
  @HttpCode(200)
  demo() {
    return this.incidents.demoScenario();
  }

  @Roles('ADMIN')
  @Post(':id/demo-scans')
  @HttpCode(200)
  demoScans(@Param('id') id: string) {
    return this.incidents.demoScans(id);
  }
}
