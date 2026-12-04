import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Post, Put, Req, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Public } from '../auth/public.decorator.js';
import { MONEY, Roles } from '../auth/roles.decorator.js';
import { ImportSchema, PayeesSchema, PaymentEventSchema, PaymentsService, ProofSchema } from './payments.service.js';

type Req = { user?: SessionUser; rawBody?: Buffer };

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)));
  return r.data;
}

const actor = (req: Req) => ({ id: req.user!.id, name: req.user!.name });

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Orders held for money, and the latest payments seen. */
  @Roles(...MONEY, 'SUPPORT')
  @Get('guard')
  holds() {
    return this.payments.holds();
  }

  /** The day's gateway export or bank/UPI statement. */
  @Roles('ADMIN', 'FINANCE')
  @Post('import')
  @HttpCode(200)
  importStatement(@Body() body: unknown) {
    return this.payments.importStatement(parse(ImportSchema, body).csv);
  }

  /** A customer says "I paid": check their screenshot or UTR against the ledger. */
  @Roles(...MONEY, 'SUPPORT')
  @Post('proof')
  @HttpCode(200)
  proof(@Body() body: unknown, @Req() req: Req) {
    return this.payments.checkProof(parse(ProofSchema, body), actor(req));
  }

  /** Our own accounts (UPI IDs, QR names). Anything else is a wrong-QR payment. */
  @Roles('ADMIN', 'FINANCE')
  @Put('accounts')
  accounts(@Body() body: unknown, @Req() req: Req) {
    return this.payments.setPayees(parse(PayeesSchema, body).payees, actor(req));
  }

  /**
   * Payment gateway / bank feed webhook: captured, failed and refunded payments.
   * Signed with PAYMENT_WEBHOOK_TOKEN; off without it.
   */
  @Public()
  @Post('events')
  @HttpCode(200)
  event(@Body() body: unknown, @Headers('x-payment-token') token?: string) {
    const want = process.env.PAYMENT_WEBHOOK_TOKEN;
    if (!want || !token || token.length !== want.length || !timingSafeEqual(Buffer.from(token), Buffer.from(want))) throw new UnauthorizedException();
    return this.payments.event(parse(PaymentEventSchema, body));
  }

  /**
   * Razorpay's webhook, as Razorpay sends it. Checked with X-Razorpay-Signature
   * (HMAC-SHA256 of the raw body with RAZORPAY_WEBHOOK_SECRET); off without it.
   * Events we do not use are acknowledged and ignored, so Razorpay stops retrying.
   */
  @Public()
  @Post('razorpay')
  @HttpCode(200)
  async razorpay(@Body() body: unknown, @Req() req: Req, @Headers('x-razorpay-signature') sig?: string) {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !sig || !req.rawBody) throw new UnauthorizedException();
    const want = createHmac('sha256', secret).update(req.rawBody).digest('hex');
    if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw new UnauthorizedException();
    const e = this.payments.fromRazorpay(body);
    if (!e) return { ignored: true };
    return this.payments.event(e);
  }
}
