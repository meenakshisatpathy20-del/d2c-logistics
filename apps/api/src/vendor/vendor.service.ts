import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentsService } from '../payments/payments.service.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { BrandService } from '../common/brand.service.js';
import { PickupsService } from '../pickups/pickups.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_PHOTOS_PER_PARCEL = 6;
const IMAGE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

type Actor = { id: string; name: string; role: string; warehouseId: string | null };

/**
 * The vendor's phone view: today's pickups at their own warehouse, "packed and
 * ready", packing photos and postpone. A vendor never sees another warehouse.
 */
@Injectable()
export class VendorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly pickups: PickupsService,
    private readonly alerts: AlertsService,
    private readonly payments: PaymentsService,
  ) {}

  private warehouseOf(actor: Actor) {
    if (!actor.warehouseId) throw new BadRequestException('This login is not linked to a warehouse');
    return actor.warehouseId;
  }

  async today(actor: Actor, now = new Date()) {
    const warehouseId = this.warehouseOf(actor);
    const w = await this.prisma.warehouse.findUniqueOrThrow({ where: { id: warehouseId } });
    const days = await this.pickups.upcoming({ warehouseId }, now);
    return { warehouse: { code: w.code, name: w.name, city: w.city, contactName: w.contactName }, days };
  }

  /** A shipment this vendor may touch (its own warehouse, not cancelled). */
  private async ownShipment(actor: Actor, shipmentId: string) {
    const s = await this.prisma.shipment.findFirst({
      where: { id: shipmentId, status: { not: 'CANCELLED' }, order: { pickupWarehouseId: this.warehouseOf(actor) } },
      include: { _count: { select: { photos: true } } },
    });
    if (!s) throw new NotFoundException('Parcel not found');
    return s;
  }

  async markPacked(actor: Actor, shipmentIds: string[], packed = true, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    for (const id of shipmentIds) {
      const s = await this.ownShipment(actor, id);
      if (!['BOOKED', 'PICKUP_SCHEDULED'].includes(s.status)) continue; // already handed over
      await this.prisma.shipment.update({ where: { id }, data: { packedAt: packed ? now : null } });
      await this.prisma.auditLog.create({
        data: { brandId, actorId: actor.id, action: packed ? 'PACKED_AND_READY' : 'PACKED_UNDONE', entityType: 'Shipment', entityId: id, createdAt: now },
      });
    }
    return { ok: true };
  }

  async addPhoto(actor: Actor, shipmentId: string, dataUrl: string, now = new Date()) {
    const s = await this.ownShipment(actor, shipmentId);
    if (s._count.photos >= MAX_PHOTOS_PER_PARCEL) throw new BadRequestException(`Up to ${MAX_PHOTOS_PER_PARCEL} photos per parcel`);
    const m = IMAGE.exec(dataUrl ?? '');
    if (!m) throw new BadRequestException('Send a JPEG, PNG or WebP photo');
    const data = Buffer.from(m[2], 'base64');
    if (data.length > MAX_PHOTO_BYTES) throw new BadRequestException('Photo is larger than 3 MB');
    const photo = await this.prisma.packingPhoto.create({
      data: { shipmentId, mime: m[1], data, sizeBytes: data.length, uploadedById: actor.id, createdAt: now },
    });
    return { id: photo.id };
  }

  /** A photo for our team, or for the vendor who took it. */
  async photo(actor: Actor, photoId: string) {
    const brandId = await this.brands.currentBrandId();
    const p = await this.prisma.packingPhoto.findFirst({
      where: { id: photoId, shipment: { brandId, ...(actor.role === 'VENDOR' ? { order: { pickupWarehouseId: this.warehouseOf(actor) } } : {}) } },
    });
    if (!p) throw new NotFoundException('Photo not found');
    return p;
  }

  /**
   * The vendor hands the parcels to the courier's executive and records it: how many,
   * and who took them. If the courier then shows no pickup scan, this is the proof.
   */
  async handOver(actor: Actor, pickupId: string, h: { count: number; name: string; phone?: string }, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const p = await this.prisma.pickup.findFirst({
      where: { id: pickupId, brandId, warehouseId: this.warehouseOf(actor) },
      include: { shipments: { where: { status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } } } },
    });
    if (!p) throw new NotFoundException('Pickup not found');
    if (!['SCHEDULED', 'CONFIRMED', 'MISSED'].includes(p.status)) throw new BadRequestException('This pickup is already closed');
    // Last money check, at the door: the gateway is asked again. A parcel whose payment was refunded or
    // never arrived is kept back, and the vendor is told which ones before the executive leaves.
    const money = await this.payments.dispatchCheck(p.shipments.map((s) => s.id), now);
    if (money.blocked.length) {
      const held = money.blocked.map((b) => `#${b.orderNumber} (AWB ${b.awb})`).join(', ');
      if (money.blocked.length >= p.shipments.length) throw new BadRequestException(`Do not hand over: payment not confirmed for ${held}. Keep ${money.blocked.length > 1 ? 'them' : 'it'} at the warehouse; our team has been told.`);
      p.shipments = p.shipments.filter((s) => !money.blocked.some((b) => b.shipmentId === s.id));
    }
    if (!p.shipments.length) throw new BadRequestException('No parcels are waiting in this pickup');
    if (h.count > p.shipments.length) throw new BadRequestException(`Only ${p.shipments.length} parcels are waiting in this pickup`);
    await this.prisma.pickup.update({
      where: { id: p.id },
      data: { handedOverAt: now, handedCount: h.count, handedToName: h.name, handedToPhone: h.phone ?? null, executiveName: p.executiveName ?? h.name, executivePhone: p.executivePhone ?? h.phone ?? null },
    });
    await this.prisma.auditLog.create({
      data: { brandId, actorId: actor.id, action: 'HANDED_OVER', entityType: 'Pickup', entityId: p.id, after: { count: h.count, to: h.name, phone: h.phone ?? null }, createdAt: now },
    });
    // Fewer parcels taken than booked (the "short shipment" in the courier chat): a case on the
    // pickup straight away, so the parcels left behind go on the next pickup and nobody argues later.
    let caseId: string | null = null;
    const left = p.shipments.length - h.count;
    if (left > 0) {
      const wh = await this.prisma.warehouse.findUniqueOrThrow({ where: { id: p.warehouseId } });
      const courier = await this.prisma.courier.findUnique({ where: { code: p.courierCode } });
      const open = await this.prisma.redFlag.findFirst({ where: { brandId, pickupId: p.id, type: 'MANIFEST_MISMATCH', resolvedAt: null } });
      const message = `${p.shipments.length} parcels were booked in this pickup; the executive ${h.name}${h.phone ? ` (${h.phone})` : ''} took ${h.count}. ${left} left at ${wh.name}: put them on the next pickup, or ask ${courier?.name ?? p.courierCode} to send the executive back today.`;
      if (open) {
        await this.prisma.redFlag.update({ where: { id: open.id }, data: { message } });
        caseId = open.id;
      } else {
        const owner = await this.brands.ownerFor('OPS');
        const contact = await this.prisma.courierContact.findFirst({ where: { brandId, courierCode: p.courierCode, active: true, role: 'PICKUP_LEAD' } });
        const f = await this.prisma.redFlag.create({
          data: {
            brandId, pickupId: p.id, type: 'MANIFEST_MISMATCH', severity: 'WARNING',
            title: `${wh.name}: ${left} of ${p.shipments.length} parcels not taken by ${courier?.name ?? p.courierCode}`,
            message, action: `Get the ${left} parcels picked up`, ownerId: owner?.id ?? null, courierContactId: contact?.id ?? null,
            waitingOn: 'COURIER', waitingSince: now, dueAt: new Date(now.getTime() + 4 * 3_600_000), createdAt: now,
          },
        });
        await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'SYSTEM', actorName: `${actor.name} (vendor)`, actorParty: 'VENDOR', body: message, createdAt: now } });
        caseId = f.id;
      }
    }
    return {
      ok: true, handedOverAt: now, waiting: p.shipments.length, handed: h.count, left, caseId,
      // Parcels kept back because their payment is not confirmed: shown to the vendor as "do not hand over".
      keepBack: money.blocked.map((b) => ({ awb: b.awb, orderNumber: b.orderNumber, reason: b.reason })),
    };
  }

  /**
   * The courier's tracking says a parcel was picked up, but it is still on the vendor's
   * shelf (the executive scanned it and left). One case per pickup, with every such AWB.
   */
  async stillHere(actor: Actor, shipmentId: string, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const s = await this.ownShipment(actor, shipmentId);
    if (['BOOKED', 'PICKUP_SCHEDULED'].includes(s.status)) throw new BadRequestException('Not scanned as picked up yet: nothing to report');
    if (['DELIVERED', 'RTO_DELIVERED'].includes(s.status)) throw new BadRequestException('This parcel has already finished its journey');
    const full = await this.prisma.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { courier: true, order: { include: { pickupWarehouse: true } } } });
    const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'SCANNED_NOT_PICKED', resolvedAt: null, ...(s.pickupId ? { pickupId: s.pickupId } : { shipmentId: s.id }) } });
    const awbs = [...new Set([...(open ? (/AWBs: ([\w,\s-]+)$/.exec(open.message)?.[1] ?? '').split(/[,\s]+/).filter(Boolean) : []), s.awb])];
    const title = `${full.order.pickupWarehouse.name}: ${awbs.length} parcel${awbs.length > 1 ? 's' : ''} scanned by ${full.courier.name} but not taken`;
    const message = `The vendor says these are still with them, though ${full.courier.name} scanned them as picked up. AWBs: ${awbs.join(', ')}`;
    if (open) {
      await this.prisma.redFlag.update({ where: { id: open.id }, data: { title, message } });
      await this.prisma.issueEvent.create({ data: { flagId: open.id, kind: 'PARTNER_REPLY', actorName: `${actor.name} (vendor)`, actorParty: 'VENDOR', body: `AWB ${s.awb} is also still with us.`, createdAt: now } });
      return { id: open.id, created: false };
    }
    const owner = await this.brands.ownerFor('OPS');
    const f = await this.prisma.redFlag.create({
      data: { brandId, type: 'SCANNED_NOT_PICKED', severity: 'CRITICAL', title, message, action: 'Ask the courier to collect them today, or fix the false scan', pickupId: s.pickupId, shipmentId: s.pickupId ? null : s.id, courierCode: s.courierCode, ownerId: owner?.id, dueAt: new Date(now.getTime() + 4 * 3600_000), createdAt: now },
    });
    await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'PARTNER_REPLY', actorName: `${actor.name} (vendor)`, actorParty: 'VENDOR', body: `AWB ${s.awb} is still with us, though the courier scanned it as picked up.`, createdAt: now } });
    return { id: f.id, created: true };
  }

  async postpone(actor: Actor, pickupId: string, reason: string, now = new Date()) {
    const res = await this.pickups.postpone(pickupId, reason, { id: actor.id, name: actor.name, warehouseId: actor.role === 'VENDOR' ? this.warehouseOf(actor) : null }, now);
    const brandId = await this.brands.currentBrandId();
    // Tell the vendor (when our team moved it) and the owner of pickups (when the vendor did).
    if (actor.role !== 'VENDOR') {
      await this.alerts.notify({
        brandId,
        phone: res.warehouse.contactPhone,
        name: res.warehouse.name,
        kind: 'PICKUP_POSTPONED',
        title: `Pickup moved · ${res.warehouse.name}`,
        body: `Your ${res.slot} ${res.courier} pickup moved to ${res.movedTo}. Reason: ${reason}`,
        link: '/v',
        dedupeKey: `postpone:${pickupId}:vendor`,
        now,
      });
    } else {
      const owner = await this.brands.ownerFor('OPS');
      if (owner) {
        const user = await this.prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
        await this.alerts.send({
          brandId,
          userId: user.id,
          channel: 'APP',
          to: user.name,
          kind: 'PICKUP_POSTPONED',
          title: `${res.warehouse.name} postponed a pickup`,
          body: `${res.slot} ${res.courier} moved to ${res.movedTo}. Reason: ${reason}`,
          link: '/pickups',
          dedupeKey: `postpone:${pickupId}:ops`,
          now,
        });
      }
    }
    return res;
  }
}
