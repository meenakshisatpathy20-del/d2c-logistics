import { RetryableError, withRetry } from '../retry.js';
import { Logger } from '@nestjs/common';
import { courierTime } from '../../tracking/events.js';
import type { BookingRequest, BookingResult, CourierAdapter, RateQuote, RateRequest, ScanStatus, TrackingScan } from '../courier.types.js';
import { DemoCourierAdapter } from '../demo/demo-courier.adapter.js';
import type { DemoCourierProfile } from '../demo/profiles.js';

const DAY = 24 * 3_600_000;
const log = new Logger('Delhivery');

/** One Delhivery scan, as its tracking API returns it. */
export interface DelhiveryScan {
  ScanDateTime: string;
  ScanType: string; // UD forward, DL delivered, RT return, PP/PU return pickup, CN cancelled
  Scan: string; // Manifested, Not Picked, In Transit, Pending, Dispatched, Delivered, RTO, Returned
  StatusCode?: string; // EOD-xx: an attempt that failed (NDR)
  ScannedLocation?: string;
  Instructions?: string;
}

/** One parcel in Delhivery's tracking answer. */
export interface DelhiveryShipment {
  AWB?: string | number;
  Scans?: { ScanDetail: DelhiveryScan }[];
  ExpectedDeliveryDate?: string;
  PromisedDeliveryDate?: string;
}

const FAILED_ATTEMPT = /consignee|refused|unavailable|not available|door locked|address|cod (amount )?not ready|reschedul|out of delivery area|no such/i;

/** Delhivery's scan words to ours. null = nothing to record (cancelled, data-only scans). */
export function delhiveryStatus(d: DelhiveryScan): ScanStatus | null {
  const scan = (d.Scan ?? '').toLowerCase();
  const type = (d.ScanType ?? '').toUpperCase();
  if (type === 'CN') return null;
  if (type === 'DL') return /rto|return/.test(scan) ? 'RTO_DELIVERED' : 'DELIVERED';
  if (type === 'RT') return 'RTO_INITIATED';
  if (type === 'PP') return 'PICKUP_SCHEDULED';
  if (type === 'PU') return 'PICKED_UP';
  if (scan === 'manifested') return 'BOOKED';
  if (scan === 'not picked') return 'PICKUP_SCHEDULED';
  if (scan === 'dispatched') return 'OUT_FOR_DELIVERY';
  if (scan === 'pending') return /^EOD/i.test(d.StatusCode ?? '') || FAILED_ATTEMPT.test(d.Instructions ?? '') ? 'NDR' : 'IN_TRANSIT';
  if (scan === 'in transit') return /picked up/i.test(d.Instructions ?? '') ? 'PICKED_UP' : 'IN_TRANSIT';
  return null;
}

/**
 * Delhivery, live: booking (waybill), tracking, cancel, pickup request and
 * return pickup through its API, with our token. Prices come from our
 * contract rate card (the same one the comparison uses), so a quote never
 * waits on the network. On when DELHIVERY_API_TOKEN is set.
 */
export class DelhiveryAdapter implements CourierAdapter {
  readonly mode = 'LIVE' as const;
  private readonly card: DemoCourierAdapter;

  constructor(
    private readonly profile: DemoCourierProfile,
    private readonly token: string,
    private readonly base = (process.env.DELHIVERY_BASE_URL ?? 'https://track.delhivery.com').replace(/\/$/, ''),
  ) {
    this.card = new DemoCourierAdapter(profile);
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

  /** A serviceability lookup for one pin code: proves the token works before the day's bookings. */
  async ping() {
    try {
      await this.call<unknown>('/c/api/pin-codes/json/?filter_codes=110001');
      return { ok: true, note: 'API login works' };
    } catch (e) {
      return { ok: false, note: (e as Error).message.slice(0, 200) };
    }
  }

  private async call<T>(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<T> {
    // Reads are retried with backoff; a booking or any other write is sent once.
    const read = !init.method || init.method === 'GET';
    return read ? withRetry(() => this.once<T>(path, init)) : this.once<T>(path, init);
  }

  private async once<T>(path: string, init: { method?: string; headers?: Record<string, string>; body?: string }): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      ...init,
      headers: { Authorization: `Token ${this.token}`, Accept: 'application/json', ...init.headers },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (res.status === 401 || res.status === 403) throw new Error('Delhivery authentication failed: check the API token');
    if (res.status >= 500 || res.status === 429) throw new RetryableError(`Delhivery HTTP ${res.status}: ${text.slice(0, 160)}`);
    if (!res.ok) throw new Error(`Delhivery HTTP ${res.status}: ${text.slice(0, 160)}`);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Delhivery sent an unreadable reply: ${text.slice(0, 160)}`);
    }
  }

  /** Creates the shipment (Delhivery assigns the waybill). Reverse = a return pickup from the customer. */
  private async create(req: BookingRequest, reverse: boolean, now: Date): Promise<BookingResult> {
    const c = req.consignee;
    if (!c) throw new Error('Customer name, phone and address are needed to book with Delhivery');
    if (!req.pickupLocation) throw new Error('The warehouse is not registered with Delhivery (pickup location name)');
    const q = this.quote(reverse ? { ...req, paymentMode: 'PREPAID', codAmount: 0 } : req);
    if (!q.serviceable) throw new Error(`Delhivery does not deliver to pin code ${req.destinationPincode}`);
    const shipment = {
      ...(req.ewayBill ? { ewbn: req.ewayBill } : {}),
      name: c.name,
      add: c.address,
      pin: c.pincode,
      city: c.city,
      state: c.state,
      country: 'India',
      phone: c.phone,
      order: reverse ? `${req.orderNumber}-R` : req.orderNumber,
      payment_mode: reverse ? 'Pickup' : req.paymentMode === 'COD' ? 'COD' : 'Prepaid',
      cod_amount: reverse ? 0 : req.paymentMode === 'COD' ? req.codAmount : 0,
      total_amount: req.orderValue ?? req.codAmount,
      products_desc: req.productName ?? 'Fashion accessories',
      quantity: '1',
      weight: req.weightGrams,
      shipment_length: req.lengthCm,
      shipment_width: req.breadthCm,
      shipment_height: req.heightCm,
      shipping_mode: 'Surface',
      waybill: '',
    };
    const body = `format=json&data=${encodeURIComponent(JSON.stringify({ shipments: [shipment], pickup_location: { name: req.pickupLocation } }))}`;
    const r = await this.call<{ success?: boolean; rmk?: string; packages?: { waybill?: string; status?: string; remarks?: string[] | string }[] }>('/api/cmu/create.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const p = r.packages?.[0];
    if (!r.success || !p?.waybill || /fail/i.test(p.status ?? '')) {
      const why = [p?.remarks, r.rmk].flat().filter(Boolean).join('; ');
      throw new Error(why ? `Delhivery refused the booking: ${why}` : 'Delhivery refused the booking');
    }
    return {
      awb: p.waybill,
      chargedAmount: q.total,
      chargedWeightGrams: q.chargedWeightGrams,
      expectedDelivery: new Date(now.getTime() + (q.etaDays + (reverse ? 2 : 1)) * DAY),
      labelUrl: null,
    };
  }

  book(req: BookingRequest, now: Date = new Date()) {
    return this.create(req, false, now);
  }

  bookReturn(req: BookingRequest, now: Date = new Date()) {
    return this.create(req, true, now);
  }

  async track(awb: string): Promise<TrackingScan[]> {
    const r = await this.call<{ ShipmentData?: { Shipment?: DelhiveryShipment }[] }>(`/api/v1/packages/json/?waybill=${encodeURIComponent(awb)}`);
    return DelhiveryAdapter.withDate(r.ShipmentData?.[0]?.Shipment);
  }

  /** The scans, with Delhivery's current expected date on the newest one (it moves when the parcel is late). */
  static withDate(sh: DelhiveryShipment | undefined): TrackingScan[] {
    const out = DelhiveryAdapter.scans(sh?.Scans ?? []);
    const raw = sh?.ExpectedDeliveryDate || sh?.PromisedDeliveryDate;
    const edd = raw ? courierTime(raw) : null;
    if (edd && !Number.isNaN(edd.getTime()) && out.length) out[out.length - 1] = { ...out[out.length - 1], expectedDelivery: edd };
    return out;
  }

  /** Up to 50 AWBs in one call (Delhivery takes a comma-separated list), so a busy day is a few calls, not hundreds. */
  readonly trackBatch = 50;
  async trackMany(awbs: string[]): Promise<Map<string, TrackingScan[]>> {
    const out = new Map<string, TrackingScan[]>();
    for (let i = 0; i < awbs.length; i += this.trackBatch) {
      const part = awbs.slice(i, i + this.trackBatch);
      const r = await this.call<{ ShipmentData?: { Shipment?: DelhiveryShipment }[] }>(`/api/v1/packages/json/?waybill=${part.map(encodeURIComponent).join(',')}`);
      for (const sd of r.ShipmentData ?? []) {
        const awb = String(sd.Shipment?.AWB ?? '');
        if (awb) out.set(awb, DelhiveryAdapter.withDate(sd.Shipment));
      }
    }
    return out;
  }

  private static scans(scans: { ScanDetail: DelhiveryScan }[]): TrackingScan[] {
    const out: TrackingScan[] = [];
    for (const { ScanDetail: d } of scans) {
      const status = delhiveryStatus(d);
      // Delhivery sends India time without a zone: read it as India time on any server.
      const at = courierTime(d.ScanDateTime ?? '');
      if (!status || Number.isNaN(at.getTime())) continue;
      out.push({ status, location: d.ScannedLocation ?? '', remark: d.Instructions ?? d.Scan ?? '', occurredAt: at, ...(d.StatusCode ? { statusCode: d.StatusCode } : {}) });
    }
    return out.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  }

  /** Delhivery's edit API also changes the consignee's phone and address on a live booking. */
  async updateConsignee(awb: string, c: { phone?: string; address?: string }): Promise<{ updated: boolean }> {
    const r = await this.call<{ status?: boolean | string }>('/api/p/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waybill: awb, ...(c.phone ? { phone: c.phone } : {}), ...(c.address ? { add: c.address } : {}) }),
    });
    return { updated: r.status === true || r.status === 'true' };
  }

  /** Delhivery turns a cancellation of a shipped parcel into a return to origin. */
  async requestRto(awb: string): Promise<{ requested: boolean }> {
    return { requested: (await this.cancel(awb)).cancelled };
  }

  /** Delhivery's edit API changes the payment type of a booking that is not yet delivered. */
  async toPrepaid(awb: string): Promise<{ updated: boolean }> {
    const r = await this.call<{ status?: boolean | string; remark?: string }>('/api/p/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waybill: awb, pt: 'Pre-paid', cod: 0 }),
    });
    return { updated: r.status === true || r.status === 'true' };
  }

  async cancel(awb: string): Promise<{ cancelled: boolean }> {
    const r = await this.call<{ status?: boolean | string; remark?: string }>('/api/p/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waybill: awb, cancellation: 'true' }),
    });
    return { cancelled: r.status === true || r.status === 'true' || /cancel/i.test(r.remark ?? '') };
  }

  /** Asks Delhivery for an executive at the warehouse; it merges repeat requests for the same day. */
  async requestPickup(pickupLocation: string, slotStart: Date, parcels: number): Promise<void> {
    const ist = new Date(slotStart.getTime() + 5.5 * 3_600_000).toISOString();
    try {
      await this.call('/fm/request/new/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pickup_location: pickupLocation, pickup_date: ist.slice(0, 10), pickup_time: ist.slice(11, 19), expected_package_count: parcels }),
      });
    } catch (e) {
      log.warn(`Pickup request for ${pickupLocation} not accepted: ${(e as Error).message}`);
    }
  }
}
