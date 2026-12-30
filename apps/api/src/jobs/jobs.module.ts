import { DeliveryDayService } from './delivery-day.service.js';
import { GoalsService } from '../control/goals.service.js';
import { JarvisController } from '../jarvis/jarvis.controller.js';
import { JarvisService } from '../jarvis/jarvis.service.js';
import { SavingsService } from '../jarvis/savings.service.js';
import { Module } from '@nestjs/common';
import { CallsController } from '../calls/calls.js';
import { InvoicesController, InvoicesService } from '../billing/invoices.js';
import { CodModule } from '../cod/cod.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { AgentController } from '../agent/agent.controller.js';
import { AgentService } from '../agent/agent.service.js';
import { TriageService } from '../agent/triage.service.js';
import { RoomService } from '../agent/room.service.js';
import { RoomController } from '../agent/room.controller.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { IncidentsController } from '../incidents/incidents.controller.js';
import { AlertsModule } from '../alerts/alerts.module.js';
import { CouriersModule } from '../couriers/couriers.module.js';
import { IssuesController } from '../issues/issues.controller.js';
import { IssuesService } from '../issues/issues.service.js';
import { VendorController } from '../vendor/vendor.controller.js';
import { VendorService } from '../vendor/vendor.service.js';
import { ScorecardsController } from '../couriers/scorecards.controller.js';
import { ScorecardsService } from '../couriers/scorecards.service.js';
import { PartnerController } from '../partner/partner.controller.js';
import { PartnerService } from '../partner/partner.service.js';
import { PickupsService } from '../pickups/pickups.service.js';
import { PickupsController } from '../pickups/pickups.controller.js';
import { ShipmentsModule } from '../shipments/shipments.module.js';
import { TodayController } from '../today/today.controller.js';
import { TodayService } from '../today/today.service.js';
import { TrackingService } from '../tracking/tracking.service.js';
import { JobsService } from './jobs.service.js';
import { ControlController } from '../control/control.controller.js';
import { ControlService } from '../control/control.service.js';
import { KpiService } from '../control/kpi.service.js';
import { EvidenceService } from '../control/evidence.service.js';
import { ProofService } from '../control/proof.service.js';
import { GuardService } from '../agent/guard.service.js';
import { ReturnsModule } from '../returns/returns.module.js';
import { InboundController } from '../inbound/inbound.controller.js';
import { InboundService } from '../inbound/inbound.service.js';
import { WatchdogService } from './watchdog.service.js';
import { ReachController, ReachService } from './reach.service.js';

@Module({
  imports: [CouriersModule, ShipmentsModule, AlertsModule, CodModule, PaymentsModule, ReturnsModule],
  controllers: [ControlController, ReachController, CallsController, InvoicesController, PickupsController, InboundController, JarvisController, TodayController, VendorController, IssuesController, PartnerController, ScorecardsController, AgentController, RoomController, IncidentsController],
  providers: [DeliveryDayService, GuardService, ControlService, ProofService, KpiService, EvidenceService, GoalsService, ReachService, InvoicesService, InboundService, JarvisService, SavingsService, PickupsService, TrackingService, JobsService, WatchdogService, TodayService, VendorService, IssuesService, PartnerService, ScorecardsService, AgentService, TriageService, RoomService, IncidentsService],
  exports: [JobsService, ReachService],
})
export class JobsModule {}
