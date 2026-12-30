import { overCap, realSms, recordAttempt } from './attempts.js';
import { createHash, randomInt } from 'node:crypto';
import { HttpException, HttpStatus, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { sendSms } from '../alerts/sms.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { RateLimiter } from './rate-limit.js';
import { createSessionToken } from './session.js';

const OTP_MINUTES = 5;

/** The demo team (<role>@d2c.demo): kept for showing the platform, codes always on screen in demo mode. */
export const isDemoEmail = (email?: string | null) => !!email && email.toLowerCase().endsWith('@d2c.demo');

/**
 * Audit C1: a code shown on screen makes the password the only lock. In production that is allowed only
 * for the demo team, demo vendor and courier numbers, or on a site marked as a demo (DEMO_SITE=true).
 */
export const screenCodesForEveryone = () => process.env.NODE_ENV !== 'production' || process.env.DEMO_SITE === 'true';

/** True while codes are shown on screen (no SMS yet) and the demo team can sign in. */
export const demoMode = () => (process.env.OTP_DELIVERY ?? 'demo') === 'demo';
const OTP_MAX_TRIES = 5;
const hashCode = (challengeId: string, code: string) => createHash('sha256').update(`${challengeId}:${code}`).digest('hex');

/** Seeded demo vendors use 98000000xx; DEMO_VENDOR_PHONES can list more for a demo. */
export function isDemoVendorPhone(phone: string): boolean {
  const extra = (process.env.DEMO_VENDOR_PHONES ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  return /^98000000\d\d$/.test(phone) || extra.includes(phone);
}

/** Seeded demo courier contacts use 97000xxxxx; DEMO_PARTNER_PHONES can list more. */
export function isDemoPartnerPhone(phone: string): boolean {
  const extra = (process.env.DEMO_PARTNER_PHONES ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  return /^97000\d{5}$/.test(phone) || extra.includes(phone);
}

export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 2)}${'•'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}

/**
 * Sign-in in two steps: email + password, then a 6-digit code.
 * The code goes by SMS (OTP_DELIVERY=sms, with MSG91 set up). In demo mode
 * (OTP_DELIVERY=demo) it is shown on screen, clearly marked as demo.
 */
@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  private readonly loginLimit = new RateLimiter(5, 15 * 60_000);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * C1: once real SMS codes are on, the demo team is switched off, unless the site is kept as a demo
   * on purpose (DEMO_SITE=true). The demo accounts never sit beside real ones by accident.
   */
  async onApplicationBootstrap() {
    if (process.env.OTP_DELIVERY === 'sms' && process.env.DEMO_SITE !== 'true') {
      const off = await this.prisma.user.updateMany({ where: { email: { endsWith: '@d2c.demo' }, active: true }, data: { active: false } }).catch(() => ({ count: 0 }));
      if (off.count) this.log.warn(`Real SMS sign-in is on: ${off.count} demo accounts were switched off`);
    }
  }

  /**
   * The demo sign-ins, shown on the sign-in pages while the site runs as a demo (codes on screen).
   * Nothing is returned once SMS codes are live.
   */
  private demoCache: { at: number; value: Awaited<ReturnType<AuthService['loadDemoLogins']>> } | null = null;

  /** Cached for a minute: a public page should not cost a password hash per visit. */
  async demoLogins() {
    if (this.demoCache && Date.now() - this.demoCache.at < 60_000) return this.demoCache.value;
    const value = await this.loadDemoLogins();
    this.demoCache = { at: Date.now(), value };
    return value;
  }

  private async loadDemoLogins() {
    if (!demoMode()) return { on: false as const };
    const team = await this.prisma.user.findMany({ where: { email: { endsWith: '@d2c.demo' }, active: true }, select: { name: true, email: true, role: true, passwordHash: true }, orderBy: { createdAt: 'asc' } });
    if (!team.length) return { on: false as const };
    const password = process.env.DEMO_PASSWORD ?? 'D2C@demo2026';
    const same = await verifyPassword(password, team[0].passwordHash);
    const order = await this.prisma.order.findFirst({
      where: { customerPhone: { not: '' }, shipments: { some: { isDemo: true, status: { in: ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'PICKED_UP', 'NDR'] } } } },
      orderBy: { createdAt: 'desc' },
      select: { orderNumber: true, customerPhone: true },
    });
    const vendor = await this.prisma.user.findFirst({ where: { role: 'VENDOR', active: true, phone: { startsWith: '98000000' } }, select: { phone: true, name: true } });
    const courier = await this.prisma.courierContact.findFirst({ where: { active: true, phone: { startsWith: '97000' } }, select: { phone: true, name: true, courierCode: true } });
    return {
      on: true as const,
      password: same ? password : null,
      team: team.map((u) => ({ name: u.name, email: u.email!, role: u.role })),
      customer: order ? { orderNumber: order.orderNumber, phone: order.customerPhone.replace(/\D/g, '').slice(-10) } : null,
      vendor: vendor?.phone ? { phone: vendor.phone, name: vendor.name } : null,
      courier: courier ? { phone: courier.phone, name: courier.name, courier: courier.courierCode } : null,
    };
  }

  async login(email: string, password: string, ip: string, now = new Date()) {
    const key = `${ip}:${email.toLowerCase()}`;
    if (!this.loginLimit.hit(key, now.getTime())) {
      throw new HttpException('Too many attempts. Try again in 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const account = `email:${email.toLowerCase()}`;
    const capped = await overCap(this.prisma, 'LOGIN_FAIL', account, now);
    if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const ok = await verifyPassword(password, user?.passwordHash);
    if (!user || !user.active || !ok) {
      await recordAttempt(this.prisma, 'LOGIN_FAIL', account, now);
      throw new UnauthorizedException('Email or password is wrong');
    }

    const bySms = process.env.OTP_DELIVERY === 'sms' && !!user.phone;
    return this.challenge(user.id, bySms ? `+91 ${user.phone.slice(0, 2)}••••••${user.phone.slice(-2)}` : maskEmail(user.email!), now, user.phone);
  }

  /**
   * Vendor partners sign in on their phone with mobile number + one-time code
   * (no password), from the link in their 9 am SMS.
   */
  async vendorLogin(phone: string, ip: string, now = new Date()) {
    if (!this.loginLimit.hit(`${ip}:${phone}`, now.getTime())) {
      throw new HttpException('Too many attempts. Try again in 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const user = await this.prisma.user.findFirst({ where: { phone, role: 'VENDOR', active: true } });
    if (!user) throw new UnauthorizedException('This number is not registered as a vendor. Ask D2C operations to add it.');
    // A vendor has no password, so the code is the only lock. Until SMS is connected the
    // code shows on screen, which is safe only for demo numbers, never for a real vendor's.
    if ((process.env.OTP_DELIVERY ?? 'demo') === 'demo' && !isDemoVendorPhone(phone)) {
      throw new HttpException('Vendor sign-in by SMS starts once SMS is connected. Until then, only demo vendor numbers can sign in.', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return this.challenge(user.id, `+91 ${phone.slice(0, 2)}••••••${phone.slice(-2)}`, now, phone, demoMode());
  }

  /**
   * Courier staff (pickup lead, hub, account manager) sign in to the partner app
   * with the mobile number our team saved in Settings → Courier contacts.
   * Their login is made the first time they sign in.
   */
  async partnerLogin(phone: string, ip: string, now = new Date()) {
    if (!this.loginLimit.hit(`${ip}:${phone}`, now.getTime())) {
      throw new HttpException('Too many attempts. Try again in 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const contact = await this.prisma.courierContact.findFirst({ where: { phone, active: true }, orderBy: { createdAt: 'asc' } });
    if (!contact) throw new UnauthorizedException('This number is not on our courier contact list. Ask D2C operations to add it.');
    if ((process.env.OTP_DELIVERY ?? 'demo') === 'demo' && !isDemoPartnerPhone(phone)) {
      throw new HttpException('Sign-in by SMS starts once SMS is connected. Until then, only demo numbers can sign in.', HttpStatus.SERVICE_UNAVAILABLE);
    }
    let user = await this.prisma.user.findUnique({ where: { brandId_phone: { brandId: contact.brandId, phone } } });
    if (user && user.role !== 'COURIER') throw new UnauthorizedException('This number belongs to a team or vendor login. Use that sign-in.');
    if (!user) {
      user = await this.prisma.user.create({
        data: { brandId: contact.brandId, name: contact.name, phone, role: 'COURIER', courierCode: contact.courierCode, createdAt: now },
      });
    } else if (!user.active) {
      throw new UnauthorizedException('This login is switched off. Ask D2C operations.');
    }
    return this.challenge(user.id, `+91 ${phone.slice(0, 2)}••••••${phone.slice(-2)}`, now, phone, demoMode());
  }

  private async challenge(userId: string, sentTo: string, now: Date, phone?: string | null, demoLogin = false) {
    if (demoMode() && !demoLogin && !screenCodesForEveryone()) {
      const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      if (!isDemoEmail(u?.email)) {
        throw new HttpException('Sign-in codes go by SMS, which is not connected yet. Until then only the demo accounts can sign in. Ask the admin to connect SMS.', HttpStatus.SERVICE_UNAVAILABLE);
      }
    }
    // A real SMS costs money: capped per login and per phone, whatever IP asks.
    if (realSms()) {
      for (const key of [`user:${userId}`, ...(phone ? [`phone:${phone}`] : [])]) {
        const capped = await overCap(this.prisma, 'OTP_SEND', key, now);
        if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
      }
      await recordAttempt(this.prisma, 'OTP_SEND', `user:${userId}`, now);
      if (phone) await recordAttempt(this.prisma, 'OTP_SEND', `phone:${phone}`, now);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = await this.prisma.loginChallenge.create({
      data: { userId, codeHash: 'pending', expiresAt: new Date(now.getTime() + OTP_MINUTES * 60_000), createdAt: now },
    });
    await this.prisma.loginChallenge.update({ where: { id: challenge.id }, data: { codeHash: hashCode(challenge.id, code) } });
    const demo = (process.env.OTP_DELIVERY ?? 'demo') === 'demo';
    if (demo) this.log.log(`Demo sign-in code for ${sentTo}: ${code}`);
    else {
      // The code goes straight to the phone, never through the queue, and is never stored in plain text.
      const r = phone ? await sendSms(phone, `${code} is your D2C Logistics sign-in code. It expires in ${OTP_MINUTES} minutes. Do not share it.`, 'OTP') : { ok: false, error: 'No mobile number on this login' };
      if (!r.ok) throw new HttpException(`Could not send the sign-in code: ${r.error}. Ask the admin to check the mobile number or SMS setup.`, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return { challengeId: challenge.id, sentTo, expiresInMinutes: OTP_MINUTES, ...(demo ? { demoCode: code } : {}) };
  }

  /** Change your own password: the current one must be right. */
  async changePassword(userId: string, current: string, next: string, now = new Date()) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifyPassword(current, user.passwordHash))) throw new UnauthorizedException('Current password is wrong');
    await this.setPassword(user.brandId, userId, userId, next, now);
    // Signed out everywhere else; this browser gets a fresh session.
    return { ok: true, token: createSessionToken(userId, new Date(now.getTime() + 1)) };
  }

  /** An admin sets a new password for a team member (e.g. a forgotten one). */
  async resetPassword(admin: { id: string; role: string; brandId: string }, userId: string, next: string, now = new Date()) {
    if (admin.role !== 'ADMIN') throw new UnauthorizedException('Only an admin can reset passwords');
    const user = await this.prisma.user.findFirst({ where: { id: userId, brandId: admin.brandId } });
    if (!user) throw new UnauthorizedException('Unknown team member');
    await this.setPassword(admin.brandId, admin.id, userId, next, now);
    return { ok: true, name: user.name };
  }

  private async setPassword(brandId: string, actorId: string, userId: string, next: string, now: Date) {
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next), passwordChangedAt: now } });
    await this.prisma.auditLog.create({ data: { brandId, actorId, action: 'PASSWORD_CHANGED', entityType: 'User', entityId: userId, createdAt: now } });
  }

  async verify(challengeId: string, code: string, now = new Date()) {
    const c = await this.prisma.loginChallenge.findUnique({ where: { id: challengeId }, include: { user: true } });
    if (!c || c.usedAt || c.expiresAt < now || c.attempts >= OTP_MAX_TRIES) {
      throw new UnauthorizedException('This code has expired. Sign in again.');
    }
    const capped = await overCap(this.prisma, 'OTP_FAIL', `user:${c.userId}`, now);
    if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
    if (hashCode(c.id, code) !== c.codeHash) {
      await recordAttempt(this.prisma, 'OTP_FAIL', `user:${c.userId}`, now);
      await this.prisma.loginChallenge.update({ where: { id: c.id }, data: { attempts: { increment: 1 } } });
      const left = OTP_MAX_TRIES - c.attempts - 1;
      throw new UnauthorizedException(left > 0 ? `Wrong code. ${left} tries left.` : 'Wrong code. Sign in again.');
    }
    await this.prisma.$transaction([
      this.prisma.loginChallenge.update({ where: { id: c.id }, data: { usedAt: now } }),
      this.prisma.user.update({ where: { id: c.userId }, data: { lastLoginAt: now } }),
      this.prisma.auditLog.create({
        data: { brandId: c.user.brandId, actorId: c.userId, action: 'SIGNED_IN', entityType: 'User', entityId: c.userId, createdAt: now },
      }),
    ]);
    return { token: createSessionToken(c.userId, now), user: { name: c.user.name, role: c.user.role } };
  }
}
