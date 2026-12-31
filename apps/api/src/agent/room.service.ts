import { callPin, callsBefore } from '../calls/calls.js';
import { answerLine, courierQuestion } from './answers.js';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { BrandService } from '../common/brand.service.js';
import { hoursLabel, istAt, slotLabel } from '../common/ist.js';
import type { Prisma } from '../generated/prisma/client.js';
import { RAISED } from '../issues/issue-rules.js';
import { PickupsService } from '../pickups/pickups.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GuardService } from './guard.service.js';
import { llmPhoto, llmReply } from './llm.js';
import { type Confidence, exifTakenAt, proofVerdict, type Shows } from './proof.js';
import type { Reading } from './triage.js';
import { timeLabel } from './when.js';

export type AgentName = 'TRIAGE' | 'CHASER' | 'PROOF' | 'PAYMENT' | 'CLOCK';
export const AGENT_LABEL: Record<AgentName, string> = { TRIAGE: 'Triage', CHASER: 'Chaser', PROOF: 'Proof', PAYMENT: 'Payment', CLOCK: 'Watch clock' };
const HOUR = 3600_000;
/** The bridge counts as connected while it has asked for messages within this long. */
const BRIDGE_FRESH_MS = 10 * 60_000;

const clock = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const first = (s: string) => s.replace(/\(.*?\)/g, '').trim().split(' ')[0];

/** What the courier owes us on each kind of case, so the agent never asks for a pickup time on a delivery problem. */
export function needFor(type: string | null | undefined, awbs: string): string {
  const on = awbs ? ` for AWB ${awbs}` : '';
  switch (type) {
    case 'NOT_RECEIVED':
    case 'FAKE_ATTEMPT':
      return `the delivery proof${on} (signature or photo with GPS and time) or the call record`;
    case 'DAMAGED':
      return `photos of the parcel and the box${on}, and the condition report`;
    case 'DELAYED':
    case 'MISROUTED':
      return `the current location${on} and a firm delivery date`;
    case 'ADDRESS_CHANGE':
      return `the new delivery date${on}`;
    case 'RTO_STATUS':
      return `the date the return${on} reaches our warehouse`;
    case 'WEIGHT_CHARGE':
      return `the weight photo with the scale reading${on}`;
    case 'REVERSE_PICKUP_PENDING':
      return `the executive's name and a return pickup time${on}`;
    case 'COD_REMITTANCE_LATE':
      return 'the UTR (bank reference) and the date of payment';
    case 'CREDIT_NOTE_PENDING':
      return 'the credit note number, or the statement line showing the adjustment';
    case 'DETAILS_CHANGED':
      return `a confirmation that the booking${on} shows the new phone and address`;
    case 'COD_TO_PREPAID':
      return `a confirmation that the booking${on} shows prepaid (do not collect cash)`;
    case 'RTO_REQUESTED':
      return `a confirmation that the parcel${on} is marked RTO and will not be delivered`;
    case 'DELIVERED_AFTER_RTO':
      return `the claim amount and the payment date${on}`;
    case 'NDR':
    case 'NDR_36H':
      return `the reattempt date and the executive's name${on}`;
    default:
      return `the executive's name and a pickup time${on}`;
  }
}

/** A courier's "customer not available" kind of reason for not delivering. */
export const NOT_AVAILABLE = /not (available|reachable|responding|picking)|unavailable|no response|cnr|door ?lock|refus|rto|out of station|call(s)? not (picked|answered)/i;
/** "Updated", "changed", "ho gaya", "kar diya": the courier did what was asked. */
/** "Material not ready", "maal ready nahi": the parcels were said not to be ready. */
/** A courier saying the parcel is already moving: out for delivery, in transit, dispatched. */
export const MOVING_CLAIM = /\b(ofd|out for delivery|in ?transit|dispatched|on the way|raste me|nikal gaya)\b/i;
export const NOT_READY = /not ready|ready nahi|tayyar nahi|taiyar nahi|not packed|packed nahi/i;
export const CONFIRMED = /\b(updated?|changed|edited|done|marked|ho gaya|ho gya|kar diya|kar diye|kr diya|confirmed?)\b/i;

export type LineDone = {
  brandId: string;
  courier: { code: string; name: string };
  sender: string;
  party: 'OURS' | 'COURIER' | 'VENDOR' | 'UNKNOWN';
  body: string;
  sentAt: Date;
  reading: Reading;
  readBy: string;
  refs: string[];
  flagIds: string[];
  photoId: string | null;
  now: Date;
};

/**
 * Resolve Hub: one room per courier WhatsApp group, where the people and the
 * agents talk in the open. Triage files, Chaser chases, Proof checks, the Watch
 * clock speaks up when a time passes. What an agent says in the group goes out
 * through the WhatsApp bridge; with no bridge it shows in the app only.
 */
/** How the autopilot ends its first message for cases that need a confirmation, not a time. */
const CLOSING: Record<string, string> = {
  COD_TO_PREPAID: 'Please confirm here once the booking shows prepaid.',
  DETAILS_CHANGED: 'Please confirm here once the booking is updated.',
  RTO_REQUESTED: 'Please confirm here once it is marked RTO.',
  DELIVERED_AFTER_RTO: 'Please confirm the claim amount and date here.',
  FAKE_ATTEMPT: "Please reply here with the executive's name, the call log and the reattempt time.",
};

/** Tries before a group message is dead-lettered. */
const OUTBOX_TRIES = 3;

@Injectable()
export class RoomService {
  private readonly log = new Logger(RoomService.name);
  private bridgeSeenAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly pickups: PickupsService,
    private readonly guard: GuardService,
  ) {
    // Drafts a person approved later: the same tools, run with the approver's name on them.
    const send = async (p: Record<string, unknown>, now: Date) => {
      const m = await this.post(p.brandId as string, p.courierCode as string, p.agent as AgentName, p.body as string, { ...(p.o as object), toGroup: true, at: now, approved: true });
      return m ? 'Sent in the group.' : 'Already sent.';
    };
    this.guard.register('reply_in_group', (p, _a, now) => send(p, now));
    this.guard.register('chase_in_group', (p, _a, now) => send(p, now));
    this.guard.register('postpone_pickup', async (p, actor, now) => {
      const r = await this.pickups.postpone(p.pickupId as string, p.reason as string, actor, now);
      return `Pickup moved to ${r.movedTo}.`;
    });
    this.guard.register('set_waiting_on', async (p, _actor, now) => {
      await this.prisma.redFlag.update({ where: { id: p.flagId as string }, data: { ...(p.data as object), waitingSince: now } });
      return 'Turn changed on the case.';
    });
    this.guard.register('close_case_on_confirm', async (p, _actor, now) => {
      await this.prisma.redFlag.update({ where: { id: p.flagId as string }, data: { resolvedAt: now, outcome: p.outcome as string, faultParty: 'NONE', waitingOn: null, waitingSince: null } });
      return 'Case closed.';
    });
    this.guard.register('close_case_not_ours', async (p, _actor, now) => {
      await this.prisma.redFlag.update({ where: { id: p.flagId as string }, data: { resolvedAt: now, outcome: p.outcome as string, faultParty: 'NONE', waitingOn: null, waitingSince: null, promiseAt: null } });
      return 'Case closed.';
    });
  }

  /** The Proof agent changes whose turn it is through the guard, so it is logged and can be held for a person. */
  private turn(brandId: string, flagId: string, courierCode: string, data: { waitingOn: 'COURIER' | 'VENDOR'; [k: string]: unknown }, why: string, confidence: Confidence, now: Date) {
    return this.guard.act({
      brandId, agent: 'PROOF', tool: 'set_waiting_on', why, confidence, courierCode, subjectId: flagId, evidence: [why], params: { flagId, data }, now,
      run: () => this.prisma.redFlag.update({ where: { id: flagId }, data: { ...data, waitingSince: now } as Prisma.RedFlagUpdateInput }),
    });
  }

  bridgeOn() {
    return Date.now() - this.bridgeSeenAt < BRIDGE_FRESH_MS;
  }

  async post(brandId: string, courierCode: string, agent: AgentName, body: string, o: { toGroup?: boolean; reason?: string; confidence?: Confidence; flagIds?: string[]; refs?: string[]; at: Date; key?: string; approved?: boolean; proactive?: boolean }) {
    const hash = createHash('sha256').update(o.key ?? randomUUID()).digest('hex');
    if (o.key && (await this.prisma.chatMessage.findUnique({ where: { brandId_hash: { brandId, hash } } }))) return null;
    // What goes out to the courier group passes the guard (hourly limit per group, circuit breaker).
    if (o.toGroup && !o.approved) {
      const { at: _at, ...rest } = o;
      const r = await this.guard.act({
        brandId, agent, tool: o.proactive ? 'chase_in_group' : 'reply_in_group', why: `${AGENT_LABEL[agent]}: "${body.slice(0, 160)}"`, confidence: o.confidence ?? null, rule: o.reason, evidence: o.reason ? [o.reason] : [],
        courierCode, subjectId: o.flagIds?.[0] ?? null, params: { brandId, courierCode, agent, body, o: rest }, now: o.at,
        run: () => this.write(brandId, courierCode, agent, body, o, hash),
      });
      return r.done ? r.result : null;
    }
    return this.write(brandId, courierCode, agent, body, o, hash);
  }

  private write(brandId: string, courierCode: string, agent: AgentName, body: string, o: { toGroup?: boolean; reason?: string; confidence?: Confidence; flagIds?: string[]; refs?: string[]; at: Date }, hash: string) {
    return this.prisma.chatMessage.create({
      data: {
        brandId,
        source: 'AGENT',
        courierCode,
        sender: AGENT_LABEL[agent],
        party: 'AGENT',
        sentAt: o.at,
        body: body.slice(0, 4000),
        refs: o.refs ?? [],
        kind: 'AGENT',
        flagIds: o.flagIds ?? [],
        unmatched: [],
        readBy: 'AGENT',
        hash,
        agent,
        toGroup: !!o.toGroup,
        outbox: o.toGroup ? (this.bridgeOn() ? 'PENDING' : 'PANEL') : null,
        reason: o.reason ?? null,
        confidence: o.confidence ?? null,
        createdAt: o.at,
      },
    });
  }

  /** A photo from the group: kept with the time the camera says it was taken. */
  async savePhoto(brandId: string, dataUrl: string) {
    const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(dataUrl);
    if (!m) throw new BadRequestException('Send the photo as a PNG, JPEG or WebP data URL');
    const data = Buffer.from(m[2], 'base64');
    if (data.length > 6_000_000) throw new BadRequestException('Photo is too large');
    const p = await this.prisma.chatPhoto.create({ data: { brandId, mime: m[1], data, sizeBytes: data.length, takenAt: m[1] === 'image/jpeg' ? exifTakenAt(data) : null } });
    return p.id;
  }

  async photo(id: string) {
    const brandId = await this.brands.currentBrandId();
    return this.prisma.chatPhoto.findFirst({ where: { id, brandId } });
  }

  // ---------- After Triage has filed a message ----------

  /** Address, customer number (only at the door), COD, weight, slot or vendor details, answered in the group. */
  private async answerCourier(d: LineDone, at: Date) {
    const topics = courierQuestion(d.body);
    if (!topics) return false;
    if (!d.refs.length) {
      await this.post(d.brandId, d.courier.code, 'TRIAGE', `@${first(d.sender)}, please share the AWB and I will send the details here.`, { toGroup: true, reason: 'Asked for parcel details without an AWB.', at, key: `ask-awb:${d.courier.code}:${d.sender}:${Math.floor(at.getTime() / 3_600_000)}` });
      return true;
    }
    const ships = await this.prisma.shipment.findMany({
      where: { brandId: d.brandId, awb: { in: d.refs.slice(0, 3) } },
      include: { order: { include: { pickupWarehouse: true } }, pickup: true },
    });
    if (!ships.length) return false;
    const lines = ships.map((s) => {
      const w = s.order.pickupWarehouse;
      return answerLine(topics, {
        awb: s.awb,
        status: s.status,
        customerName: s.order.customerName,
        customerPhone: s.order.customerPhone,
        address: `${s.order.addressLine}, ${s.order.city} ${s.order.pincode}`,
        paymentMode: s.order.paymentMode,
        cod: Number(s.order.codAmount),
        weightGrams: s.order.weightGrams,
        dims: `${s.order.lengthCm}×${s.order.breadthCm}×${s.order.heightCm}`,
        slot: s.pickup && ['BOOKED', 'PICKUP_SCHEDULED'].includes(s.status) ? `${clock(s.pickup.slotStart)}–${clock(s.pickup.slotEnd)}` : null,
        vendor: { name: w.name, address: `${w.address}, ${w.city}`, contact: w.contactName, phone: w.contactPhone, hours: hoursLabel(w) },
      });
    });
    await this.post(d.brandId, d.courier.code, 'TRIAGE', `@${first(d.sender)}, ${lines.join(' ')}`, {
      toGroup: true,
      reason: `Answered from the order data (${topics.map((t) => t.toLowerCase()).join(', ')}), so nobody on our team had to look it up.`,
      confidence: 'HIGH',
      refs: ships.map((s) => s.awb),
      at,
    });
    return true;
  }

  /**
   * The person behind a WhatsApp sender: a number or a saved name like
   * "Ekart Hub" is matched to the courier's contact list, so the agent says
   * "@Ramesh", not "@+91" or "@Ekart".
   */
  async personName(brandId: string, courierCode: string, sender: string) {
    const digits = sender.replace(/\D/g, '').slice(-10);
    const contacts = await this.prisma.courierContact.findMany({ where: { brandId, courierCode, active: true }, select: { name: true, phone: true } });
    const byPhone = digits.length === 10 ? contacts.find((c) => c.phone.replace(/\D/g, '').slice(-10) === digits) : undefined;
    const clean = sender.replace(/\(.*?\)/g, '').trim().toLowerCase();
    const byName = contacts.find((c) => clean.length >= 3 && (c.name.toLowerCase().startsWith(clean) || clean.startsWith(first(c.name).toLowerCase())));
    const hit = byPhone ?? byName;
    if (hit) return first(hit.name);
    // Not on our list: a bare number or a company label gets no name rather than a wrong one.
    const f = first(sender);
    return /^\+?\d/.test(f) || /hub|team|ops|support|logistics|express|courier|delhivery|ekart|shadowfax|xpressbees|bluedart|amazon|blitz|pikndel/i.test(f) ? 'team' : f;
  }

  async afterLine(d: LineDone) {
    const said = await this.personName(d.brandId, d.courier.code, d.sender);
    const flag = d.flagIds[0]
      ? await this.prisma.redFlag.findUnique({ where: { id: d.flagIds[0] }, include: { pickup: { include: { warehouse: true } }, courierContact: true, shipment: { include: { order: { include: { pickupWarehouse: true } } } } } })
      : null;
    const at = new Date(d.now.getTime() + 1);
    const awbs = d.refs.slice(0, 3).join(', ');
    const kindWord: Record<string, string> = { ASK: 'an ask', PROMISE: 'a promise', DONE: '"done"', CLAIM: 'an excuse', MONEY: 'money owed', BLOCKED: 'bookings blocked', REPLY: 'a reply', INFO: 'chat' };

    // Triage: what it read and where it filed it (in the app, not the group).
    if (flag) {
      const conf: Confidence = d.refs.length && d.readBy === 'RULES' ? 'HIGH' : d.refs.length ? 'MEDIUM' : 'NOT_SURE';
      await this.post(d.brandId, d.courier.code, 'TRIAGE', `Filed on “${flag.title}”.`, {
        reason: `Read ${d.readBy === 'AI' ? 'by AI' : 'by rules'}: ${awbs ? `AWB ${awbs}, ` : 'no AWB (answers the last list), '}${kindWord[d.reading.kind] ?? d.reading.kind}${d.reading.promiseAt ? `, time ${timeLabel(d.reading.promiseAt, d.now)}` : ''}${d.reading.type && RAISED[d.reading.type] ? `, about ${RAISED[d.reading.type].label.toLowerCase()}` : ''}.`,
        confidence: conf,
        flagIds: [flag.id],
        refs: d.refs,
        at,
      });
    }
    // A courier asking for a parcel's facts gets them from our data at once.
    if (d.party !== 'OURS' && d.reading.type !== 'PICKUP_FAR_DROP' && (await this.answerCourier({ ...d, sender: said }, new Date(at.getTime() + 1)))) return;
    if (!flag || d.party === 'OURS') {
      if (flag && d.party === 'OURS' && d.reading.kind === 'ASK') {
        const who = flag.courierContact?.name ?? d.courier.name;
        await this.post(d.brandId, d.courier.code, 'CHASER', `On it: waiting on ${who} for ${needFor(flag.type, awbs)}. I remind every 2 hours and tell their manager if ignored.`, { flagIds: [flag.id], at: new Date(at.getTime() + 1) });
      }
      return;
    }
    const name = said;
    const next = new Date(at.getTime() + 2);

    // Asked to bring the parcels to a hub: the booking is a pickup from our warehouse, so the pickup is still due.
    if (d.reading.type === 'PICKUP_FAR_DROP') {
      const wh = flag.pickup?.warehouse ?? flag.shipment?.order.pickupWarehouse;
      await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'COURIER', promiseAt: null, promiseText: null }, 'Asked to drop at a hub, but the booking is a pickup from our warehouse', 'HIGH', d.now);
      const say = `@${name}, these parcels are booked for pickup from ${wh ? `${wh.name}, ${wh.city}` : 'our warehouse'}. The executive must collect them there; we do not drop at a hub. Please send the executive's name and a time today.`;
      await this.post(d.brandId, d.courier.code, 'CHASER', say, { toGroup: true, reason: 'A booked pickup is collected at the pickup address; asking the seller to travel to a hub is not part of the booking.', confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
      return;
    }

    // Proof: an excuse is checked before anyone answers it.
    if (d.reading.kind === 'CLAIM') {
      const wh = flag.pickup?.warehouse ?? flag.shipment?.order.pickupWarehouse;
      if (!wh) return;
      // The courier's own scan beats any excuse: a parcel it already picked up was not refused at the door.
      const picked = d.refs.length
        ? await this.prisma.shipment.findFirst({ where: { brandId: d.brandId, awb: { in: d.refs }, status: { notIn: ['BOOKED', 'PICKUP_SCHEDULED', 'CANCELLED'] } }, include: { events: { where: { status: 'PICKED_UP' }, orderBy: { occurredAt: 'asc' }, take: 1 } } })
        : null;
      if (picked) {
        const scan = picked.events[0]?.occurredAt;
        const why = `Your own scan shows AWB ${picked.awb} picked up${scan ? ` at ${clock(scan)}` : ''}; it is ${picked.status.replace(/_/g, ' ').toLowerCase()} now.`;
        await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'SYSTEM', actorName: 'Proof agent', actorParty: 'SYSTEM', body: `Claim rejected (confidence high): ${why}`, createdAt: d.now } });
        await this.post(d.brandId, d.courier.code, 'PROOF', await this.voice(`@${name}, claim not accepted. ${why} Please check which AWB you mean.`, d.body), { toGroup: true, reason: `The courier's tracking scan is proof the parcel left the vendor. ${why}`, confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
        return;
      }
      // The vendor's own "packed and ready" stamp beats "material not ready".
      const ready = await this.readySince(flag);
      if (ready && ready.at < d.sentAt && NOT_READY.test(d.body)) {
        const why = `${wh.name} marked ${ready.parcels} parcel${ready.parcels > 1 ? 's' : ''} packed and ready at ${clock(ready.at)}${ready.photos ? `, with ${ready.photos} packing photo${ready.photos > 1 ? 's' : ''}` : ''}.`;
        await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'SYSTEM', actorName: 'Proof agent', actorParty: 'SYSTEM', body: `Claim rejected (confidence high): ${why}`, createdAt: d.now } });
        await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'COURIER', promiseAt: null, promiseText: null }, `Claim rejected: ${why}`, 'HIGH', d.now);
        await this.post(d.brandId, d.courier.code, 'PROOF', await this.voice(`@${name}, claim not accepted. ${why} The pickup is still due: please send the executive's name and a time today.`, d.body), { toGroup: true, reason: `The vendor's ready stamp in the app is earlier than the claim. ${why}`, confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
        return;
      }
      const ph = d.photoId ? await this.prisma.chatPhoto.findUnique({ where: { id: d.photoId } }) : null;
      const seen = ph ? await llmPhoto(`data:${ph.mime};base64,${Buffer.from(ph.data).toString('base64')}`).catch((e) => (this.log.warn(`Photo read failed: ${(e as Error).message}`), null)) : null;
      const v = proofVerdict({ claimAt: d.sentAt, takenAt: ph?.takenAt ?? null, hasPhoto: !!ph, shows: (seen?.shows as Shows) ?? null, seen: seen?.seen ?? null, vendor: wh.name, hours: wh });
      if (ready && ready.at < d.sentAt) v.reasons.push(`${wh.name} had marked the parcels packed and ready at ${clock(ready.at)}.`);
      const reason = `${v.reasons.join(' ')}${seen ? ' (photo read by AI)' : ph ? ' (photo not read by AI: hours and time decide)' : ''}`;
      let say: string;
      if (v.verdict === 'REJECTED') say = `@${name}, claim not accepted. ${v.reasons[0]} The pickup is still due: please send the executive's name and a time today.`;
      else if (v.verdict === 'NEEDS_PROOF') say = `@${name}, ${wh.name} is open ${hoursLabel(wh)}. Please send a photo of the shutter from the location, or a name and a time for today's pickup.`;
      else if (v.verdict === 'CHECK_VENDOR') say = `@${name}, noted. The hours say ${wh.name} is open, so we are checking with them now. Please stay on for a new pickup time.`;
      else {
        let moved = '';
        if (flag.pickupId) {
          const reason = 'Warehouse closed: claim accepted by the Proof agent';
          const pickupId = flag.pickupId;
          const g = await this.guard.act({
            brandId: d.brandId, agent: 'PROOF', tool: 'postpone_pickup', why: `Move the pickup: ${v.reasons[0]}`, confidence: v.confidence, rule: 'Closed-warehouse claim accepted from the hours and photo', evidence: v.reasons, courierCode: d.courier.code, subjectId: flag.id,
            params: { pickupId, reason }, now: d.now,
            run: () => this.pickups.postpone(pickupId, reason, { id: 'agent', name: 'Proof agent' }, d.now).catch(() => null),
          });
          if (g.done && g.result) moved = ` Pickup moved to ${g.result.movedTo}.`;
          else if (!g.done) moved = ' A person will confirm the new pickup slot.';
        }
        say = `@${name}, accepted: ${v.reasons[0]}${moved} Please confirm the executive for the new slot.`;
      }
      const verdictWord = { REJECTED: 'Claim rejected', ACCEPTED: 'Claim accepted', NEEDS_PROOF: 'Proof needed', CHECK_VENDOR: 'Checking with the vendor' }[v.verdict];
      await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'SYSTEM', actorName: 'Proof agent', actorParty: 'SYSTEM', body: `${verdictWord} (confidence ${v.confidence.toLowerCase().replace('_', ' ')}): ${v.reasons.join(' ')}`, photoId: null, createdAt: d.now } });
      if (v.verdict === 'REJECTED' || v.verdict === 'NEEDS_PROOF') {
        await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'COURIER', promiseAt: null, promiseText: null }, `${verdictWord}: ${v.reasons.join(' ')}`, v.confidence, d.now);
      } else if (v.verdict === 'CHECK_VENDOR') {
        await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'VENDOR', reminderCount: 0, lastReminderAt: null }, `${verdictWord}: ${v.reasons.join(' ')}`, v.confidence, d.now);
      }
      await this.post(d.brandId, d.courier.code, 'PROOF', await this.voice(say, d.body), { toGroup: true, reason, confidence: v.confidence, flagIds: [flag.id], refs: d.refs, at: next });
      return;
    }

    // An AWB we do not have: say so at once (a typo, or a parcel booked on the brand's previous platform).
    if (d.refs.length && !flag.shipmentId) {
      const known = await this.prisma.shipment.count({ where: { brandId: d.brandId, awb: { in: d.refs } } });
      if (!known) {
        const old = await this.prisma.bookedElsewhere.findFirst({ where: { brandId: d.brandId, awb: { in: d.refs } } });
        const say = old
          ? `@${name}, AWB ${old.awb} was booked on ${old.platform.charAt(0) + old.platform.slice(1).toLowerCase()} (order ${old.orderNumber}), not here. Please follow it up there.`
          : `@${name}, AWB ${awbs} is not one of our parcels with ${d.courier.name}. Please check the number.`;
        // Nothing of ours to chase: close the case at once so it does not sit in Issues.
        const outcome = old ? 'Booked on the previous platform' : 'Not our parcel';
        await this.guard.act({
          brandId: d.brandId, agent: 'TRIAGE', tool: 'close_case_not_ours', why: `Close the case: AWB ${awbs} is ${old ? `booked on ${old.platform}` : 'not in our records'}`, confidence: 'HIGH', rule: 'No parcel with this AWB in our records', evidence: [`AWB ${awbs} searched in ${d.courier.name} parcels: none found`], courierCode: d.courier.code, subjectId: flag.id,
          params: { flagId: flag.id, outcome }, now: d.now,
          run: () => this.prisma.redFlag.update({ where: { id: flag.id }, data: { resolvedAt: d.now, outcome, faultParty: 'NONE', waitingOn: null, waitingSince: null, promiseAt: null } }),
        });
        await this.post(d.brandId, d.courier.code, 'TRIAGE', say, { toGroup: true, reason: old ? 'Booked on the previous platform during the switch-over.' : 'No parcel with this AWB in our records.', confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
        return;
      }
    }

    // Proof: "out for delivery" / "in transit" for a parcel the courier has not even picked up yet.
    if (MOVING_CLAIM.test(d.body) && !/\?/.test(d.body)) {
      const where = d.refs.length
        ? { brandId: d.brandId, awb: { in: d.refs } }
        : flag.shipmentId
          ? { id: flag.shipmentId }
          : flag.pickupId
            ? { pickupId: flag.pickupId }
            : null;
      const notPicked = where
        ? await this.prisma.shipment.findMany({ where: { ...where, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, events: { none: { status: 'PICKED_UP' } } }, select: { awb: true }, take: 5 })
        : [];
      if (notPicked.length) {
        const list = notPicked.map((x) => x.awb).join(', ');
        const why = `There is no pickup scan for AWB ${list}: it is still at our warehouse, so it cannot be out for delivery or in transit.`;
        await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'SYSTEM', actorName: 'Proof agent', actorParty: 'SYSTEM', body: `Status not accepted (confidence high): ${why}`, createdAt: d.now } });
        await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'COURIER', promiseAt: null, promiseText: null }, `Status not accepted: ${why}`, 'HIGH', d.now);
        await this.post(d.brandId, d.courier.code, 'PROOF', await this.voice(`@${name}, not accepted. ${why} The pickup is still due: please send the executive's name and a time today.`, d.body), { toGroup: true, reason: `A parcel moves only after the courier's pickup scan. ${why}`, confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
        return;
      }
    }

    // Proof: "delivered" is checked against the courier's own tracking before a case closes.
    if (d.refs.length && /\bdeliver(ed|y done)\b/i.test(d.body) && !/\bnot deliver/i.test(d.body) && !/\?/.test(d.body)) {
      const s = await this.prisma.shipment.findFirst({ where: { brandId: d.brandId, awb: { in: d.refs } }, include: { events: { orderBy: { occurredAt: 'desc' }, take: 1 } } });
      if (s && s.status !== 'DELIVERED') {
        const last = s.events[0];
        const why = `Your own tracking shows AWB ${s.awb} ${s.status.replace(/_/g, ' ').toLowerCase()}${last ? ` (last scan${last.location ? ` ${last.location}` : ''}, ${clock(last.occurredAt)})` : ''}, not delivered.`;
        await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'SYSTEM', actorName: 'Proof agent', actorParty: 'SYSTEM', body: `"Delivered" not accepted (confidence high): ${why}`, createdAt: d.now } });
        await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'COURIER' }, `"Delivered" not accepted: ${why}`, 'HIGH', d.now);
        await this.post(d.brandId, d.courier.code, 'PROOF', await this.voice(`@${name}, not closed. ${why} It closes when the delivery scan shows; please send the POD or the real status.`, d.body), { toGroup: true, reason: `A case closes on the courier's scan, not on a chat message. ${why}`, confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
        return;
      }
    }

    // Proof: "customer not available" against the customer's own word that nobody came.
    if (flag.type === 'FAKE_ATTEMPT' && NOT_AVAILABLE.test(d.body)) {
      const said = await this.prisma.auditLog.findFirst({ where: { brandId: d.brandId, action: 'ATTEMPT_CHECKED', entityId: flag.shipmentId ?? '' }, orderBy: { createdAt: 'desc' } });
      const note = (said?.after as { note?: string } | null)?.note;
      const log = flag.shipmentId ? await callsBefore(this.prisma, flag.shipmentId, d.brandId, d.now, 48) : null;
      const why = `The customer told us${said ? ` at ${clock(said.createdAt)}` : ''} that nobody came or called${note ? `: "${note}"` : ''}.${log && !log.answered ? ` Our delivery number shows ${log.calls ? `${log.calls} unanswered call${log.calls > 1 ? 's' : ''}` : 'no call'} for this parcel.` : ''}`;
      await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'SYSTEM', actorName: 'Proof agent', actorParty: 'SYSTEM', body: `Excuse not accepted (confidence high): ${why}`, createdAt: d.now } });
      await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'COURIER' }, `Excuse not accepted: ${why}`, 'HIGH', d.now);
      const awb = flag.shipment?.awb ?? awbs;
      await this.post(d.brandId, d.courier.code, 'PROOF', await this.voice(`@${name}, not accepted for AWB ${awb}. ${why} Please do not mark it RTO. Reattempt today and share the executive's name and the call log.`, d.body), { toGroup: true, reason: `The customer answered the one-tap check after the failed delivery. ${why} A return needs the call record.`, confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
      return;
    }
    // Proof: "customer not reachable" when the delivery number shows no call at all.
    if (['NDR', 'NDR_36H'].includes(flag.type) && flag.shipmentId && NOT_AVAILABLE.test(d.body)) {
      const log = await callsBefore(this.prisma, flag.shipmentId, d.brandId, d.now, 24);
      if (log && !log.calls) {
        const awb = flag.shipment?.awb ?? awbs;
        const why = `Our delivery number shows no call to the customer for AWB ${awb} in the last 24 hours.`;
        await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'SYSTEM', actorName: 'Proof agent', actorParty: 'SYSTEM', body: `Excuse not accepted (confidence high): ${why}`, createdAt: d.now } });
        await this.turn(d.brandId, flag.id, d.courier.code, { waitingOn: 'COURIER' }, `Excuse not accepted: ${why}`, 'HIGH', d.now);
        await this.post(d.brandId, d.courier.code, 'PROOF', await this.voice(`@${name}, not accepted. ${why} Please call through ${log.relay}, PIN ${callPin(String(awb))} (on the label) and reattempt today. Do not mark it RTO.`, d.body), { toGroup: true, reason: `Every call to the customer goes through the delivery number, so its log is the proof. ${why}`, confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
        return;
      }
    }
    // "Updated" from the courier closes a request to change the booking (the RTO request waits for the scan).
    if (['DETAILS_CHANGED', 'COD_TO_PREPAID', 'RTO_REQUESTED'].includes(flag.type) && CONFIRMED.test(d.body) && !/\?/.test(d.body)) {
      const awb = flag.shipment?.awb ?? awbs;
      if (flag.type === 'RTO_REQUESTED') {
        await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: 'REPLY', actorName: d.sender, actorParty: 'COURIER', body: d.body, createdAt: d.now } });
        await this.post(d.brandId, d.courier.code, 'CHASER', `Thanks @${name}. AWB ${awb} closes when the return scan shows; please make sure it is not delivered and no cash is collected.`, { toGroup: true, reason: 'A return closes on the courier scan, not on a chat message.', confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
        return;
      }
      const outcome = `Confirmed by ${d.sender} in the ${d.courier.name} group`;
      const g = await this.guard.act({
        brandId: d.brandId, agent: 'CHASER', tool: 'close_case_on_confirm', why: `Close the case: ${d.sender} confirmed "${d.body.slice(0, 120)}"`, confidence: 'HIGH', rule: 'A booking change closes on the courier\'s confirmation', evidence: [`${d.sender}: ${d.body.slice(0, 300)}`], courierCode: d.courier.code, subjectId: flag.id,
        params: { flagId: flag.id, outcome }, now: d.now,
        run: async () => {
          await this.prisma.redFlag.update({ where: { id: flag.id }, data: { resolvedAt: d.now, outcome, waitingOn: null, waitingSince: null, faultParty: 'NONE' } });
          // The courier confirmed the booking is prepaid now: it collects nothing at the door.
          if (flag.type === 'COD_TO_PREPAID' && flag.shipmentId) await this.prisma.shipment.update({ where: { id: flag.shipmentId }, data: { codDue: 0 } });
        },
      });
      await this.prisma.issueEvent.create({ data: { flagId: flag.id, kind: g.done ? 'RESOLVED' : 'REPLY', actorName: d.sender, actorParty: 'COURIER', body: d.body, createdAt: d.now } });
      if (!g.done) return;
      await this.post(d.brandId, d.courier.code, 'CHASER', `Thanks @${name}, noted: AWB ${awb} is updated.`, { toGroup: true, reason: 'The courier confirmed the change on its booking.', confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
      return;
    }

    // Chaser: what the courier's answer means for the clock.
    let say: string | null = null;
    let reason = '';
    if (flag.promiseText?.startsWith('Says done') && flag.promiseAt) {
      say = `Thanks @${name}. It closes when the pickup scan shows, due by ${clock(flag.promiseAt)}.`;
      reason = '"Done" without a scan does not close a case; the scan must show within 2 hours.';
    } else if (d.reading.kind === 'MONEY' && d.reading.promiseAt && flag.promiseAt && flag.promiseAt > d.now) {
      say = `Noted @${name}: by ${timeLabel(flag.promiseAt, d.now)}. Please share ${needFor(flag.type, '')} once it is done; I will check at that time.`;
      reason = 'A date was given for the money, so reminders pause until then; the case closes only on the bank reference.';
    } else if (d.reading.kind === 'PROMISE' && flag.promiseAt && flag.promiseAt > d.now) {
      say = `Noted @${name}: by ${timeLabel(flag.promiseAt, d.now)}. I will check at that time.`;
      reason = 'A time was given, so reminders pause until then; a missed time counts as a broken promise.';
    } else if (d.reading.kind === 'PROMISE' && d.reading.promiseAt && flag.promisesBroken >= 2) {
      say = `@${name}, ${flag.promisesBroken} promised times have already passed on this pickup. Your manager has been told and reminders continue until the scan shows.`;
      reason = `${flag.promisesBroken} promises already broken: a new time no longer pauses the chase.`;
    } else if (d.reading.kind === 'PROMISE') {
      say = !flag.type || flag.type.startsWith('PICKUP') ? `@${name}, please give a time and the executive's name.` : `@${name}, please give a date and time, and ${needFor(flag.type, awbs)}.`;
      reason = 'A promise without a time cannot be held to.';
    } else if (flag.waitingOn === 'OURS' && /\?/.test(d.body)) {
      await this.post(d.brandId, d.courier.code, 'CHASER', `${d.sender} asked us something. Our team answers here; I keep the clock on it.`, { flagIds: [flag.id], at: next });
      return;
    } else {
      say = `@${name}, please share ${needFor(flag.type, awbs)} today.`;
      reason = 'A reply with no time and no result does not stop the reminders.';
    }
    await this.post(d.brandId, d.courier.code, 'CHASER', await this.voice(say, d.body), { toGroup: true, reason, confidence: 'HIGH', flagIds: [flag.id], refs: d.refs, at: next });
  }

  /** When the vendor marked this pickup's (or parcel's) waiting parcels packed and ready, with how many photos. */
  private async readySince(flag: { pickupId: string | null; shipmentId: string | null }) {
    const where = flag.pickupId ? { pickupId: flag.pickupId } : flag.shipmentId ? { id: flag.shipmentId } : null;
    if (!where) return null;
    const parcels = await this.prisma.shipment.findMany({ where: { ...where, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, packedAt: { not: null } }, select: { packedAt: true, _count: { select: { photos: true } } } });
    if (!parcels.length) return null;
    const at = new Date(Math.min(...parcels.map((p) => p.packedAt!.getTime())));
    return { at, parcels: parcels.length, photos: parcels.reduce((n, p) => n + p._count.photos, 0) };
  }

  /** The agent's words in the courier's own language when the AI is on; the plain text otherwise. */
  private async voice(plain: string, theirs: string) {
    return (await llmReply(plain, theirs).catch(() => null)) ?? plain;
  }

  // ---------- The Watch clock speaks in the room ----------

  /**
   * The courier groups run themselves: when the platform finds a problem waiting on a
   * courier (a stuck parcel, a missed pickup), Chaser asks in that courier's group at once,
   * and the watch clock's reminders, missed promises and escalations follow in the same
   * group. Nobody on our team has to type the chasing by hand.
   */
  async clockTick(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const events = await this.prisma.issueEvent.findMany({
      where: {
        flag: { brandId, resolvedAt: null },
        createdAt: { gte: new Date(now.getTime() - 6 * HOUR) },
        OR: [{ kind: { in: ['REMINDER', 'PROMISE_BROKEN', 'ESCALATED'] } }, { kind: 'ASK', actorParty: 'SYSTEM' }],
      },
      include: { flag: { include: { courierContact: true, shipment: { select: { awb: true, courierCode: true } }, pickup: { select: { courierCode: true } } } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    // Work out, per event, which courier group it belongs to; skip what the group has already been told.
    type Ev = (typeof events)[number];
    const due: { e: Ev; code: string }[] = [];
    for (const e of events) {
      const f = e.flag;
      const room = await this.prisma.chatMessage.findFirst({ where: { brandId, flagIds: { has: e.flagId }, courierCode: { not: null } }, orderBy: { sentAt: 'desc' } });
      // A case the platform raised itself has no chat yet: it goes to its courier's group, if it is the courier's turn.
      const code = room?.courierCode ?? (f.waitingOn === 'COURIER' ? (f.courierCode ?? f.shipment?.courierCode ?? f.pickup?.courierCode ?? f.courierContact?.courierCode) : null);
      if (!code) continue;
      if (e.kind === 'ASK' && room) continue;
      const said = await this.prisma.chatMessage.findFirst({ where: { brandId, flagIds: { has: e.flagId }, party: 'AGENT', toGroup: true, agent: { in: ['CHASER', 'CLOCK'] }, sentAt: { gte: e.createdAt } }, select: { id: true } });
      if (said) continue;
      due.push({ e, code });
    }
    // Several new problems or reminders for one courier in the same minute go out as one numbered message, not a flood.
    const batches = new Map<string, { e: Ev; code: string }[]>();
    for (const d of due) {
      const k = d.e.kind === 'ASK' || d.e.kind === 'REMINDER' ? `${d.code}|${d.e.kind}` : `${d.code}|${d.e.id}`;
      batches.set(k, [...(batches.get(k) ?? []), d]);
    }
    const about = (f: Ev['flag']) => `${f.title}${f.shipment?.awb && !f.title.includes(f.shipment.awb) ? ` (AWB ${f.shipment.awb})` : ''}`;
    const sentence = (t: string) => `${t.trim()}${/[.!?]$/.test(t.trim()) ? '' : '.'}`;
    let n = 0;
    for (const list of batches.values()) {
      const { e, code } = list[list.length - 1];
      const flags = list.map((x) => x.e.flag);
      const names = [...new Set(flags.map((f) => (f.courierContact ? `@${first(f.courierContact.name)}` : null)).filter(Boolean))];
      const who = names.length ? names.join(' / ') : 'Team';
      const awbs = [...new Set(flags.map((f) => f.shipment?.awb).filter((a): a is string => !!a))];
      const items = (xs: typeof flags) => xs.slice(0, 10).map((f, i) => `${i + 1}. ${about(f)}`).join(' ') + (xs.length > 10 ? ` …and ${xs.length - 10} more.` : '');
      const f = e.flag;
      const text =
        e.kind === 'ASK'
          ? list.length > 1
            ? `${who}, ${list.length} problems need you: ${items(flags)} ${flags.every((x) => CLOSING[x.type] && x.type !== 'FAKE_ATTEMPT') ? 'Please confirm each one here.' : "Please reply here with the executive's name and a time for each AWB."}`
            : `${who}, ${about(f)}. ${sentence(f.message)} ${CLOSING[f.type] ?? "Please reply here with the executive's name and a time."}`
          : e.kind === 'REMINDER'
            ? list.length > 1
              ? `${who}, reminder: ${list.length} cases are still waiting on you: ${items(flags)} Please reply with the executive's name and a time.`
              : `${who}, reminder: “${f.title}”. Please reply with the executive's name and a time.`
            : e.kind === 'PROMISE_BROKEN'
              ? `${who}, the promised time has passed on “${f.title}”. Reminders start again now.`
              : `${e.body}`;
      const agent: AgentName = e.kind === 'ASK' ? 'CHASER' : 'CLOCK';
      const reason =
        e.kind === 'ASK'
          ? `The platform found ${list.length > 1 ? 'these problems' : 'this problem'} itself and it is the courier's turn, so Chaser asked in their group without waiting for anyone on our team${list.length > 1 ? ', in one message so the group is not flooded' : ''}.`
          : `${e.kind === 'ESCALATED' ? 'Escalation' : e.kind === 'REMINDER' ? 'Reminder' : 'Broken promise'} from the watch clock, which checks every open case each minute.`;
      const posted = await this.post(brandId, code, agent, text.replace(/\s+/g, ' ').trim(), {
        toGroup: true,
        proactive: true,
        reason,
        confidence: 'HIGH',
        flagIds: list.map((x) => x.e.flagId),
        refs: awbs,
        at: e.createdAt,
        key: `evt:${list.map((x) => x.e.id).join(',')}`,
      });
      if (posted) n++;
    }
    return n;
  }

  /**
   * The pending-pickup list in the courier's own WhatsApp group (9 am and 6 pm): every
   * parcel still waiting at a vendor, by vendor, with the AWBs and how long it has waited.
   * It replaces the CSV our team used to send by hand every morning.
   */
  async pickupList(brandId: string, courierCode: string, label: string, key: string, now = new Date()) {
    const parcels = await this.prisma.shipment.findMany({
      where: { brandId, courierCode, status: { in: ['BOOKED', 'PICKUP_SCHEDULED'] }, pickup: { slotStart: { lt: istAt(now, 24) }, status: { in: ['SCHEDULED', 'CONFIRMED', 'MISSED'] } } },
      include: { order: { include: { pickupWarehouse: true } }, pickup: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!parcels.length) return null;
    const byVendor = new Map<string, typeof parcels>();
    for (const s of parcels) byVendor.set(s.order.pickupWarehouseId, [...(byVendor.get(s.order.pickupWarehouseId) ?? []), s]);
    const days = (d: Date) => Math.floor((now.getTime() - d.getTime()) / (24 * HOUR));
    const lines = [...byVendor.values()].slice(0, 10).map((list, i) => {
      const w = list[0].order.pickupWarehouse;
      const old = days(list[0].createdAt);
      const awbs = list.slice(0, 15).map((s) => s.awb).join(', ') + (list.length > 15 ? ` and ${list.length - 15} more` : '');
      return `${i + 1}. ${w.name}, ${w.city}: ${list.length} parcel${list.length > 1 ? 's' : ''}${old >= 1 ? `, waiting ${old} day${old > 1 ? 's' : ''}` : `, pickup ${slotLabel(list[0].pickup!.slotStart)}`}. AWBs: ${awbs}.`;
    });
    const contacts = await this.prisma.courierContact.findMany({ where: { brandId, courierCode, active: true, role: { in: ['PICKUP_LEAD', 'ACCOUNT_MANAGER'] } } });
    const who = [...new Set(contacts.map((c) => `@${first(c.name)}`))].join(' / ') || 'Team';
    const more = byVendor.size > 10 ? ` …and ${byVendor.size - 10} more vendors.` : '';
    const text = `${who}, ${label} pending pickups, ${parcels.length} parcel${parcels.length > 1 ? 's' : ''}: ${lines.join(' ')}${more} Please reply with the executive's name and a time for each pickup.`;
    return this.post(brandId, courierCode, 'CLOCK', text, {
      toGroup: true,
      proactive: true,
      reason: `The ${label} list: every parcel still waiting at a vendor for this courier, from our own bookings, so nobody has to send a sheet by hand.`,
      confidence: 'HIGH',
      refs: parcels.slice(0, 50).map((s) => s.awb),
      at: now,
      key: `list:${courierCode}:${key}`,
    });
  }

  // ---------- Screens and the bridge ----------

  async rooms() {
    const brandId = await this.brands.currentBrandId();
    const couriers = await this.prisma.courier.findMany({ orderBy: { name: 'asc' } });
    const [counts, last, open] = await Promise.all([
      this.prisma.chatMessage.groupBy({ by: ['courierCode'], where: { brandId, courierCode: { not: null } }, _count: true }),
      this.prisma.chatMessage.findMany({ where: { brandId, courierCode: { not: null } }, orderBy: { sentAt: 'desc' }, distinct: ['courierCode'], select: { courierCode: true, sender: true, body: true, sentAt: true } }),
      this.prisma.redFlag.findMany({ where: { brandId, resolvedAt: null }, select: { courierCode: true, shipment: { select: { courierCode: true } }, pickup: { select: { courierCode: true } } } }),
    ]);
    const openBy = new Map<string, number>();
    for (const f of open) {
      const c = f.courierCode ?? f.shipment?.courierCode ?? f.pickup?.courierCode;
      if (c) openBy.set(c, (openBy.get(c) ?? 0) + 1);
    }
    return {
      bridge: this.bridgeOn(),
      rooms: couriers.map((c) => {
        const l = last.find((x) => x.courierCode === c.code);
        return { code: c.code, name: c.name, messages: counts.find((x) => x.courierCode === c.code)?._count ?? 0, openCases: openBy.get(c.code) ?? 0, last: l ? { sender: l.sender, body: l.body.slice(0, 80), at: l.sentAt } : null };
      }),
    };
  }

  async feed(courierCode: string) {
    const brandId = await this.brands.currentBrandId();
    const [msgs, contacts, flags, incidents] = await Promise.all([
      this.prisma.chatMessage.findMany({ where: { brandId, courierCode }, orderBy: [{ sentAt: 'desc' }, { createdAt: 'desc' }], take: 150 }),
      this.prisma.courierContact.findMany({ where: { brandId, courierCode, active: true }, select: { name: true, role: true } }),
      this.prisma.redFlag.findMany({
        where: { brandId, resolvedAt: null, OR: [{ courierCode }, { shipment: { courierCode } }, { pickup: { courierCode } }] },
        select: { id: true, title: true, waitingOn: true, waitingSince: true, promiseAt: true, promisesBroken: true, reminderCount: true },
        orderBy: { waitingSince: 'asc' },
        take: 30,
      }),
      this.prisma.incident.findMany({ where: { brandId, courierCode, status: { in: ['OPEN', 'VERIFYING', 'ESCALATED'] } }, select: { id: true, title: true, status: true, confidence: true, parcels: true } }),
    ]);
    return {
      bridge: this.bridgeOn(),
      contacts,
      messages: msgs.reverse().map((m) => ({
        id: m.id,
        at: m.sentAt,
        sender: m.sender,
        party: m.party,
        agent: m.agent,
        body: m.body,
        kind: m.kind,
        refs: m.refs,
        flagId: m.flagIds[0] ?? null,
        flagIds: m.flagIds,
        toGroup: m.toGroup,
        outbox: m.outbox,
        reason: m.reason,
        confidence: m.confidence,
        readBy: m.readBy,
        photoId: m.photoId,
      })),
      cases: flags,
      incidents,
    };
  }

  /** What the agents did today, for Home: proof that the work happens without anyone nudging. */
  async stats(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const since = new Date(now.getTime() - 24 * HOUR);
    const [read, said, rejected, promises, open, resolved] = await Promise.all([
      this.prisma.chatMessage.count({ where: { brandId, party: { not: 'AGENT' }, createdAt: { gte: since } } }),
      this.prisma.chatMessage.count({ where: { brandId, party: 'AGENT', toGroup: true, createdAt: { gte: since } } }),
      this.prisma.issueEvent.count({ where: { flag: { brandId }, actorName: 'Proof agent', body: { startsWith: 'Claim rejected' }, createdAt: { gte: since } } }),
      this.prisma.redFlag.count({ where: { brandId, resolvedAt: null, promiseAt: { gt: now } } }),
      this.prisma.incident.count({ where: { brandId, status: { in: ['OPEN', 'VERIFYING'] } } }),
      this.prisma.incident.count({ where: { brandId, status: 'RESOLVED', resolvedAt: { gte: since } } }),
    ]);
    return { bridge: this.bridgeOn(), read, said, rejected, promises, incidentsOpen: open, incidentsResolved: resolved };
  }

  /**
   * The bridge asks what to say in the groups. Each message is claimed under a row lock
   * (FOR UPDATE SKIP LOCKED, so two bridges never get the same one) with a new claim number,
   * and marked SENT only when the bridge confirms it (ack). Not confirmed: handed out again
   * after 2, then 4 minutes; after 3 tries it is DEAD with the reason, and a person can replay it.
   */
  async outbox(now = new Date()) {
    this.bridgeSeenAt = now.getTime();
    // Claims not confirmed in time: back in the queue, or dead after the last try.
    await this.prisma.$executeRaw`
      UPDATE "ChatMessage" SET outbox = 'DEAD', "outboxError" = COALESCE("outboxError", 'The bridge did not confirm it was sent')
      WHERE outbox = 'CLAIMED' AND "outboxTries" >= ${OUTBOX_TRIES} AND "claimedAt" < ${new Date(now.getTime() - 8 * 60_000)}`;
    // The bridge serves every brand's courier groups: what the agents say for any brand goes out.
    const rows = await this.prisma.$queryRaw<Array<{ id: string; courierCode: string; body: string; agent: string | null; outboxGen: number }>>`
      UPDATE "ChatMessage" m SET outbox = 'CLAIMED', "outboxGen" = m."outboxGen" + 1, "outboxTries" = m."outboxTries" + 1, "claimedAt" = ${now}
      WHERE m.id IN (
        SELECT id FROM "ChatMessage"
        WHERE "toGroup" = true AND "sentAt" >= ${new Date(now.getTime() - 2 * HOUR)}
          AND (outbox IN ('PENDING', 'PANEL')
            OR (outbox = 'CLAIMED' AND "outboxTries" < ${OUTBOX_TRIES} AND "claimedAt" < ${now}::timestamp - make_interval(mins => 2 * "outboxTries")))
        ORDER BY "sentAt" ASC
        LIMIT 20
        FOR UPDATE SKIP LOCKED
      )
      RETURNING m.id, m."courierCode", m.body, m.agent, m."outboxGen"`;
    return rows.map((p) => ({ id: p.id, gen: p.outboxGen, courierCode: p.courierCode, text: `${AGENT_LABEL[(p.agent ?? 'CHASER') as AgentName]} (D2C Logistics): ${p.body}` }));
  }

  /** The bridge's confirmation. Only the latest claim counts, so a slow, older confirmation changes nothing. */
  async ack(items: Array<{ id: string; gen: number; ok: boolean; error?: string }>, now = new Date()) {
    let done = 0;
    for (const a of items) {
      const r = a.ok
        ? await this.prisma.chatMessage.updateMany({ where: { id: a.id, outboxGen: a.gen, outbox: 'CLAIMED' }, data: { outbox: 'SENT', outboxError: null } })
        : await this.prisma.$executeRaw`
            UPDATE "ChatMessage" SET "outboxError" = ${(a.error ?? 'Send failed').slice(0, 300)},
              outbox = CASE WHEN "outboxTries" >= ${OUTBOX_TRIES} THEN 'DEAD' ELSE 'CLAIMED' END,
              "claimedAt" = ${now}
            WHERE id = ${a.id} AND "outboxGen" = ${a.gen} AND outbox = 'CLAIMED'`.then((count) => ({ count }));
      done += r.count;
    }
    return { ok: true, applied: done };
  }

  /** Messages that could not be sent, with the reason; replay puts one back in the queue. */
  async dead() {
    const brandId = await this.brands.currentBrandId();
    return this.prisma.chatMessage.findMany({ where: { brandId, outbox: 'DEAD' }, orderBy: { sentAt: 'desc' }, take: 50, select: { id: true, courierCode: true, body: true, sentAt: true, outboxTries: true, outboxError: true } });
  }

  async replay(id: string, actor: string, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const r = await this.prisma.chatMessage.updateMany({ where: { id, brandId, outbox: 'DEAD' }, data: { outbox: 'PENDING', outboxTries: 0, claimedAt: null, outboxError: null, sentAt: now } });
    if (!r.count) throw new BadRequestException('Only a message that could not be sent can be sent again.');
    await this.prisma.auditLog.create({ data: { brandId, action: 'BRIDGE_REPLAY', entityType: 'ChatMessage', entityId: id, after: { by: actor }, createdAt: now } });
    return { ok: true };
  }

  /** Used by the incident engine to say what it found, in the courier's room. */
  note(brandId: string, courierCode: string, agent: AgentName, body: string, o: Omit<Parameters<RoomService['post']>[4], 'at'> & { at?: Date }) {
    return this.post(brandId, courierCode, agent, body, { ...o, at: o.at ?? new Date() } as Parameters<RoomService['post']>[4]);
  }

  slotWords(d: Date) {
    return slotLabel(d);
  }

  json(v: unknown) {
    return v as Prisma.InputJsonValue;
  }
}
