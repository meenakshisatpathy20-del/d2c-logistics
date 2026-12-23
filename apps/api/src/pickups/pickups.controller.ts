import { BadRequestException, Body, Controller, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles, SHIPPERS } from '../auth/roles.decorator.js';
import { PickupsService } from './pickups.service.js';

const ChangeCourierSchema = z.object({
  courierCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,30}$/).optional(),
  reason: z.string().trim().min(3, 'Say why the courier changes').max(200),
});

@Controller('shipments')
export class PickupsController {
  constructor(private readonly pickups: PickupsService) {}

  /** Before pickup: rebook with another courier, cancel the old booking and print the new label, in one step. */
  @Post(':id/change-courier')
  @Roles(...SHIPPERS)
  changeCourier(@Param('id') id: string, @Body() body: unknown, @Req() req: { user?: SessionUser }) {
    const r = ChangeCourierSchema.safeParse(body);
    if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
    return this.pickups.changeCourier(id, r.data, { id: req.user?.id ?? '', name: req.user?.name ?? 'Our team' });
  }
}
