import { Injectable } from '@nestjs/common';
import { heartbeat } from './jobs/jobs.service.js';
import { PrismaService } from './prisma/prisma.service.js';

@Injectable()
export class AppService {
  constructor(private readonly prisma: PrismaService) {}

  async health() {
    let database: 'up' | 'down' = 'up';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }
    // The job loop runs every minute; 5 minutes without a good run means nothing is being watched.
    const jobsOn = process.env.JOBS_ENABLED !== 'false';
    const now = Date.now();
    const graceOver = now - heartbeat.startedAt.getTime() > 5 * 60_000;
    const stale = jobsOn && graceOver && (!heartbeat.lastOkAt || now - heartbeat.lastOkAt.getTime() > 5 * 60_000);
    const jobs = {
      status: !jobsOn ? 'off' : stale ? 'stopped' : 'running',
      lastRunAt: heartbeat.lastRunAt,
      lastOkAt: heartbeat.lastOkAt,
      lastError: heartbeat.lastError,
      lastMs: heartbeat.lastMs,
    };
    return { status: database === 'up' && !stale ? 'ok' : 'degraded', database, jobs };
  }

  /**
   * Go-live checklist for the founder: what is set up for real orders and what
   * still runs on demo. Says only yes or no per setting, never a value.
   */
  async goLive() {
    const env = (k: string) => !!process.env[k];
    const couriers = await this.prisma.courier.findMany({ where: { active: true }, select: { code: true, name: true, mode: true } });
    const checks = [
      { item: 'Public link for customer messages (PUBLIC_URL)', ok: env('PUBLIC_URL') || env('RENDER_EXTERNAL_URL'), fix: 'Set PUBLIC_URL to the site address, or every tracking link in SMS is broken.' },
      { item: 'Job loop running (deadlines, chasing, incidents)', ok: process.env.JOBS_ENABLED !== 'false', fix: 'Remove JOBS_ENABLED=false.' },
      { item: 'Payment guard on (prepaid ships only when the money is in)', ok: process.env.PAYMENT_GUARD !== 'off', fix: 'Remove PAYMENT_GUARD=off.' },
      { item: 'Orders from the store (Shopify or ORDER_WEBHOOK_TOKEN)', ok: env('SHOPIFY_WEBHOOK_SECRET') || env('ORDER_WEBHOOK_TOKEN'), fix: 'Set SHOPIFY_WEBHOOK_SECRET and add the orders/create webhook, or ORDER_WEBHOOK_TOKEN for another store.' },
      { item: 'Payments from the gateway (Razorpay or PAYMENT_WEBHOOK_TOKEN)', ok: env('RAZORPAY_WEBHOOK_SECRET') || env('PAYMENT_WEBHOOK_TOKEN'), fix: 'Set RAZORPAY_WEBHOOK_SECRET and add the webhook in Razorpay.' },
      // Not built yet: said plainly, so nobody goes live thinking customers are being texted.
      { item: 'SMS sending to customers and the team', ok: false, fix: 'Not connected yet: messages are written and kept in the app. Connect an SMS provider before customers rely on them.' },
      ...couriers.map((c) => ({
        item: `${c.name}: live booking and scans`,
        ok: c.mode === 'LIVE' && env(`COURIER_WEBHOOK_TOKEN_${c.code}`),
        fix: c.mode !== 'LIVE' ? `${c.name} still books in demo: its live API connection is built once the account and API keys are shared.` : `Set COURIER_WEBHOOK_TOKEN_${c.code} and give ${c.name} the scan webhook, or scans come only from the 30-minute pull.`,
      })),
    ];
    return { ready: checks.every((c) => c.ok), done: checks.filter((c) => c.ok).length, total: checks.length, checks };
  }
}
