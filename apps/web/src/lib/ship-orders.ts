import { announceShipmentsChanged, bulkBook, type BulkResult, fetchRates, getOrder, type OrderDetail, type RateQuote } from "./api";

export type ShipPreviewRow = { order: OrderDetail; quote: RateQuote | null; problem: string | null; why?: string };

/** Why this courier, in one line: "Cheapest of 4 with on-time pickups to 560001". */
export function whyCourier(q: RateQuote, all: RateQuote[], pincode: string) {
  const ok = all.filter((x) => x.serviceable);
  const cheapest = ok.every((x) => x.total >= q.total);
  const fastest = ok.every((x) => x.etaDays >= q.etaDays);
  const pick = `${q.pickupOnTimePct}% pickups on time`;
  if (cheapest && fastest) return `Cheapest and fastest of ${ok.length} to ${pincode} · ${pick}`;
  if (cheapest) return `Cheapest of ${ok.length} with a good record to ${pincode} · ${pick}`;
  const cheaper = ok.filter((x) => x.total < q.total);
  return `${pick}; ${cheaper.map((x) => x.courierName).join(", ") || "others"} cost less but pick up late or fail more`;
}

/** At most this many orders looked up at once, so 160 orders do not send 320 requests together. */
const AT_ONCE = 8;
async function inBatches<T, R>(items: T[], fn: (t: T) => Promise<R>) {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map(fn))));
  return out;
}

/**
 * Bulk actions always show a preview first: for each saved order, the courier
 * it will go with (cheapest reliable one), the price and delivery days.
 */
export async function previewShipments(orderIds: string[]): Promise<ShipPreviewRow[]> {
  const orders = await inBatches(orderIds, getOrder);
  return inBatches(
    orders,
    async (o): Promise<ShipPreviewRow> => {
      if (o.shipments.some((s) => s.status !== "CANCELLED")) return { order: o, quote: null, problem: "Already booked" };
      try {
        const quotes = await fetchRates({
          originPincode: o.pickupFrom.pincode,
          destinationPincode: o.customer.pincode,
          weightGrams: o.parcel.weightGrams,
          lengthCm: o.parcel.lengthCm,
          breadthCm: o.parcel.breadthCm,
          heightCm: o.parcel.heightCm,
          paymentMode: o.payment.mode,
          codAmount: o.payment.mode === "COD" ? o.payment.orderValue - o.payment.advance : 0,
        });
        const quote = quotes.find((q) => q.recommended) ?? null;
        return { order: o, quote, problem: quote ? null : "No courier delivers to this pin code", why: quote ? whyCourier(quote, quotes, o.customer.pincode) : undefined };
      } catch (e) {
        return { order: o, quote: null, problem: (e as Error).message };
      }
    },
  );
}

/**
 * Books orders that are already saved (New tab) with the recommended courier
 * and the earliest pickup slot, using the details already on each order.
 */
export async function shipOrders(orderIds: string[], loaded?: OrderDetail[], shipAnyway?: string): Promise<BulkResult> {
  const orders = loaded ?? (await inBatches(orderIds, getOrder));
  const rows = orders.map((o) => ({
    orderNumber: o.orderNumber,
    productBrand: o.brand,
    productName: o.items?.[0]?.name,
    customerName: o.customer.name,
    customerPhone: o.customer.phone,
    addressLine: o.customer.address,
    city: o.customer.city || undefined,
    state: o.customer.state || undefined,
    pincode: o.customer.pincode,
    warehouseCode: o.pickupFrom.code,
    paymentMode: o.payment.mode,
    orderValue: o.payment.orderValue,
    codAdvance: o.payment.advance || undefined,
    weightGrams: o.parcel.weightGrams,
    lengthCm: o.parcel.lengthCm,
    breadthCm: o.parcel.breadthCm,
    heightCm: o.parcel.heightCm,
    ...(shipAnyway ? { shipAnyway } : {}),
  }));
  const result = await bulkBook(`ship-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, rows);
  announceShipmentsChanged();
  return result;
}
