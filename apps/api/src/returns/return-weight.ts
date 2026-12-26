import type { PrismaService } from '../prisma/prisma.service.js';

/** Under this share of the weight it left at, a returned box is treated as short (item missing or swapped). */
export const SHORT_SHARE = Number(process.env.RETURN_SHORT_SHARE ?? 0.6);

/**
 * A returned box is weighed at our warehouse and compared with the weight it
 * left at. Far lighter means the item is missing or was swapped on the way: a
 * claim against the courier that carried it back, opened at check-in while
 * the courier's claim window is still open.
 */
export async function checkReturnWeight(
  prisma: PrismaService,
  ownerId: string | undefined,
  p: { brandId: string; orderId: string; orderNumber: string; shipmentId: string; awb: string; courierCode: string; courierName: string; leftAtG: number; weighedG: number; value: number; what: string; now: Date },
) {
  if (!(p.leftAtG > 0) || p.weighedG >= p.leftAtG * SHORT_SHARE) return null;
  const pct = Math.round((p.weighedG / p.leftAtG) * 100);
  return prisma.redFlag.create({
    data: {
      brandId: p.brandId, orderId: p.orderId, shipmentId: p.shipmentId, courierCode: p.courierCode, type: 'RETURN_SHORT', severity: 'CRITICAL', amount: p.value,
      ownerId, waitingOn: 'COURIER', waitingSince: p.now, createdAt: p.now, dueAt: new Date(p.now.getTime() + 48 * 3_600_000),
      title: `${p.what} of #${p.orderNumber} came back ${pct}% of its weight: claim ₹${p.value.toLocaleString('en-IN')} from ${p.courierName}`,
      message: `${p.courierName} · ${p.awb}. Left at ${p.leftAtG} g, weighed ${p.weighedG} g at our warehouse. The item is likely missing or swapped. Keep the box sealed, take a photo on the scale, and claim before the window closes.`,
      action: 'Send the claim with the scale photo',
    },
  });
}

/** A courier refused a return pickup because the parcel is too big or heavy for its executive. */
export const TOO_HEAVY = /too heavy|over ?weight|heavy (parcel|shipment)|bulky|size (issue|exceed)|vehicle (not|unavailable)|bada (hai|parcel)|bhaari/i;
