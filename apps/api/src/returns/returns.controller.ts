import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { MONEY, Roles, SHIPPERS } from '../auth/roles.decorator.js';
import { DecideSchema, ReceivedSchema, RefundedSchema, ReturnsService } from './returns.service.js';

type Req = { user?: SessionUser };

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
  return r.data;
}

/** Customer returns: approve, pickup, check, refund. Each step by a person. */
@Controller('returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  list(@Query('status') status?: string) {
    return this.returns.list(status);
  }

  @Roles(...SHIPPERS)
  @Post(':id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Req() req: Req) {
    return this.returns.approve(id, req.user!.name);
  }

  @Roles(...SHIPPERS)
  @Post(':id/reject')
  @HttpCode(200)
  reject(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    return this.returns.reject(id, parse(DecideSchema, body).reason, req.user!.name);
  }

  @Roles(...SHIPPERS)
  @Post(':id/received')
  @HttpCode(200)
  received(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    const b = parse(ReceivedSchema, body);
    return this.returns.received(id, b.condition, b.note, req.user!.name, new Date(), b.weightGrams);
  }

  /** Finance paid the customer: the payment reference closes the return. */
  @Roles(...MONEY)
  @Post(':id/refunded')
  @HttpCode(200)
  refunded(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    return this.returns.refunded(id, parse(RefundedSchema, body).reference, req.user!.name);
  }
}
