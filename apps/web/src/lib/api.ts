/** Empty means "same address as the website", which forwards /api to the API. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "";

export type RateQuote = {
  courierCode: string;
  courierName: string;
  mode: "DEMO" | "LIVE";
  serviceable: boolean;
  zone: string;
  chargedWeightGrams: number;
  freight: number;
  codCharge: number;
  total: number;
  etaDays: number;
  pickupOnTimePct: number;
  recommended: boolean;
  why?: string;
  switchedOff?: boolean;
  failingNow?: boolean;
  /** The courier is not serving this pin code right now, and why. */
  embargoed?: string;
  /** It missed pickups at this warehouse lately: not recommended, and why. */
  stuck?: string;
  rateSource?: "SLAB" | "FORMULA";
  slab?: string;
  slabMissing?: string;
  /** The most the courier pays on a lost or damaged parcel (its claim limit). */
  liabilityCap?: number;
  pickupPctSource?: "earned" | "contract";
  deliveredPct?: number | null;
  laneParcels?: number;
  effectiveCost?: number;
  onTimePct?: number | null;
  daysTypical?: number | null;
  daysSlow?: number | null;
};

export type RateRequest = {
  originPincode: string;
  destinationPincode: string;
  weightGrams: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
  paymentMode: "PREPAID" | "COD";
  codAmount: number;
  /** The pickup warehouse, so couriers that keep missing pickups there are not recommended. */
  warehouseCode?: string;
};

export type RateCard = { courierCode: string; courierName: string; zones: { zone: string; slabs: { upToGrams: number; price: number }[]; missing: string | null }[] };
export const getRateCards = () => request<RateCard[]>("/api/couriers/rate-cards");
export const saveRateCard = (code: string, zone: string, slabs: { upToKg: number; price: number }[]) =>
  request<RateCard>(`/api/couriers/${code}/rate-cards/${zone}`, { method: "PUT", body: JSON.stringify({ slabs }) });

export async function fetchRates(req: RateRequest, signal?: AbortSignal): Promise<RateQuote[]> {
  const res = await fetch(`${API_URL}/api/couriers/rates`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok) throw new Error(`Rates request failed (${res.status})`);
  return res.json();
}

// ---------- Shared request helper ----------

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/")) {
    // Session ended: back to sign-in, then return here.
    const path = window.location.pathname;
    window.location.replace(path === "/v" || path.startsWith("/v/") ? "/v/login" : `/login?next=${encodeURIComponent(path + window.location.search)}`);
    throw new Error("Please sign in");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message = Array.isArray(body?.message) ? body.message.join(", ") : body?.message;
    throw new Error(message ?? `Request failed (${res.status})`);
  }
  return res.json();
}

/** Tell open screens that shipments changed, so they refresh at once. */
export const SHIPMENTS_CHANGED = "d2c:shipments-changed";
export const announceShipmentsChanged = () => window.dispatchEvent(new Event(SHIPMENTS_CHANGED));

// ---------- Warehouses ----------

export type Warehouse = { code: string; name: string; city: string; pincode: string; cluster: string | null; opensAt: number; closesAt: number; saturdayClosesAt: number | null; hours: string };
export const getWarehouses = () => request<Warehouse[]>("/api/warehouses");

// ---------- Booking ----------

export type BookOrderInput = {
  orderNumber: string;
  productBrand?: string;
  productName?: string;
  insure?: boolean;
  customerName: string;
  customerPhone: string;
  addressLine: string;
  city?: string;
  state?: string;
  pincode: string;
  warehouseCode: string;
  rtoWarehouseCode?: string;
  paymentMode: "PREPAID" | "COD";
  orderValue: number;
  codAmount?: number;
  codAdvance?: number;
  weightGrams: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
  courierCode?: string;
  slot?: { day: "today" | "next"; startHour: number };
  /** GST e-way bill, for orders of ₹50,000 or more. */
  ewayBill?: string;
  /** One order in several boxes (each gets its own AWB). */
  boxes?: number;
};

export type BookedShipment = {
  id: string;
  orderNumber: string;
  courierCode: string;
  courierName: string;
  mode: "DEMO" | "LIVE";
  awb: string;
  chargedAmount: number;
  chargedWeightGrams: number;
  expectedDelivery: string;
  pickupSlot: { start: string; end: string; label: string } | null;
  labelUrl: string;
  /** Couriers tried first whose booking failed; the order went to the next one. */
  failedOver?: { courierCode: string; courierName: string; reason: string }[];
};

export const bookOrder = (input: BookOrderInput & { idempotencyKey: string }) =>
  request<BookedShipment>("/api/shipments", { method: "POST", body: JSON.stringify(input) });

export type BulkResult = {
  booked: number;
  failed: number;
  results: { orderNumber: string; ok: boolean; awb?: string; courier?: string; error?: string }[];
};

export const bulkBook = (batchKey: string, rows: Omit<BookOrderInput, "slot">[]) =>
  request<BulkResult>("/api/shipments/bulk", { method: "POST", body: JSON.stringify({ batchKey, rows }) });

// ---------- Shipments board ----------

export type Lane = "PROBLEM" | "TO_PACK" | "READY" | "MOVING" | "OUT_TODAY" | "DELIVERED" | "RETURNED";
export type Tone = "red" | "orange" | "amber" | "blue" | "green" | "grey";

export type BoardCard = {
  id: string;
  orderNumber: string;
  brand: string;
  product: string;
  customer: string;
  phone: string;
  city: string;
  pincode: string;
  payment: "COD" | "Prepaid";
  amount: number;
  collect: number;
  advance: number;
  advanceStatus: string | null;
  vendor: string;
  courier: string | null;
  awb: string | null;
  isDemo: boolean;
  status: string;
  lane: Lane;
  note: string;
  tone: Tone;
  owner: string;
  ownerName: string;
  labelUrl: string | null;
  createdAt: string;
};

export const getBoard = () => request<BoardCard[]>("/api/shipments");

// ---------- Today ----------

export type SlotState = "done" | "confirmed" | "waiting" | "missed" | "scheduled";

export type TodayData = {
  now: string;
  nowHour: number;
  summary: { pickupsDue: number; pickupsDone: number; needsYou: number };
  needsYou: {
    id: string;
    orderId: string | null;
    type: string;
    acted: boolean;
    note: string | null;
    ownerId: string | null;
    escalationLevel: number;
    severity: "critical" | "warning";
    title: string;
    detail: string;
    owner: string;
    due: string;
    overdue: boolean;
    action: string;
  }[];
  pickups: {
    vendor: string;
    area: string;
    slots: {
      id: string;
      start: number;
      end: number;
      slot: string;
      courier: string;
      parcels: number;
      status: SlotState;
      label: string;
      manifestUrl: string;
    }[];
  }[];
  pulse: {
    moving: number;
    outToday: number;
    deliveredToday: number;
    codToCollect: number;
    codOrders: number;
    advancesHeld: number;
    advanceOrders: number;
  };
  brands: { name: string; orders: number; shipped: number }[];
};

export const getToday = () => request<TodayData>("/api/today");
export type Attention = {
  items: Array<{ key: string; type: string; group: string; courierCode: string | null; count: number; overdue: number; level: "critical" | "urgent" | "normal"; headline: string; action: string; waitingOnUs: number; waitingOn: string | null; score: number; ids: string[] }>;
  more: number;
  onTrack: number;
  allClear: boolean;
  nextPickup: { at: string; label: string; courier: string; warehouse: string; parcels: number } | null;
};
export const getAttention = () => request<Attention>("/api/today/attention");

// ---------- Sign-in ----------

export type LoginStep = { challengeId: string; sentTo: string; expiresInMinutes: number; demoCode?: string };
export const login = (email: string, password: string) =>
  request<LoginStep>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
export const verifyCode = (challengeId: string, code: string) =>
  request<{ name: string; role: string }>("/api/auth/verify", { method: "POST", body: JSON.stringify({ challengeId, code }) });
export const logout = () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
export type Me = { id: string; name: string; email: string | null; role: string; warehouseId: string | null };
export const getMe = () => request<Me>("/api/auth/me");

// ---------- Orders ----------

export const ORDER_TABS = [
  { key: "ALL", label: "All" },
  { key: "ATTENTION", label: "Needs attention" },
  { key: "NEW", label: "New" },
  { key: "READY", label: "Ready to ship" },
  { key: "IN_TRANSIT", label: "In transit" },
  { key: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { key: "DELIVERED", label: "Delivered" },
  { key: "RTO", label: "RTO" },
  { key: "CANCELLED", label: "Cancelled" },
] as const;
export type OrderTab = (typeof ORDER_TABS)[number]["key"];

export type OrderRow = {
  id: string;
  shipmentId: string | null;
  orderNumber: string;
  createdAt: string;
  brand: string;
  product: string;
  customer: string;
  phone: string;
  city: string;
  pincode: string;
  payment: "COD" | "Prepaid";
  amount: number;
  collect: number;
  advance: number;
  vendor: string;
  courier: string | null;
  awb: string | null;
  isDemo: boolean;
  status: string;
  lane: string;
  note: string;
  tone: Tone;
  flag: { id: string; title: string; action: string | null; owner: string | null } | null;
  rtoRisk: "LOW" | "MEDIUM" | "HIGH" | null;
  canCancel: boolean;
  labelUrl: string | null;
  /** Set when the payment check is holding the order: money not in our account, wrong QR or refunded. */
  paymentHold: { status: "PENDING" | "MISMATCH" | "REFUNDED"; reason: string | null } | null;
};

export type OrdersPage = {
  tab: OrderTab;
  page: number;
  size: number;
  total: number;
  pages: number;
  counts: Record<OrderTab, number>;
  rows: OrderRow[];
};

export type OrdersQuery = { tab?: OrderTab; q?: string; brand?: string; courier?: string; payment?: string; page?: number; size?: number };
export const getOrders = (query: OrdersQuery) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") params.set(k, String(v));
  return request<OrdersPage>(`/api/orders?${params}`);
};
export const getNextOrderNumber = () => request<{ next: string }>("/api/orders/next-number");
export const getOrderFilters = () =>
  request<{ brands: string[]; couriers: { code: string; name: string }[] }>("/api/orders/filters");

export type OrderDetail = {
  id: string;
  orderNumber: string;
  status: string;
  createdAt: string;
  brand: string;
  items: { name: string; qty: number; price: number }[];
  customer: { name: string; phone: string; altPhone: string | null; address: string; city: string; state: string; pincode: string; digipin: string | null; language: string };
  payment: { mode: "COD" | "PREPAID"; orderValue: number; collect: number; advance: number; advanceStatus: string | null; check: string | null; checkNote: string | null };
  parcel: { weightGrams: number; lengthCm: number; breadthCm: number; heightCm: number; ewayBill?: string | null };
  pickupFrom: { code: string; name: string; city: string; pincode: string };
  returnTo: { name: string; city: string } | null;
  rtoRisk: { score: number; level: "LOW" | "MEDIUM" | "HIGH"; reasons: string[] };
  address: { score: number; band: "GOOD" | "OK" | "WEAK"; missing: string[]; good: string[] };
  deliverySlot: string | null;
  altAddress: string | null;
  canEdit: boolean;
  canEditPincode: boolean;
  canEditAll: boolean;
  canAskReturn: boolean;
  liveShipmentId: string | null;
  canCancel: boolean;
  shipments: {
    id: string;
    courier: string;
    courierCode: string;
    awb: string;
    isDemo: boolean;
    status: string;
    charged: number;
    chargedWeightG: number;
    courierWeightG: number | null;
    expectedDelivery: string | null;
    attempts: { scanned: number; disputed: number; counted: number };
    insurance: { value: number; fee: number } | null;
    pickup: { id: string; slot: string; date: string; status: string; executive: string | null; manifestUrl: string } | null;
    labelUrl: string;
    packedAt: string | null;
    photos: { id: string; url: string; at: string }[];
    events: { status: string; location: string | null; remark: string | null; at: string }[];
    flags: { id: string; type: string; title: string; message: string; owner: string | null; action: string | null; note: string | null; escalationLevel: number; waitingOn?: string | null; open: boolean; createdAt: string }[];
  }[];
  messages: { from: string; name: string | null; body: string; channel: string; at: string }[];
  /** Open problems about the order itself (e.g. not booked in 24 hours). */
  orderFlags?: OrderDetail["shipments"][number]["flags"];
  history: { action: string; by: string; at: string; after: unknown }[];
};
export const getOrder = (id: string) => request<OrderDetail>(`/api/orders/${encodeURIComponent(id)}`);
export const editOrder = (id: string, patch: Partial<{ customerName: string; customerPhone: string; addressLine: string; city: string; state: string; pincode: string; weightGrams: number; ewayBill: string }>) =>
  request<OrderDetail>(`/api/orders/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
/** We want the parcel back: the courier is asked to return it; a later "delivered" becomes a claim. */
export const askReturn = (shipmentId: string, reason: string) =>
  request<{ id: string; byApi: boolean; already: boolean }>(`/api/shipments/${shipmentId}/rto-request`, { method: "POST", body: JSON.stringify({ reason }) });
export const changeCourier = (shipmentId: string, courierCode: string | undefined, reason: string) =>
  request<{ from: string; to: string; oldAwb: string; awb: string; slot: string; labelUrl: string }>(`/api/shipments/${shipmentId}/change-courier`, { method: "POST", body: JSON.stringify({ courierCode, reason }) });
export const cancelOrder = (id: string, scope: "shipment" | "order", reason: string) =>
  request<OrderDetail>(`/api/orders/${id}/cancel`, { method: "POST", body: JSON.stringify({ scope, reason }) });

/** One PDF with every selected label, one per page. */
/** One PDF for many parcels: 4x6 thermal (default) or an A4 sheet of 4, optionally with each GST invoice. */
export const labelsUrl = (shipmentIds: string[], opts: { a4?: boolean; invoice?: boolean } = {}) =>
  `${API_URL}/api/labels.pdf?ids=${shipmentIds.join(",")}${opts.a4 ? "&format=a4" : ""}${opts.invoice ? "&invoice=1" : ""}`;
export const invoiceUrl = (shipmentId: string) => `${API_URL}/api/shipments/${shipmentId}/invoice.pdf`;

export type BulkAction = "REATTEMPT" | "RTO" | "CANCEL";
/** One action on many parcels; each is reported on its own, so one failure never stops the rest. */
export const bulkAction = (action: BulkAction, ids: string[], reason: string, on?: string) =>
  request<{ done: number; failed: number; results: { id: string; ok: boolean; result: string }[] }>("/api/shipments/bulk-action", {
    method: "POST",
    body: JSON.stringify({ action, ids, reason, ...(on ? { on } : {}) }),
  });

// ---------- Needs you ----------

export type FlagAction = { kind: "act" | "resolve" | "reassign"; note?: string; ownerId?: string };
export const actOnFlag = (id: string, action: FlagAction) =>
  request<{ ok: boolean; message: string }>(`/api/flags/${id}/act`, { method: "POST", body: JSON.stringify(action) });

export type TeamMember = { id: string; name: string; role: string; email: string | null; phone: string; active: boolean; managerId: string | null; lastLoginAt: string | null };
export const getTeam = () => request<TeamMember[]>("/api/team");

export type CourierInfo = {
  code: string;
  name: string;
  mode: "DEMO" | "LIVE";
  active: boolean;
  pickupOnTimePct?: number;
  // Connection health (Settings): only for team roles that may see it.
  health?: "ok" | "failing" | "off";
  lastBookedAt?: string | null;
  lastFailedAt?: string | null;
  lastError?: string | null;
  failures24h?: number;
  simulated?: string | null;
};
export const getCourierHealth = () => request<CourierInfo[]>("/api/couriers/health");
export const simulateCourierFailure = (code: string, message: string | null) =>
  request<CourierInfo>(`/api/couriers/${code}/simulate-failure`, { method: "POST", body: JSON.stringify({ message }) });
export const setCourierActive = (code: string, active: boolean, reason?: string) =>
  request<CourierInfo>(`/api/couriers/${code}`, { method: "PATCH", body: JSON.stringify({ active, reason }) });

// ---------- Settings: team, warehouses ----------

export const addTeamMember = (m: { name: string; email: string; phone: string; role: string; managerId?: string; password: string }) =>
  request<{ id: string }>("/api/settings/team", { method: "POST", body: JSON.stringify(m) });
export const updateTeamMember = (id: string, patch: { active?: boolean; role?: string; managerId?: string | null }) =>
  request<{ id: string }>(`/api/settings/team/${id}`, { method: "PATCH", body: JSON.stringify(patch) });

export type WarehouseFull = {
  code: string;
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  cluster: string | null;
  contactName: string;
  contactPhone: string;
  opensAt: number;
  closesAt: number;
  saturdayClosesAt: number | null;
  hours: string;
  placeholder: boolean;
  vendorLogin: { active: boolean; lastLoginAt: string | null } | null;
};
export const getWarehousesFull = () => request<WarehouseFull[]>("/api/settings/warehouses");
export const addWarehouse = (w: Omit<WarehouseFull, "placeholder" | "vendorLogin" | "cluster" | "hours"> & { cluster?: string }) =>
  request<WarehouseFull>("/api/settings/warehouses", { method: "POST", body: JSON.stringify(w) });
export const updateWarehouse = (code: string, patch: Partial<Omit<WarehouseFull, "code" | "placeholder" | "vendorLogin" | "hours">>) =>
  request<WarehouseFull>(`/api/settings/warehouses/${code}`, { method: "PATCH", body: JSON.stringify(patch) });
export const getCouriers = () => request<CourierInfo[]>("/api/couriers");
export type SetupState = {
  brand: string;
  slug: string;
  steps: Array<{ key: "BRAND" | "WAREHOUSE" | "STORE" | "COURIERS" | "TEST_PARCEL"; title: string; done: boolean; skipped: boolean; detail: string }>;
  done: number;
  total: number;
  complete: boolean;
  current: number;
};
export const getSetup = () => request<SetupState>("/api/settings/setup");
export const skipSetupStep = (step: string, skip: boolean) => request<SetupState>(`/api/settings/setup/${step}/skip`, { method: "POST", body: JSON.stringify({ skip }) });
export const saveBrandTax = (b: { legalName?: string; gstin?: string; gstRate?: number; invoicePrefix?: string; deliveryCodeAbove?: number }) =>
  request<unknown>("/api/settings/brand/tax", { method: "PATCH", body: JSON.stringify(b) });

// ---------- Payments ----------

type Money = { amount: number; orders: number };
export type PaymentsSummary = {
  codOnTheWay: Money;
  codDelivered: Money;
  advances: { held: Money; adjusted: Money; refunded: Money; forfeited: Money };
  freight30d: { amount: number; shipments: number };
};
export const getPayments = () => request<PaymentsSummary>("/api/payments/summary");

export const changePassword = (current: string, next: string) =>
  request<{ ok: boolean }>("/api/auth/password", { method: "POST", body: JSON.stringify({ current, next }) });
export const resetPassword = (userId: string, next: string) =>
  request<{ ok: boolean; name: string }>("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ userId, next }) });

// ---------- Alerts, messages, summary ----------

export type BellItem = { id: string; kind: string; title: string; body: string; link: string | null; read: boolean; at: string };
export const getBell = () => request<{ unread: number; items: BellItem[] }>("/api/notifications/mine");
export const markAllRead = () => request<{ ok: boolean }>("/api/notifications/read", { method: "POST" });
export const markRead = (id: string) => request<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: "POST" });

export type OutboxRow = { id: string; channel: "WHATSAPP" | "SMS" | "EMAIL"; to: string; kind: string; title: string; body: string; status: string; error?: string | null; at: string };
export const getOutbox = (page = 1) => request<{ total: number; page: number; pages: number; rows: OutboxRow[] }>(`/api/messages?page=${page}`);

export type DailySummaryData = {
  day: string;
  booked: number;
  pickedUp: number;
  delivered: number;
  rtoStarted: number;
  stuck: number;
  redFlagsOpen: number;
  critical: number;
  overdue: number;
  codPending: number;
  codPendingOrders: number;
  advancesHeld: number;
  freightToday: number;
  pickups: { due: number; done: number; missed: number };
  topProblems: { title: string; message: string; owner: string }[];
};
export type Summary = { day: string; createdAt: string; data: DailySummaryData; text: string } | null;
export const getLatestSummary = () => request<Summary>("/api/summary/latest");
export const sendSummaryNow = () => request<Summary>("/api/summary/send-now", { method: "POST" });

// ---------- Pickups (upcoming, postpone) and vendor view ----------

export type UpcomingPickup = {
  id: string;
  warehouse: { code: string; name: string; area: string };
  slot: string;
  slotStart: string;
  courier: string;
  status: string;
  executive: string | null;
  postponeReason: string | null;
  canPostpone: boolean;
  handedOverAt: string | null;
  handedCount: number | null;
  handedTo: string | null;
  canHandOver: boolean;
  parcelCount: number;
  packed: number;
  /** Packed and still waiting for the courier since then. */
  readySince: string | null;
  waitingHours: number | null;
  manifestUrl: string;
  parcels: {
    id: string;
    awb: string;
    orderNumber: string;
    product: string;
    brand: string;
    city: string;
    pincode: string;
    payment: string;
    weightKg: number;
    packed: boolean;
    scanned: boolean;
    keepBack?: boolean;
    photos: string[];
  }[];
};
export type PickupDay = { day: string; pickups: UpcomingPickup[] };
export const getUpcomingPickups = () => request<PickupDay[]>("/api/pickups");
export const postponePickup = (id: string, reason: string) =>
  request<{ ok: boolean; movedTo: string }>(`/api/pickups/${id}/postpone`, { method: "POST", body: JSON.stringify({ reason }) });

export const vendorLogin = (phone: string) =>
  request<LoginStep>("/api/auth/vendor-login", { method: "POST", body: JSON.stringify({ phone }) });
export type VendorToday = { warehouse: { code: string; name: string; city: string; contactName: string }; days: PickupDay[] };
export const getVendorToday = () => request<VendorToday>("/api/vendor/today");
export const markPacked = (shipmentIds: string[], packed = true) =>
  request<{ ok: boolean }>("/api/vendor/packed", { method: "POST", body: JSON.stringify({ shipmentIds, packed }) });
export const uploadPackingPhoto = (shipmentId: string, dataUrl: string) =>
  request<{ id: string }>(`/api/vendor/shipments/${shipmentId}/photos`, { method: "POST", body: JSON.stringify({ dataUrl }) });
export const handOverPickup = (id: string, h: { count: number; name: string; phone?: string; at?: string }) =>
  request<{ ok: boolean; waiting: number; handed: number }>(`/api/vendor/pickups/${id}/handover`, { method: "POST", body: JSON.stringify(h) });
export const reportStillHere = (shipmentId: string) =>
  request<{ id: string; created: boolean }>(`/api/vendor/shipments/${shipmentId}/still-here`, { method: "POST" });
export const photoUrl = (id: string) => `${API_URL}/api/photos/${id}`;

// ---------- Weight check ----------

export const getWeightHint = (product: string) =>
  request<{ product: string; samples: number; typicalGrams: number | null }>(`/api/weight-hint?product=${encodeURIComponent(product)}`);

// ---------- Issues ----------

export type Party = "OURS" | "COURIER" | "VENDOR" | "CUSTOMER";
export type IssueGroup = "PICKUPS" | "TRANSIT" | "DELIVERY" | "RETURNS" | "WEIGHT" | "MONEY" | "BOOKING" | "OTHER";
export type IssueRow = {
  id: string;
  type: string;
  group: IssueGroup;
  title: string;
  message: string;
  severity: "critical" | "warning";
  about: { kind: "order" | "pickup" | "courier"; id: string; label: string; sub: string } | null;
  waitingOn: Party;
  waitingOnLabel: string;
  waitingPerson: string;
  waitedMinutes: number;
  reminders: number;
  promiseAt: string | null;
  promiseText: string | null;
  promisesBroken: number;
  owner: { id: string; name: string } | null;
  dueAt: string | null;
  overdue: boolean;
  escalationLevel: number;
  openedAt: string;
  resolvedAt: string | null;
  outcome: string | null;
  faultParty: string | null;
  /** The courier's claim window: after this date the money cannot be claimed. */
  claimBy?: string | null;
  claimDaysLeft?: number | null;
  amount?: number | null;
  /** What the delay is costing: order value held up, COD not collected, days past the promised date. */
  cost: { parcels: number; value: number; cod: number; daysLate: number } | null;
  /** The same parcel's other open cases, shown inside this row (one row per parcel). */
  alsoOpen?: { id: string; title: string; waitingOnLabel: string }[];
  /** Money, days late, parcels and urgency in one score; P1 first. */
  impact?: { score: number; level: "P1" | "P2" | "P3" | "P4"; why: string };
  stage?: CaseStage;
  verdict?: "AGREED" | "WRONG" | null;
  verdictNote?: string | null;
  incidentId?: string | null;
};
export type CaseStage = "NEW" | "TRIAGED" | "UNDER_REVIEW" | "RESOLVED" | "ACCEPTED" | "CLOSED";
export type IssuesPage = {
  total: number;
  page: number;
  pages: number;
  counts: { groups: Partial<Record<IssueGroup, number>>; waiting: Partial<Record<Party, number>> };
  rows: IssueRow[];
};
export type IssueEventView = { id: string; kind: string; by: string; party: string; body: string; via: string | null; promiseAt: string | null; photoId?: string | null; at: string };
export type IssueDiff = {
  kind: "WEIGHT" | "INVOICE";
  rows: { label: string; declared: number | null; billed: number | null; unit: string; impact: number | null; reason?: string | null }[];
  box?: { weightG: number; cm: string; volumetricG: number };
  impact: number | null;
  photos: string[];
};
export type IssueDetail = IssueRow & {
  diff?: IssueDiff | null;
  open: boolean;
  canReopen?: boolean;
  action: string | null;
  outcomes: string[];
  playbook?: { title: string; steps: { who: string; do: string; within: string }[]; closesWhen: string; agentMay: string[]; personOnly: string[] };
  people: { party: string; name: string; role: string; company: string; phone: string | null; lastActive: string | null }[];
  courierContacts: { id: string; name: string; role: string; phone: string }[];
  team: { id: string; name: string; role: string }[];
  shipment: { id: string; orderId: string; orderNumber: string; status: string; courier: string; awb: string; city: string } | null;
  pickup: { id: string; warehouse: string; courier: string; slotStart: string; status: string; canPostpone: boolean; canSwitch: boolean; manifestUrl: string; hours: string; slotInHours: boolean } | null;
  order: { id: string; orderNumber: string; status: string } | null;
  events: IssueEventView[];
};
export type IssueQuery = { status?: "open" | "closed"; group?: IssueGroup | "ALL"; waiting?: Party | "ALL"; mine?: boolean; page?: number };
export const getIssues = (q: IssueQuery = {}) => {
  const p = new URLSearchParams();
  if (q.status) p.set("status", q.status);
  if (q.group && q.group !== "ALL") p.set("group", q.group);
  if (q.waiting && q.waiting !== "ALL") p.set("waiting", q.waiting);
  if (q.mine) p.set("mine", "1");
  if (q.page) p.set("page", String(q.page));
  return request<IssuesPage>(`/api/issues?${p}`);
};
export const getIssue = (id: string) => request<IssueDetail>(`/api/issues/${id}`);
export type DelayCost = {
  total: { value: number; cod: number; parcels: number };
  rows: { code: string; courier: string; issues: number; parcels: number; value: number; cod: number; maxDaysLate: number; waitingOnThem: number; remindersIgnored: number; promisesBroken: number }[];
};
export const getDelayCost = () => request<DelayCost>("/api/issues/delay-cost");
export type IssueAction =
  | { kind: "message"; body: string }
  | { kind: "ack" }
  | { kind: "verdict"; verdict: "AGREED" | "WRONG"; note?: string }
  | { kind: "ask"; party: Exclude<Party, "OURS">; body: string }
  | { kind: "partner_reply"; party: Exclude<Party, "OURS">; via: "CALL" | "EMAIL" | "IN_PERSON"; body: string; promiseAt?: string }
  | { kind: "call_note"; party: Exclude<Party, "OURS">; agreed: string; nextBy: Party; deadline?: string }
  | { kind: "turn"; party: Party }
  | { kind: "reassign"; ownerId: string }
  | { kind: "postpone"; reason: string }
  | { kind: "switch_courier"; reason: string }
  | { kind: "resolve"; outcome: string; faultParty: string; note?: string }
  | { kind: "reopen"; reason: string };
export const actOnIssue = (id: string, a: IssueAction) => request<IssueDetail>(`/api/issues/${id}/act`, { method: "POST", body: JSON.stringify(a) });
export type IssueType = { key: string; label: string; group: IssueGroup; scope: "pickup" | "order" | "courier" };
export const getIssueTypes = () => request<IssueType[]>("/api/issues/types");
export const raiseIssue = (b: { type: string; body: string; title?: string; orderId?: string; pickupId?: string; courierCode?: string }) =>
  request<IssueDetail>("/api/issues", { method: "POST", body: JSON.stringify(b) });

export type VendorIssue = { id: string; title: string; about: string; yourTurn: boolean; waitedMinutes: number; recent: { by: string; body: string; at: string }[] };
export const getVendorIssues = () => request<VendorIssue[]>("/api/vendor/issues");
export const vendorReply = (id: string, b: { kind: "READY" | "NOT_READY" | "MESSAGE"; body?: string; promiseAt?: string }) =>
  request<{ ok: boolean }>(`/api/vendor/issues/${id}/reply`, { method: "POST", body: JSON.stringify(b) });

export type CourierContactRow = { id: string; courierCode: string; name: string; role: string; phone: string; email: string | null; region: string | null; active: boolean };
export const getCourierContacts = () => request<CourierContactRow[]>("/api/settings/courier-contacts");
export const saveCourierContact = (c: Omit<CourierContactRow, "id" | "email" | "region"> & { email?: string; region?: string }, id?: string) =>
  request<CourierContactRow>(`/api/settings/courier-contacts${id ? `/${id}` : ""}`, { method: id ? "PATCH" : "POST", body: JSON.stringify(c) });

/** "3 h 20 m", "2 d 4 h" */
export function waited(minutes: number): string {
  if (minutes < 60) return `${minutes} m`;
  const h = Math.floor(minutes / 60);
  if (h < 24) return `${h} h ${minutes % 60} m`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

// ---------- Partner app (courier staff) ----------

export const partnerLogin = (phone: string) =>
  request<LoginStep>("/api/auth/partner-login", { method: "POST", body: JSON.stringify({ phone }) });
export type PartnerIssue = {
  id: string;
  title: string;
  message: string;
  about: string;
  yourTurn: boolean;
  assignedToYou: boolean;
  waitedMinutes: number;
  reminders: number;
  promiseAt: string | null;
  promisesBroken: number;
};
export type PartnerPickup = {
  id: string;
  warehouse: string;
  address: string;
  contact: string;
  hours: string;
  slotStart: string;
  slot: string;
  status: "SCHEDULED" | "CONFIRMED";
  parcels: number;
  packed: number;
  pickedUp?: number;
  executive: string | null;
  canConfirm: boolean;
};
export type PartnerHome = {
  me: { name: string; role: string | null };
  courier: { code: string; name: string };
  counts: { yourTurn: number; toConfirm: number };
  issues: PartnerIssue[];
  pickups: PartnerPickup[];
};
export const getPartnerHome = () => request<PartnerHome>("/api/partner/home");
export const confirmPartnerPickup = (id: string, executiveName: string, executivePhone: string) =>
  request<PartnerHome>(`/api/partner/pickups/${id}/confirm`, { method: "POST", body: JSON.stringify({ executiveName, executivePhone }) });
export type PickupProblem = "CLOSED" | "NOT_READY" | "ADDRESS" | "NO_EXECUTIVE" | "OTHER";
export const reportPickupProblem = (id: string, p: { reason: PickupProblem; note?: string; dataUrl?: string; lat?: number; lng?: number }) =>
  request<{ issueId: string }>(`/api/partner/pickups/${id}/problem`, { method: "POST", body: JSON.stringify(p) });
export type PartnerIssueView = {
  id: string;
  title: string;
  message: string;
  about: { kind: string; id: string; label: string; sub: string } | null;
  open: boolean;
  yourTurn: boolean;
  waitingOnLabel: string;
  waitedMinutes: number;
  reminders: number;
  promiseAt: string | null;
  promisesBroken: number;
  outcome: string | null;
  pickup: { warehouse: string; slotStart: string; hours: string } | null;
  shipment: { orderNumber: string; awb: string; city: string; status: string } | null;
  events: IssueEventView[];
};
export const getPartnerIssue = (id: string) => request<PartnerIssueView>(`/api/partner/issues/${id}`);
export const answerPartnerIssue = (id: string, a: { kind: "PROMISE" | "DONE" | "MESSAGE"; body: string; promiseAt?: string }) =>
  request<PartnerIssueView>(`/api/partner/issues/${id}/answer`, { method: "POST", body: JSON.stringify(a) });
export const addPartnerPhoto = (id: string, dataUrl: string, place: { lat?: number; lng?: number } = {}) =>
  request<{ id: string }>(`/api/partner/issues/${id}/photo`, { method: "POST", body: JSON.stringify({ dataUrl, ...place }) });
export const partnerPhotoUrl = (id: string) => `${API_URL}/api/partner/photos/${id}`;
export const issuePhotoUrl = (id: string) => `${API_URL}/api/issues/photos/${id}`;

// ---------- Courier scorecards ----------

export type Scorecard = {
  code: string;
  name: string;
  active: boolean;
  pickups: { due: number; onTime: number; pct: number | null; missed: number; notConfirmed: number };
  deliveries: { done: number; onTime: number; pct: number | null };
  failedDeliveryPct: number | null;
  rtoPct: number | null;
  disputes: { attempts: number; disputed: number; pct: number | null };
  issues: { raised: number; askedOfThem: number; answeredInTime: number; answerPct: number | null; remindersIgnored: number; promisesMade: number; promisesBroken: number; waitingOnThem: number };
  score: number | null;
  usedPickupPct: number;
  usedSource: "earned" | "contract";
};
export const getScorecards = (days: 7 | 30 | 90 = 30) => request<Scorecard[]>(`/api/scorecards?days=${days}`);
export type ReviewPack = {
  courier: { code: string; name: string };
  period: { from: string; to: string; days: number };
  card: Scorecard;
  pickups: { when: string; vendor: string; slot: string; parcels: number; what: string }[];
  lateDeliveries: { awb: string; order: string; city: string; promised: string; delivered: string | null; daysLate: number }[];
  ignored: { id: string; title: string; about: string; reminders: number; open: boolean }[];
  brokenPromises: { id: string; title: string; about: string; what: string; at: string }[];
  claims: { id: string; title: string; about: string; withPhoto: boolean; hoursCheck: string | null; outcome: string | null }[];
};
export const getReviewPack = (code: string, days: 7 | 30 = 7) => request<ReviewPack>(`/api/scorecards/${code}/review?days=${days}`);

// ---------- Ops agent ----------

export type AgentItem = { label: string; sub?: string; tone?: "red" | "amber" | "green" | "blue" | "grey"; href?: string; days?: number };
export type AgentMsg = {
  id: string;
  role: "USER" | "AGENT";
  by: string;
  body: string;
  at: string;
  data?: { items?: AgentItem[]; groups?: { title: string; items: AgentItem[] }[]; tips?: string[]; approvalId?: string; actions?: number; routine?: string; inbound?: boolean } | null;
};
export type AgentApproval = { id: string; kind: string; summary: string; status: string; result: string | null; at: string };
export type AgentStats = { actions: number; minutesSaved: number; promisesWatched: number; approvalsWaiting: number };
export const getAgentFeed = () => request<{ messages: AgentMsg[]; approvals: AgentApproval[]; stats: AgentStats }>("/api/agent/feed");
export const askAgent = (text: string) => request<AgentMsg>("/api/agent/ask", { method: "POST", body: JSON.stringify({ text }) });
export const decideAgent = (id: string, ok: boolean, reason?: string) => request<AgentMsg>(`/api/agent/approvals/${id}/${ok ? "confirm" : "cancel"}`, { method: "POST", body: JSON.stringify(reason ? { reason } : {}) });
export const chaseIssue = (id: string) => request<AgentMsg>(`/api/agent/issues/${id}/chase`, { method: "POST" });
export const importCourierContacts = (csv: string) =>
  request<{ added: number; updated: number; errors: { line: number; error: string }[] }>("/api/settings/courier-contacts/import", { method: "POST", body: JSON.stringify({ csv }) });

// ---------- Triage agent: courier WhatsApp chats ----------

export type TriageItem = { at: string; sender: string; party: "OURS" | "COURIER" | "VENDOR" | "UNKNOWN"; text: string; kind: string; did: string[]; tone: "red" | "amber" | "green" | "blue" | "grey"; href?: string };
export type TriageResult = { summary: string; read: number; skipped: number; opened: number; updated: number; promises: number; unmatched: string[]; items: TriageItem[] };
export const triageChat = (b: { text: string; courierCode?: string; ourNames?: string }) => request<TriageResult>("/api/agent/triage", { method: "POST", body: JSON.stringify(b) });
export type LedgerRow = { id: string; at: string; sender: string; party: string; courierCode: string | null; body: string; kind: string; refs: string[]; unmatched: string[]; flagIds: string[]; promiseAt: string | null; readBy: string };
export const getTriageLedger = () => request<{ stats: { total: number; filed: number; promised: number }; rows: LedgerRow[] }>("/api/agent/triage/ledger");

// ---------- Payment guard ----------

export type HeldOrder = {
  id: string;
  orderNumber: string;
  customerName: string;
  amount: number;
  paymentMode: "PREPAID" | "COD";
  status: "PENDING" | "MISMATCH" | "REFUNDED";
  reason: string | null;
  shipped: { courier: string; awb: string; status: string } | null;
  issueId: string | null;
  checkedAt: string | null;
};
export type LedgerPayment = { reference: string; orderNumber: string; amount: number; refunded: number; status: string; payee: string | null; ours: boolean; source: string; at: string };
export type PaymentGuard = { guard: "on" | "off"; payees: string[]; held: HeldOrder[]; recent: LedgerPayment[] };
export const getPaymentGuard = () => request<PaymentGuard>("/api/payments/guard");
export type ImportOutcome = { orderNumber: string; status: string; did: string; reason: string };
export const importStatement = (csv: string) =>
  request<{ rows: number; added: number; updated: number; unchanged: number; errors: string[]; outcomes: ImportOutcome[] }>("/api/payments/import", { method: "POST", body: JSON.stringify({ csv }) });
export type ProofCheck = {
  orderNumber: string;
  verdict: "PAID_TO_US" | "WRONG_ACCOUNT" | "REFUNDED" | "NOT_FOUND" | "FAILED";
  read: { utr: string | null; payee: string | null; amount: number | null; status: string; app: string | null } | null;
  utr: string | null;
  payee: string | null;
  findings: string[];
  payment: ImportOutcome;
};
export const checkPaymentProof = (b: { orderNumber: string; dataUrl?: string; utr?: string; payee?: string }) =>
  request<ProofCheck>("/api/payments/proof", { method: "POST", body: JSON.stringify(b) });
export const setPayees = (payees: string[]) => request<{ payees: string[] }>("/api/payments/accounts", { method: "PUT", body: JSON.stringify({ payees }) });

// ---------- Live room: courier groups and agents ----------

export type RoomSummary = { code: string; name: string; messages: number; openCases: number; last: { sender: string; body: string; at: string } | null };
export const getRooms = () => request<{ bridge: boolean; rooms: RoomSummary[] }>("/api/room");
export type RoomMessage = {
  id: string;
  at: string;
  sender: string;
  party: "OURS" | "COURIER" | "VENDOR" | "UNKNOWN" | "AGENT";
  agent: "TRIAGE" | "CHASER" | "PROOF" | "PAYMENT" | "CLOCK" | null;
  body: string;
  kind: string;
  refs: string[];
  flagId: string | null;
  toGroup: boolean;
  outbox: string | null;
  reason: string | null;
  confidence: "HIGH" | "MEDIUM" | "NOT_SURE" | null;
  readBy: string;
  photoId: string | null;
};
export type RoomFeed = {
  bridge: boolean;
  contacts: { name: string; role: string }[];
  messages: RoomMessage[];
  cases: { id: string; title: string; waitingOn: string | null; waitingSince: string | null; promiseAt: string | null; promisesBroken: number; reminderCount: number }[];
  incidents: { id: string; title: string; status: string; confidence: string; parcels: number }[];
};
export const getRoom = (code: string) => request<RoomFeed>(`/api/room/${code}`);
export const postToRoom = (code: string, b: { sender: string; text: string; photo?: string }) => request<unknown>(`/api/room/${code}/message`, { method: "POST", body: JSON.stringify(b) });
export const roomPhotoUrl = (id: string) => `${API_URL}/api/room/photos/${id}`;

// ---------- Incidents ----------

export type IncidentRow = {
  id: string;
  title: string;
  kind: "PICKUP" | "GATEWAY" | "SCAN";
  gateway: string | null;
  backup: string | null;
  courier: string;
  courierCode: string | null;
  vendor: string;
  cause: "COURIER_HUB" | "VENDOR_NOT_PACKED" | "GATEWAY_DOWN" | "CHECKOUT_BROKEN" | "SAME_PROBLEM";
  confidence: "HIGH" | "MEDIUM" | "NOT_SURE";
  evidence: { text: string; points: number; for: string }[];
  explain: string | null;
  parcelsCount: number;
  valueHeld: number;
  codAtRisk: number;
  status: "OPEN" | "VERIFYING" | "RESOLVED" | "ESCALATED";
  action: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  verifyBy: string | null;
  result: string | null;
  createdAt: string;
  resolvedAt: string | null;
};
export type IncidentDetail = IncidentRow & { parcels: { id: string; orderId: string; orderNumber: string; awb: string; courier: string; status: string; value: number; cod: number; packed: boolean }[] };
export const getIncidents = () => request<IncidentRow[]>("/api/incidents");
export const getIncident = (id: string) => request<IncidentDetail>(`/api/incidents/${id}`);
export const approveIncident = (id: string) => request<IncidentDetail>(`/api/incidents/${id}/approve`, { method: "POST" });
export const undoIncident = (id: string) => request<IncidentDetail>(`/api/incidents/${id}/undo`, { method: "POST" });
export const closeIncident = (id: string, outcome: string) => request<IncidentDetail>(`/api/incidents/${id}/close`, { method: "POST", body: JSON.stringify({ outcome }) });
export type ScanView = {
  id: string; status: string; plain: string; courierCode: string | null; remark: string | null; place: string | null; at: string; reachedUs: string;
  lagMinutes: number | null; late: boolean; source: string; original: unknown; signed: boolean; repeats: number; explains: boolean;
};
export type ParcelScans = { id: string; awb: string; orderNumber: string; courier: string; status: string; plain: { label: string; next: string; code: string | null }; scans: ScanView[] };
export const getIncidentDrill = (id: string) => request<{ id: string; title: string; parcels: ParcelScans[] }>(`/api/incidents/${id}/drill`);
export const getParcelScans = (shipmentId: string) => request<ParcelScans>(`/api/incidents/parcel/${shipmentId}/scans`);
export type HealthCheck = { courier: string; courierCode: string; check: "LAG" | "SILENT" | "SYNC" | "UNREADABLE"; label: string; ok: boolean; breaches: number; value: number | null; normal: number | null; alerted: boolean; checkedAt: string };
export type Downtime = { id: string; courierCode: string | null; from: string; until: string; reason: string; createdBy: string };
export const getCourierNormals = () => request<{ checks: HealthCheck[]; downtime: Downtime[] }>("/api/control/health");
export const checkCourierHealth = () => request<unknown>("/api/control/health/check", { method: "POST" });
export const addDowntime = (d: { courierCode: string | null; from: string; until: string; reason: string }) => request<Downtime>("/api/control/downtime", { method: "POST", body: JSON.stringify(d) });
export type ChainCheck = { ok: boolean; scans: number; brokenAt: string | null; reason: string | null };
export const verifyParcelChain = (shipmentId: string) => request<ChainCheck>(`/api/control/proof/${shipmentId}/check`);
export const getDisputePack = (shipmentId: string) => request<Record<string, unknown>>(`/api/control/proof/${shipmentId}`);
export type QualityRow = { courierCode: string; courier: string; week: string; scans: number; latePct: number; duplicatePct: number; contradictoryPct: number; unreadablePct: number; score: number };
export type Kpis = {
  days: number;
  dataQuality: QualityRow[];
  incidentsByCause: { cause: string; kind: string; count: number }[];
  agentReversalPct: number | null;
  approvalsPerHour: number;
  casePrecisionPct: number | null;
  casesJudged: number;
  medianHoursToAcknowledge: number | null;
  medianHoursToResolve: number | null;
  repeats: number;
  backlog: { total: number; under1d: number; d1to3: number; d3to7: number; over7d: number };
  definitions: Record<string, string>;
};
export const getKpis = () => request<Kpis>("/api/control/kpis");
export const getDataQuality = () => request<QualityRow[]>("/api/control/data-quality");
export type GoLive = { ready: boolean; done: number; total: number; checks: { item: string; ok: boolean; fix: string }[] };
export const getGoLive = () => request<GoLive>("/api/go-live");
export type SwitchOver = { platform: string; added: number; doubleBooked: string[]; skipped: string[] };
export const getBookedElsewhere = () => request<{ platform: string; orders: number }[]>("/api/switch-over/booked-elsewhere");
export const importBookedElsewhere = (csv: string, platform: string) =>
  request<SwitchOver>("/api/switch-over/booked-elsewhere", { method: "POST", body: JSON.stringify({ csv, platform }) });
export const demoIncident = () => request<{ parcels: number; incidentId: string | null }>("/api/incidents/demo/scenario", { method: "POST" });
export const demoScans = (id: string) => request<IncidentDetail>(`/api/incidents/${id}/demo-scans`, { method: "POST" });
export type AgentsToday = { bridge: boolean; read: number; said: number; rejected: number; promises: number; incidentsOpen: number; incidentsResolved: number };
export const getAgentsToday = () => request<AgentsToday>("/api/room/stats");
export const playDemoChat = () => request<{ ok: boolean; awb: string }>("/api/room/demo-chat", { method: "POST" });

// ---------- COD payouts (courier remittance, order by order) ----------

export type CodBucket = { count: number; amount: number };
export type CodStatus = {
  remitDays: number;
  totals: Record<"RECEIVED" | "SHORT" | "DUE" | "OVERDUE", CodBucket>;
  /** Not yet with us, by how the delivery agent collected it: cash and UPI settle on different days. */
  byVia?: { via: "CASH" | "UPI" | "UNKNOWN"; count: number; amount: number; overdue: number; oldestDays: number }[];
  couriers: ({ code: string; name: string } & Record<"RECEIVED" | "SHORT" | "DUE" | "OVERDUE", CodBucket>)[];
  open: { shipmentId: string; orderId: string; orderNumber: string; awb: string; courier: string; cod: number; remitted: number; missing: number; state: "SHORT" | "OVERDUE"; dueAt: string; deliveredAt: string }[];
};
export const getCod = () => request<CodStatus>("/api/cod");
export const importCodPayout = (csv: string, courierCode: string | null = null) =>
  request<{ rows: number; matched: number; errors: string[]; outcomes: { awb: string; result: string }[] }>("/api/cod/import", { method: "POST", body: JSON.stringify({ csv, ...(courierCode ? { courierCode } : {}) }) });

// ---------- J.A.R.V.I.S. ----------

export type Briefing = {
  at: string;
  atRisk: number;
  items: { key: string; title: string; detail: string; amount: number; count: number; link: string }[];
  today: { pickups: number; parcels: number };
  text: string;
};
export type Trust = {
  people: { person: string; courier: string; courierCode: string; kept: number; broken: number; pending: number; score: number | null }[];
  couriers: { courierCode: string; courier: string; kept: number; broken: number; score: number | null }[];
};
export const getBriefing = () => request<Briefing>("/api/jarvis/briefing");
export const getTrust = () => request<Trust>("/api/jarvis/trust");
export type Savings = {
  days: number;
  fee: number;
  saved: number;
  protected: number;
  total: number;
  lines: { key: string; label: string; amount: number; count: number; how: string; kind: "SAVED" | "PROTECTED" }[];
};
export const getSavings = (days = 30) => request<Savings>(`/api/jarvis/savings?days=${days}`);
export const setAggregatorFee = (fee: number) =>
  request<{ fee: number }>("/api/jarvis/savings/fee", { method: "PATCH", body: JSON.stringify({ fee }) });

// ---------- Returns ----------

export type ReturnRow = {
  id: string;
  status: string;
  reason: string;
  note: string | null;
  orderNumber: string;
  customer: string;
  city: string;
  product: string;
  value: number;
  paymentMode: string;
  courier: string | null;
  reverseAwb: string | null;
  condition: string | null;
  refundAmount: number | null;
  refundRef: string | null;
  rejectReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  pickedUpAt: string | null;
  receivedAt: string | null;
  refundedAt: string | null;
};
export const getReturns = (status = "REQUESTED") => request<{ counts: Record<string, number>; rows: ReturnRow[] }>(`/api/returns?status=${status}`);
export const approveReturn = (id: string) => request(`/api/returns/${id}/approve`, { method: "POST" });
export const rejectReturn = (id: string, reason: string) => request(`/api/returns/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) });
export const returnReceived = (id: string, condition: string, note?: string, weightGrams?: number) =>
  request(`/api/returns/${id}/received`, { method: "POST", body: JSON.stringify({ condition, note, weightGrams }) });
export const returnRefunded = (id: string, reference: string) => request(`/api/returns/${id}/refunded`, { method: "POST", body: JSON.stringify({ reference }) });

// ---------- Weight disputes ----------

export type WeightImport = { rows: number; matched: number; disputes: number; extra: number; errors: string[]; outcomes: { awb: string; result: string }[] };
export const importWeightFile = (csv: string) => request<WeightImport>("/api/weight/import", { method: "POST", body: JSON.stringify({ csv }) });
export const getWeightSummary = () => request<{ days: number; overcharged: number; recovered: number; open: number; openAmount: number }>("/api/weight/summary");

/** The platform: brands that ship with us (platform team only). */
export type BrandService = { closed: number; medianHours: number | null; onTimePct: number | null; overdue: number; platformMedianHours: number | null; behind: boolean; note: string | null };
export type PlatformBrand = { id: string; name: string; slug: string; team: number; warehouses: number; shipments30d: number; openIssues: number; service?: BrandService };
export const getBrands = () => request<PlatformBrand[]>("/api/settings/brands");
export const addBrand = (b: { name: string; slug: string; adminName: string; adminEmail: string; adminPhone: string; adminPassword: string; platformFee?: number }) =>
  request<{ name: string; slug: string; orderHook: { header: string; tokenSetting: string } }>("/api/settings/brands", { method: "POST", body: JSON.stringify(b) });

/** A brand's prepaid wallet and the COD we owe it. */
export type CodBalance = { collected: number; withCourier: number; received: number; paidOut: number; payable: number };
export type Wallet = {
  brand: string;
  billing: boolean;
  balance: number;
  platformFee: number;
  entries: { id: string; kind: string; amount: number; balanceAfter: number; note: string | null; reference: string | null; at: string }[];
  cod: CodBalance;
};
export const getWallet = () => request<Wallet>("/api/billing/wallet");
export type BilledBrand = { id: string; name: string; slug: string; balance: number; platformFee: number; parcels30d: number; billed30d: number; fees30d: number; cod: CodBalance };
export const getBilledBrands = () => request<BilledBrand[]>("/api/billing/brands");
export const rechargeBrand = (id: string, amount: number, reference: string) =>
  request<Wallet>(`/api/billing/brands/${id}/recharge`, { method: "POST", body: JSON.stringify({ amount, reference }) });
export const payBrandCod = (id: string, amount: number, method: "BANK" | "WALLET", reference?: string) =>
  request<CodBalance>(`/api/billing/brands/${id}/cod-payout`, { method: "POST", body: JSON.stringify({ amount, method, reference: reference || undefined }) });

/** Parcels returned to us (RTO), checked in by a person. */
export type RtoRow = { id: string; awb: string; courier: string; orderNumber: string; value: number; product: string | null; status: "BACK" | "ON_THE_WAY"; since: string | null };
export type RtoChecked = { id: string; awb: string; courier: string; orderNumber: string; value: number; condition: string; note: string | null; at: string };
export const getRto = () => request<{ rows: RtoRow[]; checked: RtoChecked[] }>("/api/rto");
export const checkInRto = (id: string, condition: "OK" | "DAMAGED" | "WRONG_ITEM" | "MISSING", note?: string, weightGrams?: number) =>
  request<{ ok: boolean; claim: boolean; short?: boolean }>(`/api/rto/${id}/check-in`, { method: "POST", body: JSON.stringify({ condition, note: note || undefined, weightGrams }) });

/** Courier invoices checked line by line against our own bookings before anything is paid. */
export type InvoiceLine = { awb: string; kind: string; billed: number; expected: number | null; status: "OK" | "HELD" | "CREDIT"; reason: string | null };
export type CourierInvoice = { id: string; courier: string; courierCode: string; number: string; billed: number; approved: number; held: number; credits: number; checkedBy: string; createdAt: string; lines?: InvoiceLine[] | number };
export const getInvoices = () => request<CourierInvoice[]>("/api/invoices");
export const getInvoice = (id: string) => request<CourierInvoice & { lines: InvoiceLine[] }>(`/api/invoices/${id}`);
export const checkInvoice = (courierCode: string, number: string, csv: string) =>
  request<CourierInvoice & { lines: InvoiceLine[] }>(`/api/invoices/${courierCode}`, { method: "POST", body: JSON.stringify({ number, csv }) });

/** Each courier's login, tested every morning before the day's bookings. */
export type CourierConnection = { code: string; name: string; active: boolean; checkedAt: string | null; ok: boolean | null; note: string | null };
export const getConnections = () => request<CourierConnection[]>("/api/couriers-connection");
export const checkConnections = () => request<{ code: string; name: string; ok: boolean; note: string }[]>("/api/couriers-connection/check", { method: "POST" });

// ---------- Agent oversight (28 Dec) ----------
export type ApprovalCard = { id: string; kind: string; tool: string; agent: string | null; summary: string; evidence: string[]; confidence: string | null; rule: string | null; undo: string | null; amount: number | null; needs: number; approvedOnce: boolean; createdAt: string };
export type AgentDecisionRow = { id: string; agent: string; tool: string; label: string; mode: string; outcome: string; why: string | null; confidence: string | null; rule: string | null; evidence: string[]; courierCode: string | null; subjectId: string | null; sampled: boolean; checkedAt: string | null; checkRight: boolean | null; reversedAt: string | null; createdAt: string };
export type TrackRow = { tool: string; label: string; setMode: string; modeNow: string; why: string[]; decided: number; right: number; reversed: number; text: string };
export type AgentKpis = { days: number; approvalsPerHour: number; medianMinutesToApprove: number | null; agents: { agent: string; decisions: number; autoPct: number; abstainPct: number; draftedPct: number; reversalPct: number; checked: number; checkedRightPct: number | null }[] };
export type RecentApproval = ApprovalCard & { decisionId: string; result: string | null; undoBy: string };
export const getApprovalCards = () => request<{ now: ApprovalCard[]; digest: (ApprovalCard & { lowRisk?: boolean })[]; recent: RecentApproval[]; lowRiskBelow?: number }>("/api/agent/approvals");
/** Batch triage: approve the low-risk digest items shown (each under ₹50); each gets its own audit entry. */
export const batchApproveLowRisk = (ids: string[]) =>
  request<{ batchId: string; approved: number; results: { id: string; status: string; result: string }[] }>("/api/agent/approvals/batch-low-risk", { method: "POST", body: JSON.stringify({ ids }) });
export const getAgentDecisions = (page = 1) => request<{ total: number; page: number; pages: number; rows: AgentDecisionRow[] }>(`/api/agent/decisions?page=${page}`);
export const getTrackRecord = () => request<TrackRow[]>("/api/agent/track-record");
export const getAgentKpis = () => request<AgentKpis>("/api/agent/kpis");
export const getToCheck = () => request<AgentDecisionRow[]>("/api/agent/to-check");
export const checkDecision = (id: string, right: boolean) => request<unknown>(`/api/agent/decisions/${id}/check`, { method: "POST", body: JSON.stringify({ right }) });
export const reverseDecision = (id: string) => request<unknown>(`/api/agent/decisions/${id}/reverse`, { method: "POST" });

// 29 Dec: targets (objectives and key results), NPS, area types, money lost to returns, courier contracts.
export type KeyResult = { key: string; objective: string; label: string; unit: string; better: "UP" | "DOWN"; target: number; targetSet: boolean; owner: string | null; value: number | null; score: number | null; onTrack: boolean | null };
export type NpsBlock = { answers: number; promoters: number; passives: number; detractors: number; nps: number | null };
export type Goals = {
  days: number;
  objectives: { objective: string; score: number | null; keyResults: KeyResult[] }[];
  howScored: string;
  zones: { zone: string; label: string; parcels: number; firstAttemptPct: number | null; target: number; promiseHours: number; met: boolean | null }[];
  nps: { customers: NpsBlock; brand: NpsBlock; detractorNotes: { note: string | null; recommend: number | null; createdAt: string }[] };
};
export const getGoals = () => request<Goals>("/api/control/goals");
export const setGoalTarget = (key: string, target: number, owner?: string) =>
  request<unknown>(`/api/control/goals/${key}`, { method: "POST", body: JSON.stringify({ target, owner: owner || undefined }) });
export const getSurvey = () => request<{ due: boolean; month: string; question: string }>("/api/control/survey");
export const answerSurvey = (score: number, note?: string) =>
  request<{ ok: boolean; message: string; referral: boolean }>("/api/control/survey", { method: "POST", body: JSON.stringify({ score, note: note || undefined }) });
export type MoneyReport = {
  days: number;
  rto: { parcels: number; logisticsLost: number; perReturn: number | null; salesLost: number; codStuck: number };
  costPerDelivered: number | null;
  reattempts: { tried: number; saved: number; salesSaved: number; returnCostAvoided: number };
  note: string;
};
export const getMoneyReport = (days = 30) => request<MoneyReport>(`/api/control/money?days=${days}`);
export type ContractRow = { code: string; name: string; backupOnly: boolean; inContract: number; total: number; lines: { item: string; status: "IN_CONTRACT" | "TO_AGREE"; value: string | null; why: string }[] };
export const getContracts = () => request<ContractRow[]>("/api/couriers/contracts");

// ---------- 30 Dec ----------

/** L8: one box finds an order by number, AWB, phone or name. */
export type SearchHit = {
  id: string; orderNumber: string; customer: string; phone: string; city: string; status: string;
  parcel: { courier: string; awb: string | null; status: string; expectedDelivery: string | null } | null;
  openCases: number; firstCase: { title: string; waitingOn: string | null } | null;
  money: { mode: string; value: number; cod: number; payment: string | null };
};
export const searchAll = (q: string) => request<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`);

/** M14/L15: the logo and colour this brand's customers see. */
export type BrandLook = { name: string; slug: string; logoUrl: string | null; brandColor: string | null };
export const getBrandLook = () => request<BrandLook>("/api/settings/brand/look");
export const saveBrandLook = (b: { logoUrl: string | null; brandColor: string | null }) => request<BrandLook>("/api/settings/brand/look", { method: "PATCH", body: JSON.stringify(b) });

/** M29: the brand's API key (shown once when made). */
export type ApiKeyInfo = { brand: string; hasKey: boolean; prefix: string | null; createdAt: string | null };
export const getApiKey = () => request<ApiKeyInfo>("/api/settings/api-key");
export const makeApiKey = () => request<{ key: string; prefix: string; note: string }>("/api/settings/api-key", { method: "POST" });

/** N4: brands asking to join, for the platform team. */
export type BrandLead = { id: string; name: string; company: string; phone: string; email: string | null; ordersMonth: number | null; codShare: number | null; note: string | null; createdAt: string; contactedAt: string | null };
export const getJoinRequests = () => request<BrandLead[]>("/api/join/requests");
export const markLeadCalled = (id: string) => request<BrandLead>(`/api/join/requests/${id}/called`, { method: "POST" });

// ---------- Demo sign-ins (shown only while the site runs as a demo) ----------

export type DemoLogins =
  | { on: false }
  | {
      on: true;
      password: string | null;
      team: { name: string; email: string; role: string }[];
      customer: { orderNumber: string; phone: string } | null;
      vendor: { phone: string; name: string } | null;
      courier: { phone: string; name: string; courier: string } | null;
    };

export const getDemoLogins = () => request<DemoLogins>("/api/auth/demo");

// ---------- Evidence: every rule and limit against real outcomes ----------

export type EvidenceSide = { orders: number; returned: number; rate: number; low: number; high: number };
export type EvidenceVerdict = "NOT_ENOUGH_DATA" | "WORKS" | "NO_CLEAR_EFFECT" | "OPPOSITE";
export type Evidence = {
  days: number;
  basis: "LIVE" | "DEMO";
  minPerSide: number;
  rules: { code: string; label: string; fired: EvidenceSide; notFired: EvidenceSide; lift: number | null; verdict: EvidenceVerdict }[];
  address: ({ band: "GOOD" | "OK" | "WEAK" } & EvidenceSide)[];
  prepaid: { holdoutShare: number; offered: EvidenceSide; holdout: EvidenceSide; upliftPoints: { value: number; low: number; high: number }; verdict: EvidenceVerdict };
  oversight: {
    approvalsPerPersonHour: { limit: number; seen: { hours: number; median: number; p90: number; max: number } };
    groupMessagesPerHour: { limitChase: number; limitAll: number; seen: { hours: number; median: number; p90: number; max: number } };
    breaker: { days: number; minDecisions: number; maxReversedShare: number; tools: { tool: string; done: number; reversed: number; share: number; low: number; high: number }[] };
    note: string;
  };
};
export const getEvidence = (days = 180) => request<Evidence>(`/api/control/evidence?days=${days}`);
