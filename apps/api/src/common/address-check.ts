/**
 * Address check before booking: the most common reason a parcel comes back is
 * an address the delivery boy cannot find. Rules only, so every warning can be
 * explained to the customer in one line. Nothing here blocks a booking by
 * itself; it decides whether we ask the customer to confirm first.
 */

/** India Post: the first two digits of a pin code give the state (postal circle). */
const PIN_STATES: Array<[number, number, string[]]> = [
  [11, 11, ['delhi', 'new delhi']],
  [12, 13, ['haryana']],
  [14, 15, ['punjab']],
  [16, 16, ['punjab', 'chandigarh', 'haryana']],
  [17, 17, ['himachal pradesh']],
  [18, 19, ['jammu and kashmir', 'ladakh', 'jammu & kashmir']],
  [20, 23, ['uttar pradesh']],
  [24, 26, ['uttar pradesh', 'uttarakhand']],
  [27, 28, ['uttar pradesh']],
  [30, 34, ['rajasthan']],
  [36, 39, ['gujarat', 'dadra and nagar haveli and daman and diu', 'daman and diu', 'dadra and nagar haveli']],
  [40, 40, ['maharashtra', 'goa']],
  [41, 44, ['maharashtra']],
  [45, 48, ['madhya pradesh']],
  [49, 49, ['chhattisgarh']],
  [50, 50, ['telangana', 'andhra pradesh']],
  [51, 53, ['andhra pradesh', 'telangana']],
  [56, 59, ['karnataka']],
  [60, 64, ['tamil nadu', 'puducherry', 'pondicherry']],
  [67, 69, ['kerala', 'lakshadweep']],
  [70, 74, ['west bengal', 'sikkim', 'andaman and nicobar islands', 'andaman and nicobar']],
  [75, 77, ['odisha', 'orissa']],
  [78, 78, ['assam']],
  [79, 79, ['arunachal pradesh', 'manipur', 'meghalaya', 'mizoram', 'nagaland', 'tripura', 'assam']],
  [80, 85, ['bihar', 'jharkhand']],
];

const ALL_STATES = new Set(PIN_STATES.flatMap(([, , s]) => s));
const SHORT: Record<string, string> = { up: 'uttar pradesh', mp: 'madhya pradesh', ap: 'andhra pradesh', tn: 'tamil nadu', wb: 'west bengal', hp: 'himachal pradesh', jk: 'jammu and kashmir', mh: 'maharashtra', ka: 'karnataka', dl: 'delhi', nct: 'delhi', 'nct of delhi': 'delhi', 'uttaranchal': 'uttarakhand', 'j&k': 'jammu and kashmir', 'tamilnadu': 'tamil nadu' };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z& ]/g, ' ').replace(/\s+/g, ' ').trim();

/** The states a pin code can belong to, or null for an unknown prefix. */
export function statesForPin(pincode: string): string[] | null {
  const p = Number(pincode.slice(0, 2));
  // Audit M4: Army Postal Service (APO/FPO) pin codes, 90xxxx in use: real, but not tied to any state.
  if (isArmyPin(pincode)) return [];
  return PIN_STATES.find(([a, b]) => p >= a && p <= b)?.[2] ?? null;
}

/** Army Postal Service pin codes (first digit 9): real addresses with no state to match. */
export const isArmyPin = (pincode: string) => /^90\d{4}$/.test(pincode);

const JUNK = /\b(test|testing|asdf|qwerty|xyz|abc|dummy|na|n\/a|nil|none|same|address|no address)\b/i;
// A house, flat, plot, shop or building to find: a number, or a word that names one.
const PLACE = /\d|\b(house|flat|plot|shop|room|floor|bldg|building|block|tower|apartment|apt|villa|bungalow|chawl|niwas|nivas|bhavan|bhawan|sadan|kothi|gali|lane|h\.?no|door|quarter|qtr|wing)\b/i;

export interface AddressCheck {
  ok: boolean;
  /** Plain reasons, shown to ops and to the customer. */
  warnings: string[];
}

export function checkAddress(a: { addressLine: string; city?: string | null; state?: string | null; pincode: string }): AddressCheck {
  const w: string[] = [];
  const line = a.addressLine.trim();
  const words = line.split(/[\s,]+/).filter((x) => x.length > 1);
  if (JUNK.test(line) && words.length < 6) w.push('the address looks like a placeholder');
  if (/(.)\1{4,}/.test(line)) w.push('the address has repeated letters');
  if (words.length < 4) w.push('the address is too short: add house number, street and area');
  else if (!PLACE.test(line) && !/[०-९]|मकान|फ्लैट|प्लॉट|दुकान|कमरा|भवन|निवास/.test(line)) w.push('no house, flat or building number');
  const state = a.state ? SHORT[norm(a.state)] ?? norm(a.state) : '';
  const states = statesForPin(a.pincode);
  if (state && states && states.length && ALL_STATES.has(state) && !states.includes(state)) w.push(`pin code ${a.pincode} is not in ${a.state}`);
  if (!states) w.push(`pin code ${a.pincode} does not exist`);
  return { ok: w.length === 0, warnings: w };
}
