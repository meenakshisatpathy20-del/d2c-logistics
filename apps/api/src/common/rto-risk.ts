/**
 * Rule-based RTO risk (0-100), shown before a parcel ships so the team can
 * call the customer or ask for an advance first. Rules come from our own
 * returns: COD with no advance, high-value COD, far-off zones, weak addresses
 * and customers who refused before.
 */
export type RtoRiskInput = {
  paymentMode: 'PREPAID' | 'COD';
  orderValue: number;
  codAdvance: number;
  pincode: string;
  addressLine: string;
  pastReturns: number;
  /** Share of our parcels to this pin code area that came back (0-1), when we have enough to judge. */
  areaReturnShare?: number | null;
  /** First order from this mobile number. */
  newCustomer?: boolean;
  /** D4: share of this product's parcels that came back (0-1), when there are enough to judge. */
  productReturnShare?: number | null;
  /** D6: the address score (0-100); replaces the simple short-address rule when given. */
  addressScore?: number | null;
  /** D7: a parcel reached this customer at this pin code before. */
  deliveredBefore?: boolean;
};

const FAR_PREFIXES = ['78', '79', '737', '18', '19', '744'];

export function rtoRisk(o: RtoRiskInput): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 5;
  if (o.paymentMode === 'COD') {
    score += 25;
    if (o.codAdvance <= 0) {
      score += 15;
      reasons.push('COD with no advance');
    }
    // D4: refusals rise with the cash asked at the door (about 5% under ₹1,000, 12% to ₹2,000, 29% above).
    if (o.orderValue >= 2000) {
      score += 15;
      reasons.push('High-value COD');
    } else if (o.orderValue >= 1000) {
      score += 7;
      reasons.push('COD of ₹1,000 or more');
    }
  }
  if (FAR_PREFIXES.some((p) => o.pincode.startsWith(p))) {
    score += 10;
    reasons.push('Far-off pin code');
  }
  if (o.addressScore != null) {
    if (o.addressScore < 60) {
      score += 15;
      reasons.push(`Weak address (score ${o.addressScore} of 100)`);
    } else if (o.addressScore < 80) {
      score += 5;
      reasons.push(`Address could be clearer (score ${o.addressScore} of 100)`);
    }
  } else {
    const addr = o.addressLine.trim();
    if (addr.length < 20 || !/\d/.test(addr)) {
      score += 15;
      reasons.push('Short address or no house number');
    }
  }
  if (o.productReturnShare != null && o.productReturnShare >= 0.25) {
    score += 10;
    reasons.push(`${Math.round(o.productReturnShare * 100)}% of this product's parcels came back`);
  }
  if (o.pastReturns > 0) {
    score += 30;
    reasons.push(`Refused ${o.pastReturns} order${o.pastReturns > 1 ? 's' : ''} before`);
  }
  if (o.areaReturnShare != null && o.areaReturnShare >= 0.3) {
    score += 15;
    reasons.push(`${Math.round(o.areaReturnShare * 100)}% of our parcels to this area came back`);
  }
  if (o.newCustomer && o.paymentMode === 'COD') {
    score += 5;
    reasons.push('First order from this number');
  }
  if (o.deliveredBefore) {
    score -= 15;
    reasons.push('Delivered to this customer here before');
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

export const riskLevel = (score: number | null | undefined) =>
  score == null ? null : score >= 60 ? 'HIGH' : score >= 35 ? 'MEDIUM' : 'LOW';

/**
 * Evidence audit: a stable code for each rule, saved on the order, so the calibration report can compare
 * the return rate of orders where a rule fired with orders where it did not.
 */
export const RULE_CODES: Array<[RegExp, string, string]> = [
  [/^COD with no advance/, 'COD_NO_ADVANCE', 'COD with no advance'],
  [/^High-value COD/, 'COD_HIGH_VALUE', 'COD of ₹2,000 or more'],
  [/^COD of ₹1,000/, 'COD_MID_VALUE', 'COD of ₹1,000–2,000'],
  [/^Far-off pin code/, 'FAR_PIN', 'Far-off pin code'],
  [/^Weak address/, 'ADDRESS_WEAK', 'Address score under 60'],
  [/^Address could be clearer/, 'ADDRESS_OK', 'Address score 60–79'],
  [/^Short address/, 'ADDRESS_SHORT', 'Short address or no house number'],
  [/product's parcels came back/, 'PRODUCT_RETURNS', "Product's parcels often come back"],
  [/^Refused/, 'REFUSED_BEFORE', 'Customer refused before'],
  [/parcels to this area came back/, 'AREA_RETURNS', 'Area with many returns'],
  [/^First order/, 'NEW_CUSTOMER_COD', 'First order, COD'],
];
export const ruleCodes = (reasons: string[]) => [...new Set(reasons.flatMap((r) => RULE_CODES.filter(([re]) => re.test(r)).map(([, c]) => c)))];

/** Stable 0-1 bucket for an id (the same order always lands in the same group). */
export function bucket(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}
export const inHoldout = (id: string, share: number) => share > 0 && bucket(`holdout:${id}`) < Math.min(0.5, share);
