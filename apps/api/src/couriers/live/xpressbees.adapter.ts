import type { BookingRequest, RateQuote, ScanStatus, TrackingScan } from '../courier.types.js';
import type { DemoCourierProfile } from '../demo/profiles.js';
import { LiveCourierAdapter, TokenCache, istTime, sortScans, statusByMeaning } from './live-base.js';

/** Xpressbees status codes to ours (DRC data received, PUD picked up, RAD reached destination, UD undelivered, RT/RTD return). */
export const XPRESSBEES_CODES: Record<string, ScanStatus | null> = {
  DRC: 'BOOKED',
  PP: 'PICKUP_SCHEDULED',
  OFP: 'PICKUP_SCHEDULED',
  PND: 'PICKUP_SCHEDULED',
  PUD: 'PICKED_UP',
  PKD: 'PICKED_UP',
  IT: 'IN_TRANSIT',
  RAD: 'IN_TRANSIT',
  OFD: 'OUT_FOR_DELIVERY',
  DL: 'DELIVERED',
  UD: 'NDR',
  RT: 'RTO_INITIATED',
  'RT-IT': 'RTO_INITIATED',
  'RT-OFD': 'RTO_INITIATED',
  RTD: 'RTO_DELIVERED',
  'RT-DL': 'RTO_DELIVERED',
  CN: null,
  CANCELLED: null,
};

type XbHistory = { status_code?: string; status?: string; message?: string; location?: string; event_time?: string };

/**
 * Xpressbees, live: login with the account email and password for a token, then book, track,
 * cancel and book return pickups. On when XPRESSBEES_EMAIL and XPRESSBEES_PASSWORD are set.
 * Field names follow Xpressbees' shipment API; check them against the docs shared at onboarding.
 */
export class XpressbeesAdapter extends LiveCourierAdapter {
  private readonly tokens: TokenCache;

  constructor(profile: DemoCourierProfile, email: string, password: string, base = process.env.XPRESSBEES_BASE_URL ?? 'https://shipment.xpressbees.com') {
    super(profile, base);
    this.tokens = new TokenCache(async () => {
      const r = await this.once<{ status?: boolean; data?: string; message?: string }>('/api/users/login', { method: 'POST', auth: false, body: JSON.stringify({ email, password }) });
      if (!r.status || !r.data) throw new Error(`Xpressbees login failed: ${r.message ?? 'check the email and password'}`);
      return { token: r.data, ttlSeconds: 6 * 3600 };
    });
  }

  protected async authHeaders() {
    return { Authorization: `Bearer ${await this.tokens.get()}` };
  }

  protected onAuthFailed() {
    this.tokens.clear();
  }

  protected pingCall() {
    return this.tokens.get();
  }

  protected async create(req: BookingRequest, reverse: boolean, q: RateQuote) {
    const c = req.consignee!;
    const w = req.pickup!;
    const cod = !reverse && req.paymentMode === 'COD';
    const body = reverse
      ? {
          order_id: `${req.orderNumber}-R`,
          request_auto_pickup: 'yes',
          consignee: { name: w.name, address: w.address, city: w.city, state: w.state, pincode: w.pincode, phone: w.phone },
          pickup: { warehouse_name: req.pickupLocation ?? w.name, name: c.name, address: c.address, city: c.city, state: c.state, pincode: c.pincode, phone: c.phone },
          package_weight: req.weightGrams,
          package_length: req.lengthCm,
          package_breadth: req.breadthCm,
          package_height: req.heightCm,
          order_amount: req.orderValue ?? 0,
          order_items: [{ name: req.productName ?? 'Order items', qty: 1, price: req.orderValue ?? 0 }],
        }
      : {
          order_number: req.orderNumber,
          payment_type: cod ? 'cod' : 'prepaid',
          order_amount: req.orderValue ?? req.codAmount,
          collectable_amount: cod ? req.codAmount : 0,
          package_weight: req.weightGrams,
          package_length: req.lengthCm,
          package_breadth: req.breadthCm,
          package_height: req.heightCm,
          request_auto_pickup: 'yes',
          consignee: { name: c.name, address: c.address, city: c.city, state: c.state, pincode: c.pincode, phone: c.phone },
          pickup: { warehouse_name: req.pickupLocation ?? w.name, name: w.name, address: w.address, city: w.city, state: w.state, pincode: w.pincode, phone: w.phone },
          order_items: [{ name: req.productName ?? 'Order items', qty: 1, price: req.orderValue ?? req.codAmount }],
          ...(req.ewayBill ? { ewaybill_number: req.ewayBill } : {}),
        };
    void q;
    const r = await this.call<{ status?: boolean; message?: string; data?: { awb_number?: string; label?: string } }>(reverse ? '/api/reverseshipments' : '/api/shipments2', { method: 'POST', body: JSON.stringify(body) });
    if (!r.status || !r.data?.awb_number) throw new Error(`Xpressbees refused the booking${r.message ? `: ${r.message}` : ''}`);
    return { awb: r.data.awb_number, labelUrl: r.data.label ?? null };
  }

  async track(awb: string): Promise<TrackingScan[]> {
    const r = await this.call<{ status?: boolean; data?: { history?: XbHistory[] } }>(`/api/shipments2/track/${encodeURIComponent(awb)}`);
    return XpressbeesAdapter.scans(r.data?.history ?? []);
  }

  static scans(history: XbHistory[]): TrackingScan[] {
    return sortScans(
      history.map((h) => {
        const status = statusByMeaning(h.status_code, h.message ?? h.status, XPRESSBEES_CODES);
        return status ? { status, location: h.location ?? '', remark: h.message ?? h.status ?? '', occurredAt: istTime(h.event_time), ...(h.status_code ? { statusCode: h.status_code } : {}) } : null;
      }),
    );
  }

  async cancel(awb: string): Promise<{ cancelled: boolean }> {
    const r = await this.call<{ status?: boolean; message?: string }>('/api/shipments2/cancel', { method: 'POST', body: JSON.stringify({ awb }) });
    return { cancelled: r.status === true };
  }
}
