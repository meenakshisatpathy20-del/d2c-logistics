import { z } from 'zod';
import { aiJson, aiOn, imageOf } from '../agent/ai.js';

/**
 * Reads a payment screenshot a customer sends ("I paid, see"). The AI model only
 * copies what is written on it; whether we were paid is decided by the payment
 * ledger, never by the picture. That is the point: a screenshot shows money
 * leaving the customer, not money reaching us, and not that it stayed.
 * Off unless an AI key is set (see agent/ai.ts).
 */
const ProofSchema = z.object({
  utr: z.string().nullable().describe('UTR / UPI reference / transaction ID, digits and letters only'),
  payee: z.string().nullable().describe('Who it was paid TO: the UPI ID (like name@bank) if shown, else the payee name'),
  amount: z.number().nullable().describe('Amount in rupees'),
  status: z.enum(['SUCCESS', 'PENDING', 'FAILED', 'UNKNOWN']),
  paidAt: z.string().nullable().describe('Date and time as written'),
  app: z.string().nullable().describe('Payment app, e.g. PhonePe, Google Pay, Paytm, bank app'),
});
export type ProofRead = z.infer<typeof ProofSchema>;

export async function readProof(dataUrl: string): Promise<ProofRead | null> {
  const image = imageOf(dataUrl);
  if (!aiOn() || !image) return null;
  return aiJson(ProofSchema, { system: 'You copy the details from an Indian UPI or bank payment screenshot exactly as shown. Do not guess; use null when a field is not visible.', text: 'Read this payment screenshot.', image }, 1024);
}
