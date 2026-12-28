import { remitDays } from '../cod/cod.js';
import { termsFor } from './claims.js';
import { DEMO_COURIERS } from './demo/profiles.js';

/**
 * E3: what every courier contract must say, so money lost to a courier can be claimed back.
 * Each line is either in the contract (with the number we hold them to) or still to agree.
 * Proof decides a dispute, so attempt evidence and reason codes through the API are on the list.
 */
export type ChecklistLine = { item: string; status: 'IN_CONTRACT' | 'TO_AGREE'; value: string | null; why: string };

const LIVE_API: Record<string, { reasonCodes: boolean; callLog: boolean; location: boolean }> = {
  DELHIVERY: { reasonCodes: true, callLog: false, location: true },
};

export function contractChecklist(code: string): ChecklistLine[] {
  const t = termsFor(code);
  const p = DEMO_COURIERS.find((c) => c.code === code);
  const api = LIVE_API[code];
  const yes = (item: string, value: string, why: string): ChecklistLine => ({ item, status: 'IN_CONTRACT', value, why });
  const ask = (item: string, why: string): ChecklistLine => ({ item, status: 'TO_AGREE', value: null, why });
  return [
    yes('COD paid to us within', `${remitDays()} days of delivery`, 'Late COD is our cash stuck with the courier'),
    ask('Late fee on COD paid after the cycle', 'Without a fee there is no reason to pay on time'),
    ask('Courier pays COD it collected but did not send', 'Cash marked delivered but never paid over'),
    ask('Courier pays a parcel delivered after it was marked returned', 'A "returned" parcel delivered to someone else is a loss'),
    yes('Lost or damaged parcel: claim limit', `₹${t.liabilityCap.toLocaleString('en-IN')} per parcel`, 'Above this we carry the loss ourselves'),
    yes('Claim deadlines', `lost ${t.lostDays} days, damaged ${t.damageDays} days, weight ${t.weightDays} days`, 'A claim after the deadline is refused'),
    p ? yes('Pickup on time (promised)', `${p.pickupOnTimePct}% of pickups in the slot`, 'Missed pickups delay every parcel that day') : ask('Pickup on time (promised)', 'Missed pickups delay every parcel that day'),
    api?.callLog ? yes('Call log for each attempt through the API', 'yes', 'Proof that the executive called before marking "not available"') : ask('Call log for each attempt through the API', 'Proof that the executive called before marking "not available"'),
    api?.location ? yes('Scan location for each attempt through the API', 'yes', 'Proof the executive was at the address') : ask('Scan location for each attempt through the API', 'Proof the executive was at the address'),
    api?.reasonCodes ? yes('Failed-delivery reason codes through the API', 'yes', 'One reason per failure, so problems are counted and fixed') : ask('Failed-delivery reason codes through the API', 'One reason per failure, so problems are counted and fixed'),
    ask('A disputed attempt does not count toward the three attempts', 'Otherwise a fake attempt pushes the parcel toward return'),
  ];
}
