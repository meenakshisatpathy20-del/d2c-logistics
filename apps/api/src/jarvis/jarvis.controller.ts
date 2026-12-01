import { Controller, Get } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator.js';
import { JarvisService } from './jarvis.service.js';

@Controller('jarvis')
export class JarvisController {
  constructor(private readonly jarvis: JarvisService) {}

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
}
