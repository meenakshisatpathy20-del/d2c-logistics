import type { BookingRequest, RateQuote, ScanStatus, TrackingScan } from '../courier.types.js';
import type { DemoCourierProfile } from '../demo/profiles.js';
import { LiveCourierAdapter, istTime, sortScans, statusByMeaning } from './live-base.js';

/** Shadowfax status ids to ours. */
export const SHADOWFAX_CODES: Record<string, ScanStatus | null> = {
  NEW: 'BOOKED',
  ASSIGNED_FOR_PICKUP: 'PICKUP_SCHEDULED',
  OUT_FOR_PICKUP: 'PICKUP_SCHEDULED',
  PICKED: 'PICKED_UP',
  RECD_AT_FWD_HUB: 'IN_TRANSIT',
  RECD_AT_REV_HUB: 'RTO_INITIATED',
  IN_TRANSIT: 'IN_TRANSIT',
  OFD: 'OUT_FOR_DELIVERY',
  ASSIGNED_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  NC: 'NDR',
  NA: 'NDR',
  CID: 'NDR',
  RTS: 'RTO_INITIATED',
  RTS_D: 'RTO_DELIVERED',
  RTS_NC: 'RTO_INITIATED',
  CANCELLED_BY_CUSTOMER: null,
  CANCELLED: null,
};

type SfxEvent = { status?: string; status_id?: string; remarks?: string; location?: string; created?: string; timestamp?: string };

const addr = (x: { name: string; phone: string; address: string; city: string; state: string; pincode: string }) => ({
  name: x.name,
  contact: x.phone,
  address_line_1: x.address,
  city: x.city,
  state: x.state,
  pincode: Number(x.pincode),
});

/**
 * Shadowfax, live (forward and return pickups): a static API token from the Shadowfax 360 portal.
 * Book, track and cancel by AWB. On when SHADOWFAX_API_TOKEN is set.
 */
export class ShadowfaxAdapter extends LiveCourierAdapter {
  constructor(
    profile: DemoCourierProfile,
    private readonly token: string,
    base = process.env.SHADOWFAX_BASE_URL ?? 'https://dale.shadowfax.in',
  ) {
    super(profile, base);
  }

  protected async authHeaders() {
    return { Authorization: `Token ${this.token}` };
  }

  protected pingCall() {
    return this.call('/api/v3/clients/orders/?limit=1');
  }

  protected async create(req: BookingRequest, reverse: boolean, q: RateQuote) {
    const c = req.consignee!;
    const w = req.pickup!;
    const cod = !reverse && req.paymentMode === 'COD';
    const volumetric = Math.round((req.lengthCm * req.breadthCm * req.heightCm) / 5);
    if (reverse) {
      const r = await this.call<{ message?: string; awb_number?: string; data?: { awb_number?: string } }>('/api/v3/clients/requests', {
        method: 'POST',
        body: JSON.stringify({
          client_order_id: `${req.orderNumber}-R`,
          warehouse_name: req.pickupLocation ?? w.name,
          address_attributes: { ...addr(c), address_line: c.address },
          seller_attributes: { ...addr(w), address_line: w.address },
          skus_attributes: [{ name: req.productName ?? 'Order items', price: req.orderValue ?? 0, qc_required: false }],
          total_amount: req.orderValue ?? 0,
          actual_weight: req.weightGrams,
          volumetric_weight: volumetric,
        }),
      });
      const awb = r.awb_number ?? r.data?.awb_number;
      if (!awb) throw new Error(`Shadowfax refused the return pickup${r.message ? `: ${r.message}` : ''}`);
      return { awb };
    }
    const r = await this.call<{ message?: string; errors?: unknown; data?: { awb_number?: string } }>('/api/v3/clients/orders/', {
      method: 'POST',
      body: JSON.stringify({
        order_type: 'marketplace',
        order_details: {
          client_order_id: req.orderNumber,
          actual_weight: req.weightGrams,
          volumetric_weight: volumetric,
          product_value: req.orderValue ?? req.codAmount,
          payment_mode: cod ? 'COD' : 'Prepaid',
          cod_amount: cod ? req.codAmount : 0,
          total_amount: req.orderValue ?? req.codAmount,
          ...(req.ewayBill ? { eway_bill: req.ewayBill } : {}),
        },
        customer_details: addr(c),
        pickup_details: addr(w),
        rts_details: addr(w),
        product_details: [{ sku_name: req.productName ?? 'Order items', price: req.orderValue ?? req.codAmount, quantity: 1 }],
        return_type: 'RTO',
      }),
    });
    void q;
    if (!r.data?.awb_number) throw new Error(`Shadowfax refused the booking${r.message ? `: ${r.message}` : ''}`);
    return { awb: r.data.awb_number };
  }

  async track(awb: string): Promise<TrackingScan[]> {
    const r = await this.call<{ tracking_details?: SfxEvent[]; data?: { tracking_details?: SfxEvent[] } }>(`/api/v4/clients/orders/${encodeURIComponent(awb)}/track/`);
    return ShadowfaxAdapter.scans(r.tracking_details ?? r.data?.tracking_details ?? []);
  }

  static scans(events: SfxEvent[]): TrackingScan[] {
    return sortScans(
      events.map((e) => {
        const code = (e.status_id ?? '').toUpperCase();
        const status = statusByMeaning(code, e.remarks ?? e.status, SHADOWFAX_CODES);
        return status ? { status, location: e.location ?? '', remark: e.remarks ?? e.status ?? '', occurredAt: istTime(e.created ?? e.timestamp), ...(code ? { statusCode: code } : {}) } : null;
      }),
    );
  }

  async cancel(awb: string): Promise<{ cancelled: boolean }> {
    const r = await this.call<{ responseCode?: number; message?: string; responseMsg?: string }>('/api/v3/clients/orders/cancel/', {
      method: 'POST',
      body: JSON.stringify({ request_id: awb, cancel_remarks: 'Cancelled by the brand before pickup' }),
    });
    return { cancelled: r.responseCode === 200 || /cancel/i.test(`${r.message ?? ''} ${r.responseMsg ?? ''}`) };
  }
}
