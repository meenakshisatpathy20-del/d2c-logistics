import { RiskService } from './risk.service.js';
import { Module } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { AlertsModule } from '../alerts/alerts.module.js';
import { CouriersModule } from '../couriers/couriers.module.js';
import { PaymentLedgerService } from '../payments/payment-ledger.service.js';
import { DocumentsService } from './documents.service.js';
import { FlagsService } from './flags.service.js';
import { OrdersService } from './orders.service.js';
import { ShipmentsController } from './shipments.controller.js';
import { ShipmentsService } from './shipments.service.js';
import { WeightService } from './weight.service.js';
import { BillingController } from '../billing/billing.controller.js';
import { BillingService } from '../billing/billing.service.js';
import { RtoService } from './rto.service.js';
import { ConsigneeService } from './consignee.service.js';

@Module({
  imports: [CouriersModule, AlertsModule],
  controllers: [ShipmentsController, BillingController],
  providers: [RiskService, ConsigneeService, RtoService, BillingService, WeightService, ShipmentsService, DocumentsService, OrdersService, FlagsService, BrandService, PaymentLedgerService],
  exports: [RiskService, ConsigneeService, BillingService, ShipmentsService, BrandService, DocumentsService, OrdersService, PaymentLedgerService],
})
export class ShipmentsModule {}
