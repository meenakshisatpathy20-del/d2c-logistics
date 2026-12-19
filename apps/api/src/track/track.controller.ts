import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { RETURN_REASONS, type ReturnReason } from '../returns/returns.service.js';
import { Public } from '../auth/public.decorator.js';
import { REQUESTS, TrackService } from './track.service.js';

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
  return r.data;
}
const Start = z.object({ ref: z.string().trim().min(3).max(40), phone: z.string().trim().min(10).max(16) });
const Phone = z.object({ phone: z.string().trim().min(10).max(16) });
const Verify = z.object({ challenge: z.string().min(10).max(600), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });
const Request = z.object({
  kind: z.enum(Object.keys(REQUESTS) as [keyof typeof REQUESTS, ...(keyof typeof REQUESTS)[]]),
  date: z.string().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  pincode: z.string().regex(/^\d{6}$/, 'Enter a 6-digit pincode').optional(),
  text: z.string().trim().max(1000).optional(),
  reason: z.enum(Object.keys(RETURN_REASONS) as [ReturnReason, ...ReturnReason[]]).optional(),
});
type Req = { ip?: string };

/** The customer's tracking page. No sign-in: a one-time code on the order's mobile number. */
@Controller('track')
export class TrackController {
  constructor(private readonly track: TrackService) {}

  @Public()
  @Post('start')
  @HttpCode(200)
  start(@Body() body: unknown, @Req() req: Req) {
    const b = parse(Start, body);
    return this.track.start(b.ref, b.phone, req.ip ?? 'unknown');
  }

  @Public()
  @Post('verify')
  @HttpCode(200)
  verify(@Body() body: unknown, @Req() req: Req) {
    const b = parse(Verify, body);
    return this.track.verify(b.challenge, b.code, req.ip ?? 'unknown');
  }

  @Public()
  @Post('phone/start')
  @HttpCode(200)
  startPhone(@Body() body: unknown, @Req() req: Req) {
    return this.track.startPhone(parse(Phone, body).phone, req.ip ?? 'unknown');
  }

  @Public()
  @Post('phone/verify')
  @HttpCode(200)
  verifyPhone(@Body() body: unknown, @Req() req: Req) {
    const b = parse(Verify, body);
    return this.track.verifyPhone(b.challenge, b.code, req.ip ?? 'unknown');
  }

  @Public()
  @Get('orders')
  orders(@Headers('x-track-token') token?: string) {
    return this.track.myOrders(token);
  }

  @Public()
  @Post('orders/:id/open')
  @HttpCode(200)
  open(@Param('id') id: string, @Headers('x-track-token') token?: string) {
    return this.track.openOrder(token, id);
  }

  @Public()
  @Get('order')
  view(@Headers('x-track-token') token?: string) {
    return this.track.view(token);
  }

  @Public()
  @Post('request')
  @HttpCode(200)
  request(@Body() body: unknown, @Headers('x-track-token') token?: string) {
    return this.track.request(token, parse(Request, body));
  }
}
