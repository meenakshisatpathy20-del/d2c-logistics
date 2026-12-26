import { Controller, Get, Injectable, Post } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator.js';
import { BrandService } from '../common/brand.service.js';
import { CouriersService } from '../couriers/couriers.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const HOUR = 3_600_000;
/** The morning check runs from 8 am IST, before the 10 am pickup slots. */
const CHECK_HOUR_IST = 8;
/** A group message the WhatsApp bridge has not taken in this long goes by email instead. */
const EMAIL_AFTER_MIN = 15;
/** Reminders with no reply before the contact is also emailed. */
const SILENT_REMINDERS = 2;

const istHour = (d: Date) => Number(d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }));
const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/**
 * Keeps couriers reachable. Every morning each courier's login is tested, so a
 * broken token is found before the day's bookings, not by a failed urgent
 * order. When WhatsApp is down, or a contact stays silent past the reminders,
 * the same message goes by email to that courier's contacts.
 */
@Injectable()
export class ReachService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly couriers: CouriersService,
    private readonly brands: BrandService,
  ) {}

  async run(now: Date) {
    return { checked: await this.morningCheck(now), emailed: await this.emailWhenWhatsAppDown(now), silent: await this.emailSilentContacts(now) };
  }

  /** Once a day from 8 am (or now, when forced): test every courier, then open or close each one's "connection failed" case. */
  async morningCheck(now: Date, force = false) {
    const brandId = await this.brands.currentBrandId();
    if (!force && istHour(now) < CHECK_HOUR_IST) return [];
    const results: { code: string; name: string; ok: boolean; note: string }[] = [];
    for (const c of await this.prisma.courier.findMany({ where: { active: true }, orderBy: { code: 'asc' } })) {
      const fresh = c.lastCheckAt && istDay(c.lastCheckAt) === istDay(now) && istHour(c.lastCheckAt) >= CHECK_HOUR_IST;
      const r = !force && fresh ? { ok: c.lastCheckOk !== false, note: c.lastCheckNote ?? '' } : await this.couriers.ping(c.code, now);
      results.push({ code: c.code, name: c.name, ...r });
      const open = await this.prisma.redFlag.findFirst({ where: { brandId, type: 'COURIER_DOWN', courierCode: c.code, resolvedAt: null } });
      if (!r.ok && !open) {
        const owner = await this.brands.ownerFor('OPS');
        await this.prisma.redFlag.create({
          data: {
            brandId, courierCode: c.code, type: 'COURIER_DOWN', severity: 'CRITICAL', ownerId: owner?.id, waitingOn: 'COURIER', waitingSince: now, createdAt: now,
            title: `${c.name} connection failed the morning check`,
            message: `${c.name}: ${r.note}. New bookings go to the next courier until it works. Ask their account manager to fix the API login (token, IP or account hold).`,
            action: "Ask the courier's account manager to fix the login", dueAt: new Date(now.getTime() + 2 * HOUR),
          },
        });
      } else if (r.ok && open) {
        await this.prisma.redFlag.update({ where: { id: open.id }, data: { resolvedAt: now, outcome: 'Bookings unblocked', waitingOn: null } });
        await this.prisma.issueEvent.create({ data: { flagId: open.id, kind: 'RESOLVED', actorName: 'Connection check', actorParty: 'SYSTEM', body: `${c.name} connection works again.`, createdAt: now } });
      }
    }
    return results;
  }

  /** Group messages the bridge has not picked up in 15 minutes (WhatsApp down or not linked): one email per courier. */
  async emailWhenWhatsAppDown(now: Date) {
    const brandId = await this.brands.currentBrandId();
    const stale = await this.prisma.chatMessage.findMany({
      where: { brandId, toGroup: true, outbox: { in: ['PENDING', 'PANEL'] }, sentAt: { lte: new Date(now.getTime() - EMAIL_AFTER_MIN * 60_000), gte: new Date(now.getTime() - 6 * HOUR) } },
      orderBy: { sentAt: 'asc' },
      take: 200,
    });
    let sent = 0;
    for (const code of new Set(stale.map((m) => m.courierCode).filter((x): x is string => !!x))) {
      const msgs = stale.filter((m) => m.courierCode === code);
      const contacts = await this.prisma.courierContact.findMany({ where: { brandId, courierCode: code, active: true, email: { not: null } } });
      if (!contacts.length) continue;
      const courier = await this.prisma.courier.findUnique({ where: { code } });
      const body = `WhatsApp is not reaching your group right now, so here are our messages by email:\n\n${msgs.map((m) => `• ${m.body}`).join('\n')}\n\nPlease reply on WhatsApp or to this email.`;
      for (const c of contacts) {
        await this.prisma.notification.create({ data: { brandId, channel: 'EMAIL', to: c.email!, kind: 'COURIER_EMAIL_FALLBACK', title: `${courier?.name ?? code}: ${msgs.length} message${msgs.length > 1 ? 's' : ''} from D2C Logistics`, body: body.slice(0, 4000), status: 'DEMO', createdAt: now } });
        sent++;
      }
      await this.prisma.chatMessage.updateMany({ where: { id: { in: msgs.map((m) => m.id) } }, data: { outbox: 'EMAILED' } });
    }
    return sent;
  }

  /** A courier contact who has not answered 2 reminders also gets the case by email, once per reminder count. */
  async emailSilentContacts(now: Date) {
    const brandId = await this.brands.currentBrandId();
    const silent = await this.prisma.redFlag.findMany({
      where: { brandId, resolvedAt: null, waitingOn: 'COURIER', reminderCount: { gte: SILENT_REMINDERS }, courierContact: { email: { not: null } } },
      include: { courierContact: true },
      take: 100,
    });
    let sent = 0;
    for (const f of silent) {
      const key = `silent:${f.id}:${f.reminderCount}`;
      if (await this.prisma.notification.findUnique({ where: { dedupeKey: key } })) continue;
      const c = f.courierContact!;
      await this.prisma.notification.create({ data: { brandId, channel: 'EMAIL', to: c.email!, kind: 'COURIER_EMAIL_FALLBACK', title: `No reply after ${f.reminderCount} reminders: ${f.title}`, body: `${f.message}\n\nWe have asked ${f.reminderCount} times on WhatsApp with no reply. Please answer today with a time and a name.`.slice(0, 4000), status: 'DEMO', dedupeKey: key, createdAt: now } });
      await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'REMINDER', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `No reply after ${f.reminderCount} reminders: emailed ${c.name} (${c.email}).`, via: 'EMAIL', createdAt: now } });
      sent++;
    }
    return sent;
  }
}

/** Run the courier connection check now (our team, before a big dispatch), and see the last results. */
@Controller('couriers-connection')
export class ReachController {
  constructor(
    private readonly reach: ReachService,
    private readonly prisma: PrismaService,
  ) {}

  @Roles('ADMIN', 'OPS', 'SUPPORT', 'FINANCE')
  @Get()
  async status() {
    const rows = await this.prisma.courier.findMany({ orderBy: { code: 'asc' } });
    return rows.map((c) => ({ code: c.code, name: c.name, active: c.active, checkedAt: c.lastCheckAt, ok: c.lastCheckOk, note: c.lastCheckNote }));
  }

  @Roles('ADMIN', 'OPS')
  @Post('check')
  check() {
    return this.reach.morningCheck(new Date(), true);
  }
}
