import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { llmExplain } from '../agent/llm.js';
import { RoomService } from '../agent/room.service.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { BrandService } from '../common/brand.service.js';
import { codAdvanceFor } from '../common/cod-advance.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PickupsService } from '../pickups/pickups.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShipmentsService } from '../shipments/shipments.service.js';
import { type Cause, rankCause, type Signals } from './rank.js';
import { causeLabel, causeOf, groupScanCases, MIN_SCAN_CASES, SCAN_TYPES, type ScanCase } from './scan-incidents.js';
import { plainStatus } from '../common/plain-status.js';
import { groupOf, OUTCOMES } from '../issues/issue-rules.js';
import { diagnoseGateways, type GatewayEvent, gatewayRecovered, WINDOW_MIN } from '../payments/gateway.js';

const HOUR = 3600_000;
/** Parcels waiting at one vendor with one courier before they count as one incident. */
const MIN_PARCELS = 3;
/** A parcel not picked up within this long after booking is stuck. */
const STUCK_HOURS = 24;
/** How long a fix has to show in the scans before it counts as failed. */
const VERIFY_HOURS = 4;
const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

type Actor = { id: string; name: string };

/**
 * Many stuck parcels, one cause, one fix that is checked. Every few minutes it
 * groups the parcels stuck at one vendor with one courier, ranks the likely
 * cause from the evidence (rules decide, the AI explains), measures what is
 * held up, and offers one allowed fix. A person approves it; the scans then
 * decide whether it worked: Resolved, or Escalated, never a false "done".
 */
@Injectable()
export class IncidentsService {
  private readonly log = new Logger(IncidentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly pickups: PickupsService,
    private readonly room: RoomService,
    private readonly alerts: AlertsService,
    private readonly shipments: ShipmentsService,
  ) {}

  async run(now = new Date()) {
    const detected = await this.detect(now);
    const gateways = await this.detectGateways(now);
    const scans = await this.detectScans(now);
    const verified = await this.verify(now);
    const gatewaysVerified = await this.verifyGateways(now);
    const scansVerified = await this.verifyScans(now);
    return { detected, gateways, scans, verified, gatewaysVerified, scansVerified };
  }

  // ---------- Payments: one gateway down, or the checkout broken ----------

  private async paymentEvents(brandId: string, from: Date, to: Date, gateway?: string): Promise<GatewayEvent[]> {
    const rows = await this.prisma.payment.findMany({
      where: { brandId, gateway: gateway ? gateway : { not: null }, paidAt: { gte: from, lte: to } },
      select: { gateway: true, status: true, errorCode: true, amount: true, paidAt: true },
    });
    return rows.map((r) => ({ gateway: r.gateway!, status: r.status, errorCode: r.errorCode, amount: Number(r.amount), at: r.paidAt }));
  }

  /** Every minute: the last window of payments, per gateway. One incident per cause, never one per failed payment. */
  async detectGateways(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    // Failures from before the last gateway incident closed were already handled: never raise them twice.
    const closed = await this.prisma.incident.findFirst({ where: { brandId, kind: 'GATEWAY', resolvedAt: { not: null } }, orderBy: { resolvedAt: 'desc' } });
    const windowStart = now.getTime() - WINDOW_MIN() * 60_000;
    const from = new Date(Math.max(windowStart, closed?.resolvedAt?.getTime() ?? 0));
    const events = await this.paymentEvents(brandId, from, now);
    // Customers saying the payment failed, in the same window: a second, independent sign.
    const tickets = await this.prisma.issueEvent.count({
      where: { actorParty: 'CUSTOMER', createdAt: { gte: from, lte: now }, body: { contains: 'pay', mode: 'insensitive' }, flag: { brandId } },
    });
    const d = diagnoseGateways(events, tickets);
    const open = await this.prisma.incident.findMany({ where: { brandId, kind: 'GATEWAY', status: 'OPEN' } });
    // A gateway incident whose failures stopped before anyone acted: it recovered by itself, and the data says so.
    for (const inc of open) {
      const key = d ? (d.cause === 'GATEWAY_DOWN' ? `gateway:${d.gateway}` : 'gateway:CHECKOUT') : null;
      if (key === inc.key || now.getTime() - inc.createdAt.getTime() < WINDOW_MIN() * 60_000) continue;
      const after = await this.paymentEvents(brandId, new Date(now.getTime() - WINDOW_MIN() * 60_000), now, inc.subject ?? undefined);
      const r = gatewayRecovered(after);
      if (r.recovered) {
        await this.prisma.incident.update({ where: { id: inc.id }, data: { status: 'RESOLVED', resolvedAt: now, result: `Recovered by itself before any fix: ${r.ok} of ${r.tried} payments succeeded in the last ${WINDOW_MIN()} min.` } });
      }
    }
    if (!d) return 0;
    const key = d.cause === 'GATEWAY_DOWN' ? `gateway:${d.gateway}` : 'gateway:CHECKOUT';
    const current = await this.prisma.incident.findFirst({ where: { brandId, key, status: { in: ['OPEN', 'VERIFYING'] } } });
    const title = d.cause === 'GATEWAY_DOWN' ? `${d.gateway} failing: ${d.failed} of ${d.attempts} payments in ${WINDOW_MIN()} min` : `Checkout failing on every gateway: ${d.failed} of ${d.attempts} payments`;
    const action =
      d.cause === 'CHECKOUT_BROKEN'
        ? 'No gateway switch: every gateway is failing, so check the store checkout (recent change, plugin or theme). Approve to start the recovery check.'
        : d.backup
          ? `Switch checkout payments from ${d.gateway} to ${d.backup}`
          : `Pause ${d.gateway} and turn on another gateway in the store (none is working right now)`;
    const data = {
      title,
      cause: d.cause,
      confidence: d.confidence,
      evidence: d.evidence.map((text) => ({ text, points: 1, for: d.cause })) as unknown as Prisma.InputJsonValue,
      valueHeld: d.valueFailed,
      action,
      data: { backup: d.backup, attempts: d.attempts, failed: d.failed } as Prisma.InputJsonValue,
    };
    if (current) {
      if (current.status === 'OPEN') await this.prisma.incident.update({ where: { id: current.id }, data });
      return 0;
    }
    const explain = await llmExplain(`Payment incident: ${title}. Likely cause: ${d.cause === 'GATEWAY_DOWN' ? `${d.gateway} is down` : 'the checkout is broken'} (confidence ${d.confidence}). Evidence: ${d.evidence.join('; ')}. Payments failed worth ${money(d.valueFailed)}. Proposed fix: ${action}.`).catch(() => null);
    const inc = await this.prisma.incident.create({
      data: { ...data, brandId, key, kind: 'GATEWAY', subject: d.gateway, shipmentIds: [], parcels: 0, codAtRisk: 0, explain, createdAt: now },
    });
    const people = await this.prisma.user.findMany({ where: { brandId, role: { in: ['ADMIN', 'OPS'] }, active: true } });
    for (const u of people) {
      await this.alerts.send({ brandId, userId: u.id, channel: 'APP', to: u.name, kind: 'GATEWAY_INCIDENT', title: `Payments failing: ${title}`, body: `${action}. Confidence: ${d.confidence.replace('_', ' ').toLowerCase()}.`, link: `/incidents?i=${inc.id}`, dedupeKey: `gw-inc:${inc.id}:${u.id}`, now });
    }
    return 1;
  }

  /** The new payments decide: enough of them succeeding again is Resolved; no recovery in the window is Escalated. */
  async verifyGateways(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const checking = await this.prisma.incident.findMany({ where: { brandId, kind: 'GATEWAY', status: 'VERIFYING' } });
    let n = 0;
    for (const inc of checking) {
      const after = await this.paymentEvents(brandId, inc.approvedAt ?? inc.createdAt, now);
      const r = gatewayRecovered(after);
      if (r.recovered) {
        await this.prisma.incident.update({ where: { id: inc.id }, data: { status: 'RESOLVED', resolvedAt: now, result: `${inc.result ?? ''} Verified: ${r.ok} of ${r.tried} new payments succeeded after the fix.`.trim() } });
        n++;
      } else if (inc.verifyBy && now > inc.verifyBy) {
        const why = r.tried ? `only ${r.ok} of ${r.tried} new payments succeeded` : 'no new payments came in to prove it';
        await this.prisma.incident.update({ where: { id: inc.id }, data: { status: 'ESCALATED', resolvedAt: now, result: `${inc.result ?? ''} Not fixed: ${why}. Escalated to the founder.`.trim() } });
        const founder = await this.prisma.user.findFirst({ where: { brandId, role: 'ADMIN', active: true }, orderBy: { createdAt: 'asc' } });
        if (founder) await this.alerts.send({ brandId, userId: founder.id, channel: 'APP', to: founder.name, kind: 'INCIDENT_ESCALATED', title: `Payment fix did not work: ${inc.title}`, body: why, link: `/incidents?i=${inc.id}`, dedupeKey: `inc-esc:${inc.id}`, now });
        n++;
      }
    }
    return n;
  }

  /** Runs the approved gateway switch: through the store's switch hook when one is set, else as a clear step for the team. */
  private async approveGateway(id: string, actor: Actor, now: Date) {
    const brandId = await this.brands.currentBrandId();
    const inc = await this.prisma.incident.findUniqueOrThrow({ where: { id } });
    const backup = (inc.data as { backup?: string | null } | null)?.backup ?? null;
    let result: string;
    if (inc.cause === 'GATEWAY_DOWN' && backup && process.env.GATEWAY_SWITCH_URL) {
      const res = await fetch(process.env.GATEWAY_SWITCH_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': `switch:${id}`, 'x-switch-token': process.env.GATEWAY_SWITCH_TOKEN ?? '' },
        body: JSON.stringify({ incidentId: id, from: inc.subject, to: backup, approvedBy: actor.name }),
        signal: AbortSignal.timeout(15_000),
      }).catch((e: Error) => ({ ok: false, status: 0, statusText: e.message }) as Response);
      if (!res.ok) {
        await this.prisma.incident.update({ where: { id }, data: { status: 'ESCALATED', resolvedAt: now, result: `The store did not accept the switch (${res.status} ${res.statusText}). Switch to ${backup} by hand now.` } });
        return;
      }
      result = `Approved by ${actor.name}: checkout switched from ${inc.subject} to ${backup}.`;
    } else if (inc.cause === 'GATEWAY_DOWN' && backup) {
      result = `Approved by ${actor.name}: switch checkout from ${inc.subject} to ${backup} in the store's payment settings now (no switch hook is set up).`;
    } else {
      result = `Approved by ${actor.name}: ${inc.action}`;
    }
    const verifyBy = new Date(now.getTime() + Number(process.env.GATEWAY_VERIFY_MIN ?? 30) * 60_000);
    await this.prisma.incident.update({ where: { id }, data: { verifyBy, result: `${result} Checking new payments until ${verifyBy.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}.` } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id, action: 'GATEWAY_FIX_APPROVED', entityType: 'Incident', entityId: id, after: { from: inc.subject, to: backup, cause: inc.cause, hook: !!process.env.GATEWAY_SWITCH_URL } } });
  }

  /** Undo an approved gateway switch: the hook is called with the gateways reversed, and the incident is reopened. */
  async undo(id: string, actor: Actor) {
    const brandId = await this.brands.currentBrandId();
    const inc = await this.prisma.incident.findFirst({ where: { id, brandId, kind: 'GATEWAY', status: { in: ['VERIFYING', 'ESCALATED'] }, approvedAt: { not: null } } });
    if (!inc) throw new BadRequestException('Only an approved gateway fix can be undone');
    const backup = (inc.data as { backup?: string | null } | null)?.backup ?? null;
    if (process.env.GATEWAY_SWITCH_URL && backup) {
      await fetch(process.env.GATEWAY_SWITCH_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': `undo:${id}`, 'x-switch-token': process.env.GATEWAY_SWITCH_TOKEN ?? '' },
        body: JSON.stringify({ incidentId: id, from: backup, to: inc.subject, approvedBy: actor.name }),
        signal: AbortSignal.timeout(15_000),
      }).catch(() => null);
    }
    await this.prisma.incident.update({ where: { id }, data: { status: 'OPEN', approvedAt: null, approvedBy: null, verifyBy: null, resolvedAt: null, result: `Undone by ${actor.name}${backup ? `: back on ${inc.subject}` : ''}.` } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id, action: 'GATEWAY_FIX_UNDONE', entityType: 'Incident', entityId: id, after: { to: inc.subject } } });
    return this.detail(id);
  }

  // ---------- Find ----------

  async detect(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const stuck = await this.prisma.shipment.findMany({
      where: { brandId, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, OR: [{ createdAt: { lt: new Date(now.getTime() - STUCK_HOURS * HOUR) } }, { pickup: { status: 'MISSED' } }] },
      include: { order: { include: { pickupWarehouse: true } }, pickup: true, courier: true, redFlags: { where: { resolvedAt: null }, select: { id: true, reminderCount: true, promisesBroken: true, events: { where: { actorName: 'Proof agent' }, select: { body: true } } } } },
    });
    const groups = new Map<string, typeof stuck>();
    for (const s of stuck) {
      const k = `${s.courierCode}:${s.order.pickupWarehouseId}`;
      groups.set(k, [...(groups.get(k) ?? []), s]);
    }
    let n = 0;
    for (const [key, list] of groups) {
      if (list.length < MIN_PARCELS) continue;
      const open = await this.prisma.incident.findFirst({ where: { brandId, key, status: { in: ['OPEN', 'VERIFYING'] } } });
      if (open?.status === 'VERIFYING') continue;
      const wh = list[0].order.pickupWarehouse;
      const pickupIds = [...new Set(list.map((s) => s.pickupId).filter(Boolean) as string[])];
      const pickupFlags = pickupIds.length ? await this.prisma.redFlag.findMany({ where: { brandId, pickupId: { in: pickupIds }, resolvedAt: null }, select: { reminderCount: true, promisesBroken: true, events: { where: { actorName: 'Proof agent' }, select: { body: true } } } }) : [];
      const flags = [...list.flatMap((s) => s.redFlags), ...pickupFlags];
      const sig: Signals = {
        parcels: list.length,
        packed: list.filter((s) => s.packedAt).length,
        missedSlots: new Set(list.filter((s) => s.pickup?.status === 'MISSED').map((s) => s.pickupId)).size,
        confirmedSlots: new Set(list.filter((s) => s.pickup?.status === 'CONFIRMED').map((s) => s.pickupId)).size,
        oldestHours: Math.max(...list.map((s) => (now.getTime() - s.createdAt.getTime()) / HOUR)),
        remindersIgnored: flags.reduce((a, f) => a + f.reminderCount, 0),
        promisesBroken: flags.reduce((a, f) => a + f.promisesBroken, 0),
        claimsRejected: flags.reduce((a, f) => a + f.events.filter((e) => /Claim rejected/.test(e.body)).length, 0),
        courierHealthyElsewhere:
          (await this.prisma.trackingEvent.count({ where: { status: 'PICKED_UP', occurredAt: { gte: new Date(now.getTime() - 48 * HOUR) }, shipment: { brandId, courierCode: list[0].courierCode, order: { pickupWarehouseId: { not: wh.id } } } } })) > 0,
      };
      const r = rankCause(sig);
      const value = list.reduce((a, s) => a + Number(s.order.orderValue), 0);
      const cod = list.reduce((a, s) => a + Number(s.order.codAmount), 0);
      const courier = list[0].courier.name;
      const title = `${courier} at ${wh.name}: ${list.length} parcels not picked up`;
      const action =
        r.cause === 'VENDOR_NOT_PACKED'
          ? `Move the pickup to the next slot and ask ${wh.name} to pack and mark ready`
          : `Move all ${list.length} parcels to the most reliable other courier, at the earliest slot it can confirm`;
      const data = {
        title,
        cause: r.cause,
        confidence: r.confidence,
        evidence: r.evidence as unknown as Prisma.InputJsonValue,
        shipmentIds: list.map((s) => s.id),
        parcels: list.length,
        valueHeld: value,
        codAtRisk: cod,
        action,
      };
      if (open) {
        if (open.parcels !== list.length || open.cause !== r.cause) await this.prisma.incident.update({ where: { id: open.id }, data });
        continue;
      }
      const explain = await llmExplain(`Incident: ${title}. Likely cause: ${r.label} (confidence ${r.confidence}). Evidence: ${r.evidence.map((e) => e.text).join('; ')}. Held up: ${money(value)}, COD ${money(cod)}. Proposed fix: ${action}.`).catch(() => null);
      const inc = await this.prisma.incident.create({ data: { ...data, brandId, key, courierCode: list[0].courierCode, warehouseId: wh.id, explain, createdAt: now } });
      await this.room.note(brandId, list[0].courierCode, 'CLOCK', `Incident: ${list.length} parcels at ${wh.name} not picked up. Likely cause: ${r.label.toLowerCase()}. ${money(value)} held up. A fix is waiting for approval.`, {
        reason: r.evidence.map((e) => e.text).join(' '),
        confidence: r.confidence,
        at: now,
        key: `inc:${inc.id}:open`,
      });
      n++;
    }
    return n;
  }

  // ---------- H1: parcels stuck the same way in transit, one incident per cause ----------

  async detectScans(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const flags = await this.prisma.redFlag.findMany({
      where: { brandId, resolvedAt: null, type: { in: SCAN_TYPES }, shipmentId: { not: null } },
      include: { shipment: { include: { order: true, courier: true, events: { orderBy: { occurredAt: 'desc' }, take: 1, select: { statusCode: true } } } } },
    });
    const cases: ScanCase[] = flags.map((f) => ({ id: f.id, type: f.type, createdAt: f.createdAt, courierCode: f.shipment!.courierCode, pincode: f.shipment!.order.pincode, code: f.shipment!.failReason ?? f.shipment!.events[0]?.statusCode ?? null }));
    const byId = new Map(flags.map((f) => [f.id, f]));
    const openInc = await this.prisma.incident.findMany({ where: { brandId, kind: 'SCAN', status: { in: ['OPEN', 'VERIFYING'] } } });
    const byCause = new Map(openInc.map((i) => [i.key, i]));
    let n = 0;
    // A case whose cause already has an open incident joins it, whatever the window.
    for (const c of cases) {
      const inc = byCause.get(causeOf(c));
      if (inc && byId.get(c.id)!.incidentId !== inc.id) {
        await this.prisma.redFlag.update({ where: { id: c.id }, data: { incidentId: inc.id } });
        byId.get(c.id)!.incidentId = inc.id;
      }
    }
    for (const list of groupScanCases(cases.filter((c) => !byCause.has(causeOf(c)) && !byId.get(c.id)!.incidentId)).values()) {
      if (list.length < MIN_SCAN_CASES) continue;
      const key = causeOf(list[0]);
      if (byCause.has(key)) continue;
      const fl = list.map((c) => byId.get(c.id)!);
      const ships = fl.map((f) => f.shipment!);
      const label = causeLabel(list[0].code, list[0].type);
      const courier = ships[0].courier.name;
      const area = `${list[0].pincode.slice(0, 3)}xxx`;
      const value = ships.reduce((a, s) => a + Number(s.order.orderValue), 0);
      const cod = ships.reduce((a, s) => a + (s.order.paymentMode === 'COD' ? Number(s.order.codAmount) : 0), 0);
      const sameType = list.every((c) => c.type === list[0].type);
      const evidence = [
        { text: `${list.length} parcels with ${courier} to PIN area ${area} show the same problem: ${label.toLowerCase()}.`, points: 3, for: 'SAME_PROBLEM' },
        { text: `All ${list.length} cases opened within 6 hours of each other.`, points: 2, for: 'SAME_PROBLEM' },
        ...(sameType ? [{ text: 'Every case is the same kind, so one cause is likely.', points: 1, for: 'SAME_PROBLEM' }] : []),
      ];
      const title = `${courier}, PIN area ${area}: ${list.length} parcels · ${label}`;
      const inc = await this.prisma.incident.create({
        data: {
          brandId, key, kind: 'SCAN', courierCode: list[0].courierCode, subject: label, title, cause: 'SAME_PROBLEM',
          confidence: list.length >= 5 && sameType ? 'HIGH' : 'MEDIUM', evidence, shipmentIds: ships.map((s) => s.id), parcels: list.length,
          valueHeld: value, codAtRisk: cod, action: `Ask ${courier} about all ${list.length} parcels in one message in its group, with every AWB, and hold the answers to the clock`, createdAt: now,
        },
      });
      await this.prisma.redFlag.updateMany({ where: { id: { in: list.map((c) => c.id) } }, data: { incidentId: inc.id } });
      byCause.set(key, inc);
      n++;
    }
    // Keep each open incident's parcels and money in step with its cases.
    for (const inc of byCause.values()) {
      const fl = await this.prisma.redFlag.findMany({ where: { incidentId: inc.id }, include: { shipment: { include: { order: true } } } });
      const ids = [...new Set(fl.map((f) => f.shipmentId!).filter(Boolean))];
      if (ids.length !== inc.parcels) {
        await this.prisma.incident.update({
          where: { id: inc.id },
          data: { shipmentIds: ids, parcels: ids.length, valueHeld: fl.reduce((a, f) => a + Number(f.shipment?.order.orderValue ?? 0), 0), codAtRisk: fl.reduce((a, f) => a + (f.shipment?.order.paymentMode === 'COD' ? Number(f.shipment.order.codAmount) : 0), 0) },
        });
      }
    }
    return n;
  }

  /** H5: one button chases every parcel of the incident: one numbered message in the courier's group (the autopilot batches the asks). */
  private async approveScans(id: string, actor: Actor, now: Date) {
    const brandId = await this.brands.currentBrandId();
    const inc = await this.prisma.incident.findUniqueOrThrow({ where: { id } });
    const open = await this.prisma.redFlag.findMany({ where: { incidentId: id, resolvedAt: null } });
    for (const f of open) {
      await this.prisma.redFlag.update({ where: { id: f.id }, data: { waitingOn: 'COURIER', waitingSince: now, reminderCount: 0, lastReminderAt: null, dueAt: new Date(now.getTime() + 24 * HOUR) } });
      await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'ASK', actorName: 'D2C Logistics', actorParty: 'SYSTEM', body: `Part of incident "${inc.title}", fix approved by ${actor.name}.`, createdAt: now } });
    }
    const verifyBy = new Date(now.getTime() + 24 * HOUR);
    await this.prisma.incident.update({ where: { id }, data: { verifyBy, result: `Approved by ${actor.name}: ${open.length} parcels asked about in one message in the courier's group. It counts as fixed when every case is closed by a scan or an answer by ${verifyBy.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.` } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id, action: 'INCIDENT_FIX_APPROVED', entityType: 'Incident', entityId: id, after: { cases: open.length, kind: 'SCAN' } } });
  }

  async verifyScans(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const checking = await this.prisma.incident.findMany({ where: { brandId, kind: 'SCAN', status: { in: ['OPEN', 'VERIFYING'] } } });
    let n = 0;
    for (const inc of checking) {
      const [all, open] = await Promise.all([this.prisma.redFlag.count({ where: { incidentId: inc.id } }), this.prisma.redFlag.count({ where: { incidentId: inc.id, resolvedAt: null } })]);
      if (all && !open) {
        await this.prisma.incident.update({ where: { id: inc.id }, data: { status: 'RESOLVED', resolvedAt: now, result: `${inc.result ?? ''} Verified: all ${all} cases closed.`.trim() } });
        n++;
      } else if (inc.status === 'VERIFYING' && inc.verifyBy && now > inc.verifyBy) {
        await this.prisma.incident.update({ where: { id: inc.id }, data: { status: 'ESCALATED', resolvedAt: now, result: `${inc.result ?? ''} Not fixed: ${open} of ${all} cases still open by the deadline. Escalated.`.trim() } });
        const founder = await this.prisma.user.findFirst({ where: { brandId, role: 'ADMIN', active: true }, orderBy: { createdAt: 'asc' } });
        if (founder) await this.alerts.send({ brandId, userId: founder.id, channel: 'APP', to: founder.name, kind: 'INCIDENT_ESCALATED', title: `Fix did not work: ${inc.title}`, body: `${open} of ${all} cases still open after the approved chase.`, link: `/incidents/${inc.id}`, dedupeKey: `inc-esc:${inc.id}`, now });
        n++;
      }
    }
    return n;
  }

  /** Closing an incident closes every case in it, with the same outcome. */
  async close(id: string, outcome: string, actor: Actor, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const inc = await this.prisma.incident.findFirst({ where: { id, brandId, kind: 'SCAN', status: { in: ['OPEN', 'VERIFYING'] } } });
    if (!inc) throw new BadRequestException('Only an open transit incident can be closed this way');
    const open = await this.prisma.redFlag.findMany({ where: { incidentId: id, resolvedAt: null }, select: { id: true, type: true } });
    // The same outcome list as closing one case, so the reports count it the same way.
    const allowed = [...new Set(open.flatMap((f) => OUTCOMES[groupOf(f.type)]))];
    if (open.length && !allowed.includes(outcome)) throw new BadRequestException(`Pick what actually solved it: ${allowed.join(', ')}`);
    // Same proof rule as one case: "Delivered" needs a delivered scan on every parcel still open.
    if (['Delivered', 'Delivered after address fix', 'Customer received it'].includes(outcome)) {
      const notYet = await this.prisma.redFlag.count({ where: { id: { in: open.map((f) => f.id) }, shipment: { status: { not: 'DELIVERED' } } } });
      if (notYet) throw new BadRequestException(`${notYet} of these parcels have no delivered scan yet. Their cases close by themselves when the courier scans them delivered.`);
    }
    await this.prisma.redFlag.updateMany({ where: { id: { in: open.map((f) => f.id) } }, data: { resolvedAt: now, actedAt: now, outcome, note: `${outcome} · incident closed by ${actor.name}` } });
    for (const f of open) await this.prisma.issueEvent.create({ data: { flagId: f.id, kind: 'RESOLVED', actorId: actor.id, actorName: actor.name, actorParty: 'OURS', body: `Closed with its incident: ${outcome}`, createdAt: now } });
    await this.prisma.incident.update({ where: { id }, data: { status: 'RESOLVED', resolvedAt: now, result: `${inc.result ?? ''} Closed by ${actor.name}: ${outcome}. ${open.length} cases closed with it.`.trim() } });
    return this.detail(id);
  }

  /**
   * H6: incident → parcels → each scan with the courier's original message, where it came from
   * (webhook, pull, chat, nightly check) and when it reached us. The scans that explain the
   * current status come first; the rest follow, newest first.
   */
  async drill(id: string) {
    const brandId = await this.brands.currentBrandId();
    const inc = await this.prisma.incident.findFirst({ where: { id, brandId } });
    if (!inc) throw new NotFoundException('Incident not found');
    return { id: inc.id, title: inc.title, parcels: await Promise.all(inc.shipmentIds.map((sid) => this.scansOf(sid, brandId))) };
  }

  async scansOf(shipmentId: string, brandId?: string) {
    const b = brandId ?? (await this.brands.currentBrandId());
    const s = await this.prisma.shipment.findFirst({ where: { id: shipmentId, brandId: b }, include: { order: true, courier: true, events: { orderBy: { occurredAt: 'desc' } } } });
    if (!s) throw new NotFoundException('Parcel not found');
    const rawIds = [...new Set(s.events.map((e) => e.rawId).filter((x): x is string => !!x))];
    const raws = rawIds.length ? await this.prisma.carrierEventRaw.findMany({ where: { id: { in: rawIds } }, select: { id: true, payload: true, signed: true, seenCount: true } }) : [];
    const raw = new Map(raws.map((r) => [r.id, r]));
    const current = s.events.find((e) => e.status === s.status && !e.late) ?? s.events.find((e) => e.status === s.status);
    const explains = (e: (typeof s.events)[number]) => e.id === current?.id || e.late || (e.lagMs ?? 0) > 6 * HOUR;
    const SOURCE: Record<string, string> = { WEBHOOK: 'Courier pushed it', API_PULL: 'We asked the courier', RECON: 'Nightly check', DEMO: 'Demo courier', CHAT: 'Courier group chat', MANUAL: 'Entered by our team' };
    const rows = s.events.map((e) => ({
      id: e.id,
      status: e.status,
      plain: plainStatus(e.status, { statusCode: e.statusCode, remark: e.remark, reason: e.id === current?.id ? s.failReason : null }).label,
      courierCode: e.statusCode,
      remark: e.remark,
      place: e.location,
      at: e.occurredAt,
      reachedUs: e.receivedAt,
      lagMinutes: e.lagMs === null ? null : Math.round(e.lagMs / 60_000),
      late: e.late,
      source: (e.source ? SOURCE[e.source] : null) ?? e.source ?? 'Unknown',
      original: e.rawId ? (raw.get(e.rawId)?.payload ?? null) : null,
      signed: e.rawId ? (raw.get(e.rawId)?.signed ?? false) : false,
      repeats: e.rawId ? Math.max(0, (raw.get(e.rawId)?.seenCount ?? 1) - 1) : 0,
      explains: explains(e),
    }));
    return {
      id: s.id, awb: s.awb, orderNumber: s.order.orderNumber, courier: s.courier.name, status: s.status,
      plain: plainStatus(s.status, { statusCode: current?.statusCode, remark: current?.remark, reason: s.failReason }),
      scans: [...rows.filter((r) => r.explains), ...rows.filter((r) => !r.explains)],
    };
  }

  // ---------- Fix, with a person's approval ----------

  async approve(id: string, actor: Actor, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    // Claim it first, so a double click cannot run the fix twice.
    const claimed = await this.prisma.incident.updateMany({ where: { id, brandId, status: 'OPEN' }, data: { status: 'VERIFYING', approvedBy: actor.name, approvedAt: now } });
    if (!claimed.count) throw new BadRequestException('This incident is not waiting for approval');
    const inc = await this.prisma.incident.findUniqueOrThrow({ where: { id } });
    if (inc.kind === 'GATEWAY') {
      await this.approveGateway(id, actor, now);
      return this.detail(id);
    }
    if (inc.kind === 'SCAN') {
      await this.approveScans(id, actor, now);
      return this.detail(id);
    }
    const ships = await this.prisma.shipment.findMany({ where: { id: { in: inc.shipmentIds }, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } }, select: { pickupId: true } });
    const pickupIds = [...new Set(ships.map((s) => s.pickupId).filter(Boolean) as string[])];
    const done: string[] = [];
    const failed: string[] = [];
    for (const pid of pickupIds) {
      try {
        if (inc.cause === 'VENDOR_NOT_PACKED') {
          const r = await this.pickups.postpone(pid, `Incident fix approved by ${actor.name}`, actor, now);
          done.push(`moved to ${r.movedTo}`);
        } else {
          const r = await this.pickups.switchCourier(pid, `Incident fix approved by ${actor.name}`, actor, now);
          done.push(`${r.from} → ${r.to}, ${r.slot}`);
        }
      } catch (e) {
        failed.push((e as Error).message);
      }
    }
    if (!done.length) {
      await this.prisma.incident.update({ where: { id }, data: { status: 'ESCALATED', result: `The fix could not run: ${failed.join('; ') || 'nothing left to move'}`, resolvedAt: now } });
      return this.detail(id);
    }
    const verifyBy = new Date(now.getTime() + VERIFY_HOURS * HOUR);
    const result = `Approved by ${actor.name}. ${done.join('; ')}.${failed.length ? ` Not moved: ${failed.join('; ')}.` : ''} Checking the pickup scans until ${verifyBy.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}.`;
    await this.prisma.incident.update({ where: { id }, data: { verifyBy, result } });
    await this.prisma.auditLog.create({ data: { brandId, actorId: actor.id, action: 'INCIDENT_FIX_APPROVED', entityType: 'Incident', entityId: id, after: { action: inc.action, done, failed } } });
    await this.room.note(brandId, inc.courierCode!, 'CLOCK', `Fix approved by ${actor.name}: ${done.join('; ')}. It counts as fixed only when the pickup scans arrive by ${verifyBy.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}.`, { at: now, key: `inc:${id}:approved` });
    return this.detail(id);
  }

  /** The scans decide: every parcel picked up in time is Resolved; anything less after the window is Escalated. */
  async verify(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const checking = await this.prisma.incident.findMany({ where: { brandId, kind: 'PICKUP', status: 'VERIFYING' } });
    let n = 0;
    for (const inc of checking) {
      const ships = await this.prisma.shipment.findMany({ where: { id: { in: inc.shipmentIds } }, select: { status: true } });
      const live = ships.filter((s) => s.status !== 'CANCELLED');
      const waiting = live.filter((s) => ['BOOKED', 'PICKUP_SCHEDULED'].includes(s.status)).length;
      if (live.length && waiting === 0) {
        const mins = Math.round((now.getTime() - (inc.approvedAt ?? now).getTime()) / 60_000);
        const result = `${inc.result ?? ''} Verified: all ${live.length} parcels scanned at pickup, ${mins} min after the fix.`.trim();
        await this.prisma.incident.update({ where: { id: inc.id }, data: { status: 'RESOLVED', result, resolvedAt: now } });
        await this.room.note(brandId, inc.courierCode!, 'CLOCK', `Resolved: all ${live.length} parcels scanned at pickup, ${mins} min after the fix.`, { confidence: 'HIGH', at: now, key: `inc:${inc.id}:resolved` });
        n++;
      } else if (inc.verifyBy && now > inc.verifyBy) {
        const result = `${inc.result ?? ''} Not fixed: ${waiting} of ${live.length} parcels still not scanned by the deadline. Escalated to the founder.`.trim();
        await this.prisma.incident.update({ where: { id: inc.id }, data: { status: 'ESCALATED', result, resolvedAt: now } });
        const founder = await this.prisma.user.findFirst({ where: { brandId, role: 'ADMIN', active: true }, orderBy: { createdAt: 'asc' } });
        if (founder) {
          await this.alerts.send({ brandId, userId: founder.id, channel: 'APP', to: founder.name, kind: 'INCIDENT_ESCALATED', title: `Fix did not work: ${inc.title}`, body: `${waiting} of ${live.length} parcels still not picked up after the approved fix.`, link: `/incidents/${inc.id}`, dedupeKey: `inc-esc:${inc.id}`, now });
        }
        await this.room.note(brandId, inc.courierCode!, 'CLOCK', `Escalated: ${waiting} of ${live.length} parcels still not scanned after the fix. The founder has been told.`, { confidence: 'HIGH', at: now, key: `inc:${inc.id}:escalated` });
        n++;
      }
    }
    return n;
  }

  // ---------- Screens ----------

  async list() {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.incident.findMany({ where: { brandId }, orderBy: [{ createdAt: 'desc' }], take: 50 });
    const names = await this.names(rows);
    return rows.map((r) => this.view(r, names));
  }

  async detail(id: string) {
    const brandId = await this.brands.currentBrandId();
    const r = await this.prisma.incident.findFirst({ where: { id, brandId } });
    if (!r) throw new NotFoundException('Incident not found');
    const names = await this.names([r]);
    const ships = await this.prisma.shipment.findMany({ where: { id: { in: r.shipmentIds } }, include: { order: true, courier: true }, orderBy: { createdAt: 'asc' } });
    return {
      ...this.view(r, names),
      parcels: ships.map((s) => ({ id: s.id, orderId: s.orderId, orderNumber: s.order.orderNumber, awb: s.awb, courier: s.courier.name, status: s.status, value: Number(s.order.orderValue), cod: Number(s.order.codAmount), packed: !!s.packedAt })),
    };
  }

  private async names(rows: Array<{ courierCode: string | null; warehouseId: string | null }>) {
    const [c, w] = await Promise.all([
      this.prisma.courier.findMany({ where: { code: { in: rows.map((r) => r.courierCode).filter(Boolean) as string[] } } }),
      this.prisma.warehouse.findMany({ where: { id: { in: rows.map((r) => r.warehouseId).filter(Boolean) as string[] } } }),
    ]);
    return { courier: new Map(c.map((x) => [x.code, x.name])), vendor: new Map(w.map((x) => [x.id, x.name])) };
  }

  private view(r: Prisma.IncidentGetPayload<object>, n: { courier: Map<string, string>; vendor: Map<string, string> }) {
    return {
      id: r.id,
      title: r.title,
      kind: r.kind as 'PICKUP' | 'GATEWAY' | 'SCAN',
      gateway: r.subject,
      backup: (r.data as { backup?: string | null } | null)?.backup ?? null,
      courier: r.courierCode ? (n.courier.get(r.courierCode) ?? r.courierCode) : '',
      courierCode: r.courierCode,
      vendor: r.warehouseId ? (n.vendor.get(r.warehouseId) ?? '') : '',
      cause: r.cause as Cause | 'SAME_PROBLEM',
      confidence: r.confidence,
      evidence: r.evidence as Array<{ text: string; points: number; for: Cause | 'SAME_PROBLEM' }>,
      explain: r.explain,
      parcelsCount: r.parcels,
      valueHeld: Number(r.valueHeld),
      codAtRisk: Number(r.codAtRisk),
      status: r.status,
      action: r.action,
      approvedBy: r.approvedBy,
      approvedAt: r.approvedAt,
      verifyBy: r.verifyBy,
      result: r.result,
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
    };
  }

  // ---------- Demo scenario (demo couriers only) ----------

  /**
   * For demos and tests with demo couriers: 14 parcels at one vendor, booked
   * two days ago with one courier, packed, the pickup missed. The real engine
   * then finds the incident; nothing about the finding is staged.
   */
  async demoScenario(now = new Date()) {
    if (process.env.DEMO_SCENARIOS === 'off') throw new BadRequestException('Demo scenarios are off');
    const brandId = await this.brands.currentBrandId();
    const courier = await this.prisma.courier.findUnique({ where: { code: 'XPRESSBEES' } });
    if (!courier || courier.mode !== 'DEMO') throw new BadRequestException('The demo scenario needs the demo Xpressbees courier');
    const wh = await this.prisma.warehouse.findFirst({ where: { brandId, code: 'WHFQFV' } });
    if (!wh) throw new BadRequestException('Demo vendor Star India not found');
    const tag = now.getTime().toString(36).toUpperCase().slice(-5);
    const at = new Date(now.getTime() - 50 * HOUR);
    const ids: string[] = [];
    for (let i = 0; i < 14; i++) {
      const orderNumber = `DM${tag}${String(i + 1).padStart(2, '0')}`;
      const cod = i % 3 !== 0;
      const value = [699, 1299, 899, 1499, 549, 2224, 999][i % 7];
      const advance = cod ? codAdvanceFor(value) : 0;
      const due = cod ? advance : value;
      if (due > 0) await this.prisma.payment.create({ data: { brandId, orderNumber, reference: `pay_${orderNumber}`, source: 'GATEWAY', method: 'UPI', amount: due, status: 'CAPTURED', paidAt: at } });
      const b = await this.shipments.book(
        {
          orderNumber,
          productBrand: 'AccessHer',
          productName: 'Gold-plated bangles set',
          customerName: `Demo customer ${i + 1}`,
          customerPhone: `98${String(10000000 + i * 7919).slice(0, 8)}`,
          addressLine: `Flat ${i + 2}, Demo Road, Andheri`,
          city: 'Mumbai',
          pincode: '400053',
          warehouseCode: wh.code,
          paymentMode: cod ? 'COD' : 'PREPAID',
          orderValue: value,
          codAdvance: advance || undefined,
          weightGrams: 400,
          lengthCm: 20,
          breadthCm: 15,
          heightCm: 8,
          courierCode: 'XPRESSBEES',
          idempotencyKey: `demo-scn-${orderNumber}`,
        },
        at,
      );
      ids.push(b.id);
    }
    const ships = await this.prisma.shipment.findMany({ where: { id: { in: ids } }, select: { pickupId: true } });
    await this.prisma.shipment.updateMany({ where: { id: { in: ids } }, data: { packedAt: new Date(at.getTime() + 3 * HOUR), createdAt: at } });
    await this.prisma.pickup.updateMany({ where: { id: { in: ships.map((s) => s.pickupId!).filter(Boolean) } }, data: { status: 'MISSED', missCount: 2 } });
    await this.detect(now);
    const inc = await this.prisma.incident.findFirst({ where: { brandId, shipmentIds: { hasSome: ids } }, orderBy: { createdAt: 'desc' } });
    return { parcels: ids.length, incidentId: inc?.id ?? null };
  }

  /** Demo couriers only: the new courier scans the parcels at pickup, as a live courier's webhook would. */
  async demoScans(id: string, now = new Date()) {
    if (process.env.DEMO_SCENARIOS === 'off') throw new BadRequestException('Demo scenarios are off');
    const inc = await this.detail(id);
    if (inc.status !== 'VERIFYING') throw new BadRequestException('Approve the fix first');
    const ships = await this.prisma.shipment.findMany({ where: { id: { in: inc.parcels.map((p) => p.id) }, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] } }, include: { courier: true } });
    if (ships.some((s) => s.courier.mode !== 'DEMO')) throw new BadRequestException('Only demo couriers can be scanned from here');
    for (const s of ships) {
      await this.prisma.shipment.update({ where: { id: s.id }, data: { status: 'PICKED_UP', lastScanAt: now, events: { create: { status: 'PICKED_UP', location: 'Mumbai', remark: `Picked up by ${s.courier.name} (demo scan)`, occurredAt: now } } } });
    }
    await this.verify(now);
    return this.detail(id);
  }
}
