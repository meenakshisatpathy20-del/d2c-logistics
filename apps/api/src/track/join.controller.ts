import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/public.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import { BrandService } from '../common/brand.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RateLimiter } from '../auth/rate-limit.js';

type Req = { user?: { brandId: string; role: string }; ip?: string };

const JoinSchema = z.object({
  name: z.string().trim().min(2).max(80),
  company: z.string().trim().min(2).max(120),
  phone: z.string().transform((p) => p.replace(/\D/g, '').slice(-10)).pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit mobile number')),
  email: z.string().trim().email().max(120).optional().or(z.literal('').transform(() => undefined)),
  ordersMonth: z.number().int().min(0).max(10_000_000).optional(),
  codShare: z.number().int().min(0).max(100).optional(),
  note: z.string().trim().max(500).optional(),
  // A field people never see: a bot that fills it is thanked and ignored.
  website: z.string().max(200).optional(),
});

/**
 * N4: the public page for new brands. They ask to join; a person calls them back.
 * Nothing is created automatically, and nothing internal is shown.
 */
@Controller('join')
export class JoinController {
  /** 5 requests an hour from one address, so one bot cannot fill the hourly cap and block real brands. */
  private readonly perIp = new RateLimiter(5, 60 * 60_000);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
  ) {}

  /** Leads belong to the platform, not to a brand: only the platform team sees them. */
  private async platform(req: Req) {
    if (req.user?.role !== 'ADMIN' || req.user.brandId !== (await this.brands.homeBrandId())) throw new ForbiddenException('Only the platform team sees join requests');
  }

  @Public()
  @Post()
  @HttpCode(200)
  async join(@Body() body: unknown, @Req() req: Req) {
    if (!this.perIp.hit(req.ip ?? 'unknown')) throw new HttpException('Please try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
    const r = JoinSchema.safeParse(body);
    if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)));
    const { website, ...lead } = r.data;
    const thanks = { ok: true, message: 'Thank you. A person from our team will call you within one working day.' };
    if (website) return thanks;
    const since = new Date(Date.now() - 24 * 3600_000);
    if ((await this.prisma.brandLead.count({ where: { phone: lead.phone, createdAt: { gte: since } } })) >= 2) {
      throw new HttpException('We already have your request. We will call you soon.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if ((await this.prisma.brandLead.count({ where: { createdAt: { gte: new Date(Date.now() - 3600_000) } } })) >= 50) {
      throw new HttpException('Please try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
    }
    await this.prisma.brandLead.create({ data: lead });
    return thanks;
  }

  /** The requests waiting for a call, newest first (platform admins). */
  @Roles('ADMIN')
  @Get('requests')
  async requests(@Req() req: Req) {
    await this.platform(req);
    return this.prisma.brandLead.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Roles('ADMIN')
  @Post('requests/:id/called')
  @HttpCode(200)
  async called(@Param('id') id: string, @Req() req: Req) {
    await this.platform(req);
    return this.prisma.brandLead.update({ where: { id }, data: { contactedAt: new Date() } });
  }
}
