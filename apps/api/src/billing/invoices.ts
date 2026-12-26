import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const KINDS = ['FREIGHT', 'RTO', 'WEIGHT', 'COD', 'CREDIT', 'OTHER'] as const;
type Kind = (typeof KINDS)[number];
const TOLERANCE = 1; // ₹: rounding on the courier's side
const r2 = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const LineSchema = z.object({
  awb: z.string().trim().min(4).max(40),
  kind: z.string().trim().toUpperCase().pipe(z.enum(KINDS)),
  amount: z.coerce.number().min(-1_000_000).max(1_000_000),
});
const InvoiceSchema = z.object({
  number: z.string().trim().min(2).max(60),
  lines: z.array(LineSchema).max(5000).optional(),
  /** Or the courier's file pasted as text: "AWB, type, amount" per line. */
  csv: z.string().max(500_000).optional(),
});

/** "AWB, type, amount" lines; a header row and blank lines are skipped; credit lines may be negative. */
function parseCsv(csv: string) {
  const out: { awb: string; kind: string; amount: number }[] = [];
  for (const raw of csv.split(/\r?\n/)) {
    const cells = raw.split(/[,\t;]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cells.length < 3 || !/\d/.test(cells[0]) || Number.isNaN(Number(cells[2].replace(/[₹,\s]/g, '')))) continue;
    out.push({ awb: cells[0], kind: cells[1].toUpperCase(), amount: Number(cells[2].replace(/[₹,\s]/g, '')) });
  }
  return out;
}

/**
 * Courier invoice check: every line is matched against our own booking, slab
 * rate, weight decision and parcel status before anything is paid. Wrong lines
 * are held and go to the courier as one case; credit notes we were promised
 * are matched and their cases closed. Only the right amount is approved.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  async check(courierCode: string, body: unknown, actor: { id: string; name: string }, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const code = courierCode.toUpperCase();
    const courier = await this.prisma.courier.findUnique({ where: { code } });
    if (!courier) throw new NotFoundException('Unknown courier');
    const p = InvoiceSchema.safeParse(body);
    if (!p.success) throw new BadRequestException(p.error.issues.map((i) => i.message).join('; '));
    const rows = p.data.lines ?? (p.data.csv ? parseCsv(p.data.csv) : []);
    const parsed = z.array(LineSchema).safeParse(rows);
    if (!parsed.success || !parsed.data.length) throw new BadRequestException('Add the invoice lines: AWB, type (FREIGHT, RTO, WEIGHT, COD, CREDIT, OTHER), amount');
    if (await this.prisma.courierInvoice.findUnique({ where: { brandId_courierCode_number: { brandId, courierCode: code, number: p.data.number } } })) {
      throw new ConflictException(`Invoice ${p.data.number} from ${courier.name} was already checked`);
    }

    const awbs = [...new Set(parsed.data.map((l) => l.awb))];
    const ships = await this.prisma.shipment.findMany({
      where: { brandId, courierCode: code, awb: { in: awbs } },
      include: { order: { select: { paymentMode: true, orderNumber: true } }, redFlags: { where: { type: 'WEIGHT_DISPUTE' }, orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    const byAwb = new Map(ships.map((s) => [s.awb, s]));
    const paidBefore = await this.prisma.courierInvoiceLine.findMany({
      where: { awb: { in: awbs }, status: 'OK', invoice: { brandId, courierCode: code } },
      select: { awb: true, kind: true, invoice: { select: { number: true } } },
    });
    const credits = await this.prisma.redFlag.findMany({ where: { brandId, courierCode: code, type: 'CREDIT_NOTE_PENDING', resolvedAt: null }, orderBy: { createdAt: 'asc' } });
    const seen = new Set<string>();
    const lines: { awb: string; kind: Kind; billed: number; expected: number | null; status: 'OK' | 'HELD' | 'CREDIT'; reason: string | null; shipmentId: string | null }[] = [];
    const closedCredits: { id: string; amount: number }[] = [];

    for (const l of parsed.data) {
      const s = byAwb.get(l.awb) ?? null;
      const line = { awb: l.awb, kind: l.kind, billed: r2(l.amount), expected: null as number | null, status: 'OK' as 'OK' | 'HELD' | 'CREDIT', reason: null as string | null, shipmentId: s?.id ?? null };
      const hold = (reason: string, expected: number | null = null) => Object.assign(line, { status: 'HELD' as const, reason, expected });
      const key = `${l.awb}:${l.kind}`;
      const before = paidBefore.find((x) => x.awb === l.awb && x.kind === l.kind);

      if (l.kind === 'CREDIT' || l.amount < 0) {
        // A credit note: match it to the credit we were promised (same amount, or the AWB named on the case).
        const amt = Math.abs(l.amount);
        const c = credits.find((f) => !closedCredits.some((x) => x.id === f.id) && ((f.amount && Math.abs(Number(f.amount) - amt) <= TOLERANCE) || f.message.includes(l.awb)));
        Object.assign(line, { kind: 'CREDIT', status: 'CREDIT', billed: -amt, reason: c ? `Promised credit received (case ${c.title})` : 'Credit with no open case' });
        if (c) closedCredits.push({ id: c.id, amount: amt });
      } else if (seen.has(key)) hold('Billed twice in this invoice');
      else if (before && l.kind !== 'OTHER') hold(`Already billed in invoice ${before.invoice.number}`);
      else if (!s) hold(`Not a ${courier.name} parcel of ours`);
      else {
        const booked = Number(s.chargedAmount);
        const extra = Number(s.weightExtra ?? 0);
        const dispute = s.redFlags[0];
        const weightAccepted = !!dispute?.resolvedAt && ['Dispute lost', 'Charge accepted'].includes(dispute.outcome ?? '');
        if (l.kind === 'FREIGHT') {
          if (s.status === 'CANCELLED') hold('Cancelled before pickup: nothing to pay', 0);
          else {
            const ok = booked + (weightAccepted ? extra : 0);
            if (l.amount > ok + TOLERANCE) hold(`Billed ${rupees(l.amount)}, booked at ${rupees(ok)} on the rate card${extra && !weightAccepted ? ' (the weight difference is decided separately)' : ''}`, ok);
            else line.expected = r2(ok);
          }
        } else if (l.kind === 'RTO') {
          if (!['RTO_INITIATED', 'RTO_DELIVERED'].includes(s.status)) hold(`Not returned: the parcel is ${s.status.replace(/_/g, ' ').toLowerCase()}`, 0);
          else if (l.amount > booked + TOLERANCE) hold(`Return billed ${rupees(l.amount)}, above the forward freight ${rupees(booked)}`, booked);
          else line.expected = r2(booked);
        } else if (l.kind === 'WEIGHT') {
          if (!dispute && !extra) hold('No weight difference on record for this parcel', 0);
          else if (dispute && !dispute.resolvedAt) hold('Weight dispute still open: pay only after it is decided', 0);
          else if (dispute && !weightAccepted) hold(`Weight dispute decided for us (${dispute.outcome}): not payable`, 0);
          else if (l.amount > extra + TOLERANCE) hold(`Weight charge ${rupees(l.amount)}, the decided difference is ${rupees(extra)}`, extra);
          else line.expected = r2(extra);
        } else if (l.kind === 'COD') {
          if (s.order.paymentMode !== 'COD') hold('Prepaid order: no COD fee', 0);
        }
      }
      seen.add(key);
      lines.push(line);
    }

    const billed = r2(lines.filter((l) => l.status !== 'CREDIT').reduce((n, l) => n + l.billed, 0));
    const held = r2(lines.filter((l) => l.status === 'HELD').reduce((n, l) => n + l.billed - (l.expected ?? 0), 0));
    const creditTotal = r2(lines.filter((l) => l.status === 'CREDIT').reduce((n, l) => n - l.billed, 0));
    const approved = r2(billed - held - creditTotal);
    const inv = await this.prisma.courierInvoice.create({
      data: { brandId, courierCode: code, number: p.data.number, billed, approved, held, credits: creditTotal, checkedBy: actor.name, createdAt: now, lines: { create: lines.map((l) => ({ ...l, expected: l.expected })) } },
    });
    for (const c of closedCredits) {
      await this.prisma.redFlag.update({ where: { id: c.id }, data: { resolvedAt: now, outcome: 'Adjusted in the invoice', note: `Credit ${rupees(c.amount)} in ${courier.name} invoice ${p.data.number}`, waitingOn: null } });
      await this.prisma.issueEvent.create({ data: { flagId: c.id, kind: 'RESOLVED', actorName: 'Invoice check', actorParty: 'SYSTEM', body: `Credit of ${rupees(c.amount)} found in invoice ${p.data.number}.`, createdAt: now } });
    }
    const wrong = lines.filter((l) => l.status === 'HELD');
    if (wrong.length) {
      const owner = await this.brands.ownerFor('FINANCE');
      const list = wrong.slice(0, 15).map((l) => `${l.awb} ${l.kind.toLowerCase()} ${rupees(l.billed)}: ${l.reason}`).join('; ');
      await this.prisma.redFlag.create({
        data: {
          brandId, courierCode: code, type: 'INVOICE_MISMATCH', severity: held >= 1000 ? 'CRITICAL' : 'WARNING', amount: held,
          title: `${courier.name} invoice ${p.data.number}: ${rupees(held)} held on ${wrong.length} line${wrong.length > 1 ? 's' : ''}`,
          message: `Paying ${rupees(approved)} of ${rupees(billed)}. Held: ${list}${wrong.length > 15 ? `; and ${wrong.length - 15} more` : ''}.`.slice(0, 2000),
          action: 'Send the held lines to the courier; pay them only once corrected', ownerId: owner?.id, waitingOn: 'COURIER', waitingSince: now, createdAt: now,
          dueAt: new Date(now.getTime() + 3 * 24 * 3_600_000),
        },
      });
    }
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id || null, action: 'INVOICE_CHECKED', entityType: 'CourierInvoice', entityId: inv.id, after: { number: p.data.number, billed, approved, held, credits: creditTotal }, createdAt: now } });
    return this.detail(inv.id);
  }

  async list() {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.courierInvoice.findMany({ where: { brandId }, orderBy: { createdAt: 'desc' }, take: 50, include: { _count: { select: { lines: true } } } });
    const couriers = new Map((await this.prisma.courier.findMany()).map((c) => [c.code, c.name]));
    return rows.map((r) => ({ id: r.id, courier: couriers.get(r.courierCode) ?? r.courierCode, courierCode: r.courierCode, number: r.number, billed: Number(r.billed), approved: Number(r.approved), held: Number(r.held), credits: Number(r.credits), lines: r._count.lines, checkedBy: r.checkedBy, createdAt: r.createdAt }));
  }

  async detail(id: string) {
    const brandId = await this.brands.currentBrandId();
    const r = await this.prisma.courierInvoice.findFirst({ where: { id, brandId }, include: { lines: { orderBy: [{ status: 'asc' }, { awb: 'asc' }] } } });
    if (!r) throw new NotFoundException('Invoice not found');
    const courier = await this.prisma.courier.findUnique({ where: { code: r.courierCode } });
    return {
      id: r.id, courier: courier?.name ?? r.courierCode, courierCode: r.courierCode, number: r.number, billed: Number(r.billed), approved: Number(r.approved), held: Number(r.held), credits: Number(r.credits), checkedBy: r.checkedBy, createdAt: r.createdAt,
      lines: r.lines.map((l) => ({ awb: l.awb, kind: l.kind, billed: Number(l.billed), expected: l.expected === null ? null : Number(l.expected), status: l.status, reason: l.reason })),
    };
  }
}

@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Roles('ADMIN', 'FINANCE', 'OPS')
  @Get()
  list() {
    return this.invoices.list();
  }

  @Roles('ADMIN', 'FINANCE', 'OPS')
  @Get(':id')
  detail(@Param('id') id: string) {
    return this.invoices.detail(id);
  }

  /** Finance pastes or uploads a courier's invoice; it comes back checked line by line. */
  @Roles('ADMIN', 'FINANCE')
  @Post(':courier')
  check(@Param('courier') courier: string, @Body() body: unknown, @Req() req: { user?: SessionUser }) {
    return this.invoices.check(courier, body, { id: req.user!.id, name: req.user!.name });
  }
}
