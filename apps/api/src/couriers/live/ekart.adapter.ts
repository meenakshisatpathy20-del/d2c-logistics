import type { BookingRequest, RateQuote, ScanStatus, TrackingScan } from '../courier.types.js';
import type { DemoCourierProfile } from '../demo/profiles.js';
import { LiveCourierAdapter, TokenCache, istTime, sortScans, statusByMeaning } from './live-base.js';

/** Ekart status words to ours, where its code is known. */
export const EKART_CODES: Record<string, ScanStatus | null> = {
  SHIPMENT_CREATED: 'BOOKED',
  PICKUP_SCHEDULED: 'PICKUP_SCHEDULED',
  OUT_FOR_PICKUP: 'PICKUP_SCHEDULED',
  PICKUP_COMPLETE: 'PICKED_UP',
  PICKED_UP: 'PICKED_UP',
  IN_TRANSIT: 'IN_TRANSIT',
  REACHED_DESTINATION_HUB: 'IN_TRANSIT',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  UNDELIVERED: 'NDR',
  DELIVERY_ATTEMPTED: 'NDR',
  RTO_INITIATED: 'RTO_INITIATED',
  RTO_IN_TRANSIT: 'RTO_INITIATED',
  RTO_DELIVERED: 'RTO_DELIVERED',
  RTO_COMPLETED: 'RTO_DELIVERED',
  CANCELLED: null,
};

type EkEvent = { status?: string; description?: string; location?: string; city?: string; time?: string; event_date?: string };

const party = (x: { name: string; phone: string; address: string; city: string; state: string; pincode: string }) => ({
  name: x.name,
  phone: x.phone,
  address: x.address,
  city: x.city,
  state: x.state,
  pincode: x.pincode,
  country: 'India',
});

/**
 * Ekart, live: a bearer token from Ekart's auth API (client id, username and password), then
 * book, track and cancel. On when EKART_CLIENT_ID, EKART_USERNAME and EKART_PASSWORD are set.
 * Field names follow Ekart's B2C API guide; check them against the docs shared at onboarding.
 */
export class EkartAdapter extends LiveCourierAdapter {
  private readonly tokens: TokenCache;

  constructor(profile: DemoCourierProfile, clientId: string, username: string, password: string, base = process.env.EKART_BASE_URL ?? 'https://app.elite.ekartlogistics.in') {
    super(profile, base);
    this.tokens = new TokenCache(async () => {
      const r = await this.once<{ access_token?: string; expires_in?: number }>(`/integrations/v2/auth/token/${encodeURIComponent(clientId)}`, {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ username, password }),
      });
      if (!r.access_token) throw new Error('Ekart login failed: check the client id, username and password');
      return { token: r.access_token, ttlSeconds: r.expires_in ?? 3600 };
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
    const r = await this.call<{ status?: boolean; message?: string; tracking_id?: string; data?: { tracking_id?: string } }>('/api/v1/package/create', {
      method: 'PUT',
      body: JSON.stringify({
        order_number: reverse ? `${req.orderNumber}-R` : req.orderNumber,
        shipment_type: reverse ? 'RETURN' : 'FORWARD',
        payment_mode: cod ? 'COD' : 'Prepaid',
        cod_amount: cod ? req.codAmount : 0,
        total_amount: req.orderValue ?? req.codAmount,
        weight: req.weightGrams,
        length: req.lengthCm,
        width: req.breadthCm,
        height: req.heightCm,
        products_desc: req.productName ?? 'Order items',
        quantity: 1,
        consignee: party(reverse ? w : c),
        pickup_location: { ...party(reverse ? c : w), ...(reverse ? {} : { name: req.pickupLocation ?? w.name }) },
        return_location: party(w),
        ...(req.ewayBill ? { ewbn: req.ewayBill } : {}),
      }),
    });
    void q;
    const awb = r.tracking_id ?? r.data?.tracking_id;
    if (!awb) throw new Error(`Ekart refused the booking${r.message ? `: ${r.message}` : ''}`);
    return { awb };
  }

  async track(awb: string): Promise<TrackingScan[]> {
    const r = await this.call<{ history?: EkEvent[]; data?: { history?: EkEvent[] } }>(`/api/v1/track/${encodeURIComponent(awb)}`);
    return EkartAdapter.scans(r.history ?? r.data?.history ?? []);
  }

  static scans(events: EkEvent[]): TrackingScan[] {
    return sortScans(
      events.map((e) => {
        const code = (e.status ?? '').toUpperCase().replace(/[\s-]+/g, '_');
        const status = statusByMeaning(code, e.description ?? e.status, EKART_CODES);
        return status ? { status, location: e.location ?? e.city ?? '', remark: e.description ?? e.status ?? '', occurredAt: istTime(e.time ?? e.event_date), ...(code ? { statusCode: code } : {}) } : null;
      }),
    );
  }

  async cancel(awb: string): Promise<{ cancelled: boolean }> {
    const r = await this.call<{ status?: boolean; message?: string }>(`/api/v1/package/cancel?tracking_id=${encodeURIComponent(awb)}`, { method: 'DELETE' });
    return { cancelled: r.status === true || /cancel/i.test(r.message ?? '') };
  }
}
