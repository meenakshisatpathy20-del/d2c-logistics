import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { SessionUser } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { BrandLookSchema, BrandTaxSchema, MemberPatchSchema, NewBrandSchema, NewMemberSchema, SettingsService, WarehousePatchSchema, WarehouseSchema } from './settings.service.js';

type Req = { user?: SessionUser };

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)));
  return r.data;
}

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** The platform: brands that ship with us. */
  @Roles('ADMIN')
  @Get('brands')
  brands(@Req() req: Req) {
    return this.settings.brandList(req.user!);
  }

  @Roles('ADMIN')
  @Post('brands')
  async addBrand(@Body() body: unknown, @Req() req: Req) {
    await this.settings.platformAdmin(req.user!);
    return this.settings.addBrand(req.user!, parse(NewBrandSchema, body));
  }

  @Roles('ADMIN')
  @Post('team')
  addMember(@Body() body: unknown, @Req() req: Req) {
    return this.settings.addMember(req.user!.id, parse(NewMemberSchema, body));
  }

  @Roles('ADMIN')
  @Patch('team/:id')
  updateMember(@Param('id') id: string, @Body() body: unknown, @Req() req: Req) {
    return this.settings.updateMember(req.user!.id, id, parse(MemberPatchSchema, body));
  }

  /** Name, GSTIN and GST rate printed on this brand's tax invoices. */
  @Get('brand/tax')
  brandTax() {
    return this.settings.brandTax();
  }

  @Roles('ADMIN')
  @Patch('brand/tax')
  updateBrandTax(@Body() body: unknown, @Req() req: Req) {
    return this.settings.updateBrandTax(req.user!.id, parse(BrandTaxSchema, body));
  }

  /** M14: the logo and colour this brand's customers see. */
  @Get('brand/look')
  brandLook() {
    return this.settings.brandLook();
  }

  @Roles('ADMIN')
  @Patch('brand/look')
  updateBrandLook(@Body() body: unknown, @Req() req: Req) {
    return this.settings.updateBrandLook(req.user!.id, parse(BrandLookSchema, body));
  }

  /** M29: the brand's API key for its store or OMS. */
  @Roles('ADMIN')
  @Get('api-key')
  apiKey() {
    return this.settings.apiKeyInfo();
  }

  @Roles('ADMIN')
  @Post('api-key')
  @HttpCode(200)
  rotateApiKey(@Req() req: Req) {
    return this.settings.rotateApiKey(req.user!.id);
  }

  /** The 5-step guided setup for a new company, with what is done. */
  @Get('setup')
  setup() {
    return this.settings.setup();
  }

  @Roles('ADMIN')
  @Post('setup/:step/skip')
  @HttpCode(200)
  skipStep(@Param('step') step: string, @Body() body: unknown, @Req() req: Req) {
    const b = parse(z.object({ skip: z.boolean().default(true) }), body ?? {});
    if (!['BRAND', 'WAREHOUSE', 'STORE', 'COURIERS', 'TEST_PARCEL'].includes(step)) throw new BadRequestException('Unknown setup step');
    return this.settings.skipSetupStep(req.user!.id, step, b.skip);
  }

  @Get('warehouses')
  warehouses() {
    return this.settings.warehouses();
  }

  @Roles('ADMIN', 'OPS')
  @Post('warehouses')
  addWarehouse(@Body() body: unknown, @Req() req: Req) {
    return this.settings.addWarehouse(req.user!.id, parse(WarehouseSchema, body));
  }

  @Roles('ADMIN', 'OPS')
  @Patch('warehouses/:code')
  updateWarehouse(@Param('code') code: string, @Body() body: unknown, @Req() req: Req) {
    return this.settings.updateWarehouse(req.user!.id, code, parse(WarehousePatchSchema, body));
  }
}
