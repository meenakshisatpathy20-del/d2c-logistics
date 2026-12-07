import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service.js';
import { Public } from './auth/public.decorator.js';
import { Roles } from './auth/roles.decorator.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Public()
  @Get('health')
  health() {
    return this.appService.health();
  }

  /** What is live and what is still demo, for the founder before switching from the old aggregator. */
  @Roles('ADMIN')
  @Get('go-live')
  goLive() {
    return this.appService.goLive();
  }
}
