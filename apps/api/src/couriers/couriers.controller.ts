import { contractChecklist } from './contract-checklist.js';
import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BookingRequestSchema, RateRequestSchema } from './courier.types.js';
import { CouriersService, isAggregator } from './couriers.service.js';
import { laneBlocks } from './lane-guard.js';

@Controller('couriers')
export class CouriersController {
  constructor(
    private readonly couriers: CouriersService,
    private readonly prisma: PrismaService,
  ) {}

  /** Switch a courier off (account on hold, too many misses) or back on. */
  @Roles('ADMIN', 'OPS')
  @Patch(':code')
  async setActive(@Param('code') code: string, @Body() body: { active?: unknown; reason?: unknown }, @Req() req: { user?: SessionUser }) {
    if (typeof body?.active !== 'boolean') throw new BadRequestException('active must be true or false');
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
    if (!body.active && reason.length < 3) throw new BadRequestException('Give a reason for switching the courier off');
    await this.couriers.setActive(code.toUpperCase(), body.active);
    const user = req.user!;
    await this.prisma.auditLog.create({
      data: { brandId: user.brandId, actorId: user.id, action: body.active ? 'COURIER_ON' : 'COURIER_OFF', entityType: 'Courier', entityId: code.toUpperCase(), after: { reason } },
    });
    return this.couriers.list().find((c) => c.code === code.toUpperCase());
  }

  /** Each courier's booking connection: working, failing (with the error), or switched off. */
  @Roles('ADMIN', 'OPS', 'FINANCE')
  @Get('health')
  health() {
    return this.couriers.health();
  }

  /** Demo only: make a courier's bookings fail, to see failover and the issue it raises. */
  @Roles('ADMIN')
  @Post(':code/simulate-failure')
  async simulate(@Param('code') code: string, @Body() body: { message?: unknown }) {
    const message = typeof body?.message === 'string' && body.message.trim() ? body.message.trim().slice(0, 200) : null;
    await this.couriers.simulateFailure(code.toUpperCase(), message);
    return (await this.couriers.health()).find((c) => c.code === code.toUpperCase());
  }

  /** Pin codes a courier is not serving right now, newest first (learned from scans or added by our team). */
  @Roles('ADMIN', 'OPS', 'SUPPORT')
  @Get('embargoes')
  embargoes() {
    return this.prisma.courierEmbargo.findMany({ where: { until: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  /** A courier says in its group or by email that it has stopped a pin code: new bookings there go to the next courier. */
  @Roles('ADMIN', 'OPS')
  @Post('embargoes')
  async addEmbargo(@Body() body: { courierCode?: unknown; pincodes?: unknown; days?: unknown; reason?: unknown }, @Req() req: { user?: SessionUser }) {
    const code = typeof body?.courierCode === 'string' ? body.courierCode.trim().toUpperCase() : '';
    if (!this.couriers.list().some((c) => c.code === code)) throw new BadRequestException('Pick a courier');
    const pins = (Array.isArray(body.pincodes) ? body.pincodes : typeof body.pincodes === 'string' ? body.pincodes.split(/[\s,]+/) : []).map((p) => (typeof p === 'string' || typeof p === 'number' ? String(p).trim() : '')).filter(Boolean);
    if (!pins.length || pins.some((p) => !/^\d{6}$/.test(p))) throw new BadRequestException('Give 6-digit pin codes');
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
    if (reason.length < 3) throw new BadRequestException('Say why (e.g. floods, courier message of 23 Dec)');
    const days = Math.min(60, Math.max(1, Number(body.days) || 7));
    const until = new Date(Date.now() + days * 24 * 3_600_000);
    for (const pincode of pins) {
      await this.prisma.courierEmbargo.upsert({ where: { courierCode_pincode: { courierCode: code, pincode } }, update: { until, reason, source: 'TEAM' }, create: { courierCode: code, pincode, until, reason, source: 'TEAM' } });
    }
    await this.prisma.auditLog.create({ data: { brandId: req.user!.brandId, actorId: req.user!.id, action: 'EMBARGO_ADDED', entityType: 'Courier', entityId: code, after: { pins, days, reason } } });
    return { courierCode: code, pincodes: pins, until };
  }

  /** Every courier's rate card per zone and weight slab, with the missing slabs flagged. */
  @Roles('ADMIN', 'OPS', 'FINANCE')
  /** E3: what each courier's contract covers and what is still to agree. */
  @Get('contracts')
  contracts() {
    return this.couriers.list().map((c) => {
      const lines = contractChecklist(c.code);
      return { code: c.code, name: c.name, backupOnly: isAggregator(c.code), inContract: lines.filter((l) => l.status === 'IN_CONTRACT').length, total: lines.length, lines };
    });
  }

  @Get('rate-cards')
  rateCards() {
    return this.couriers.rateCards();
  }

  /** Our finance team enters a courier's contract card for one zone (replaces that zone's slabs). */
  @Roles('ADMIN', 'FINANCE')
  @Put(':code/rate-cards/:zone')
  async saveCard(@Param('code') code: string, @Param('zone') zone: string, @Body() body: { slabs?: unknown }, @Req() req: { user?: SessionUser }) {
    const c = code.toUpperCase();
    const z = zone.toUpperCase();
    if (!this.couriers.list().some((x) => x.code === c)) throw new BadRequestException('Unknown courier');
    if (!['LOCAL', 'REGIONAL', 'METRO', 'NATIONAL', 'SPECIAL'].includes(z)) throw new BadRequestException('Zone is LOCAL, REGIONAL, METRO, NATIONAL or SPECIAL');
    const raw = Array.isArray(body?.slabs) ? (body.slabs as { upToKg?: unknown; price?: unknown }[]) : [];
    const slabs = raw.map((x) => ({ upToGrams: Math.round(Number(x.upToKg) * 1000), price: Math.round(Number(x.price) * 100) / 100 })).sort((a, b) => a.upToGrams - b.upToGrams);
    if (!slabs.length || slabs.some((x) => !(x.upToGrams > 0 && x.upToGrams <= 100_000 && x.upToGrams % 500 === 0) || !(x.price > 0))) throw new BadRequestException('Each slab needs a weight in steps of 0.5 kg and a price above 0');
    if (new Set(slabs.map((x) => x.upToGrams)).size !== slabs.length) throw new BadRequestException('The same weight is in the card twice');
    if (slabs.some((x, i) => i > 0 && x.price < slabs[i - 1].price)) throw new BadRequestException('A heavier slab cannot cost less than a lighter one: check the card');
    await this.prisma.$transaction([
      this.prisma.rateSlab.deleteMany({ where: { courierCode: c, zone: z } }),
      this.prisma.rateSlab.createMany({ data: slabs.map((x) => ({ courierCode: c, zone: z, ...x, updatedBy: req.user?.name })) }),
      this.prisma.auditLog.create({ data: { brandId: req.user!.brandId, actorId: req.user!.id, action: 'RATE_CARD_SAVED', entityType: 'Courier', entityId: c, after: { zone: z, slabs } } }),
    ]);
    await this.couriers.loadSlabs();
    return this.couriers.rateCards().find((x) => x.courierCode === c);
  }

  @Get()
  list() {
    return this.couriers.list();
  }

  @Post('rates')
  async rates(@Body() body: unknown, @Req() req: { user?: SessionUser }) {
    const parsed = RateRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message));
    }
    const code = typeof (body as { warehouseCode?: unknown })?.warehouseCode === 'string' ? (body as { warehouseCode: string }).warehouseCode : null;
    const wh = code && req.user ? await this.prisma.warehouse.findUnique({ where: { brandId_code: { brandId: req.user.brandId, code } } }) : null;
    return this.couriers.compareRates(parsed.data, await laneBlocks(this.prisma, { pincode: parsed.data.destinationPincode, warehouseId: wh?.id }));
  }

  /** Demo booking: returns the courier's AWB, charge and expected delivery. Saving to the database comes next. */
  @Post(':code/book')
  async book(@Param('code') code: string, @Body() body: unknown) {
    const parsed = BookingRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message));
    }
    const adapter = this.couriers.get(code.toUpperCase());
    if (!adapter.quote(parsed.data).serviceable) {
      throw new BadRequestException(`${adapter.name} does not deliver to pin code ${parsed.data.destinationPincode}`);
    }
    const result = await adapter.book(parsed.data);
    return { courierCode: adapter.code, courierName: adapter.name, mode: adapter.mode, ...result };
  }

  @Get(':code/track/:awb')
  track(
    @Param('code') code: string,
    @Param('awb') awb: string,
    @Query('bookedAt') bookedAt?: string,
    @Query('etaDays') etaDays?: string,
  ) {
    const booked = bookedAt ? new Date(bookedAt) : new Date();
    if (Number.isNaN(booked.getTime())) throw new BadRequestException('bookedAt is not a valid date');
    const eta = etaDays ? Number(etaDays) : undefined;
    if (eta !== undefined && (!Number.isInteger(eta) || eta < 1)) {
      throw new BadRequestException('etaDays must be a whole number of days');
    }
    return this.couriers.get(code.toUpperCase()).track(awb, booked, eta);
  }
}
