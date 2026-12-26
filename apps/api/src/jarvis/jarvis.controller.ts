import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator.js';
import { JarvisService } from './jarvis.service.js';
import { SavingsService } from './savings.service.js';

@Controller('jarvis')
export class JarvisController {
  constructor(
    private readonly jarvis: JarvisService,
    private readonly savingsSvc: SavingsService,
  ) {}

  @Roles('ADMIN', 'OPS', 'FINANCE', 'SUPPORT')
  @Get('briefing')
  briefing() {
    return this.jarvis.briefing();
  }

  @Roles('ADMIN', 'OPS', 'FINANCE', 'SUPPORT')
  @Get('trust')
  trust() {
    return this.jarvis.trust();
  }

  /** Money saved: the aggregator fee not paid, and money the checks held back or chased. */
  @Roles('ADMIN', 'FINANCE', 'OPS')
  @Get('savings')
  savings(@Query('days') days?: string) {
    return this.savingsSvc.savings(days ? Number(days) : 30);
  }

  @Roles('ADMIN', 'FINANCE')
  @Patch('savings/fee')
  setFee(@Body() body: { fee?: unknown }) {
    return this.savingsSvc.setFee(Number(body?.fee));
  }
}
