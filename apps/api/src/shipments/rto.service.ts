import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { checkReturnWeight } from '../returns/return-weight.js';

export const RtoCheckSchema = z.object({
  condition: z.enum(['OK', 'DAMAGED', 'WRONG_ITEM', 'MISSING']),
  note: z.string().trim().max(300).optional(),
  /** Weighed on our scale at check-in. */
  weightGrams: z.number().int().positive().max(100_000).optional(),
});

const SAID: Record<string, string> = { OK: 'back in stock, all fine', DAMAGED: 'came back damaged', WRONG_ITEM: 'came back with the wrong item', MISSING: 'the box came back empty or the parcel is not here' };

/**
 * Returned-to-origin parcels are checked in by a person at our warehouse: the
 * courier's "returned" scan alone does not put stock back. A parcel that comes
 * back damaged, wrong or empty becomes a claim against the courier.
 */
@Injectable()
export class RtoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  /** Coming back, and back but not yet checked in. */
  async pending() {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.shipment.findMany({
      where: { brandId, OR: [{ status: 'RTO_INITIATED' }, { status: 'RTO_DELIVERED', rtoReceivedAt: null }] },
      include: { order: { select: { orderNumber: true, orderValue: true, customerName: true, items: true } }, courier: { select: { name: true } } },
      orderBy: { lastScanAt: 'asc' },
      take: 200,
    });
    const checked = await this.prisma.shipment.findMany({
      where: { brandId, rtoReceivedAt: { not: null } },
      include: { order: { select: { orderNumber: true, orderValue: true } }, courier: { select: { name: true } } },
      orderBy: { rtoReceivedAt: 'desc' },
      take: 20,
    });
    return {
      rows: rows.map((s) => ({
        id: s.id,
        awb: s.awb,
        courier: s.courier.name,
        orderNumber: s.order.orderNumber,
        value: Number(s.order.orderValue),
        product: Array.isArray(s.order.items) ? ((s.order.items[0] as { name?: string })?.name ?? null) : null,
        status: s.status === 'RTO_DELIVERED' ? 'BACK' : 'ON_THE_WAY',
        since: s.lastScanAt,
      })),
      checked: checked.map((s) => ({ id: s.id, awb: s.awb, courier: s.courier.name, orderNumber: s.order.orderNumber, value: Number(s.order.orderValue), condition: s.rtoCondition, note: s.rtoNote, at: s.rtoReceivedAt })),
    };
  }

  /** A person checks the returned parcel in, with what they found. */
  async checkIn(id: string, input: z.infer<typeof RtoCheckSchema>, actor: { id: string; name: string }, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const s = await this.prisma.shipment.findFirst({ where: { id, brandId }, include: { order: true, courier: true } });
    if (!s) throw new NotFoundException('Parcel not found');
    if (!['RTO_INITIATED', 'RTO_DELIVERED'].includes(s.status)) throw new BadRequestException('This parcel is not on its way back');
    if (s.rtoReceivedAt) throw new BadRequestException('Already checked in');
    if (input.condition !== 'OK' && !input.note) throw new BadRequestException('Say what was wrong (and keep the box and a photo for the claim)');
    await this.prisma.shipment.update({
      where: { id },
      data: {
        rtoReceivedAt: now,
        rtoCondition: input.condition,
        rtoNote: input.note ?? null,
        returnWeightG: input.weightGrams ?? null,
        // Checked in before the courier's own "returned" scan: it is back all the same.
        ...(s.status === 'RTO_INITIATED' ? { status: 'RTO_DELIVERED', events: { create: { status: 'RTO_DELIVERED', location: 'Our warehouse', remark: `Checked in by ${actor.name}`, occurredAt: now, receivedAt: now } } } : {}),
      },
    });
    await this.prisma.redFlag.updateMany({ where: { shipmentId: id, type: { in: ['RTO_NOT_RECEIVED', 'RETURN_STUCK'] }, resolvedAt: null }, data: { resolvedAt: now, outcome: `Checked in: ${SAID[input.condition]}`, waitingOn: null } });
    if (input.condition !== 'OK') {
      const owner = await this.brands.ownerFor('OPS');
      await this.prisma.redFlag.create({
        data: {
          brandId,
          orderId: s.orderId,
          shipmentId: id,
          courierCode: s.courierCode,
          type: 'RTO_DAMAGED',
          severity: 'CRITICAL',
          title: `Return ${SAID[input.condition]}: claim ₹${Number(s.order.orderValue).toLocaleString('en-IN')} from ${s.courier.name}`,
          message: `${s.courier.name} · ${s.awb} · order ${s.order.orderNumber}. Found at check-in: ${input.note}`,
          action: 'Send the claim with the photo and the check-in note',
          ownerId: owner?.id,
          waitingOn: 'COURIER',
          waitingSince: now,
          dueAt: new Date(now.getTime() + 48 * 3600_000),
          createdAt: now,
        },
      });
    }
    // Box far lighter than it left: the item is missing, even if it looked fine from outside.
    const short = input.condition === 'OK' && input.weightGrams
      ? await checkReturnWeight(this.prisma, (await this.brands.ownerFor('OPS'))?.id, { brandId, orderId: s.orderId, orderNumber: s.order.orderNumber, shipmentId: id, awb: s.awb, courierCode: s.courierCode, courierName: s.courier.name, leftAtG: s.courierWeightG ?? s.order.weightGrams, weighedG: input.weightGrams, value: Number(s.order.orderValue), what: 'Return', now })
      : null;
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id, action: 'RTO_CHECKED_IN', entityType: 'Shipment', entityId: id, after: { condition: input.condition, note: input.note ?? null }, createdAt: now } });
    return { ok: true, condition: input.condition, claim: input.condition !== 'OK' || !!short, short: !!short };
  }
}
