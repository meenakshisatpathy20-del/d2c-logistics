import { BadRequestException, Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { ControlService } from './control.service.js';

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
  constructor(private readonly control: ControlService) {}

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
