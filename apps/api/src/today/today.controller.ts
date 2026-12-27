import { Controller, Get } from '@nestjs/common';
import { TodayService } from './today.service.js';

@Controller('today')
export class TodayController {
  constructor(private readonly todayService: TodayService) {}

  @Get('attention')
  attention() {
    return this.todayService.attention();
  }

  @Get()
  today() {
    return this.todayService.today();
  }
}
