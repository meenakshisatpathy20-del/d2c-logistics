import { Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { brandContext } from './brand-context.js';

/**
 * The brand a request acts for: the signed-in person's brand. Public hooks
 * and the job loop say which brand they act for; with none, our own brand
 * (BRAND_SLUG, default d2c).
 */
@Injectable()
export class BrandService {
  private brandId: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async currentBrandId(): Promise<string> {
    const scoped = brandContext.getStore()?.brandId;
    if (scoped) return scoped;
    // Audit M6: no brand said who this is for. With STRICT_TENANCY=true that is an error, never a quiet
    // write into our own brand; otherwise the first time per caller is logged so a missed route shows up.
    if (process.env.STRICT_TENANCY === 'true') throw new InternalServerErrorException('No brand for this request');
    const caller = new Error().stack?.split('\n')[2]?.trim() ?? 'unknown';
    if (!BrandService.warned.has(caller) && BrandService.warned.size < 200) {
      BrandService.warned.add(caller);
      this.log.warn(`No brand in context, using our own brand (${caller})`);
    }
    return this.homeBrandId();
  }
  private static readonly warned = new Set<string>();
  private readonly log = new Logger('Brand');

  /** A brand by its short name (store hooks name the brand they send for). */
  async bySlug(slug: string): Promise<string | null> {
    return (await this.prisma.brand.findUnique({ where: { slug: slug.trim().toLowerCase() }, select: { id: true } }))?.id ?? null;
  }

  /** Our own brand: the platform's home account. */
  async homeBrandId(): Promise<string> {
    if (this.brandId) return this.brandId;
    const brand = await this.prisma.brand.findUnique({ where: { slug: process.env.BRAND_SLUG ?? 'd2c' } });
    if (!brand) throw new NotFoundException('Brand account not set up. Run the seed.');
    this.brandId = brand.id;
    return brand.id;
  }

  /** The person who owns a kind of problem, by role. */
  async ownerFor(role: 'OPS' | 'SUPPORT' | 'FINANCE', forBrand?: string): Promise<{ id: string; name: string } | null> {
    const brandId = forBrand ?? (await this.currentBrandId());
    // A small brand may have only its admin: then the admin owns everything.
    const has = await this.prisma.user.count({ where: { brandId, role, active: true } });
    const users = await this.prisma.user.findMany({
      where: { brandId, role: has ? role : 'ADMIN', active: true },
      include: { _count: { select: { reports: true } } },
      orderBy: { createdAt: 'asc' },
    });
    // The person who does the work has nobody reporting to them; their manager gets escalations.
    const worker = users.find((u) => u._count.reports === 0) ?? users[0];
    return worker ? { id: worker.id, name: worker.name } : null;
  }
}
