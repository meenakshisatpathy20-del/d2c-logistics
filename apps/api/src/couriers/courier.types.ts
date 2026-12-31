import { z } from 'zod';

/**
 * Every courier, demo or live, sits behind this one interface.
 * Switching a courier from DEMO to LIVE means swapping its adapter;
 * nothing else in the platform changes.
 */

export type CourierMode = 'DEMO' | 'LIVE';
export type Zone = 'LOCAL' | 'REGIONAL' | 'METRO' | 'NATIONAL' | 'SPECIAL';

export const RateRequestSchema = z.object({
  originPincode: z.string().regex(/^[1-9]\d{5}$/, 'Origin pin code must be 6 digits'),
  destinationPincode: z
    .string()
    .regex(/^[1-9]\d{5}$/, 'Destination pin code must be 6 digits'),
  weightGrams: z.number().int().positive().max(50_000),
  lengthCm: z.number().int().positive().max(200),
  breadthCm: z.number().int().positive().max(200),
  heightCm: z.number().int().positive().max(200),
  paymentMode: z.enum(['PREPAID', 'COD']),
  codAmount: z.number().nonnegative().default(0),
});
export type RateRequest = z.infer<typeof RateRequestSchema>;

export interface RateQuote {
  courierCode: string;
  courierName: string;
  mode: CourierMode;
  serviceable: boolean;
  zone: Zone;
  chargedWeightGrams: number;
  freight: number;
  codCharge: number;
  total: number;
  etaDays: number;
  /** Share of pickups done in the agreed slot, from the courier scorecard. */
  pickupOnTimePct: number;
  /** earned = from our own pickups; contract = not enough history yet. */
  pickupPctSource?: 'earned' | 'contract';
  /** Our own delivery success with this courier to this area (pin code's first 3 digits), once there are enough parcels. */
  deliveredPct?: number | null;
  laneParcels?: number;
  /** Price plus the expected cost of parcels coming back (RTO), used to recommend. */
  effectiveCost?: number;
  /** E1: delivered by the promised date here, and days to the first attempt (typical, slow), from our own history. */
  onTimePct?: number | null;
  daysTypical?: number | null;
  daysSlow?: number | null;
  /** Set by the comparison: the cheapest reliable courier for this parcel. */
  recommended: boolean;
  /** Why this one is recommended, in one plain line (only on the recommended quote). */
  why?: string;
  /** Attempts customers in this area told us never happened (last 90 days). */
  fakeAttempts?: number;
  /** Our team switched this courier off (account on hold, too many misses). */
  switchedOff?: boolean;
  /** Its last booking failed in the past 30 minutes (e.g. authentication): not recommended. */
  failingNow?: boolean;
  /** The courier has stopped serving this pin code for now (embargo): not bookable, with why. */
  embargoed?: string;
  /** It missed pickups at this warehouse lately: shown, but not recommended, with why. */
  stuck?: string;
  /** SLAB = priced from the courier's rate card; FORMULA = the per-500 g rate (no card, or heavier than it covers). */
  rateSource?: 'SLAB' | 'FORMULA';
  /** The most the courier pays on a lost or damaged parcel without insurance (₹). */
  liabilityCap?: number;
  /** The slab used, e.g. "up to 1 kg". */
  slab?: string;
  /** The rate card has no slab for this weight: say so, so someone adds it before the courier bills its own price. */
  slabMissing?: string;
}

/** What the database knows about this lane right now: embargoes and couriers stuck at the warehouse. */
export type LaneBlocks = { embargoed: Record<string, string>; stuck: Record<string, string> };

/** Who receives the parcel (forward) or gives it back (return). A live courier needs it; the demo does not. */
export interface Consignee {
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
}

export interface BookingRequest extends RateRequest {
  idempotencyKey: string;
  orderNumber: string;
  consignee?: Consignee;
  /** The pickup address as registered with the courier (our warehouse name). */
  pickupLocation?: string;
  /** The warehouse's full address and contact: couriers other than Delhivery need it on every booking. */
  pickup?: Consignee;
  orderValue?: number;
  productName?: string;
  /** GST e-way bill for parcels worth ₹50,000 or more. */
  ewayBill?: string;
  /** One order in several boxes (MPS). Weight and size are for all boxes together. */
  boxes?: number;
}

export const BookingRequestSchema = RateRequestSchema.extend({
  orderNumber: z.string().trim().min(1, 'Order number is required').max(40),
  // The same key always returns the same AWB, so a double-click never books twice.
  idempotencyKey: z.string().trim().min(8).max(100),
});

export interface BookingResult {
  awb: string;
  chargedAmount: number;
  chargedWeightGrams: number;
  expectedDelivery: Date;
  labelUrl: string | null;
  /** Multi-box: an AWB for each box after the first (the first box carries the main AWB). */
  childAwbs?: string[];
  /** The courier's own id for the booking when it is not the AWB (Amazon's shipmentId): needed to cancel. */
  courierRef?: string;
}

export type ScanStatus =
  | 'BOOKED'
  | 'PICKUP_SCHEDULED'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'NDR'
  | 'RTO_INITIATED'
  | 'RTO_DELIVERED';

export interface TrackingScan {
  status: ScanStatus;
  location: string;
  remark: string;
  occurredAt: Date;
  /** The courier's own status code (e.g. Delhivery "EOD-74"), when it sends one. */
  statusCode?: string;
  /** The delivery date the courier promises as of this scan, when it sends one (it can move). */
  expectedDelivery?: Date;
}

export interface CourierAdapter {
  readonly code: string;
  readonly name: string;
  readonly mode: CourierMode;
  /** Takes one order in several boxes, each with its own AWB (MPS). */
  readonly multiBox?: boolean;
  quote(req: RateRequest): RateQuote;
  book(req: BookingRequest, now?: Date): Promise<BookingResult>;
  /** etaDays should be the quote's etaDays, so tracking matches the expected delivery date. */
  /** Many AWBs in one call, where the courier allows it (live couriers). */
  trackMany?(awbs: string[]): Promise<Map<string, TrackingScan[]>>;
  track(awb: string, bookedAt: Date, etaDays?: number, now?: Date): Promise<TrackingScan[]>;
  /** Cancels a booking before pickup, so the courier never sends an executive or bills it. */
  cancel(awb: string, courierRef?: string | null): Promise<{ cancelled: boolean }>;
  /** Tests the courier's login with a harmless call (the morning connection check). */
  ping?(): Promise<{ ok: boolean; note: string }>;
  /** The customer changed the phone or address after booking: change it on the courier's booking. */
  updateConsignee?(awb: string, c: { phone?: string; address?: string }): Promise<{ updated: boolean }>;
  /** We want the parcel back: ask the courier to stop delivery and return it (RTO). */
  requestRto?(awb: string): Promise<{ requested: boolean }>;
  /** A failed delivery: ask the courier to try again, on a date if given (NDR reattempt). */
  reattempt?(awb: string, on?: Date): Promise<{ requested: boolean }>;
  /** The customer paid online: change the booking to prepaid so the executive collects no cash. */
  toPrepaid?(awb: string): Promise<{ updated: boolean }>;
  /** Return pickup: the courier collects from the customer (consignee) and brings it to our warehouse. */
  bookReturn(req: BookingRequest, now?: Date): Promise<BookingResult>;
  /** Tells the courier to send an executive to the warehouse (live couriers only). */
  requestPickup?(pickupLocation: string, slotStart: Date, parcels: number): Promise<void>;
}
