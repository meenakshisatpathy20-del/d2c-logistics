import type { BookingRequest, RateQuote, ScanStatus, TrackingScan } from '../courier.types.js';
import type { DemoCourierProfile } from '../demo/profiles.js';
import { LiveCourierAdapter, TokenCache, sortScans, statusByMeaning } from './live-base.js';

/** Amazon Shipping event codes to ours. */
export const AMAZON_CODES: Record<string, ScanStatus | null> = {
  READYFORRECEIVE: 'PICKUP_SCHEDULED',
  PICKUPDONE: 'PICKED_UP',
  ARRIVEDATCARRIERFACILITY: 'IN_TRANSIT',
  DEPARTED: 'IN_TRANSIT',
  INTRANSIT: 'IN_TRANSIT',
  OUTFORDELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  DELIVERYATTEMPTED: 'NDR',
  UNDELIVERABLE: 'NDR',
  REJECTED: 'NDR',
  RETURNINITIATED: 'RTO_INITIATED',
  RETURNINGTOSELLER: 'RTO_INITIATED',
  RETURNEDTOSELLER: 'RTO_DELIVERED',
  LOST: null,
  CANCELLED: null,
};

type AmzEvent = { eventCode?: string; eventTime?: string; location?: { city?: string; postalCode?: string; stateOrRegion?: string }; shipmentType?: string };

const address = (x: { name: string; phone: string; address: string; city: string; state: string; pincode: string }) => ({
  name: x.name,
  addressLine1: x.address.slice(0, 60),
  ...(x.address.length > 60 ? { addressLine2: x.address.slice(60, 120) } : {}),
  city: x.city,
  stateOrRegion: x.state,
  postalCode: x.pincode,
  countryCode: 'IN',
  phoneNumber: x.phone,
});

/**
 * Amazon Shipping (India), live, through Shipping API v2: an access token from Amazon's login
 * service (refresh token, client id and secret), the India business id on every call. One-click
 * booking with a label, tracking, and cancel by shipment id (kept on the booking). On when
 * AMAZON_SHIPPING_CLIENT_ID, AMAZON_SHIPPING_CLIENT_SECRET and AMAZON_SHIPPING_REFRESH_TOKEN are set.
 */
export class AmazonShippingAdapter extends LiveCourierAdapter {
  private readonly tokens: TokenCache;

  constructor(
    profile: DemoCourierProfile,
    clientId: string,
    clientSecret: string,
    refreshToken: string,
    base = process.env.AMAZON_SHIPPING_BASE_URL ?? 'https://sellingpartnerapi-eu.amazon.com',
    private readonly serviceId = process.env.AMAZON_SHIPPING_SERVICE_ID ?? 'SWA-IN-OA',
  ) {
    super(profile, base);
    this.tokens = new TokenCache(async () => {
      const r = await this.once<{ access_token?: string; expires_in?: number }>(process.env.AMAZON_SHIPPING_TOKEN_URL ?? 'https://api.amazon.com/auth/o2/token', {
        method: 'POST',
        auth: false,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }).toString(),
      });
      if (!r.access_token) throw new Error('Amazon Shipping login failed: check the client id, secret and refresh token');
      return { token: r.access_token, ttlSeconds: r.expires_in ?? 3600 };
    });
  }

  protected async authHeaders() {
    return { 'x-amz-access-token': await this.tokens.get(), 'x-amzn-shipping-business-id': 'AmazonShipping_IN' };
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
    const value = req.orderValue ?? req.codAmount;
    const r = await this.call<{ payload?: { shipmentId?: string; packageDocumentDetails?: { trackingId?: string; packageDocuments?: { type?: string; contents?: string }[] }[] }; errors?: { message?: string }[] }>('/shipping/v2/oneClickShipment', {
      method: 'POST',
      body: JSON.stringify({
        shipTo: address(reverse ? w : c),
        shipFrom: address(reverse ? c : w),
        returnTo: address(w),
        packages: [
          {
            dimensions: { length: req.lengthCm, width: req.breadthCm, height: req.heightCm, unit: 'CENTIMETER' },
            weight: { unit: 'GRAM', value: req.weightGrams },
            insuredValue: { value, unit: 'INR' },
            packageClientReferenceId: reverse ? `${req.orderNumber}-R` : req.orderNumber,
            items: [{ quantity: 1, description: req.productName ?? 'Order items', itemValue: { value, unit: 'INR' }, weight: { unit: 'GRAM', value: req.weightGrams } }],
          },
        ],
        channelDetails: { channelType: 'EXTERNAL' },
        serviceSelection: { serviceId: [this.serviceId] },
        labelSpecifications: { format: 'PDF', size: { width: 4, length: 6, unit: 'INCH' }, dpi: 203, pageLayout: 'DEFAULT', needFileJoining: false, requestedDocumentTypes: ['LABEL'] },
        ...(cod ? { valueAddedServiceDetails: [{ id: 'CollectOnDelivery', amount: { value: req.codAmount, unit: 'INR' } }] } : {}),
      }),
    });
    void q;
    const p = r.payload;
    const doc = p?.packageDocumentDetails?.[0];
    if (!p?.shipmentId || !doc?.trackingId) throw new Error(`Amazon Shipping refused the booking${r.errors?.[0]?.message ? `: ${r.errors[0].message}` : ''}`);
    // The label comes back as PDF contents, not a link: the platform prints its own label.
    return { awb: doc.trackingId, courierRef: p.shipmentId };
  }

  async track(awb: string): Promise<TrackingScan[]> {
    const r = await this.call<{ payload?: { eventHistory?: AmzEvent[] } }>(`/shipping/v2/tracking?trackingId=${encodeURIComponent(awb)}&carrierId=AMZN_IN`);
    return AmazonShippingAdapter.scans(r.payload?.eventHistory ?? []);
  }

  static scans(events: AmzEvent[]): TrackingScan[] {
    return sortScans(
      events.map((e) => {
        const code = (e.eventCode ?? '').toUpperCase();
        const status = statusByMeaning(code, e.eventCode, AMAZON_CODES);
        const where = [e.location?.city, e.location?.postalCode].filter(Boolean).join(' ');
        return status ? { status, location: where, remark: (e.eventCode ?? '').replace(/([a-z])([A-Z])/g, '$1 $2'), occurredAt: new Date(e.eventTime ?? NaN), statusCode: e.eventCode } : null;
      }),
    );
  }

  /** Amazon cancels by its shipment id, saved on the booking; without it, a person cancels in the Amazon portal. */
  async cancel(awb: string, courierRef?: string | null): Promise<{ cancelled: boolean }> {
    if (!courierRef) {
      this.log.warn(`${awb}: no Amazon shipment id saved, cancel it in the Amazon Shipping portal`);
      return { cancelled: false };
    }
    await this.call(`/shipping/v2/shipments/${encodeURIComponent(courierRef)}/cancel`, { method: 'PUT' });
    return { cancelled: true };
  }
}
