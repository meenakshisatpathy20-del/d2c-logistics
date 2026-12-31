import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Req, UnauthorizedException } from '@nestjs/common';
import { brandContext } from '../common/brand-context.js';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { createHmac } from 'node:crypto';
import type { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Public } from '../auth/public.decorator.js';
import { MONEY, Roles } from '../auth/roles.decorator.js';
import { ImportSchema, PayeesSchema, PaymentEventSchema, PaymentsService, ProofSchema } from './payments.service.js';
import { safeEqual } from '../common/safe-equal.js';

type Req = { user?: SessionUser; rawBody?: Buffer };

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)));
  return r.data;
}

const actor = (req: Req) => ({ id: req.user!.id, name: req.user!.name });

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  /**
   * Another brand's gateway calls with ?brand=<short name> and its own secret
   * (<NAME>_<SHORTNAME>), so its payments land in that brand, never in ours.
   */
  private async forBrand<T>(brand: string | undefined, name: string, run: (secret: string | undefined) => Promise<T> | T): Promise<T> {
    const slug = brand?.trim().toLowerCase();
    if (!slug) return run(process.env[name]);
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw new UnauthorizedException();
    const b = await this.prisma.brand.findUnique({ where: { slug }, select: { id: true } });
    if (!b) throw new UnauthorizedException();
    return brandContext.run({ brandId: b.id }, () => run(process.env[`${name}_${slug.toUpperCase().replace(/-/g, '_')}`]));
  }

  /** Every rupee with its proof: online payments, COD payouts, return refunds. Anything unproved is listed. */
  @Roles(...MONEY)
  @Get('proofs')
  proofs() {
    return this.payments.proofs();
  }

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
  event(@Body() body: unknown, @Headers('x-payment-token') token?: string, @Query('brand') brand?: string) {
    return this.forBrand(brand, 'PAYMENT_WEBHOOK_TOKEN', (want) => {
      if (!want || !safeEqual(token, want)) throw new UnauthorizedException();
      return this.payments.event(parse(PaymentEventSchema, body));
    });
  }

  /**
   * Razorpay's webhook, as Razorpay sends it. Checked with X-Razorpay-Signature
   * (HMAC-SHA256 of the raw body with RAZORPAY_WEBHOOK_SECRET); off without it.
   * Events we do not use are acknowledged and ignored, so Razorpay stops retrying.
   */
  @Public()
  @Post('razorpay')
  @HttpCode(200)
  async razorpay(@Body() body: unknown, @Req() req: Req, @Headers('x-razorpay-signature') sig?: string, @Query('brand') brand?: string, @Headers('x-razorpay-event-id') eventId?: string) {
    return this.forBrand<unknown>(brand, 'RAZORPAY_WEBHOOK_SECRET', async (secret) => {
      if (!secret || !sig || !req.rawBody) throw new UnauthorizedException();
      const want = createHmac('sha256', secret).update(req.rawBody).digest('hex');
      if (!safeEqual(sig, want)) throw new UnauthorizedException();
      const e = this.payments.fromRazorpay(body);
      if (!e) return { ignored: true };
      // Audit H3: Razorpay can deliver one event more than once; each event id is applied once.
      if (eventId && /^[\w-]{6,80}$/.test(eventId)) {
        const brandId = await this.brands.currentBrandId();
        const fresh = await this.prisma.paymentEventSeen.createMany({ data: [{ id: `razorpay:${eventId}`, brandId }], skipDuplicates: true });
        if (!fresh.count) return { duplicate: true };
      }
      return this.payments.event(e);
    });
  }
}
