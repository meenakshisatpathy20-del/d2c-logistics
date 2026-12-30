import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { ReturnsModule } from '../returns/returns.module.js';
import { ShipmentsModule } from '../shipments/shipments.module.js';
import { BrandService } from '../common/brand.service.js';
import { JoinController } from './join.controller.js';
import { TrackController } from './track.controller.js';
import { TrackService } from './track.service.js';

@Module({
  imports: [AlertsModule, ReturnsModule, ShipmentsModule],
  controllers: [TrackController, JoinController],
  providers: [TrackService, BrandService],
})
export class TrackModule {}
