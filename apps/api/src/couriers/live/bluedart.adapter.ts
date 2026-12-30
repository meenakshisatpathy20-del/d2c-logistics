import type { BookingRequest, RateQuote, ScanStatus, TrackingScan } from '../courier.types.js';
import type { DemoCourierProfile } from '../demo/profiles.js';
import { LiveCourierAdapter, TokenCache, istTime, sortScans, statusByMeaning } from './live-base.js';

/** Blue Dart scan types to ours: UD in transit or not delivered, DL delivered, RT returned, PU picked up. */
export const BLUEDART_CODES: Record<string, ScanStatus | null> = {
  PU: 'PICKED_UP',
  DL: 'DELIVERED',
  RT: 'RTO_INITIATED',
  RD: 'RTO_DELIVERED',
};

type BdScan = { Scan?: string; ScanCode?: string; ScanType?: string; ScanDate?: string; ScanTime?: string; ScannedLocation?: string };

const MONTHS: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

/** Blue Dart writes "30-Dec-2026" and "14:05", India time. */
export function bluedartTime(date?: string, time?: string): Date {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec((date ?? '').trim());
  if (!m) return istTime(date);
  const hhmm = (time ?? '00:00').trim().replace('.', ':');
  return istTime(`${m[3]}-${MONTHS[m[2].toUpperCase()] ?? '01'}-${m[1].padStart(2, '0')}T${hhmm.length === 5 ? `${hhmm}:00` : hhmm}`);
}

/**
 * Blue Dart, live, through its API gateway: a JWT from the client id and secret, plus the account
 * login id and licence key on every waybill call. Book, track and cancel. On when
 * BLUEDART_CLIENT_ID, BLUEDART_CLIENT_SECRET, BLUEDART_LOGIN_ID, BLUEDART_LICENCE_KEY and
 * BLUEDART_CUSTOMER_CODE are set. Check field names against the docs shared at onboarding.
 */
export class BlueDartAdapter extends LiveCourierAdapter {
  private readonly tokens: TokenCache;

  constructor(
    profile: DemoCourierProfile,
    clientId: string,
    clientSecret: string,
    private readonly loginId: string,
    private readonly licenceKey: string,
    private readonly customerCode: string,
    base = process.env.BLUEDART_BASE_URL ?? 'https://apigateway.bluedart.com/in/transportation',
  ) {
    super(profile, base);
    this.tokens = new TokenCache(async () => {
      const r = await this.once<{ JWTToken?: string }>('/token/v1/login', { auth: false, headers: { ClientID: clientId, clientSecret } });
      if (!r.JWTToken) throw new Error('Blue Dart login failed: check the client id and secret');
      return { token: r.JWTToken, ttlSeconds: 3600 };
    });
  }

  protected async authHeaders() {
    return { JWTToken: await this.tokens.get() };
  }

  protected onAuthFailed() {
    this.tokens.clear();
  }

  protected pingCall() {
    return this.tokens.get();
  }

  private get profileBlock() {
    return { LoginID: this.loginId, LicenceKey: this.licenceKey, Api_type: 'S' };
  }

  protected async create(req: BookingRequest, reverse: boolean, q: RateQuote) {
    const c = req.consignee!;
    const w = req.pickup!;
    const cod = !reverse && req.paymentMode === 'COD';
    const from = reverse ? c : w;
    const to = reverse ? w : c;
    const r = await this.call<{ GenerateWayBillResult?: { AWBNo?: string; IsError?: boolean; Status?: { StatusInformation?: string }[] } }>('/waybill/v1/GenerateWayBill', {
      method: 'POST',
      body: JSON.stringify({
        Request: {
          Consignee: { ConsigneeName: to.name, ConsigneeAddress1: to.address.slice(0, 30), ConsigneeAddress2: to.address.slice(30, 60), ConsigneeAddress3: to.address.slice(60, 90), ConsigneePincode: to.pincode, ConsigneeMobile: to.phone },
          Shipper: { CustomerCode: this.customerCode, CustomerName: from.name, CustomerAddress1: from.address.slice(0, 30), CustomerAddress2: from.address.slice(30, 60), CustomerAddress3: from.address.slice(60, 90), CustomerPincode: from.pincode, CustomerMobile: from.phone, OriginArea: '' },
          Services: {
            ProductCode: 'A',
            SubProductCode: cod ? 'C' : 'P',
            ActualWeight: (req.weightGrams / 1000).toFixed(2),
            CollectableAmount: cod ? req.codAmount : 0,
            DeclaredValue: req.orderValue ?? req.codAmount,
            CreditReferenceNo: reverse ? `${req.orderNumber}-R` : req.orderNumber,
            PieceCount: req.boxes ?? 1,
            Dimensions: [{ Length: req.lengthCm, Breadth: req.breadthCm, Height: req.heightCm, Count: req.boxes ?? 1 }],
            IsReversePickup: reverse,
            PickupDate: `/Date(${Date.now()})/`,
            PickupTime: '1600',
            ...(req.ewayBill ? { EWayBillNo: req.ewayBill } : {}),
            itemdtl: [{ ItemName: req.productName ?? 'Order items', Itemquantity: 1, ItemValue: req.orderValue ?? req.codAmount }],
          },
        },
        Profile: this.profileBlock,
      }),
    });
    void q;
    const res = r.GenerateWayBillResult;
    if (!res?.AWBNo || res.IsError) {
      const why = (res?.Status ?? []).map((s) => s.StatusInformation).filter(Boolean).join('; ');
      throw new Error(`Blue Dart refused the booking${why ? `: ${why}` : ''}`);
    }
    return { awb: res.AWBNo };
  }

  async track(awb: string): Promise<TrackingScan[]> {
    const qs = new URLSearchParams({ handler: 'tnt', action: 'custawbquery', loginid: this.loginId, awb: 'awb', numbers: awb, format: 'json', lickey: this.licenceKey, verno: '1', scan: '1' });
    const r = await this.call<{ ShipmentData?: { Shipment?: { Scans?: { ScanDetail?: BdScan[] } }[] } }>(`/tracking/v1/shipment?${qs}`);
    return BlueDartAdapter.scans(r.ShipmentData?.Shipment?.[0]?.Scans?.ScanDetail ?? []);
  }

  static scans(scans: BdScan[]): TrackingScan[] {
    return sortScans(
      scans.map((s) => {
        const type = (s.ScanType ?? '').toUpperCase();
        // UD covers both moving and a failed attempt: read the words. DL/RT/PU are clear on their own.
        const status = type === 'UD' || !type ? statusByMeaning(undefined, s.Scan) : statusByMeaning(type, s.Scan, BLUEDART_CODES);
        return status ? { status, location: s.ScannedLocation ?? '', remark: s.Scan ?? '', occurredAt: bluedartTime(s.ScanDate, s.ScanTime), ...(s.ScanCode ? { statusCode: s.ScanCode } : {}) } : null;
      }),
    );
  }

  async cancel(awb: string): Promise<{ cancelled: boolean }> {
    const r = await this.call<{ CancelWaybillResult?: { IsError?: boolean } }>('/waybill/v1/CancelWaybill', {
      method: 'POST',
      body: JSON.stringify({ Request: { AWBNo: awb }, Profile: this.profileBlock }),
    });
    return { cancelled: r.CancelWaybillResult?.IsError === false };
  }
}
