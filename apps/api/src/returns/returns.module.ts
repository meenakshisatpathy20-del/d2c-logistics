import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { BrandService } from '../common/brand.service.js';
import { CouriersModule } from '../couriers/couriers.module.js';
import { ShipmentsModule } from '../shipments/shipments.module.js';
import { ReturnsController } from './returns.controller.js';
import { ReturnsService } from './returns.service.js';

@Module({
  imports: [CouriersModule, AlertsModule, ShipmentsModule],
  controllers: [ReturnsController],
  providers: [ReturnsService, BrandService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
