/**
 * One reason code for every failed delivery (NDR) and return (RTO), so the same
 * problem is counted and fixed the same way whatever the courier wrote.
 * The 8 categories follow the failed-delivery research; Delhivery's own NDR codes map first.
 */
export const REASONS = {
  CUSTOMER_UNAVAILABLE: { label: 'Customer not available', fix: 'Ask the customer for a day and a second number; reattempt' },
  REFUSED: { label: 'Customer refused', fix: 'Call the customer once; if still refused, approve the return' },
  ADDRESS_NOT_FOUND: { label: 'Address not found', fix: 'Ask the customer for a map pin and a landmark; send it to the courier' },
  ADDRESS_INCOMPLETE: { label: 'Address incomplete', fix: 'Ask the customer for the house number and street; update the courier' },
  COURIER_OPERATIONAL: { label: 'Courier problem (late, no attempt, area off)', fix: 'Ask the courier for the reason and a new date; check for a fake attempt' },
  DELIVERED_ELSEWHERE: { label: 'Delivered to someone else / disputed', fix: 'Ask the courier for proof of delivery (photo, OTP, signature)' },
  DAMAGED: { label: 'Damaged or tampered', fix: 'Stop delivery, ask the courier for photos, raise a claim' },
  OTHER: { label: 'Other', fix: "Read the courier's remark and decide" },
} as const;
export type ReasonCode = keyof typeof REASONS;

/** Delhivery NDR status codes we have seen, mapped. */
const DELHIVERY: Record<string, ReasonCode> = {
  EOD_74: 'CUSTOMER_UNAVAILABLE', // consignee unavailable
  EOD_15: 'CUSTOMER_UNAVAILABLE', // door locked
  EOD_104: 'CUSTOMER_UNAVAILABLE', // asked for a future date
  EOD_11: 'REFUSED',
  EOD_69: 'REFUSED', // refused: COD amount not ready
  EOD_3: 'ADDRESS_INCOMPLETE',
  EOD_6: 'ADDRESS_NOT_FOUND',
  EOD_43: 'ADDRESS_NOT_FOUND', // out of delivery area
  EOD_86: 'COURIER_OPERATIONAL', // not attempted
  EOD_111: 'COURIER_OPERATIONAL', // vehicle breakdown
  ST_108: 'DAMAGED',
};

/** First matching rule wins: order matters (e.g. "refused, address wrong" is a refusal). */
const RULES: Array<[RegExp, ReasonCode]> = [
  [/damag|tamper|broken|leak|torn|open(ed)? box|seal/i, 'DAMAGED'],
  [/refus|reject|cancel+ed by (customer|consignee)|does ?n.?t want|not interested|no longer (needed|want)|cod (amount )?not ready|no cash/i, 'REFUSED'],
  [/delivered to (neighbou?r|security|guard|reception|someone)|wrong person|pod (disput|mismatch)|handed (over )?to/i, 'DELIVERED_ELSEWHERE'],
  [/incomplete|insufficient|house (no|number)|flat (no|number)|landmark (missing|needed)|address (not complete|partial)/i, 'ADDRESS_INCOMPLETE'],
  [/address (not found|wrong|incorrect|unlocatable|not locat)|unable to locate|could not (find|locate)|out of (delivery )?area|oda|wrong pincode|shifted|moved/i, 'ADDRESS_NOT_FOUND'],
  [/not available|unavailable|door ?lock|premises? (closed|locked)|no one|nobody at|not (at )?home|not reachable|unreachable|switched off|not (picking|answering|responding)|future date|resched|asked .* later|out of station/i, 'CUSTOMER_UNAVAILABLE'],
  [/not attempted|no attempt|vehicle|breakdown|late arrival|misroute|heavy (load|rain)|strike|curfew|holiday|bad weather|capacity|staff shortage|shipment (held|delayed)|embargo|restricted/i, 'COURIER_OPERATIONAL'],
];

export function reasonCode(remark: string | null | undefined, statusCode?: string | null): ReasonCode {
  const code = statusCode?.trim().toUpperCase();
  if (code && DELHIVERY[code]) return DELHIVERY[code];
  const text = (remark ?? '').trim();
  if (!text) return 'CUSTOMER_UNAVAILABLE'; // couriers leave the remark empty mostly for "not available"
  for (const [re, c] of RULES) if (re.test(text)) return c;
  return 'OTHER';
}

export const reasonText = (c: string) => {
  const r = REASONS[c as ReasonCode] ?? REASONS.OTHER;
  return `${r.label} → ${r.fix}`;
};
