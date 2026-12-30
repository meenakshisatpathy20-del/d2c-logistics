/**
 * GO_LIVE=true is the one switch from demo to real business. Until then the site may run as a demo
 * (codes on screen, demo accounts, demo couriers). With it on, the app refuses to start while any demo
 * setting is still in place, and demo couriers are never offered or booked: a real order can never get
 * a made-up AWB.
 */
import { liveCouriers } from '../couriers/live/registry.js';

export const DEFAULT_DEMO_PASSWORD = 'D2C@demo2026';

export const goLive = (env: NodeJS.ProcessEnv = process.env) => env.GO_LIVE === 'true';

/** What is still set up as a demo. Empty means the site is ready for real customers. */
export function goLiveProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if ((env.OTP_DELIVERY ?? 'demo') !== 'sms') out.push('OTP_DELIVERY must be "sms" (sign-in codes are shown on screen)');
  if (env.DEMO_SITE === 'true') out.push('DEMO_SITE must not be "true"');
  if (env.SEED_DEMO_HISTORY !== 'false') out.push('SEED_DEMO_HISTORY must be "false" (demo parcels would be added)');
  if (!env.DEMO_PASSWORD || env.DEMO_PASSWORD === DEFAULT_DEMO_PASSWORD) out.push('DEMO_PASSWORD must be changed from the public default');
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) out.push('SESSION_SECRET must be set (32+ random characters)');
  if (!env.PUBLIC_URL?.startsWith('https://')) out.push('PUBLIC_URL must be the https address customers open');
  if (!liveCouriers(env).length) out.push('No courier has its API keys set: no live courier to book with (e.g. DELHIVERY_API_TOKEN)');
  return out;
}

/** Called before migrations and at API start: stop the boot rather than serve real customers a demo. */
export function assertGoLiveReady(env: NodeJS.ProcessEnv = process.env): void {
  if (!goLive(env)) return;
  const problems = goLiveProblems(env);
  if (!problems.length) return;
  console.error(`GO_LIVE=true but the site is still set up as a demo:\n - ${problems.join('\n - ')}\nFix these settings, or remove GO_LIVE to keep running as a demo.`);
  process.exit(1);
}
