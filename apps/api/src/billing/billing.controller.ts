import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { BillingService, CodPayoutSchema, RechargeSchema } from './billing.service.js';

type Req = { user?: SessionUser };
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)));
  return r.data;
}

/** The wallet a brand ships from, and the COD we owe it. */
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  /** The signed-in brand's own wallet, charges and COD. */
  @Roles('ADMIN', 'FINANCE', 'OPS')
  @Get('wallet')
  wallet() {
    return this.billing.wallet();
  }

  /** Our team: every billed brand at a glance. */
  @Roles('ADMIN', 'FINANCE')
  @Get('brands')
  brands(@Req() req: Req) {
    return this.billing.overview(req.user!);
  }

  @Roles('ADMIN', 'FINANCE')
  @Post('brands/:id/recharge')
  @HttpCode(200)
  recharge(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    return this.billing.recharge(req.user!, id, parse(RechargeSchema, body));
  }

  @Roles('ADMIN', 'FINANCE')
  @Post('brands/:id/cod-payout')
  @HttpCode(200)
  codPayout(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    return this.billing.payCod(req.user!, id, parse(CodPayoutSchema, body));
  }
}
