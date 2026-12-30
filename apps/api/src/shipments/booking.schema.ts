import { z } from 'zod';
import { SLOT_STARTS } from '../common/ist.js';

const pincode = z.string().regex(/^[1-9]\d{5}$/, 'Pin code must be 6 digits');

/** One order to book. Matches the usual Indian bulk order sheet, so CSV rows map 1:1. */
export const BookOrderSchema = z.object({
  orderNumber: z.string().trim().min(1, 'Order ID is required').max(40),
  productBrand: z.string().trim().max(60).optional(),
  productName: z.string().trim().max(120).optional(),
  customerName: z.string().trim().min(2, 'Customer name is required').max(80),
  customerPhone: z.string().regex(/^[6-9]\d{9}$/, 'Mobile must be 10 digits starting 6–9'),
  addressLine: z.string().trim().min(8, 'Full delivery address is required').max(200),
  city: z.string().trim().max(60).optional(),
  state: z.string().trim().max(60).optional(),
  pincode,
  warehouseCode: z.string().trim().min(1, 'Pickup warehouse is required'),
  rtoWarehouseCode: z.string().trim().optional(),
  paymentMode: z.enum(['PREPAID', 'COD']),
  orderValue: z.number().positive('Order value must be above 0'),
  /** Ignored for safety: the server works out what the courier collects. */
  codAmount: z.number().nonnegative().optional(),
  /** Advance the customer already paid online for a COD order (Rs 49 / Rs 99 at D2C Mall). */
  codAdvance: z.number().nonnegative().optional(),
  weightGrams: z.number().int().positive().max(50_000),
  /** Boxes in this order (multi-box): weight and size are for all of them together. */
  boxes: z.number().int().min(1).max(10).optional(),
  lengthCm: z.number().int().positive().max(200),
  breadthCm: z.number().int().positive().max(200),
  heightCm: z.number().int().positive().max(200),
  /** Leave empty to use the recommended courier (cheapest with reliable pickups). */
  courierCode: z.string().trim().toUpperCase().optional(),
  /** Leave empty for the earliest slot the courier can still confirm. */
  slot: z
    .object({
      day: z.enum(['today', 'tomorrow', 'next']), // next = next working day
      startHour: z.number().int().refine((h) => (SLOT_STARTS as readonly number[]).includes(h), 'Unknown pickup slot'),
    })
    .optional(),
  /** GST e-way bill number, needed for parcels worth ₹50,000 or more. */
  ewayBill: z.string().trim().regex(/^\d{12}$/, 'E-way bill number is 12 digits').optional(),
  /** A risky COD order the customer has not confirmed yet ships only with a reason (kept on its case). */
  shipAnyway: z.string().trim().min(5, 'Give a reason to ship before the customer answers').max(300).optional(),
  /** M28: insure a parcel worth more than the courier's claim limit (fee shown before booking). */
  insure: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(8).max(120),
});
export type BookOrder = z.infer<typeof BookOrderSchema>;

export const BulkBookSchema = z.object({
  batchKey: z.string().trim().min(8).max(100),
  rows: z.array(BookOrderSchema.omit({ idempotencyKey: true })).min(1).max(500),
});
export type BulkBook = z.infer<typeof BulkBookSchema>;
