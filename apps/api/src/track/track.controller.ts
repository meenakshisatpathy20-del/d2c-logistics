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
const Phone = z.object({ phone: z.string().trim().min(10).max(16), brand: z.string().trim().max(60).optional() });
const Verify = z.object({ challenge: z.string().min(10).max(600), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });
const Request = z.object({
  kind: z.enum(Object.keys(REQUESTS) as [keyof typeof REQUESTS, ...(keyof typeof REQUESTS)[]]),
  date: z.string().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  pincode: z.string().regex(/^\d{6}$/, 'Enter a 6-digit pincode').optional(),
  text: z.string().trim().max(1000).optional(),
  reason: z.enum(Object.keys(RETURN_REASONS) as [ReturnReason, ...ReturnReason[]]).optional(),
  phone: z.string().trim().max(16).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  digipin: z.string().trim().max(14).optional(),
  /** With a return: the size or colour wanted instead (an exchange). */
  exchangeFor: z.string().trim().min(1).max(80).optional(),
});
const Rate = z.object({ stars: z.number().int().min(1).max(5), calledFirst: z.boolean().optional(), note: z.string().trim().max(300).optional(), recommend: z.number().int().min(0).max(10).optional() });
const Attempt = z.object({ token: z.string().min(10).max(800), came: z.boolean(), note: z.string().trim().max(300).optional() });
const Lang = z.object({ language: z.enum(['en', 'hi']) });
const Prefs = z.object({ slot: z.enum(['MORNING', 'DAYTIME', 'EVENING']).nullable().optional(), altAddress: z.string().trim().max(300).nullable().optional() });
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
    const b = parse(Phone, body);
    return this.track.startPhone(b.phone, req.ip ?? 'unknown', new Date(), b.brand || null);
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

  /** After delivery: 1 to 5 stars and whether the delivery person called first. Once per parcel. */
  @Public()
  @Post('rate')
  @HttpCode(200)
  rate(@Body() body: unknown, @Headers('x-track-token') token?: string) {
    return this.track.rate(token, parse(Rate, body));
  }

  /** A5: delivery time and a second address, from the customer. */
  @Public()
  @Post('preferences')
  @HttpCode(200)
  preferences(@Body() body: unknown, @Headers('x-track-token') token?: string) {
    return this.track.setPreferences(token, parse(Prefs, body));
  }

  /** Messages and the page in English or Hindi. */
  @Public()
  @Post('language')
  @HttpCode(200)
  language(@Body() body: unknown, @Headers('x-track-token') token?: string) {
    return this.track.setLanguage(token, parse(Lang, body).language);
  }

  /** The one-tap link in the "could not deliver" message: what the courier said, and whether we have the answer. */
  @Public()
  @Post('attempt/info')
  @HttpCode(200)
  attemptInfo(@Body() body: unknown) {
    return this.track.attemptInfo(parse(z.object({ token: z.string().min(10).max(800) }), body).token);
  }

  /** "Did the courier come?" Yes or no, no sign-in needed. */
  @Public()
  @Post('attempt')
  @HttpCode(200)
  attempt(@Body() body: unknown) {
    const a = parse(Attempt, body);
    return this.track.answerAttempt(a.token, a.came, a.note);
  }
}
