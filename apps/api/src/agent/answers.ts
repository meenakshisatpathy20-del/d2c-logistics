/**
 * The agent answers a courier's question about a parcel from our own data, so
 * nobody on our team has to look it up and type it into the group.
 */
export type Topic = 'ADDRESS' | 'PHONE' | 'COD' | 'WEIGHT' | 'SLOT' | 'VENDOR';

const TOPICS: [Topic, RegExp][] = [
  ['ADDRESS', /\b(address|location|landmark|pata|pincode|pin code|kahan|kaha)\b/],
  ['PHONE', /\b(phone|mobile|contact|number|no\.?|call)\b.*\b(customer|consignee|buyer|cust)\b|\b(customer|consignee|buyer|cust)\b.*\b(phone|mobile|contact|number|no\.?|call)\b/],
  ['COD', /\b(cod|collect|collectable|amount|kitna|kitne|payment)\b/],
  ['WEIGHT', /\b(weight|wt|kg|grams?|dimension|size)\b/],
  ['SLOT', /\b(slot|pickup time|pick ?up kab|kab tak|timing)\b/],
  ['VENDOR', /\b(vendor|warehouse|seller|shipper)\b.*\b(address|contact|number|phone|location)\b/],
];
const ASKING = /\?|\b(pls|please|plz|share|send|bhejo|batao|bataiye|kya|kitna|kitne|kab|kaun|what|where|which|how|confirm)\b/;

/** The facts a courier is asking for, or null if the message is not a question about a parcel. */
export function courierQuestion(text: string): Topic[] | null {
  const t = text.toLowerCase();
  if (!ASKING.test(t)) return null;
  const found = TOPICS.filter(([, re]) => re.test(t)).map(([k]) => k);
  // "Vendor address" is about the pickup point, not the customer's address.
  const topics = found.includes('VENDOR') ? found.filter((k) => k !== 'ADDRESS' && k !== 'PHONE') : found;
  return topics.length ? topics : null;
}

export type ParcelFacts = {
  awb: string;
  status: string;
  customerName: string;
  customerPhone: string;
  address: string;
  paymentMode: string;
  cod: number;
  weightGrams: number;
  dims: string;
  slot: string | null;
  vendor: { name: string; address: string; contact: string; phone: string; hours: string };
};

/** Customer numbers go only to a parcel at the door: out for delivery or a failed attempt. */
const AT_DOOR = ['OUT_FOR_DELIVERY', 'NDR'];

export function answerLine(topics: Topic[], p: ParcelFacts): string {
  const parts: string[] = [];
  for (const k of topics) {
    if (k === 'ADDRESS') parts.push(`deliver to ${p.customerName}, ${p.address}`);
    if (k === 'PHONE') parts.push(AT_DOOR.includes(p.status) ? `customer ${p.customerName}: ${p.customerPhone}` : 'the customer number is shared once it is out for delivery');
    if (k === 'COD') parts.push(p.paymentMode === 'COD' && p.cod > 0 ? `collect ₹${p.cod.toLocaleString('en-IN')} COD` : 'prepaid, collect nothing');
    if (k === 'WEIGHT') parts.push(`${p.weightGrams} g, ${p.dims} cm`);
    if (k === 'SLOT') parts.push(p.slot ? `pickup slot ${p.slot} at ${p.vendor.name}` : 'no pickup slot (already picked up)');
    if (k === 'VENDOR') parts.push(`pickup from ${p.vendor.name}, ${p.vendor.address} (${p.vendor.contact}, ${p.vendor.phone}), open ${p.vendor.hours}`);
  }
  return `AWB ${p.awb}: ${parts.join('; ')}.`;
}
