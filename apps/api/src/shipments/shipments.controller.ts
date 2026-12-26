import { BadRequestException, Body, Controller, Get, Header, Param, Patch, Post, Query, Req, StreamableFile } from '@nestjs/common';
import type { SessionUser } from '../auth/auth.guard.js';
import { MONEY, Roles, SHIPPERS } from '../auth/roles.decorator.js';
import { COD_ADVANCE_POLICY, codAdvanceFor } from '../common/cod-advance.js';
import { BookOrderSchema, BulkBookSchema } from './booking.schema.js';
import { DocumentsService } from './documents.service.js';
import { FlagActionSchema, FlagsService } from './flags.service.js';
import { CancelSchema, EditOrderSchema, OrdersQuerySchema, OrdersService } from './orders.service.js';
import { ShipmentsService } from './shipments.service.js';
import { WeightService } from './weight.service.js';
import { RtoCheckSchema, RtoService } from './rto.service.js';
import { ConsigneeService } from './consignee.service.js';
import { z } from 'zod';

const RtoRequestSchema = z.object({ reason: z.string().trim().min(3, 'Say why it should come back').max(200) });

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string; path: PropertyKey[] }[] } } }, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)));
  return r.data;
}

@Controller()
export class ShipmentsController {
  constructor(
    private readonly shipments: ShipmentsService,
    private readonly documents: DocumentsService,
    private readonly orders: OrdersService,
    private readonly flags: FlagsService,
    private readonly weight: WeightService,
    private readonly rto: RtoService,
    private readonly consignee: ConsigneeService,
  ) {}

  /** We want this parcel back: the courier is asked to return it, and a later "delivered" becomes a claim. */
  @Roles(...SHIPPERS)
  @Post('shipments/:id/rto-request')
  rtoRequest(@Param('id') id: string, @Body() body: unknown, @Req() req: { user?: SessionUser }) {
    return this.consignee.requestRto(id, parse(RtoRequestSchema, body).reason, { id: req.user?.id, name: req.user?.name ?? 'Our team' });
  }

  // ---------- Returned parcels (RTO) ----------

  /** Parcels coming back to us, and back but not yet checked in. */
  @Roles(...SHIPPERS)
  @Get('rto')
  rtoPending() {
    return this.rto.pending();
  }

  /** A person checks a returned parcel in: fine, damaged, wrong item or missing (the last three become a courier claim). */
  @Roles(...SHIPPERS)
  @Post('rto/:id/check-in')
  rtoCheckIn(@Param('id') id: string, @Body() body: unknown, @Req() req: { user?: SessionUser }) {
    return this.rto.checkIn(id, parse(RtoCheckSchema, body), { id: req.user!.id, name: req.user!.name });
  }

  // ---------- Weight disputes ----------

  /** The courier's weight file (AWB, billed weight, extra): every overcharge becomes a dispute, already written. */
  @Roles(...MONEY)
  @Post('weight/import')
  importWeight(@Body() body: { csv?: unknown }) {
    if (typeof body?.csv !== 'string' || !body.csv.trim() || body.csv.length > 2_000_000) throw new BadRequestException('Paste the courier weight file: AWB, billed weight, extra charge');
    return this.weight.importFile(body.csv);
  }

  @Roles(...MONEY)
  @Get('weight/summary')
  weightSummary() {
    return this.weight.summary();
  }

  // ---------- Orders screen ----------

  @Get('orders')
  list(@Query() query: unknown) {
    return this.orders.list(parse(OrdersQuerySchema, query));
  }

  @Roles(...MONEY)
  @Get('payments/summary')
  payments() {
    return this.orders.payments();
  }

  @Get('weight-hint')
  weightHint(@Query('product') product?: string) {
    return this.orders.weightHint(product ?? '');
  }

  @Get('orders/filters')
  filters() {
    return this.orders.filters();
  }

  @Get('orders/:id')
  detail(@Param('id') id: string) {
    return this.orders.detail(id);
  }

  @Roles(...SHIPPERS)
  @Patch('orders/:id')
  edit(@Param('id') id: string, @Body() body: unknown, @Req() req: { user?: SessionUser }) {
    return this.orders.edit(id, parse(EditOrderSchema, body), req.user?.id);
  }

  @Roles(...SHIPPERS)
  @Post('orders/:id/cancel')
  cancel(@Param('id') id: string, @Body() body: unknown, @Req() req: { user?: SessionUser }) {
    const { scope, reason } = parse(CancelSchema, body);
    return this.orders.cancel(id, scope, reason, req.user?.id);
  }

  /** One PDF with a label per page: /api/labels.pdf?ids=a,b,c */
  @Get('labels.pdf')
  @Header('Content-Type', 'application/pdf')
  async labels(@Query('ids') ids?: string) {
    const list = (ids ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 500);
    if (!list.length) throw new BadRequestException('Pick at least one shipment');
    return new StreamableFile(await this.documents.labels(list), { disposition: `inline; filename="labels-${list.length}.pdf"` });
  }

  // ---------- Needs you ----------

  @Post('flags/:id/act')
  act(@Param('id') id: string, @Body() body: unknown, @Req() req: { user?: SessionUser }) {
    const actor = req.user ?? { id: '', name: 'Team', role: 'ADMIN' };
    return this.flags.act(id, parse(FlagActionSchema, body), { id: actor.id, name: actor.name, role: actor.role });
  }

  @Get('team')
  team() {
    return this.flags.team();
  }

  @Get('shipments')
  board() {
    return this.shipments.board();
  }

  @Roles(...SHIPPERS)
  @Post('shipments')
  book(@Body() body: unknown) {
    return this.shipments.book(parse(BookOrderSchema, body));
  }

  @Roles(...SHIPPERS)
  @Post('shipments/bulk')
  bulk(@Body() body: unknown) {
    return this.shipments.bulk(parse(BulkBookSchema, body));
  }

  @Get('shipments/:id/label.pdf')
  @Header('Content-Type', 'application/pdf')
  async label(@Param('id') id: string) {
    return new StreamableFile(await this.documents.label(id), { disposition: `inline; filename="label-${id}.pdf"` });
  }

  @Get('pickups/:id/manifest.pdf')
  @Header('Content-Type', 'application/pdf')
  async manifest(@Param('id') id: string) {
    return new StreamableFile(await this.documents.manifest(id), { disposition: `inline; filename="manifest-${id}.pdf"` });
  }

  /** The advance COD rule, so screens show the same amounts as D2C Mall's checkout. */
  @Get('cod-advance')
  codAdvance(@Query('orderValue') orderValue?: string) {
    return { ...COD_ADVANCE_POLICY, advance: codAdvanceFor(Number(orderValue ?? 0)) };
  }

  @Get('warehouses')
  warehouses() {
    return this.shipments.warehouses();
  }
}
