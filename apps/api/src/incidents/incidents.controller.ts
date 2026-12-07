import { Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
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
