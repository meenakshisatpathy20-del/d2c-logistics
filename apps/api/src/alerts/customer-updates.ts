import type { AlertsService } from './alerts.service.js';
import { fullLink } from './alerts.service.js';

/**
 * Automatic updates to the customer at each step, each with the tracking
 * link where they can pick another day, fix the address or tell us something
 * went wrong. Nobody on the team has to call. SMS (and WhatsApp once Meta
 * approves the templates); kept as Demo in Messages until SMS is connected.
 */
export type CustomerStep = 'BOOKED' | 'OUT_FOR_DELIVERY' | 'NDR' | 'RTO_INITIATED' | 'DELIVERED' | 'NEW_DATE' | 'MORNING_CHECK' | 'EVENING_BEFORE';

type Info = { orderNumber: string; courier: string; cod: number; discount?: number | null; remark?: string | null; code?: string | null; date?: string; was?: string };

export type Lang = 'en' | 'hi';
/** The customer's language: set on the order (store or portal), else the platform default. */
export const langOf = (o: { language?: string | null }): Lang => ((o.language ?? process.env.CUSTOMER_LANGUAGE) === 'hi' ? 'hi' : 'en');

/** Hindi for Tier 2 and 3 customers; amounts and links stay as they are. */
function hindiText(step: CustomerStep, o: Info, link: string) {
  const pay = o.cod > 0 ? ` ₹${o.cod.toLocaleString('en-IN')} तैयार रखें (नकद या UPI, सिर्फ़ कूरियर को).` : '';
  switch (step) {
    case 'BOOKED':
      return `आपका ऑर्डर ${o.orderNumber} ${o.courier} से भेज दिया गया है. ट्रैक करें, डिलीवरी का दिन चुनें या पता ठीक करें: ${link}`;
    case 'OUT_FOR_DELIVERY':
      return `आपका ऑर्डर ${o.orderNumber} आज पहुँचेगा.${pay}${o.code ? ` डिलीवरी कोड ${o.code}: पार्सल मिलने पर ही बताएं.` : ''} घर पर नहीं हैं? दूसरा दिन चुनें: ${link}`;
    case 'NDR':
      return `ऑर्डर ${o.orderNumber} की डिलीवरी नहीं हो पाई${o.remark ? ` (कूरियर: ${o.remark})` : ''}. क्या कूरियर सच में आया था? एक टैप में बताएं: ${link}`;
    case 'RTO_INITIATED':
      return `ऑर्डर ${o.orderNumber} हमें वापस भेजा जा रहा है. अब भी चाहिए? आज ही बताएं: ${link}`;
    case 'DELIVERED':
      return `ऑर्डर ${o.orderNumber} डिलीवर हो गया. कैसा रहा? रेटिंग दें. नहीं मिला? 48 घंटे में बताएं: ${link}`;
    case 'EVENING_BEFORE':
      return `ऑर्डर ${o.orderNumber} कल पहुँचेगा.${pay}${o.discount ? ` अभी ऑनलाइन पेमेंट करें तो ₹${o.discount} की छूट.` : ''} कब घर पर होंगे? सुबह, दोपहर या शाम चुनें: ${link}`;
    case 'MORNING_CHECK':
      return `आज आपका ऑर्डर ${o.orderNumber} ${o.courier} से आ सकता है.${pay} क्या आप घर पर होंगे? एक टैप में बताएं, लोकेशन भेजें या दूसरा दिन चुनें: ${link}`;
    case 'NEW_DATE':
      return `ऑर्डर ${o.orderNumber} अब ${o.date} तक पहुँचेगा${o.was ? ` (पहले ${o.was})` : ''}. ${o.courier} ने तारीख बदली है. ट्रैक करें या दूसरा दिन चुनें: ${link}`;
  }
}

export function customerText(step: CustomerStep, o: Info, link: string, lang: Lang = 'en') {
  if (lang === 'hi') return hindiText(step, o, link);
  const pay = o.cod > 0 ? ` Keep ₹${o.cod.toLocaleString('en-IN')} ready (cash or UPI to the courier only).` : '';
  switch (step) {
    case 'BOOKED':
      return `Your order ${o.orderNumber} is on its way with ${o.courier}. Track it, pick a delivery day or fix the address: ${link}`;
    case 'OUT_FOR_DELIVERY':
      return `Your order ${o.orderNumber} arrives today.${pay}${o.code ? ` Delivery code ${o.code}: give it only when you have the parcel.` : ''} Not home? Pick another day: ${link}`;
    case 'NDR':
      return `We could not deliver order ${o.orderNumber}${o.remark ? ` (courier says: ${o.remark})` : ''}. Did the courier really come? Tell us in one tap: ${link}`;
    case 'RTO_INITIATED':
      return `Order ${o.orderNumber} is being sent back to us. Still want it? Tell us today: ${link}`;
    case 'DELIVERED':
      return `Order ${o.orderNumber} is delivered. How did it go? Rate it in one tap. Did not get it? Tell us within 48 hours: ${link}`;
    case 'EVENING_BEFORE':
      return `Your order ${o.orderNumber} arrives tomorrow.${pay}${o.discount ? ` Pay online now and get ₹${o.discount} off.` : ''} When will you be home? Pick morning, afternoon or evening: ${link}`;
    case 'MORNING_CHECK':
      return `Your order ${o.orderNumber} may arrive today with ${o.courier}.${pay} Will you be home? Confirm in one tap, share your location or pick another day: ${link}`;
    case 'NEW_DATE':
      return `Order ${o.orderNumber} will now arrive by ${o.date}${o.was ? ` (earlier ${o.was})` : ''}. ${o.courier} changed the date. Track it or pick another day: ${link}`;
  }
}

/** M15: email subjects, short and plain. */
const EMAIL_SUBJECT: Record<CustomerStep, string> = {
  BOOKED: 'on its way', OUT_FOR_DELIVERY: 'arrives today', NDR: 'we could not deliver', RTO_INITIATED: 'being sent back',
  DELIVERED: 'delivered', NEW_DATE: 'new delivery date', MORNING_CHECK: 'may arrive today', EVENING_BEFORE: 'arrives tomorrow',
};

/** I4: the screen each message opens on the order page. */
const DO: Partial<Record<CustomerStep, string>> = { MORNING_CHECK: 'time', EVENING_BEFORE: 'time', OUT_FOR_DELIVERY: 'day', NEW_DATE: 'day', RTO_INITIATED: 'reattempt', DELIVERED: 'rate' };

export async function sendCustomerUpdate(
  alerts: AlertsService,
  m: { brandId: string; shipmentId: string; step: CustomerStep; phone: string; orderNumber: string; courier: string; cod: number; discount?: number | null; email?: string | null; remark?: string | null; now: Date; lang?: Lang; path?: string; attemptAt?: Date; code?: string | null; date?: string; was?: string; dayKey?: string },
) {
  // A failed delivery gets its own one-tap link ("did the courier come?"), no sign-in needed.
  // I4: every message opens the exact screen for what it asks, not a menu.
  const path = m.path ?? `/track?o=${encodeURIComponent(m.orderNumber)}${DO[m.step] ? `&do=${DO[m.step]}` : ''}`;
  const link = fullLink(path);
  const sms = await alerts.send({
    brandId: m.brandId,
    channel: 'SMS',
    to: `+91 ${m.phone.replace(/\D/g, '').slice(-10)}`,
    kind: `CUSTOMER_${m.step}`,
    title: `Customer update: ${m.step.replace(/_/g, ' ').toLowerCase()} · ${m.orderNumber}`,
    body: customerText(m.step, m, link, m.lang),
    link: path,
    // One message per step per parcel, however often tracking runs.
    // A second failed attempt on another day asks again.
    // A new delivery date: once per new day, however many scans repeat it.
    dedupeKey: `customer:${m.shipmentId}:${m.step}${m.attemptAt ? `:${m.attemptAt.toISOString()}` : ''}${m.dayKey ? `:${m.dayKey}` : ''}`,
    now: m.now,
  });
  // M15: the same update by email when the store gave us the customer's email.
  if (m.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email)) {
    await alerts.send({
      brandId: m.brandId, channel: 'EMAIL', to: m.email, kind: `CUSTOMER_${m.step}`,
      title: `Order ${m.orderNumber}: ${EMAIL_SUBJECT[m.step]}`,
      body: customerText(m.step, m, link, m.lang), link: path,
      dedupeKey: `customer-email:${m.shipmentId}:${m.step}${m.attemptAt ? `:${m.attemptAt.toISOString()}` : ''}${m.dayKey ? `:${m.dayKey}` : ''}`,
      now: m.now,
    });
  }
  return sms;
}
