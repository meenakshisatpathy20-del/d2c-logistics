import { BadRequestException, Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { MONEY, Roles } from '../auth/roles.decorator.js';
import { CodService } from './cod.service.js';

const ImportSchema = z.object({ csv: z.string().min(10, 'Paste the payout file').max(2_000_000), courierCode: z.string().trim().min(2).max(30).optional() });

@Controller('cod')
export class CodController {
  constructor(private readonly cod: CodService) {}

  /** Where every delivered COD parcel's money stands, per courier. */
  @Roles(...MONEY)
  @Get()
  status() {
    return this.cod.status();
  }

  /** A courier's COD payout file (AWB, amount, UTR, date). */
  @Roles('ADMIN', 'FINANCE')
  @Post('import')
  @HttpCode(200)
  importPayout(@Body() body: unknown) {
    const r = ImportSchema.safeParse(body);
    if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
    return this.cod.importPayout(r.data.csv, new Date(), r.data.courierCode ?? null);
  }
}
