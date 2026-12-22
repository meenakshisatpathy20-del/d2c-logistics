import { Module } from '@nestjs/common';
import { CouriersModule } from '../couriers/couriers.module.js';
import { ShipmentsModule } from '../shipments/shipments.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [ShipmentsModule, CouriersModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
