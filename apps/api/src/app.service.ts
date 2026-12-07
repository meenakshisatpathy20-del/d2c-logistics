import { Injectable } from '@nestjs/common';
import { heartbeat } from './jobs/jobs.service.js';
import { verifyPassword } from './auth/passwords.js';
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
    // Sign-in safety: demo codes on screen or demo accounts with the published password let anyone in.
    const demoUsers = await this.prisma.user.findMany({ where: { email: { endsWith: '@d2c.demo' }, active: true }, select: { passwordHash: true } });
    const defaultPw = (await Promise.all(demoUsers.map((u) => verifyPassword(process.env.DEMO_PASSWORD ?? 'D2C@demo2026', u.passwordHash)))).some(Boolean);
    const checks = [
      { item: 'Sign-in codes sent to the phone, not shown on screen (OTP_DELIVERY)', ok: (process.env.OTP_DELIVERY ?? 'demo') !== 'demo', fix: 'While codes are shown on screen, the password alone lets anyone in. Connect SMS and set OTP_DELIVERY.' },
      { item: 'Demo team accounts switched off or their password changed', ok: !defaultPw, fix: 'The demo accounts (…@d2c.demo) still use the published password. Add your real team in Settings, then switch the demo accounts off.' },
      { item: 'No demo orders in the live database (SEED_DEMO_HISTORY=false)', ok: process.env.SEED_DEMO_HISTORY === 'false', fix: 'Use a fresh database with SEED_DEMO_HISTORY=false so sample orders never mix with real ones.' },
      { item: 'Public link for customer messages (PUBLIC_URL)', ok: env('PUBLIC_URL') || env('RENDER_EXTERNAL_URL'), fix: 'Set PUBLIC_URL to the site address, or every tracking link in SMS is broken.' },
      { item: 'Job loop running (deadlines, chasing, incidents)', ok: process.env.JOBS_ENABLED !== 'false', fix: 'Remove JOBS_ENABLED=false.' },
      { item: 'Payment guard on (prepaid ships only when the money is in)', ok: process.env.PAYMENT_GUARD !== 'off', fix: 'Remove PAYMENT_GUARD=off.' },
      { item: 'Orders from the store (Shopify or ORDER_WEBHOOK_TOKEN)', ok: env('SHOPIFY_WEBHOOK_SECRET') || env('ORDER_WEBHOOK_TOKEN'), fix: 'Set SHOPIFY_WEBHOOK_SECRET and add the orders/create webhook, or ORDER_WEBHOOK_TOKEN for another store.' },
      { item: 'Payments from the gateway (Razorpay or PAYMENT_WEBHOOK_TOKEN)', ok: env('RAZORPAY_WEBHOOK_SECRET') || env('PAYMENT_WEBHOOK_TOKEN'), fix: 'Set RAZORPAY_WEBHOOK_SECRET and add the webhook in Razorpay.' },
      // Not built yet: said plainly, so nobody goes live thinking customers are being texted.
      { item: 'SMS sending to customers and the team (MSG91)', ok: env('MSG91_AUTH_KEY') && env('MSG91_TEMPLATE_ID'), fix: 'Set MSG91_AUTH_KEY and a DLT-approved MSG91_TEMPLATE_ID. Until then messages are written and kept in the app as Demo.' },
      { item: 'Old platform bookings imported (no double booking)', ok: (await this.prisma.bookedElsewhere.count()) > 0, fix: 'Settings → Switch-over: paste the Velocity/Shiprocket export of orders already booked there, so none is booked twice.' },
      ...couriers.map((c) => ({
        item: `${c.name}: live booking and scans`,
        ok: c.mode === 'LIVE' && env(`COURIER_WEBHOOK_TOKEN_${c.code}`),
        fix: c.mode !== 'LIVE' ? `${c.name} still books in demo: its live API connection is built once the account and API keys are shared.` : `Set COURIER_WEBHOOK_TOKEN_${c.code} and give ${c.name} the scan webhook, or scans come only from the 30-minute pull.`,
      })),
    ];
    return { ready: checks.every((c) => c.ok), done: checks.filter((c) => c.ok).length, total: checks.length, checks };
  }
}
