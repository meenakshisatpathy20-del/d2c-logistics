import { DeliveryDayService } from './delivery-day.service.js';
import { GuardService } from '../agent/guard.service.js';
import { ProofService } from '../control/proof.service.js';
import { ControlService } from '../control/control.service.js';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ReachService } from './reach.service.js';
import { JarvisService } from '../jarvis/jarvis.service.js';
import { CodService } from '../cod/cod.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { AgentService } from '../agent/agent.service.js';
import { RoomService } from '../agent/room.service.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { IssuesService } from '../issues/issues.service.js';
import { PickupsService } from '../pickups/pickups.service.js';
import { TrackingService } from '../tracking/tracking.service.js';
import { ScorecardsService } from '../couriers/scorecards.service.js';
import { WatchdogService } from './watchdog.service.js';
import { InboundService } from '../inbound/inbound.service.js';
import { ReturnsService } from '../returns/returns.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { brandContext } from '../common/brand-context.js';

/**
 * Heartbeat of the job loop, read by /api/health. If the loop stops (crash,
 * host asleep), health says so, so an uptime monitor can wake the team.
 */
export const heartbeat: { startedAt: Date; lastRunAt: Date | null; lastOkAt: Date | null; lastError: string | null; lastMs: number | null } = {
  startedAt: new Date(),
  lastRunAt: null,
  lastOkAt: null,
  lastError: null,
  lastMs: null,
};

/**
 * Runs the pickup rules and tracking sync on a timer, so nobody has to remember
 * to check. Every minute in the demo; with live couriers tracking runs every 30.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap {
  private readonly log = new Logger(JobsService.name);
  private running = false;

  constructor(
    private readonly deliveryDay: DeliveryDayService,
    private readonly pickups: PickupsService,
    private readonly tracking: TrackingService,
    private readonly alerts: AlertsService,
    private readonly issues: IssuesService,
    private readonly watchdog: WatchdogService,
    private readonly scorecards: ScorecardsService,
    private readonly agent: AgentService,
    private readonly room: RoomService,
    private readonly incidents: IncidentsService,
    private readonly control: ControlService,
    private readonly guard: GuardService,
    private readonly proof: ProofService,
    private readonly cod: CodService,
    private readonly jarvis: JarvisService,
    private readonly payments: PaymentsService,
    private readonly inbound: InboundService,
    private readonly returns: ReturnsService,
    private readonly prisma: PrismaService,
    private readonly reach: ReachService,
  ) {}

  /** Last scorecard refresh, per brand. */
  private readonly scored = new Map<string, number>();

  /**
   * On a free host the server sleeps when idle. Running once at start-up catches
   * up on every pickup and scan that fell due while it slept.
   */
  onApplicationBootstrap() {
    setTimeout(() => void this.tick(), 3_000);
  }

  @Interval(60_000)
  async tick() {
    if (process.env.JOBS_ENABLED === 'false' || this.running) return;
    // Two copies of the app (a restart overlapping a run, or two Azure instances) never run the jobs together.
    if (!(await this.lease())) return;
    this.running = true;
    this.failed = [];
    // Audit M2: the lease is renewed while a long run goes on, so no other copy starts the same jobs.
    // If another copy took it (our renewals failed for 10 minutes), this run stops at the next brand.
    let lost = false;
    const renew = setInterval(() => void this.lease().then((ok) => { if (!ok) lost = true; }).catch(() => undefined), 3 * 60_000);
    const started = Date.now();
    heartbeat.lastRunAt = new Date(started);
    try {
      // Every brand on the platform gets the same rules, each on its own data. One brand's failure
      // never stops the others.
      const now = new Date();
      for (const b of await this.prisma.brand.findMany({ select: { id: true }, orderBy: { createdAt: 'asc' } })) {
        if (lost) {
          this.failed.push('stopped: another copy took over the jobs');
          break;
        }
        await brandContext.run({ brandId: b.id }, () => this.runOnce(now)).catch((e: Error) => {
          this.failed.push(`brand ${b.id}: ${e.message}`);
          this.log.error(e);
        });
      }
      heartbeat.lastOkAt = new Date();
      heartbeat.lastError = this.failed.length ? this.failed.join('; ').slice(0, 300) : null;
    } catch (e) {
      heartbeat.lastError = (e as Error).message?.slice(0, 300) ?? 'Job failed';
      this.log.error(e);
    } finally {
      clearInterval(renew);
      heartbeat.lastMs = Date.now() - started;
      this.running = false;
      await this.prisma.jobLease.updateMany({ where: { name: 'jobs', holder: this.holder }, data: { until: new Date() } }).catch(() => undefined);
    }
  }

  private readonly holder = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  /** Steps that failed in this run: shown in /api/health, and the other steps still ran. */
  private failed: string[] = [];

  /** One job step: a failure is logged and recorded, and the steps after it still run. */
  private async step<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (e) {
      this.failed.push(`${name}: ${(e as Error).message}`);
      this.log.error(`${name} failed`, (e as Error).stack);
      return null;
    }
  }

  /** Takes the jobs lease for 10 minutes if it is free, expired, or already ours. */
  private async lease(): Promise<boolean> {
    const at = new Date();
    const until = new Date(at.getTime() + 10 * 60_000);
    const n = await this.prisma.$executeRaw`
      INSERT INTO "JobLease" ("name", "holder", "until") VALUES ('jobs', ${this.holder}, ${until})
      ON CONFLICT ("name") DO UPDATE SET "holder" = EXCLUDED."holder", "until" = EXCLUDED."until"
      WHERE "JobLease"."until" < ${at} OR "JobLease"."holder" = EXCLUDED."holder"`;
    return n > 0;
  }

  async runOnce(now: Date) {
    const pickups = await this.step('pickups', () => this.pickups.run(now));
    const tracking = await this.step('tracking', () => this.tracking.sync(now));
    // 2 am India time: every live parcel checked against the courier's own record, once a night.
    const recon = await this.step('recon', () => this.nightlyRecon(now));
    // Every open order and parcel against its deadline.
    const watchdog = await this.step('watchdog', () => this.watchdog.run(now));
    // After the rules: alert owners of new problems, escalate overdue ones, daily messages.
    // New red flags become issue rooms first, so their owners are alerted with the room's link.
    // Scorecards every 10 minutes: the earned pickup figures feed "Recommended" at booking.
    const key = brandContext.getStore()?.brandId ?? 'home';
    const scoredAt = this.scored.get(key) ?? 0;
    if (now.getTime() - scoredAt >= 10 * 60_000 || now.getTime() < scoredAt) {
      await this.step('scorecards', () => this.scorecards.refresh(now));
      this.scored.set(key, now.getTime());
    }
    const issues = await this.step('issues', () => this.issues.run(now));
    // Many stuck parcels become one incident; approved fixes are checked against the scans.
    const incidents = await this.step('incidents', () => this.incidents.run(now));
    // Delivered COD that the courier has not paid on time, or paid short: one money case per courier.
    const cod = await this.step('cod', () => this.cod.run(now));
    // Money that came in with no order behind it: one issue each for finance.
    const orphans = await this.step('orphans', () => this.payments.orphans(now));
    // Parcels paid online still at a warehouse: the gateway is asked again, so a refund nobody told us about stops them.
    const dispatch = await this.step('dispatch', () => this.payments.dispatchSweep(now));
    // Orders held for an address check that the customer has now confirmed.
    const confirmed = await this.step('confirmed', () => this.inbound.bookConfirmed(now));
    // Return pickups: picked up from the customer?
    const returns = await this.step('returns', () => this.returns.track(now));
    // What the watch clock did is also said in the courier's group.
    const room = await this.step('room', () => this.room.clockTick(now));
    // The agent's 9 am and 6 pm pending lists to every courier.
    const agent = await this.step('agent', () => this.agent.routines(now));
    const alerts = await this.step('alerts', () => this.alerts.run(now));
    // 9 am: the J.A.R.V.I.S. briefing to the founder and the ops team.
    const jarvis = await this.step('jarvis', () => this.jarvis.morning(now));
    // 8 am: "will you be home today?" to every customer whose parcel is due (A4).
    const deliveryDay = await this.step('deliveryDay', () => this.deliveryDay.morning(now));
    // 6 pm: risky parcels due tomorrow pick a time and see the cash to keep ready (I5, I6).
    const eveningBefore = await this.step('eveningBefore', () => this.deliveryDay.evening(now));
    // 8 am courier connection check; email when WhatsApp is down or a contact is silent.
    const reach = await this.step('reach', () => this.reach.run(now));
    // Each courier against its own normal (lag, silence, failing calls, unreadable scans), every 15 minutes.
    const health = await this.step('health', () => this.control.healthRun(now));
    // Agent oversight: the week's sample for a person to check, and the approvals digest.
    const oversight = await this.step('oversight', () => this.guard.hourly(now));
    // After 1 am India time: seal yesterday's scans with one hash, and clear data past its keep time.
    const proof = await this.step('proof', () => this.proof.daily(now));
    return { pickups, tracking, recon, watchdog, issues, incidents, cod, orphans, dispatch, confirmed, returns, room, agent, alerts, jarvis, reach, deliveryDay, eveningBefore, health, oversight, proof };
  }

  private async nightlyRecon(now: Date) {
    const ist = new Date(now.getTime() + 330 * 60_000);
    // From 2 am India time, once a day: if the app was down at 2, it catches up at the next run.
    if (ist.getUTCHours() < 2) return null;
    const brandId = brandContext.getStore()?.brandId;
    const dayStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
    if (await this.prisma.auditLog.findFirst({ where: { action: 'NIGHTLY_RECON', ...(brandId ? { brandId } : {}), createdAt: { gte: dayStart } } })) return null;
    return this.tracking.reconcile(now);
  }
}
