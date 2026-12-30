import { Logger } from '@nestjs/common';
import { RetryableError, withRetry } from '../retry.js';
import type { BookingRequest, BookingResult, CourierAdapter, RateQuote, RateRequest, ScanStatus, TrackingScan } from '../courier.types.js';
import { DemoCourierAdapter } from '../demo/demo-courier.adapter.js';
import type { DemoCourierProfile } from '../demo/profiles.js';

const DAY = 24 * 3_600_000;

export type HttpInit = { method?: string; headers?: Record<string, string>; body?: string; auth?: boolean };

/**
 * What every live courier connection shares: prices from our contract rate card (a quote never
 * waits on the network), one HTTP helper with timeouts, retries on reads only, and plain-English
 * errors, and the booking checks. Each courier adds only its own login, fields and status words.
 */
export abstract class LiveCourierAdapter implements CourierAdapter {
  readonly mode = 'LIVE' as const;
  protected readonly card: DemoCourierAdapter;
  protected readonly log: Logger;
  /** How many AWBs the courier's tracking takes in one call (1 = one call per AWB). */
  protected readonly trackBatch: number = 1;

  constructor(
    protected readonly profile: DemoCourierProfile,
    protected readonly base: string,
  ) {
    this.card = new DemoCourierAdapter(profile);
    this.log = new Logger(profile.name);
    this.base = base.replace(/\/$/, '');
  }

  get code() {
    return this.profile.code;
  }

  get name() {
    return this.profile.name;
  }

  quote(req: RateRequest): RateQuote {
    return { ...this.card.quote(req), mode: this.mode };
  }

  /** Headers that prove who we are (a token, or one fetched with a login and cached). */
  protected abstract authHeaders(): Promise<Record<string, string>>;
  /** Creates the booking at the courier. Reverse = a return pickup from the customer. */
  protected abstract create(req: BookingRequest, reverse: boolean, q: RateQuote): Promise<{ awb: string; labelUrl?: string | null; courierRef?: string | null }>;
  /** Scans for one AWB, oldest first. */
  abstract track(awb: string): Promise<TrackingScan[]>;
  abstract cancel(awb: string, courierRef?: string | null): Promise<{ cancelled: boolean }>;
  /** A harmless call that proves the login works (the morning connection check). */
  protected abstract pingCall(): Promise<unknown>;

  async ping() {
    try {
      await this.pingCall();
      return { ok: true, note: 'API login works' };
    } catch (e) {
      return { ok: false, note: (e as Error).message.slice(0, 200) };
    }
  }

  /** Reads are retried with backoff; a booking or any other write is sent once (no double bookings). */
  protected async call<T>(path: string, init: HttpInit = {}): Promise<T> {
    const read = !init.method || init.method === 'GET';
    return read ? withRetry(() => this.once<T>(path, init)) : this.once<T>(path, init);
  }

  protected async once<T>(path: string, init: HttpInit): Promise<T> {
    const url = /^https?:\/\//.test(path) ? path : `${this.base}${path}`;
    const auth = init.auth === false ? {} : await this.authHeaders();
    const res = await fetch(url, {
      method: init.method,
      body: init.body,
      headers: { Accept: 'application/json', ...(init.body && !init.headers?.['Content-Type'] ? { 'Content-Type': 'application/json' } : {}), ...auth, ...init.headers },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (res.status === 401 || res.status === 403) {
      this.onAuthFailed();
      throw new Error(`${this.name} login failed: check its API keys`);
    }
    if (res.status >= 500 || res.status === 429) throw new RetryableError(`${this.name} HTTP ${res.status}: ${text.slice(0, 160)}`);
    if (!res.ok) throw new Error(`${this.name} HTTP ${res.status}: ${text.slice(0, 160)}`);
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`${this.name} sent an unreadable reply: ${text.slice(0, 160)}`);
    }
  }

  /** A cached login token is dropped when the courier refuses it, so the next call logs in again. */
  protected onAuthFailed() {}

  private async booking(req: BookingRequest, reverse: boolean, now: Date): Promise<BookingResult> {
    if (!req.consignee) throw new Error(`Customer name, phone and address are needed to book with ${this.name}`);
    if (!req.pickup) throw new Error(`The warehouse address is needed to book with ${this.name}`);
    const q = this.quote(reverse ? { ...req, paymentMode: 'PREPAID', codAmount: 0 } : req);
    if (!q.serviceable) throw new Error(`${this.name} does not deliver to pin code ${req.destinationPincode}`);
    const r = await this.create(req, reverse, q);
    if (!r.awb) throw new Error(`${this.name} refused the booking`);
    return {
      awb: r.awb,
      chargedAmount: q.total,
      chargedWeightGrams: q.chargedWeightGrams,
      expectedDelivery: new Date(now.getTime() + (q.etaDays + (reverse ? 2 : 1)) * DAY),
      labelUrl: r.labelUrl ?? null,
      ...(r.courierRef ? { courierRef: r.courierRef } : {}),
    };
  }

  book(req: BookingRequest, now: Date = new Date()) {
    return this.booking(req, false, now);
  }

  bookReturn(req: BookingRequest, now: Date = new Date()) {
    return this.booking(req, true, now);
  }

  /** Several AWBs: one call each, a few at a time, so a busy day does not flood the courier. */
  async trackMany(awbs: string[]): Promise<Map<string, TrackingScan[]>> {
    const out = new Map<string, TrackingScan[]>();
    for (let i = 0; i < awbs.length; i += 5) {
      const part = awbs.slice(i, i + 5);
      const got = await Promise.all(part.map((a) => this.track(a).catch((e: Error) => (this.log.warn(`${a}: ${e.message}`), null))));
      part.forEach((a, j) => got[j] && out.set(a, got[j]!));
    }
    return out;
  }
}

/** A login token kept until shortly before it expires. */
export class TokenCache {
  private token: string | null = null;
  private until = 0;
  constructor(private readonly fetchToken: () => Promise<{ token: string; ttlSeconds: number }>) {}
  async get(): Promise<string> {
    if (this.token && Date.now() < this.until) return this.token;
    const t = await this.fetchToken();
    this.token = t.token;
    this.until = Date.now() + Math.max(60, t.ttlSeconds - 120) * 1000;
    return this.token;
  }
  clear() {
    this.token = null;
  }
}

const FAILED_ATTEMPT = /undeliver|not deliver|consignee|customer not|refus|unavailable|not available|not contactable|door locked|address|reschedul|attempt|ndr|cod (amount )?not ready/i;

/**
 * Any courier's status words to ours, for couriers whose codes we map by meaning.
 * `codes` is the courier's own code table; words are the fallback. null = nothing to record.
 */
export function statusByMeaning(code: string | undefined, text: string | undefined, codes: Record<string, ScanStatus | null> = {}): ScanStatus | null {
  const c = (code ?? '').trim().toUpperCase();
  if (c && c in codes) return codes[c];
  const t = (text ?? '').toLowerCase();
  if (!t) return null;
  if (/cancel/.test(t)) return null;
  if (/(rto|return(ed)?( to (origin|seller|shipper))?|rts).*deliver|deliver.*(to (origin|seller|shipper))/.test(t)) return 'RTO_DELIVERED';
  if (/\brto\b|return to (origin|seller|shipper)|\brts\b|returning/.test(t)) return 'RTO_INITIATED';
  if (/out for delivery|\bofd\b|dispatched/.test(t)) return 'OUT_FOR_DELIVERY';
  if (/^deliver|\bdelivered\b/.test(t) && !/not delivered|undeliver/.test(t)) return 'DELIVERED';
  if (FAILED_ATTEMPT.test(t)) return 'NDR';
  if (/picked|pickup done|pick up done|collected/.test(t)) return 'PICKED_UP';
  if (/pickup (scheduled|pending|assigned)|out for pickup|not picked|ready for (pickup|receive)/.test(t)) return 'PICKUP_SCHEDULED';
  if (/manifest|booked|created|data received|order placed|new/.test(t)) return 'BOOKED';
  if (/transit|arrived|reached|hub|depart|connected|bagged|forwarded|facility/.test(t)) return 'IN_TRANSIT';
  return null;
}

/** Scans sorted oldest first, dropping ones without a readable status or time. */
export function sortScans(scans: (TrackingScan | null)[]): TrackingScan[] {
  return scans.filter((s): s is TrackingScan => !!s && !Number.isNaN(s.occurredAt.getTime())).sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
}

/** A courier time: with a zone it is read as is; without one, as India time (couriers send IST). */
export function istTime(raw: string | undefined | null): Date {
  if (!raw) return new Date(NaN);
  const s = raw.trim().replace(' ', 'T');
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(s)) return new Date(s);
  return new Date(`${s}${/T\d\d:\d\d(:\d\d)?/.test(s) ? '' : 'T00:00:00'}+05:30`);
}
