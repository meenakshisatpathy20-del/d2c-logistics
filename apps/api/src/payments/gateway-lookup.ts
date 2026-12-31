/**
 * Asks the payment gateway itself what happened to a payment, instead of only
 * trusting the webhooks it pushed to us. A refund made from the gateway's
 * dashboard whose webhook never reached us is still found here, before the
 * parcel leaves the warehouse.
 *
 * Razorpay: GET /v1/payments/:id with the key id and secret (Basic auth).
 * The keys are read per brand (RAZORPAY_KEY_ID_<SLUG>) or shared (RAZORPAY_KEY_ID);
 * without keys nothing is asked and the caller says so.
 */

export type GatewayState = {
  status: 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED' | 'PARTIALLY_REFUNDED';
  amount: number; // rupees
  refundedAmount: number; // rupees
};

type RazorpayPayment = { id?: string; amount?: number; amount_refunded?: number; status?: string; refund_status?: string | null };

const keyName = (name: string, slug?: string) => (slug ? `${name}_${slug.toUpperCase().replace(/-/g, '_')}` : name);

export function gatewayKeys(slug?: string): { id: string; secret: string } | null {
  const id = (slug && process.env[keyName('RAZORPAY_KEY_ID', slug)]) || process.env.RAZORPAY_KEY_ID;
  const secret = (slug && process.env[keyName('RAZORPAY_KEY_SECRET', slug)]) || process.env.RAZORPAY_KEY_SECRET;
  return id && secret ? { id, secret } : null;
}

/** Razorpay's payment, in our ledger's words. Pure, so it is tested without the network. */
export function fromRazorpay(p: RazorpayPayment): GatewayState | null {
  if (typeof p.amount !== 'number') return null;
  const amount = p.amount / 100;
  const refundedAmount = Math.min(amount, (p.amount_refunded ?? 0) / 100);
  if (p.status === 'refunded' || p.refund_status === 'full' || (refundedAmount > 0 && refundedAmount + 1 >= amount)) return { status: 'REFUNDED', amount, refundedAmount: refundedAmount || amount };
  if (refundedAmount > 0 || p.refund_status === 'partial') return { status: 'PARTIALLY_REFUNDED', amount, refundedAmount };
  if (p.status === 'captured') return { status: 'CAPTURED', amount, refundedAmount: 0 };
  if (p.status === 'authorized') return { status: 'AUTHORIZED', amount, refundedAmount: 0 };
  if (p.status === 'failed') return { status: 'FAILED', amount, refundedAmount: 0 };
  return null;
}

/**
 * The gateway's current word on one payment. Null when there are no keys, the id
 * is not a gateway payment (a UPI UTR from the bank), or the gateway did not answer:
 * the caller then keeps what the ledger says and records that it could not ask.
 */
export async function lookUpPayment(reference: string, slug?: string, fetcher: typeof fetch = fetch): Promise<GatewayState | null> {
  const keys = gatewayKeys(slug);
  if (!keys || !/^pay_[A-Za-z0-9]{6,}$/.test(reference)) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const r = await fetcher(`https://api.razorpay.com/v1/payments/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Basic ${Buffer.from(`${keys.id}:${keys.secret}`).toString('base64')}` },
      signal: ctrl.signal,
    });
    if (!r.ok) return null;
    return fromRazorpay((await r.json()) as RazorpayPayment);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
