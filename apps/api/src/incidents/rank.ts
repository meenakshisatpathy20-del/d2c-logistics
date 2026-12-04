/**
 * Why are these parcels stuck? Plain rules score each possible cause from the
 * evidence, so the same facts always give the same answer and every point is
 * shown to the person approving the fix. The AI only puts it in words.
 */
export type Cause = 'COURIER_HUB' | 'VENDOR_NOT_PACKED';
export type Confidence = 'HIGH' | 'MEDIUM' | 'NOT_SURE';

export type Signals = {
  parcels: number;
  packed: number; // marked packed and ready by the vendor
  missedSlots: number; // pickup slots that passed with no pickup
  confirmedSlots: number; // slots the courier confirmed with an executive
  oldestHours: number;
  remindersIgnored: number;
  promisesBroken: number;
  claimsRejected: number; // "warehouse closed" claims the Proof agent rejected
  courierHealthyElsewhere: boolean; // the same courier picked up at other vendors in the last 2 days
};

export type Evidence = { text: string; points: number; for: Cause };

export const CAUSE_LABEL: Record<Cause, string> = { COURIER_HUB: 'Courier missing pickups at this vendor', VENDOR_NOT_PACKED: 'Vendor not ready' };

export function rankCause(s: Signals): { cause: Cause; label: string; confidence: Confidence; evidence: Evidence[]; scores: Record<Cause, number> } {
  const ev: Evidence[] = [];
  const add = (cond: boolean, text: string, points: number, f: Cause) => cond && ev.push({ text, points, for: f });
  const packedShare = s.parcels ? s.packed / s.parcels : 0;
  add(packedShare >= 0.7, `The vendor marked ${s.packed} of ${s.parcels} parcels packed and ready.`, 3, 'COURIER_HUB');
  add(s.missedSlots > 0, `${s.missedSlots} pickup slot${s.missedSlots === 1 ? '' : 's'} passed with no pickup scan.`, 2, 'COURIER_HUB');
  add(s.confirmedSlots === 0 && s.missedSlots > 0, 'No executive was confirmed for the slot.', 1, 'COURIER_HUB');
  add(s.claimsRejected > 0, `${s.claimsRejected} “warehouse closed” claim${s.claimsRejected === 1 ? ' was' : 's were'} rejected by the Proof agent.`, 2, 'COURIER_HUB');
  add(s.remindersIgnored >= 2, `${s.remindersIgnored} reminders to the courier went unanswered.`, 1, 'COURIER_HUB');
  add(s.promisesBroken > 0, `${s.promisesBroken} promised pickup time${s.promisesBroken === 1 ? '' : 's'} passed.`, 1, 'COURIER_HUB');
  add(s.oldestHours >= 48, `The oldest parcel has waited ${Math.floor(s.oldestHours / 24)} days.`, 1, 'COURIER_HUB');
  add(packedShare < 0.5, `Only ${s.packed} of ${s.parcels} parcels are marked packed.`, 3, 'VENDOR_NOT_PACKED');
  add(packedShare < 0.5 && s.confirmedSlots > 0, 'The courier confirmed an executive for the slot.', 2, 'VENDOR_NOT_PACKED');
  add(s.courierHealthyElsewhere && packedShare < 0.5, 'The same courier picked up from other vendors in the last 2 days.', 1, 'VENDOR_NOT_PACKED');
  add(s.courierHealthyElsewhere && packedShare >= 0.7, 'The courier picks up elsewhere, so the problem is this pickup point, not the courier everywhere.', 0, 'COURIER_HUB');
  const scores: Record<Cause, number> = { COURIER_HUB: 0, VENDOR_NOT_PACKED: 0 };
  for (const e of ev) scores[e.for] += e.points;
  const cause: Cause = scores.VENDOR_NOT_PACKED > scores.COURIER_HUB ? 'VENDOR_NOT_PACKED' : 'COURIER_HUB';
  const other: Cause = cause === 'COURIER_HUB' ? 'VENDOR_NOT_PACKED' : 'COURIER_HUB';
  const lead = scores[cause] - scores[other];
  const confidence: Confidence = scores[cause] >= 5 && lead >= 3 ? 'HIGH' : scores[cause] >= 3 && lead >= 1 ? 'MEDIUM' : 'NOT_SURE';
  return { cause, label: CAUSE_LABEL[cause], confidence, evidence: ev.sort((a, b) => b.points - a.points), scores };
}
