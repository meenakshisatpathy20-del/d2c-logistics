import type { CourierAdapter } from '../courier.types.js';
import type { DemoCourierProfile } from '../demo/profiles.js';
import { AmazonShippingAdapter } from './amazon.adapter.js';
import { BlueDartAdapter } from './bluedart.adapter.js';
import { DelhiveryAdapter } from './delhivery.adapter.js';
import { EkartAdapter } from './ekart.adapter.js';
import { ShadowfaxAdapter } from './shadowfax.adapter.js';
import { XpressbeesAdapter } from './xpressbees.adapter.js';

/** The keys each courier needs to book live. A courier missing any of them stays in demo. */
export const LIVE_KEYS: Record<string, string[]> = {
  DELHIVERY: ['DELHIVERY_API_TOKEN'],
  XPRESSBEES: ['XPRESSBEES_EMAIL', 'XPRESSBEES_PASSWORD'],
  SHADOWFAX: ['SHADOWFAX_API_TOKEN'],
  EKART: ['EKART_CLIENT_ID', 'EKART_USERNAME', 'EKART_PASSWORD'],
  BLUEDART: ['BLUEDART_CLIENT_ID', 'BLUEDART_CLIENT_SECRET', 'BLUEDART_LOGIN_ID', 'BLUEDART_LICENCE_KEY', 'BLUEDART_CUSTOMER_CODE'],
  AMAZON: ['AMAZON_SHIPPING_CLIENT_ID', 'AMAZON_SHIPPING_CLIENT_SECRET', 'AMAZON_SHIPPING_REFRESH_TOKEN'],
};

/** Couriers that have a live connection built (the rest go live once one is written for them). */
export const LIVE_READY = Object.keys(LIVE_KEYS);

/** The live adapter for this courier when all its keys are set; null keeps it in demo. */
export function liveAdapter(p: DemoCourierProfile, env: NodeJS.ProcessEnv = process.env): CourierAdapter | null {
  const keys = LIVE_KEYS[p.code];
  if (!keys || keys.some((k) => !env[k])) return null;
  const v = (k: string) => env[k]!;
  switch (p.code) {
    case 'DELHIVERY':
      return new DelhiveryAdapter(p, v('DELHIVERY_API_TOKEN'));
    case 'XPRESSBEES':
      return new XpressbeesAdapter(p, v('XPRESSBEES_EMAIL'), v('XPRESSBEES_PASSWORD'));
    case 'SHADOWFAX':
      return new ShadowfaxAdapter(p, v('SHADOWFAX_API_TOKEN'));
    case 'EKART':
      return new EkartAdapter(p, v('EKART_CLIENT_ID'), v('EKART_USERNAME'), v('EKART_PASSWORD'));
    case 'BLUEDART':
      return new BlueDartAdapter(p, v('BLUEDART_CLIENT_ID'), v('BLUEDART_CLIENT_SECRET'), v('BLUEDART_LOGIN_ID'), v('BLUEDART_LICENCE_KEY'), v('BLUEDART_CUSTOMER_CODE'));
    case 'AMAZON':
      return new AmazonShippingAdapter(p, v('AMAZON_SHIPPING_CLIENT_ID'), v('AMAZON_SHIPPING_CLIENT_SECRET'), v('AMAZON_SHIPPING_REFRESH_TOKEN'));
    default:
      return null;
  }
}

/** Which couriers would book live with these settings (for the go-live check). */
export const liveCouriers = (env: NodeJS.ProcessEnv = process.env) => Object.entries(LIVE_KEYS).filter(([, keys]) => keys.every((k) => env[k])).map(([code]) => code);
