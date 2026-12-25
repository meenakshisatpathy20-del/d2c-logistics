import type { PrismaService } from '../prisma/prisma.service.js';

const DAY = 24 * 3_600_000;

/**
 * Each courier's claim terms: how long after the event a claim is still
 * accepted, and the most it pays for a parcel without insurance. Demo values
 * in the range Indian couriers' contracts use; replace with each contract's
 * numbers before go-live.
 */
export const CLAIM_TERMS: Record<string, { liabilityCap: number; lostDays: number; damageDays: number; weightDays: number; returnDays: number; invoiceDays: number }> = {
  DELHIVERY: { liabilityCap: 2500, lostDays: 30, damageDays: 7, weightDays: 7, returnDays: 2, invoiceDays: 15 },
  EKART: { liabilityCap: 2000, lostDays: 30, damageDays: 7, weightDays: 7, returnDays: 2, invoiceDays: 15 },
  SHADOWFAX: { liabilityCap: 2000, lostDays: 21, damageDays: 5, weightDays: 7, returnDays: 2, invoiceDays: 15 },
  BLUEDART: { liabilityCap: 5000, lostDays: 30, damageDays: 7, weightDays: 10, returnDays: 3, invoiceDays: 30 },
  XPRESSBEES: { liabilityCap: 2500, lostDays: 30, damageDays: 7, weightDays: 7, returnDays: 2, invoiceDays: 15 },
  AMAZON: { liabilityCap: 5000, lostDays: 30, damageDays: 7, weightDays: 7, returnDays: 2, invoiceDays: 15 },
  BLITZ: { liabilityCap: 2000, lostDays: 15, damageDays: 3, weightDays: 5, returnDays: 1, invoiceDays: 15 },
  PIKNDEL: { liabilityCap: 2000, lostDays: 15, damageDays: 3, weightDays: 5, returnDays: 1, invoiceDays: 15 },
};
const DEFAULT_TERMS = { liabilityCap: 2000, lostDays: 30, damageDays: 7, weightDays: 7, returnDays: 2, invoiceDays: 15 };
export const termsFor = (code: string | null | undefined) => (code && CLAIM_TERMS[code]) || DEFAULT_TERMS;

/** Case types that are money to claim from the courier, the window that applies, and what to send with the claim. */
const CLAIMS: Record<string, { window: keyof typeof DEFAULT_TERMS; from: 'LAST_SCAN' | 'DELIVERED' | 'OPENED'; send: string }> = {
  LOST: { window: 'lostDays', from: 'LAST_SCAN', send: 'the invoice copy and the last scan; ask for the lost declaration' },
  DAMAGED: { window: 'damageDays', from: 'DELIVERED', send: "the customer's open-box photos and the POD remarks" },
  NOT_RECEIVED: { window: 'damageDays', from: 'DELIVERED', send: 'the POD with signature and GPS, and the customer complaint' },
  RTO_DAMAGED: { window: 'returnDays', from: 'OPENED', send: 'the check-in photos and weight next to the packing photo' },
  RETURN_SHORT: { window: 'returnDays', from: 'OPENED', send: 'the check-in weight and photos next to the packed weight and packing photo' },
  WEIGHT_DISPUTE: { window: 'weightDays', from: 'OPENED', send: 'the packing photo on the scale and the box size' },
  WEIGHT_CHARGE: { window: 'weightDays', from: 'OPENED', send: 'the packing photo on the scale and the box size' },
  DELIVERED_AFTER_RTO: { window: 'damageDays', from: 'OPENED', send: 'our return request with its time and the delivery scan' },
  OVERCHARGED: { window: 'invoiceDays', from: 'OPENED', send: 'the booking rate and the invoice line' },
  INVOICE_MISMATCH: { window: 'invoiceDays', from: 'OPENED', send: 'the held invoice lines with our booking for each' },
  CLAIM_NOT_PAID: { window: 'invoiceDays', from: 'OPENED', send: 'the claim reference and the date it was accepted' },
};
export const isClaim = (type: string) => type in CLAIMS;

const day = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

/**
 * The claim clock: every open money case gets the courier's last day to claim,
 * a reminder 2 days before, and a note when the window has closed. Runs with
 * the watchdog.
 */
export async function claimClock(prisma: PrismaService, brandId: string, now: Date) {
  const open = await prisma.redFlag.findMany({
    where: { brandId, resolvedAt: null, type: { in: Object.keys(CLAIMS) } },
    include: { shipment: { select: { courierCode: true, lastScanAt: true, events: { where: { status: 'DELIVERED' }, orderBy: { occurredAt: 'desc' }, take: 1, select: { occurredAt: true } } } } },
  });
  let touched = 0;
  for (const f of open) {
    const c = CLAIMS[f.type];
    const code = f.courierCode ?? f.shipment?.courierCode;
    const terms = termsFor(code);
    if (!f.claimBy) {
      const base = c.from === 'DELIVERED' ? (f.shipment?.events[0]?.occurredAt ?? f.createdAt) : c.from === 'LAST_SCAN' ? (f.shipment?.lastScanAt ?? f.createdAt) : f.createdAt;
      const claimBy = new Date(base.getTime() + terms[c.window] * DAY);
      await prisma.redFlag.update({ where: { id: f.id }, data: { claimBy } });
      await prisma.issueEvent.create({ data: { flagId: f.id, kind: 'SYSTEM', actorName: 'Claim clock', actorParty: 'SYSTEM', body: `Claim with the courier by ${day(claimBy)} (${terms[c.window]}-day window). Send ${c.send}.`, createdAt: now } });
      touched++;
      continue;
    }
    const left = f.claimBy.getTime() - now.getTime();
    if (left <= 0) {
      if (await prisma.issueEvent.findFirst({ where: { flagId: f.id, body: { startsWith: 'Claim window closed' } } })) continue;
      await prisma.issueEvent.create({ data: { flagId: f.id, kind: 'SYSTEM', actorName: 'Claim clock', actorParty: 'SYSTEM', body: `Claim window closed on ${day(f.claimBy)}. If the claim was filed, add its reference; otherwise ask the courier's account manager for an exception.`, createdAt: now } });
      touched++;
    } else if (left <= 2 * DAY) {
      if (await prisma.issueEvent.findFirst({ where: { flagId: f.id, body: { startsWith: 'Claim window closes' } } })) continue;
      await prisma.redFlag.update({ where: { id: f.id }, data: { severity: 'CRITICAL', dueAt: f.claimBy } });
      await prisma.issueEvent.create({ data: { flagId: f.id, kind: 'SYSTEM', actorName: 'Claim clock', actorParty: 'SYSTEM', body: `Claim window closes ${day(f.claimBy)}: file it today with ${c.send}.`, createdAt: now } });
      touched++;
    }
  }
  return touched;
}
