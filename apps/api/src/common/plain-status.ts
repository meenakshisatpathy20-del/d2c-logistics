import { REASONS, reasonCode } from './reason-code.js';

/**
 * H4: every courier status in plain words with the next step, in English and Hindi,
 * so nobody needs to know "EOD-74" or "UD/Pending". The courier's own code stays one tap below.
 */
export type Lang = 'en' | 'hi';
type Plain = { en: string; hi: string; nextEn: string; nextHi: string };

export const STATUS_PLAIN: Record<string, Plain> = {
  BOOKED: { en: 'Booked, waiting for pickup', hi: 'बुक हो गया, पिकअप का इंतज़ार', nextEn: 'Pack it and mark it ready', nextHi: 'पैक करके तैयार मार्क करें' },
  PICKUP_SCHEDULED: { en: 'Pickup booked', hi: 'पिकअप तय है', nextEn: 'Hand it over when the executive comes', nextHi: 'एग्ज़ीक्यूटिव आने पर सौंप दें' },
  PICKED_UP: { en: 'Picked up from the warehouse', hi: 'वेयरहाउस से उठा लिया', nextEn: 'Nothing: it is moving', nextHi: 'कुछ नहीं: पार्सल चल रहा है' },
  IN_TRANSIT: { en: 'On the way', hi: 'रास्ते में है', nextEn: 'Nothing: it is moving', nextHi: 'कुछ नहीं: पार्सल चल रहा है' },
  OUT_FOR_DELIVERY: { en: 'Out for delivery today', hi: 'आज डिलीवरी के लिए निकला', nextEn: 'Make sure the customer is reachable', nextHi: 'ग्राहक से संपर्क पक्का करें' },
  NDR: { en: 'Delivery failed', hi: 'डिलीवरी नहीं हो पाई', nextEn: 'Confirm a reattempt with the customer', nextHi: 'ग्राहक से दोबारा डिलीवरी तय करें' },
  DELIVERED: { en: 'Delivered', hi: 'डिलीवर हो गया', nextEn: 'Nothing, unless the customer says otherwise', nextHi: 'कुछ नहीं, जब तक ग्राहक कुछ न कहे' },
  RTO_INITIATED: { en: 'Coming back to us', hi: 'हमारे पास वापस आ रहा है', nextEn: 'Ask the customer once if they still want it', nextHi: 'ग्राहक से एक बार पूछें कि क्या अब भी चाहिए' },
  RTO_DELIVERED: { en: 'Back with us', hi: 'हमारे पास वापस आ गया', nextEn: 'Check it in at the warehouse', nextHi: 'वेयरहाउस में चेक-इन करें' },
  CANCELLED: { en: 'Cancelled', hi: 'रद्द', nextEn: 'Nothing', nextHi: 'कुछ नहीं' },
};

const REASON_HI: Record<keyof typeof REASONS, [string, string]> = {
  CUSTOMER_UNAVAILABLE: ['ग्राहक उपलब्ध नहीं था', 'ग्राहक से दिन और दूसरा नंबर लें; दोबारा भेजें'],
  REFUSED: ['ग्राहक ने लेने से मना किया', 'ग्राहक को एक बार कॉल करें; फिर भी मना तो वापसी मंज़ूर करें'],
  ADDRESS_NOT_FOUND: ['पता नहीं मिला', 'ग्राहक से लोकेशन पिन और लैंडमार्क लें; कूरियर को भेजें'],
  ADDRESS_INCOMPLETE: ['पता अधूरा है', 'ग्राहक से मकान नंबर और गली लें; कूरियर को बताएं'],
  COURIER_OPERATIONAL: ['कूरियर की तरफ़ से दिक्कत', 'कूरियर से कारण और नई तारीख लें; झूठी कोशिश तो नहीं, जांचें'],
  DELIVERED_ELSEWHERE: ['किसी और को दिया गया / विवाद', 'कूरियर से डिलीवरी का सबूत मांगें (फ़ोटो, OTP, साइन)'],
  DAMAGED: ['पार्सल टूटा या छेड़छाड़', 'डिलीवरी रोकें, कूरियर से फ़ोटो मांगें, क्लेम करें'],
  OTHER: ['अन्य', 'कूरियर का रिमार्क पढ़कर तय करें'],
};

/** Plain words for a status, using the courier's code and remark for a failed delivery or return. */
export function plainStatus(status: string, opts: { statusCode?: string | null; remark?: string | null; reason?: string | null; lang?: Lang } = {}) {
  const lang = opts.lang ?? 'en';
  const p = STATUS_PLAIN[status] ?? { en: status.replace(/_/g, ' ').toLowerCase(), hi: status, nextEn: "Read the courier's remark", nextHi: 'कूरियर का रिमार्क पढ़ें' };
  const known = opts.reason && opts.reason in REASONS ? (opts.reason as keyof typeof REASONS) : null;
  if ((status === 'NDR' || status === 'RTO_INITIATED') && (opts.statusCode || opts.remark || known)) {
    // The reason already read from the scan (saved on the parcel) wins over reading the remark again.
    const code = known ?? reasonCode(opts.remark ?? null, opts.statusCode ?? null);
    const r = REASONS[code];
    const [hiLabel, hiFix] = REASON_HI[code];
    const head = lang === 'hi' ? `${p.hi}: ${hiLabel}` : `${p.en}: ${r.label.toLowerCase()}`;
    return { label: head, next: lang === 'hi' ? hiFix : r.fix, code: opts.statusCode ?? null, reason: code };
  }
  return { label: lang === 'hi' ? p.hi : p.en, next: lang === 'hi' ? p.nextHi : p.nextEn, code: opts.statusCode ?? null, reason: null };
}
