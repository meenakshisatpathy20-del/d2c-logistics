import { checkAddress } from './address-check.js';

/**
 * D6/D7: an address score from 0 to 100 at intake, each point explained in plain words.
 * What a delivery boy needs to find the door: a house or flat number, a street or area, a
 * landmark, a pin code that matches the state, and ideally a map pin or DIGIPIN. An address we
 * delivered to before is trusted outright (D7: learn from our own deliveries).
 */
export type AddressInput = {
  addressLine: string;
  city?: string | null;
  state?: string | null;
  pincode: string;
  hasPin?: boolean; // map pin dropped or DIGIPIN known
  deliveredBefore?: boolean; // a parcel reached this phone at this pin code before
};

export type AddressScore = { score: number; band: 'GOOD' | 'OK' | 'WEAK'; missing: string[]; good: string[] };

const NUMBER = /\b(\d+[a-z]?(\/\d+)?|h\.?\s?no\.?\s?\d+|flat\s?\w+|plot\s?\w+|house\s?\w+|room\s?\w+|shop\s?\w+)\b/i;
// Audit M3: the same checks for an address written in Hindi (Devanagari digits and words).
// \b does not work with Devanagari, so these match anywhere in the line.
const NUMBER_HI = /[०-९]|मकान|फ्लैट|प्लॉट|दुकान|कमरा|मकान नं|म\.?\s?नं/;
const STREET_HI = /रोड|मार्ग|गली|नगर|कॉलोनी|कालोनी|सेक्टर|सोसाइटी|ब्लॉक|विहार|बाज़ार|बाजार|मार्केट|मोहल्ला|मुहल्ला|वार्ड|गांव|गाँव|ग्राम|तहसील|चौक|पार्क|एन्क्लेव/;
const LANDMARK_HI = /के पास|पास में|सामने|पीछे|बगल|नज़दीक|नजदीक|के ऊपर|के नीचे/;
const STREET = /\b(road|rd|street|st|marg|lane|gali|nagar|colony|sector|society|soc|layout|phase|block|vihar|enclave|apartments?|residency|park|chowk|bazaar|bazar|market|mohalla|ward|village|vill|taluka|main|cross|avenue|extension|ext)\b/i;
const LANDMARK = /\b(near|opp|opposite|behind|beside|next to|in front of|landmark|lm|nr|adjacent|close to|above|below)\b/i;

export function addressScore(a: AddressInput): AddressScore {
  if (a.deliveredBefore) return { score: 100, band: 'GOOD', missing: [], good: ['we delivered to this customer at this pin code before'] };
  const check = checkAddress(a);
  const line = a.addressLine.trim();
  const missing: string[] = [];
  const good: string[] = [];
  let score = 100;
  if (!NUMBER.test(line) && !NUMBER_HI.test(line)) { score -= 25; missing.push('house or flat number'); } else good.push('house or flat number');
  if (!STREET.test(line) && !STREET_HI.test(line)) { score -= 15; missing.push('street, area or society name'); } else good.push('street or area');
  if (!LANDMARK.test(line) && !LANDMARK_HI.test(line)) { score -= 10; missing.push('a landmark (near, opposite, behind…)'); } else good.push('landmark');
  for (const w of check.warnings) {
    if (/does not exist/.test(w)) { score -= 40; missing.push(`a real pin code (${a.pincode} does not exist)`); }
    else if (/is not in/.test(w)) { score -= 30; missing.push(`a pin code that matches the state (${w})`); }
    else if (/placeholder|repeated/.test(w)) { score -= 40; missing.push('a real address (this one looks like a placeholder)'); }
    else if (/too short/.test(w) && !missing.includes('house or flat number')) { score -= 15; missing.push('more detail: the address is very short'); }
  }
  if (a.hasPin) { score += 15; good.push('map pin or DIGIPIN'); } else missing.push('a map pin (optional, helps the delivery boy)');
  score = Math.max(0, Math.min(100, score));
  return { score, band: score >= 80 ? 'GOOD' : score >= 60 ? 'OK' : 'WEAK', missing, good };
}
