import type { PrismaService } from '../prisma/prisma.service.js';
import type { LaneBlocks } from './courier.types.js';

const DAY = 24 * 60 * 60 * 1000;
/** A courier that missed this many pickups at one warehouse in a week is not recommended there. */
export const STUCK_MISSES = 2;
/** How long a pin code learned from a scan stays embargoed for that courier. */
export const EMBARGO_DAYS = 14;
/** Courier scan remarks that mean "we do not deliver there right now". */
export const EMBARGO_REMARK = /embargo|non[- ]?serviceable|not serviceable|service(ability)? (suspended|stopped)|oda (closed|restricted)|out of (delivery|service) area|no service/i;

const day = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

/**
 * Before a quote: which couriers cannot deliver to this pin code right now
 * (embargo), and which keep missing pickups at this warehouse (stuck lane).
 * A stuck courier is free again after its next pickup there is done.
 */
export async function laneBlocks(prisma: PrismaService, q: { pincode: string; warehouseId?: string | null }, now = new Date()): Promise<LaneBlocks> {
  const embargoes = await prisma.courierEmbargo.findMany({ where: { pincode: q.pincode, until: { gt: now } } });
  const embargoed = Object.fromEntries(embargoes.map((e) => [e.courierCode, `Not delivering to ${q.pincode} until ${day(e.until)}: ${e.reason}`]));
  const stuck: Record<string, string> = {};
  if (q.warehouseId) {
    const misses = await prisma.pickup.findMany({
      where: { warehouseId: q.warehouseId, slotStart: { gte: new Date(now.getTime() - 7 * DAY), lte: now }, OR: [{ status: 'MISSED' }, { status: 'REASSIGNED', confirmedAt: null }] },
      select: { courierCode: true, slotStart: true },
      orderBy: { slotStart: 'desc' },
    });
    const by = new Map<string, Date[]>();
    for (const m of misses) by.set(m.courierCode, [...(by.get(m.courierCode) ?? []), m.slotStart]);
    for (const [code, at] of by) {
      if (at.length < STUCK_MISSES) continue;
      const since = await prisma.pickup.findFirst({ where: { warehouseId: q.warehouseId, courierCode: code, status: 'PICKED_UP', slotStart: { gt: at[0] } } });
      if (!since) stuck[code] = `Missed ${at.length} pickups at this warehouse in 7 days (last ${day(at[0])}): new orders go to the next best courier until it picks up again`;
    }
  }
  return { embargoed, stuck };
}
