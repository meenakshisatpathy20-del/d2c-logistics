import { BadRequestException, Body, Controller, Headers, HttpCode, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { Public } from '../auth/public.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The parcel's PIN for the delivery number: the last 6 digits of its AWB, printed on the label. */
export const callPin = (awb: string) => awb.replace(/\D/g, '').slice(-6).padStart(6, '0');

/** Parcels an executive may still call about: out with the courier, not finished. */
const CALLABLE = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR', 'RTO_INITIATED'] as const;

/**
 * What the delivery number's call log says about a failed delivery: the proof
 * for (or against) "customer not reachable". Null when the brand does not mask numbers.
 */
export async function callsBefore(prisma: PrismaService, shipmentId: string, brandId: string, until: Date, hours = 12) {
  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { callRelay: true } });
  if (!brand?.callRelay) return null;
  const calls = await prisma.callLog.findMany({ where: { shipmentId, at: { gte: new Date(until.getTime() - hours * 3_600_000), lte: until } }, orderBy: { at: 'asc' } });
  const answered = calls.filter((c) => c.connected && c.durationSec > 0);
  const text = !calls.length
    ? 'no call to the customer through the delivery number before this attempt'
    : answered.length
      ? `the customer answered ${answered.length} call${answered.length > 1 ? 's' : ''} through the delivery number (longest ${Math.max(...answered.map((c) => c.durationSec))} s)`
      : `${calls.length} call${calls.length > 1 ? 's' : ''} through the delivery number, none answered`;
  return { relay: brand.callRelay, calls: calls.length, answered: answered.length, text };
}

const RelaySchema = z.object({
  /** ROUTE: the executive entered the PIN, give the number to connect. ENDED: the call is over, log it. */
  event: z.enum(['ROUTE', 'ENDED']),
  pin: z.string().regex(/^\d{4,8}$/, 'PIN is the 6 digits on the label'),
  relay: z.string().max(20).optional(),
  caller: z.string().max(20).optional(),
  durationSec: z.number().int().min(0).max(36_000).optional(),
  connected: z.boolean().optional(),
  at: z.coerce.date().optional(),
});

/**
 * Number masking. The label shows the brand's delivery number and a PIN, never
 * the customer's phone. The calling service (Exotel, Knowlarity, or the demo)
 * asks us whom to connect, then reports the call; the log is what the Proof
 * agent checks when a courier says "customer not reachable".
 */
@Controller('calls')
export class CallsController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('relay')
  @HttpCode(200)
  async relay(@Body() body: unknown, @Headers('x-call-token') token?: string) {
    if (!same(token, process.env.CALL_WEBHOOK_TOKEN)) throw new UnauthorizedException();
    const r = RelaySchema.safeParse(body);
    if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message).join('; '));
    const b = r.data;
    const brands = await this.prisma.brand.findMany({ where: b.relay ? { callRelay: b.relay } : { callRelay: { not: null } }, select: { id: true } });
    const found = await this.prisma.shipment.findMany({
      where: { brandId: { in: brands.map((x) => x.id) }, status: { in: [...CALLABLE] }, awb: { endsWith: b.pin.slice(-4) } },
      select: { id: true, awb: true, order: { select: { customerPhone: true, altPhone: true } } },
      take: 50,
    });
    const hits = found.filter((s) => callPin(s.awb) === b.pin.padStart(6, '0'));
    if (!hits.length) throw new NotFoundException('No parcel out for delivery has this PIN');
    if (hits.length > 1) throw new BadRequestException('Two parcels share this PIN: enter the full AWB');
    const s = hits[0];
    if (b.event === 'ROUTE') return { connectTo: s.order.customerPhone, fallback: s.order.altPhone ?? null, awb: s.awb };
    const call = await this.prisma.callLog.create({ data: { shipmentId: s.id, at: b.at ?? new Date(), durationSec: b.durationSec ?? 0, connected: b.connected ?? false, caller: b.caller ?? null } });
    return { logged: call.id, awb: s.awb };
  }
}
