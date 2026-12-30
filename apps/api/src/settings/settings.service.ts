import { randomBytes } from 'node:crypto';
import { hashApiKey } from '../common/api-key.js';
import { hoursLabel, SLOT_HOURS, SLOT_STARTS, type WorkingHours } from '../common/ist.js';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { hashPassword } from '../auth/passwords.js';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const phone = z.string().regex(/^[6-9]\d{9}$/, 'Mobile must be 10 digits starting 6–9');
const pincode = z.string().regex(/^[1-9]\d{5}$/, 'Pin code must be 6 digits');

export const NewMemberSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  phone,
  role: z.enum(['ADMIN', 'OPS', 'WAREHOUSE', 'SUPPORT', 'FINANCE']),
  managerId: z.string().trim().optional(),
  password: z.string().min(8, 'Use at least 8 characters').regex(/[A-Za-z]/, 'Use a letter').regex(/\d/, 'Use a number'),
});
export const MemberPatchSchema = z.object({
  active: z.boolean().optional(),
  role: z.enum(['ADMIN', 'OPS', 'WAREHOUSE', 'SUPPORT', 'FINANCE']).optional(),
  managerId: z.string().trim().nullable().optional(),
});
export const WarehouseSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,12}$/, 'Code: 3–12 letters or digits'),
  name: z.string().trim().min(2).max(80),
  address: z.string().trim().min(5).max(200),
  city: z.string().trim().min(2).max(60),
  state: z.string().trim().min(2).max(60),
  pincode,
  cluster: z.string().trim().max(80).optional(),
  contactName: z.string().trim().min(2).max(80),
  contactPhone: phone,
  // Working hours (IST, whole hours). Pickups are booked only inside them.
  opensAt: z.number().int().min(6).max(20).optional(),
  closesAt: z.number().int().min(8).max(23).optional(),
  saturdayClosesAt: z.number().int().min(8).max(23).nullable().optional(),
});
/** The brand's own tax details, printed on its GST invoices. */
export const BrandLookSchema = z.object({
  logoUrl: z.string().trim().url().max(500).refine((u) => u.startsWith('https://'), 'Use an https:// link').nullable().optional(),
  brandColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1f4fd1').nullable().optional(),
});

export const BrandTaxSchema = z.object({
  legalName: z.string().trim().min(2).max(120).optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'GSTIN is 15 characters, like 27ABCDE1234F1Z5')
    .optional(),
  gstRate: z.number().refine((v) => [0, 3, 5, 12, 18, 28].includes(v), 'GST rate is 0, 3, 5, 12, 18 or 28').optional(),
  invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,5}$/, 'Prefix: 2 to 5 letters or numbers (a GST invoice number may have at most 16 characters)').optional(),
  /** Prepaid orders worth this much or more need the customer's delivery code at the door (0 = every prepaid order). */
  deliveryCodeAbove: z.number().min(0).max(10_000_000).optional(),
});

export const NewBrandSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/, 'Short name: 2–40 small letters, digits or dashes'),
  adminName: z.string().trim().min(2).max(80),
  adminEmail: z.string().trim().toLowerCase().email('Enter a valid email'),
  adminPhone: phone,
  adminPassword: z.string().min(8, 'Use at least 8 characters').regex(/[A-Za-z]/, 'Use a letter').regex(/\d/, 'Use a number'),
  // Our fee per parcel, on top of courier freight; the brand ships from a prepaid wallet.
  platformFee: z.number().min(0).max(1000).default(10),
});
export const WarehousePatchSchema = WarehouseSchema.omit({ code: true }).partial();

/** Hours must hold at least one 2-hour pickup slot (10, 12, 2 or 4 o'clock), on weekdays and on an open Saturday. */
function checkHours(h: WorkingHours) {
  const fits = (close: number) => SLOT_STARTS.some((s) => s >= h.opensAt && s + SLOT_HOURS <= close);
  if (h.closesAt <= h.opensAt) throw new BadRequestException('Closing time must be after opening time');
  if (!fits(h.closesAt)) throw new BadRequestException('These hours leave no 2-hour pickup slot (slots start at 10 am, 12 pm, 2 pm and 4 pm)');
  if (h.saturdayClosesAt !== null && !fits(h.saturdayClosesAt)) throw new BadRequestException('Saturday hours leave no pickup slot; mark Saturday closed instead');
}

/**
 * Team, warehouses and vendor contacts, kept by our own admins. A warehouse's
 * contact mobile is also that vendor's sign-in for the vendor phone view.
 */
/** A brand needs this many closed cases in 30 days before its speed is compared. */
const MIN_CASES = 5;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const v = [...xs].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return Math.round((v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2) * 10) / 10;
};

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  private audit(brandId: string, actorId: string, action: string, entityType: string, entityId: string, after: object) {
    return this.prisma.auditLog.create({ data: { brandId, actorId, action, entityType, entityId, after } });
  }

  /** Only admins of our own (home) brand run the platform: add brands and see every brand's volume. */
  async platformAdmin(actor: { brandId: string; role: string }) {
    if (actor.role !== 'ADMIN' || actor.brandId !== (await this.brands.homeBrandId())) throw new ForbiddenException('Only the platform team can add brands');
  }

  /** A new brand on the platform, with its first admin. They add their warehouses and team in Settings. */
  async addBrand(actor: { id: string; brandId: string; role: string }, input: z.infer<typeof NewBrandSchema>) {
    await this.platformAdmin(actor);
    if (await this.prisma.brand.findUnique({ where: { slug: input.slug } })) throw new ConflictException('That short name is already used');
    if (await this.prisma.user.findUnique({ where: { email: input.adminEmail } })) throw new ConflictException('That email is already used');
    const brand = await this.prisma.brand.create({ data: { name: input.name, slug: input.slug, billing: true, platformFee: input.platformFee } });
    const admin = await this.prisma.user.create({
      data: { brandId: brand.id, name: input.adminName, email: input.adminEmail, phone: input.adminPhone, role: 'ADMIN', passwordHash: await hashPassword(input.adminPassword) },
    });
    await this.audit(actor.brandId, actor.id, 'BRAND_ADDED', 'Brand', brand.id, { name: brand.name, slug: brand.slug, admin: admin.email });
    return { id: brand.id, name: brand.name, slug: brand.slug, admin: { id: admin.id, email: admin.email }, orderHook: { header: `X-Brand: ${brand.slug}`, tokenSetting: `ORDER_WEBHOOK_TOKEN_${brand.slug.toUpperCase().replace(/-/g, '_')}` } };
  }

  /** Every brand on the platform with its volume this month. */
  async brandTax() {
    const brandId = await this.brands.currentBrandId();
    return this.prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true, legalName: true, gstin: true, gstRate: true, invoicePrefix: true, invoiceSeq: true, deliveryCodeAbove: true } });
  }

  async updateBrandTax(actorId: string, input: z.infer<typeof BrandTaxSchema>) {
    const brandId = await this.brands.currentBrandId();
    const before = await this.brandTax();
    const after = await this.prisma.brand.update({ where: { id: brandId }, data: input, select: { name: true, legalName: true, gstin: true, gstRate: true, invoicePrefix: true, invoiceSeq: true, deliveryCodeAbove: true } });
    await this.prisma.auditLog.create({ data: { brandId, actorId, action: 'BRAND_TAX_UPDATED', entityType: 'Brand', entityId: brandId, before: { ...before, gstRate: Number(before.gstRate), deliveryCodeAbove: Number(before.deliveryCodeAbove) }, after: { ...after, gstRate: Number(after.gstRate), deliveryCodeAbove: Number(after.deliveryCodeAbove) } } });
    return after;
  }

  /** M14/L15: the brand's logo and colour on its customers' order page. */
  async brandLook() {
    const brandId = await this.brands.currentBrandId();
    return this.prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true, slug: true, logoUrl: true, brandColor: true } });
  }

  async updateBrandLook(actorId: string, input: z.infer<typeof BrandLookSchema>) {
    const brandId = await this.brands.currentBrandId();
    const before = await this.brandLook();
    const after = await this.prisma.brand.update({ where: { id: brandId }, data: { logoUrl: input.logoUrl ?? null, brandColor: input.brandColor ?? null }, select: { name: true, slug: true, logoUrl: true, brandColor: true } });
    await this.prisma.auditLog.create({ data: { brandId, actorId, action: 'BRAND_LOOK_UPDATED', entityType: 'Brand', entityId: brandId, before, after } });
    return after;
  }

  /** M29: whether the brand has an API key, and its first characters (never the key). */
  async apiKeyInfo() {
    const brandId = await this.brands.currentBrandId();
    const b = await this.prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { slug: true, apiKeyPrefix: true, apiKeyCreatedAt: true } });
    return { brand: b.slug, hasKey: !!b.apiKeyPrefix, prefix: b.apiKeyPrefix, createdAt: b.apiKeyCreatedAt };
  }

  /** M29: a new key (the old one stops working). Shown once; only its hash is kept. */
  async rotateApiKey(actorId: string) {
    const brandId = await this.brands.currentBrandId();
    const key = `d2c_live_${randomBytes(24).toString('base64url')}`;
    const prefix = key.slice(0, 13);
    await this.prisma.brand.update({ where: { id: brandId }, data: { apiKeyHash: hashApiKey(key), apiKeyPrefix: prefix, apiKeyCreatedAt: new Date() } });
    await this.prisma.auditLog.create({ data: { brandId, actorId, action: 'API_KEY_CREATED', entityType: 'Brand', entityId: brandId, after: { prefix } } });
    return { key, prefix, note: 'Copy it now: it is shown only once. The old key stopped working.' };
  }

  async brandList(actor: { brandId: string; role: string }) {
    await this.platformAdmin(actor);
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const brands = await this.prisma.brand.findMany({ orderBy: { createdAt: 'asc' }, include: { _count: { select: { users: true, warehouses: true } } } });
    const now = new Date();
    const rows = await Promise.all(
      brands.map(async (b) => ({
        id: b.id,
        name: b.name,
        slug: b.slug,
        team: b._count.users,
        warehouses: b._count.warehouses,
        shipments30d: await this.prisma.shipment.count({ where: { brandId: b.id, createdAt: { gte: since } } }),
        openIssues: await this.prisma.redFlag.count({ where: { brandId: b.id, resolvedAt: null } }),
        service: await this.serviceOf(b.id, since, now),
      })),
    );
    // Same service for every brand: a brand whose cases take much longer than the platform's is called out.
    // Compared with every case on the platform, so a few slow brands cannot hide each other.
    const platform = median(rows.flatMap((r) => r.service.hours));
    return rows.map(({ service: { hours: _hours, ...svc }, ...r }) => {
      const behind = platform !== null && svc.closed >= MIN_CASES && svc.medianHours! > Math.max(platform * 1.5, platform + 2);
      return { ...r, service: { ...svc, platformMedianHours: platform, behind, note: behind ? `Cases take ${svc.medianHours} h to close here, against ${platform} h across the platform` : null } };
    });
  }

  /** How one brand's cases were served in the last 30 days: time to close, closed on time, overdue now. */
  private async serviceOf(brandId: string, since: Date, now: Date) {
    const closed = await this.prisma.redFlag.findMany({ where: { brandId, resolvedAt: { gte: since } }, select: { createdAt: true, resolvedAt: true, dueAt: true } });
    const hours = closed.map((f) => (f.resolvedAt!.getTime() - f.createdAt.getTime()) / 3_600_000);
    const onTime = closed.filter((f) => !f.dueAt || f.resolvedAt! <= f.dueAt).length;
    const overdue = await this.prisma.redFlag.count({ where: { brandId, resolvedAt: null, dueAt: { lt: now } } });
    const m = median(hours);
    return { hours, closed: closed.length, medianHours: m, onTimePct: closed.length ? Math.round((onTime / closed.length) * 100) : null, overdue };
  }

  async addMember(actorId: string, input: z.infer<typeof NewMemberSchema>) {
    const brandId = await this.brands.currentBrandId();
    if (await this.prisma.user.findUnique({ where: { email: input.email } })) throw new ConflictException('That email is already used');
    if (await this.prisma.user.findUnique({ where: { brandId_phone: { brandId, phone: input.phone } } })) throw new ConflictException('That mobile is already used');
    if (input.managerId && !(await this.prisma.user.findFirst({ where: { id: input.managerId, brandId } }))) throw new BadRequestException('Unknown manager');
    const user = await this.prisma.user.create({
      data: {
        brandId,
        name: input.name,
        email: input.email,
        phone: input.phone,
        role: input.role,
        managerId: input.managerId || null,
        passwordHash: await hashPassword(input.password),
      },
    });
    await this.audit(brandId, actorId, 'MEMBER_ADDED', 'User', user.id, { name: user.name, role: user.role });
    return { id: user.id, name: user.name, role: user.role, email: user.email };
  }

  async updateMember(actorId: string, id: string, patch: z.infer<typeof MemberPatchSchema>) {
    const brandId = await this.brands.currentBrandId();
    const user = await this.prisma.user.findFirst({ where: { id, brandId, role: { notIn: ['VENDOR', 'COURIER'] } } });
    if (!user) throw new NotFoundException('Team member not found');
    if (id === actorId && (patch.active === false || (patch.role && patch.role !== 'ADMIN'))) {
      throw new BadRequestException('You cannot remove your own admin access');
    }
    if (patch.active === false) {
      // Their open problems go to someone else first, so nothing is left without an owner.
      const open = await this.prisma.redFlag.count({ where: { ownerId: id, resolvedAt: null } });
      if (open) throw new BadRequestException(`Reassign their ${open} open problem${open === 1 ? '' : 's'} first`);
    }
    const updated = await this.prisma.user.update({
      where: { id },
      // Deactivating also signs them out at once.
      data: { ...patch, ...(patch.active === false ? { passwordChangedAt: new Date() } : {}) },
    });
    await this.audit(brandId, actorId, 'MEMBER_UPDATED', 'User', id, patch);
    return { id: updated.id, active: updated.active, role: updated.role };
  }

  async warehouses() {
    const brandId = await this.brands.currentBrandId();
    const [rows, vendors] = await Promise.all([
      this.prisma.warehouse.findMany({ where: { brandId }, orderBy: { name: 'asc' } }),
      this.prisma.user.findMany({ where: { brandId, role: 'VENDOR' }, select: { warehouseId: true, lastLoginAt: true, active: true } }),
    ]);
    return rows.map((w) => {
      const v = vendors.find((x) => x.warehouseId === w.id);
      return {
        code: w.code,
        name: w.name,
        address: w.address,
        city: w.city,
        state: w.state,
        pincode: w.pincode,
        cluster: w.cluster,
        contactName: w.contactName,
        contactPhone: w.contactPhone,
        opensAt: w.opensAt,
        closesAt: w.closesAt,
        saturdayClosesAt: w.saturdayClosesAt,
        hours: hoursLabel(w),
        placeholder: w.contactName.startsWith('Contact '),
        vendorLogin: v ? { active: v.active, lastLoginAt: v.lastLoginAt } : null,
      };
    });
  }

  /** Keeps the vendor sign-in in step with the warehouse contact. */
  private async syncVendor(brandId: string, warehouse: { id: string; name: string; contactPhone: string }) {
    const clash = await this.prisma.user.findUnique({ where: { brandId_phone: { brandId, phone: warehouse.contactPhone } } });
    if (clash && (clash.role !== 'VENDOR' || clash.warehouseId !== warehouse.id)) {
      throw new ConflictException('That mobile already belongs to another login');
    }
    const existing = await this.prisma.user.findFirst({ where: { brandId, role: 'VENDOR', warehouseId: warehouse.id } });
    if (existing) {
      await this.prisma.user.update({
        where: { id: existing.id },
        // A new number signs the old phone out.
        data: { phone: warehouse.contactPhone, name: `${warehouse.name} team`, active: true, ...(existing.phone !== warehouse.contactPhone ? { passwordChangedAt: new Date() } : {}) },
      });
    } else {
      await this.prisma.user.create({ data: { brandId, name: `${warehouse.name} team`, phone: warehouse.contactPhone, role: 'VENDOR', warehouseId: warehouse.id } });
    }
  }

  async addWarehouse(actorId: string, input: z.infer<typeof WarehouseSchema>) {
    const brandId = await this.brands.currentBrandId();
    if (await this.prisma.warehouse.findUnique({ where: { brandId_code: { brandId, code: input.code } } })) throw new ConflictException('That warehouse code is already used');
    checkHours({ opensAt: input.opensAt ?? 10, closesAt: input.closesAt ?? 19, saturdayClosesAt: input.saturdayClosesAt === undefined ? 16 : input.saturdayClosesAt });
    const w = await this.prisma.warehouse.create({ data: { ...input, brandId } });
    await this.syncVendor(brandId, w);
    await this.audit(brandId, actorId, 'WAREHOUSE_ADDED', 'Warehouse', w.id, { code: w.code, name: w.name });
    return (await this.warehouses()).find((x) => x.code === w.code);
  }

  async updateWarehouse(actorId: string, code: string, patch: z.infer<typeof WarehousePatchSchema>) {
    const brandId = await this.brands.currentBrandId();
    const w = await this.prisma.warehouse.findUnique({ where: { brandId_code: { brandId, code: code.toUpperCase() } } });
    if (!w) throw new NotFoundException('Warehouse not found');
    checkHours({
      opensAt: patch.opensAt ?? w.opensAt,
      closesAt: patch.closesAt ?? w.closesAt,
      saturdayClosesAt: patch.saturdayClosesAt === undefined ? w.saturdayClosesAt : patch.saturdayClosesAt,
    });
    const updated = await this.prisma.warehouse.update({ where: { id: w.id }, data: patch });
    if (patch.contactPhone || patch.name) await this.syncVendor(brandId, updated);
    await this.audit(brandId, actorId, 'WAREHOUSE_UPDATED', 'Warehouse', w.id, patch);
    return (await this.warehouses()).find((x) => x.code === updated.code);
  }

  /**
   * Guided setup for a new company (L3), in 5 steps. Each step is worked out from real data,
   * so it shows done the moment the thing exists; a skipped step stays on the checklist.
   */
  async setup() {
    const brandId = await this.brands.currentBrandId();
    const [brand, warehouses, storeOrders, anyOrders, shipments] = await Promise.all([
      this.prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true, slug: true, legalName: true, gstin: true, setupSkipped: true } }),
      this.prisma.warehouse.count({ where: { brandId } }),
      this.prisma.order.count({ where: { brandId, source: { in: ['API', 'CSV', 'OMS_GURU'] } } }),
      this.prisma.order.count({ where: { brandId } }),
      this.prisma.shipment.count({ where: { brandId } }),
    ]);
    const live = this.couriersLive();
    const steps = [
      { key: 'BRAND', title: 'Brand name and GST', done: !!(brand.legalName && brand.gstin), detail: brand.gstin ? `${brand.legalName ?? brand.name} · GSTIN ${brand.gstin}` : 'Your legal name and GSTIN go on every invoice and e-way bill.' },
      { key: 'WAREHOUSE', title: 'Pickup warehouse', done: warehouses > 0, detail: warehouses ? `${warehouses} warehouse${warehouses > 1 ? 's' : ''}` : 'Where couriers collect your parcels, with its working hours.' },
      { key: 'STORE', title: 'Connect your store', done: storeOrders > 0, detail: storeOrders ? `${storeOrders} orders came in from your store` : 'Shopify or WooCommerce webhook, or a CSV of orders. A test order shows up here live.' },
      { key: 'COURIERS', title: 'Choose couriers', done: true, detail: `${live.length ? `${live.join(', ')} live` : 'No live courier yet'}; the others run in demo until their keys are added.` },
      { key: 'TEST_PARCEL', title: 'Book a test parcel', done: shipments > 0, detail: shipments ? `${shipments} booked` : anyOrders ? 'Pick one order and book it: the label and pickup are made for you.' : 'Add one order first (step 3), then book it.' },
    ].map((x) => ({ ...x, skipped: !x.done && brand.setupSkipped.includes(x.key) }));
    const done = steps.filter((x) => x.done).length;
    const current = steps.findIndex((x) => !x.done && !x.skipped);
    return { brand: brand.name, slug: brand.slug, steps, done, total: steps.length, complete: done === steps.length, current: current === -1 ? steps.findIndex((x) => !x.done) : current };
  }

  async skipSetupStep(actorId: string, key: string, skip: boolean) {
    const brandId = await this.brands.currentBrandId();
    const b = await this.prisma.brand.findUniqueOrThrow({ where: { id: brandId }, select: { setupSkipped: true } });
    const next = skip ? [...new Set([...b.setupSkipped, key])] : b.setupSkipped.filter((k) => k !== key);
    await this.prisma.brand.update({ where: { id: brandId }, data: { setupSkipped: next } });
    await this.prisma.auditLog.create({ data: { brandId, actorId, action: skip ? 'SETUP_STEP_SKIPPED' : 'SETUP_STEP_RESUMED', entityType: 'Brand', entityId: brandId, after: { step: key } } });
    return this.setup();
  }

  private couriersLive() {
    return ['DELHIVERY'].filter((c) => !!process.env[`${c}_API_TOKEN`]).map((c) => c.charAt(0) + c.slice(1).toLowerCase());
  }
}
