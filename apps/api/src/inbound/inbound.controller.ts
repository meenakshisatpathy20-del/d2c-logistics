import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import { Public } from '../auth/public.decorator.js';
import { Roles, SHIPPERS } from '../auth/roles.decorator.js';
import { InboundOrderSchema, InboundService, PushScanSchema } from './inbound.service.js';
import { BrandService } from '../common/brand.service.js';
import { brandContext } from '../common/brand-context.js';

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)));
  return r.data;
}

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Orders from the store and scans from couriers, as they happen. Every hook is off until its secret is set. */
@Controller()
export class InboundController {
  constructor(
    private readonly inbound: InboundService,
    private readonly brands: BrandService,
  ) {}

  /** Any store or OMS: our order shape, with the X-Order-Token header (ORDER_WEBHOOK_TOKEN). */
  @Public()
  @Post('orders/inbound')
  @HttpCode(200)
  async order(@Body() body: unknown, @Headers('x-order-token') token?: string, @Headers('x-brand') brand?: string) {
    // Another brand on the platform names itself (X-Brand: its short name) and signs with its own token.
    if (brand) {
      const slug = brand.trim().toLowerCase();
      if (!/^[a-z0-9-]{2,40}$/.test(slug) || !same(token, process.env[`ORDER_WEBHOOK_TOKEN_${slug.toUpperCase().replace(/-/g, '_')}`])) throw new UnauthorizedException();
      const brandId = await this.brands.bySlug(slug);
      if (!brandId) throw new UnauthorizedException();
      return brandContext.run({ brandId }, () => this.inbound.receive(parse(InboundOrderSchema, body)));
    }
    if (!same(token, process.env.ORDER_WEBHOOK_TOKEN)) throw new UnauthorizedException();
    return this.inbound.receive(parse(InboundOrderSchema, body));
  }

  /** Shopify orders/create, checked with X-Shopify-Hmac-Sha256 (SHOPIFY_WEBHOOK_SECRET). */
  @Public()
  @Post('orders/shopify')
  @HttpCode(200)
  async shopify(@Body() body: unknown, @Req() req: { rawBody?: Buffer }, @Headers('x-shopify-hmac-sha256') sig?: string, @Query('brand') brand?: string) {
    // Another brand's store: /api/orders/shopify?brand=<short name>, signed with its own SHOPIFY_WEBHOOK_SECRET_<SHORTNAME>.
    const slug = brand?.trim().toLowerCase();
    if (slug && !/^[a-z0-9-]{2,40}$/.test(slug)) throw new UnauthorizedException();
    const secret = slug ? process.env[`SHOPIFY_WEBHOOK_SECRET_${slug.toUpperCase().replace(/-/g, '_')}`] : process.env.SHOPIFY_WEBHOOK_SECRET;
    if (!secret || !req.rawBody) throw new UnauthorizedException();
    if (!same(sig, createHmac('sha256', secret).update(req.rawBody).digest('base64'))) throw new UnauthorizedException();
    if (!slug) return this.inbound.receive(this.inbound.fromShopify(body));
    const brandId = await this.brands.bySlug(slug);
    if (!brandId) throw new UnauthorizedException();
    return brandContext.run({ brandId }, () => this.inbound.receive(this.inbound.fromShopify(body)));
  }

  /** WooCommerce order.created / order.updated, signed with WOOCOMMERCE_WEBHOOK_SECRET (X-WC-Webhook-Signature). */
  @Public()
  @Post('orders/woocommerce')
  @HttpCode(200)
  async woocommerce(@Body() body: unknown, @Req() req: { rawBody?: Buffer }, @Headers('x-wc-webhook-signature') sig?: string) {
    const secret = process.env.WOOCOMMERCE_WEBHOOK_SECRET;
    // WooCommerce pings the URL once when the webhook is saved, with a form body and no signature.
    if (body && typeof body === 'object' && 'webhook_id' in body && !('id' in body)) return { ok: true };
    if (!secret || !req.rawBody) throw new UnauthorizedException();
    if (!same(sig, createHmac('sha256', secret).update(req.rawBody).digest('base64'))) throw new UnauthorizedException();
    return this.inbound.receive(this.inbound.fromWoo(body));
  }

  /** Switch-over: orders already booked on Velocity/Shiprocket, never to be booked again here. */
  @Roles(...SHIPPERS)
  @Post('switch-over/booked-elsewhere')
  importElsewhere(@Body() body: { csv?: unknown; platform?: unknown }) {
    if (typeof body?.csv !== 'string' || !body.csv.trim() || body.csv.length > 2_000_000) throw new BadRequestException('Paste the order numbers (and AWBs), one per line');
    return this.inbound.importBookedElsewhere(body.csv, typeof body.platform === 'string' ? body.platform : 'VELOCITY');
  }

  @Roles(...SHIPPERS)
  @Get('switch-over/booked-elsewhere')
  listElsewhere() {
    return this.inbound.bookedElsewhere();
  }

  /** One click: book a received order with its saved details, on the recommended courier or the one chosen. */
  @Roles(...SHIPPERS)
  @Post('orders/:id/book')
  book(@Param('id') id: string, @Body() body?: { courierCode?: unknown }) {
    const courierCode = typeof body?.courierCode === 'string' && /^[A-Za-z0-9_]{2,30}$/.test(body.courierCode) ? body.courierCode.toUpperCase() : undefined;
    return this.inbound.book(id, new Date(), courierCode);
  }

  /**
   * A courier pushes scans the moment they happen. Token per courier
   * (COURIER_WEBHOOK_TOKEN_<CODE>) in X-Courier-Token.
   */
  @Public()
  @Post('couriers/:code/webhook')
  @HttpCode(200)
  scans(@Param('code') code: string, @Body() body: unknown, @Headers('x-courier-token') token?: string) {
    const c = code.toUpperCase();
    if (!/^[A-Z0-9_]{2,30}$/.test(c) || !same(token, process.env[`COURIER_WEBHOOK_TOKEN_${c}`])) throw new UnauthorizedException();
    return this.inbound.scans(c, parse(PushScanSchema, body));
  }
}
