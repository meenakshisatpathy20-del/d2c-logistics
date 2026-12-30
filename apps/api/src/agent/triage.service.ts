import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { BrandService } from '../common/brand.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { groupOf, RAISED } from '../issues/issue-rules.js';
import { IssuesService } from '../issues/issues.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AGENT_NAME } from './agent.service.js';
import { llmTriage } from './llm.js';
import { CONFIRMED, NOT_AVAILABLE, RoomService } from './room.service.js';
import { type ChatLine, chatRefs, cleanName, looksLikeAwb, numberedParts, parseChat, type Party, read, type Reading, typeForStatus } from './triage.js';
import { GuardService } from './guard.service.js';
import { timeLabel } from './when.js';

const HOUR = 3600_000;
const MAX_MESSAGES = 600;
/** The AI reads at most this many messages per import; the rest are filed by the rules alone, so a long export stays fast. */
const MAX_AI_READS = 40;

export const TriageSchema = z.object({
  text: z.string().trim().min(2, 'Paste the chat or a message').max(500_000),
  courierCode: z.string().trim().toUpperCase().optional(),
  /** Names of our own people in this chat, if the app does not know them (e.g. "Sakshi, Meenakshi"). */
  ourNames: z.string().trim().max(400).optional(),
  source: z.enum(['PASTE', 'WHATSAPP_EXPORT']).optional(),
});
export const GroupMessageSchema = z.object({
  courierCode: z.string().trim().toUpperCase().optional(),
  sender: z.string().trim().min(1).max(80),
  text: z.string().trim().max(4000).default(''),
  /** A photo sent with the message (data URL), e.g. a "warehouse closed" shutter. */
  photo: z.string().max(8_000_000).optional(),
  at: z.coerce.date().optional(),
}).refine((m) => m.text.length > 0 || !!m.photo, 'Send a message or a photo');

type Actor = { id: string; name: string; role: string };
type Ship = Prisma.ShipmentGetPayload<{ include: { order: true; courier: true } }>;
type Line = ChatLine & { party: Party; photoId?: string | null };
export type TriageItem = { at: Date; sender: string; party: Party; text: string; kind: string; did: string[]; tone: 'red' | 'amber' | 'green' | 'blue' | 'grey'; href?: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Agent 1 of the Resolve Hub: reads every message in a courier's WhatsApp
 * group (a chat export, a paste, or live from the WhatsApp bridge), finds the
 * AWBs, works out what is being asked, promised, claimed or owed, and files it
 * on the right case. Nobody has to retype a chat into the platform, and a
 * "by tomorrow" in a chat becomes a promise the chaser holds them to.
 */
@Injectable()
export class TriageService {
  private readonly log = new Logger(TriageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly issues: IssuesService,
    private readonly room: RoomService,
    private readonly guard: GuardService,
  ) {}

  /** Every case Triage opens is on the decision log, so its record shows how often people agreed. */
  private logOpened(brandId: string, res: { id: string; created: boolean }, courierCode: string | null, l: Line, r: Reading, now: Date) {
    if (!res.created) return;
    return this.guard.note({ brandId, agent: 'TRIAGE', tool: 'open_case', why: `Opened a case from ${l.sender}: "${l.body.slice(0, 140)}"`, confidence: r.refs.length ? 'HIGH' : 'MEDIUM', rule: `Read as ${r.kind}${r.type ? ` / ${r.type}` : ''}`, evidence: [`${l.sender}: ${l.body.slice(0, 300)}`], courierCode, subjectId: res.id, now });
  }

  async triage(input: z.infer<typeof TriageSchema>, actor: Actor, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const courier = input.courierCode ? await this.prisma.courier.findUnique({ where: { code: input.courierCode } }) : null;
    if (input.courierCode && !courier) throw new BadRequestException(`No courier ${input.courierCode}`);
    const lines = parseChat(input.text, now, actor.name);
    if (!lines.length) throw new BadRequestException('No messages found in that text');
    if (lines.length > MAX_MESSAGES) throw new BadRequestException(`That is ${lines.length} messages. Export a shorter part of the chat (up to ${MAX_MESSAGES}).`);
    const source = input.source ?? (lines.length > 1 || lines[0].sender !== actor.name ? 'WHATSAPP_EXPORT' : 'PASTE');
    const ours = (input.ourNames ?? '').split(/[,\n]/).map((s) => cleanName(s).toLowerCase()).filter(Boolean);
    const who = await this.people(brandId, courier?.code ?? null, [...ours, actor.name.toLowerCase()]);
    return this.process(brandId, lines.map((l) => ({ ...l, party: who(l.sender) })), courier, source, actor, now);
  }

  /**
   * The courier groups are shared by every brand on the platform: a message
   * about another brand's parcel is filed with that brand. Null: our own brand.
   */
  async brandOf(m: z.infer<typeof GroupMessageSchema>): Promise<string | null> {
    const refs = chatRefs(m.text ?? '');
    if (!refs.length) return null;
    const where = m.courierCode ? { courierCode: m.courierCode } : {};
    const owners = [
      ...(await this.prisma.shipment.findMany({ where: { ...where, awb: { in: refs } }, select: { brandId: true } })),
      ...(await this.prisma.returnRequest.findMany({ where: { ...where, reverseAwb: { in: refs } }, select: { brandId: true } })),
    ].map((x) => x.brandId);
    const distinct = [...new Set(owners)];
    return distinct.length === 1 ? distinct[0] : null;
  }

  /** One live message from the WhatsApp (or Telegram) bridge. */
  async groupMessage(m: z.infer<typeof GroupMessageSchema>, now = new Date(), source: 'WEBHOOK' | 'PANEL' = 'WEBHOOK') {
    const brandId = await this.brands.currentBrandId();
    const courier = m.courierCode ? await this.prisma.courier.findUnique({ where: { code: m.courierCode } }) : null;
    const who = await this.people(brandId, courier?.code ?? null, []);
    const sender = cleanName(m.sender);
    // Cases it opens belong to the ops owner, as if they had filed them.
    const owner = await this.brands.ownerFor('OPS');
    if (!owner) throw new BadRequestException('No active ops team member to own the cases');
    const photoId = m.photo ? await this.room.savePhoto(brandId, m.photo) : null;
    // A photo alone in a pickup chat is most often the "closed" proof.
    const body = m.text || (photoId ? 'Pickup attempted, warehouse closed (photo)' : '');
    return this.process(brandId, [{ sender, sentAt: m.at ?? now, body, party: who(sender), photoId }], courier, source, { id: owner.id, name: owner.name, role: 'OPS' }, now);
  }

  /**
   * Who is who in the chat: our team (by name, or "D2C" in the name), the
   * courier's people (by the names in Settings), vendors. Anyone else in a
   * courier's group is taken to be the courier's side.
   */
  private async people(brandId: string, courierCode: string | null, ourNames: string[]) {
    // Our platform team runs the courier groups for every brand: its people and courier contacts count everywhere.
    const both = [...new Set([brandId, await this.brands.homeBrandId()])];
    const [team, contacts, vendors] = await Promise.all([
      this.prisma.user.findMany({ where: { brandId: { in: both }, active: true, role: { notIn: ['VENDOR', 'COURIER'] } }, select: { name: true, phone: true } }),
      this.prisma.courierContact.findMany({ where: { brandId: { in: both }, active: true }, select: { name: true, phone: true } }),
      this.prisma.warehouse.findMany({ where: { brandId }, select: { contactName: true, contactPhone: true, name: true } }),
    ]);
    const first = (s: string) => cleanName(s).replace(/\(.*?\)/g, '').trim().split(' ')[0]?.toLowerCase() ?? '';
    const teamFirst = new Set([...team.map((u) => first(u.name)), ...ourNames.map(first)].filter((n) => n.length > 2 && !['ops', 'founder', 'support', 'finance'].includes(n)));
    const ourFull = new Set(ourNames);
    const courierFirst = new Set(contacts.map((c) => first(c.name)));
    // A phone number is proof of who is writing; a name is only a hint (anyone can call themselves "D2C").
    const phones = new Map<string, Party>([...contacts.map((c) => [c.phone, 'COURIER'] as const), ...vendors.map((v) => [v.contactPhone, 'VENDOR'] as const), ...team.map((u) => [u.phone, 'OURS'] as const)]);
    return (sender: string): Party => {
      const s = sender.toLowerCase();
      const digits = sender.replace(/\D/g, '').slice(-10);
      if (digits.length === 10 && phones.has(digits)) return phones.get(digits)!;
      // A known courier person's name wins over a "D2C" in the name.
      if (courierFirst.has(first(sender)) && !ourFull.has(s)) return 'COURIER';
      if (ourFull.has(s) || /\bd2c\b|ecomnext|d2c ?mall/i.test(sender) || teamFirst.has(first(sender))) return 'OURS';
      if (vendors.some((v) => s.includes(v.name.toLowerCase()))) return 'VENDOR';
      if (courierFirst.has(first(sender))) return 'COURIER';
      return courierCode ? 'COURIER' : 'UNKNOWN';
    };
  }

  private async process(brandId: string, lines: Line[], courier: { code: string; name: string } | null, source: string, actor: Actor | null, now: Date) {
    const me = { id: actor?.id ?? 'agent', name: AGENT_NAME, role: actor?.role ?? 'OPS' };
    const items: TriageItem[] = [];
    const opened = new Set<string>();
    const updated = new Set<string>();
    const unmatchedAll = new Set<string>();
    let promises = 0;
    let skipped = 0;
    let aiReads = 0;
    // A reply like "Aligned for tomorrow" names no AWB: it answers the last list in the chat.
    let context: { refs: string[]; at: Date } | null = await this.lastContext(brandId, courier?.code ?? null, lines[0]?.sentAt ?? now);

    for (const l of lines) {
      const hash = createHash('sha256').update(`${courier?.code ?? ''}|${l.sender}|${l.sentAt.toISOString()}|${l.body}`).digest('hex');
      if (await this.prisma.chatMessage.findUnique({ where: { brandId_hash: { brandId, hash } } })) {
        skipped++;
        const r0 = read(l.body, l.sentAt);
        if (r0.refs.length) context = { refs: r0.refs, at: l.sentAt };
        continue;
      }
      // "1 - Ramesh 4 pm, 2 - done" answers the last numbered list item by item, not every parcel on it at once.
      if (courier && l.party !== 'OURS' && !chatRefs(l.body).length) {
        const done = await this.numberedReply(brandId, courier, l, hash, source, now);
        if (done) {
          done.flagIds.forEach((id) => updated.add(id));
          promises += done.promises;
          items.push(done.item);
          continue;
        }
      }
      let r: Reading = read(l.body, l.sentAt);
      let readBy = 'RULES';
      if (r.kind === 'INFO' && l.body.length >= 12 && aiReads++ < MAX_AI_READS) {
        const ai = await llmTriage(l.body, l.sentAt).catch((e) => (this.log.warn(`AI triage failed: ${(e as Error).message}`), null));
        if (ai) {
          r = { ...r, ...ai, refs: r.refs };
          readBy = 'AI';
        }
      }
      // "checking", "ok ji" from the courier right after an ask is their answer to it, not small talk.
      if (r.kind === 'INFO' && !r.refs.length && (l.party === 'COURIER' || l.party === 'UNKNOWN') && context) r = { ...r, kind: 'REPLY' };
      const own = r.refs.length > 0;
      const refs = own ? r.refs : context && l.sentAt.getTime() - context.at.getTime() < 24 * HOUR && ['PROMISE', 'DONE', 'CLAIM', 'REPLY'].includes(r.kind) ? context.refs : [];
      if (own) context = { refs: r.refs, at: l.sentAt };

      const did: string[] = [];
      const flagIds: string[] = [];
      const unmatched: string[] = [];
      let href: string | undefined;
      const party = l.party === 'UNKNOWN' ? 'COURIER' : l.party;

      if (refs.length) {
        const ships = await this.prisma.shipment.findMany({
          where: { brandId, status: { not: 'CANCELLED' }, OR: [{ awb: { in: refs } }, { order: { orderNumber: { in: refs } } }] },
          include: { order: true, courier: true },
        });
        const known = new Set(ships.flatMap((s) => [s.awb, s.order.orderNumber]));
        for (const ref of refs) if (!known.has(ref) && looksLikeAwb(ref)) unmatched.push(ref);
        // One case per pickup for pickup problems (a list of 8 AWBs at one vendor is one chase), else per parcel.
        const done = new Set<string>();
        // "Pickup kal hoga" with no AWB is not about the last parcel talked of if that one is already picked up.
        const pickupTalk = !own && !!r.type && groupOf(r.type) === 'PICKUPS';
        const usable = pickupTalk ? ships.filter((s) => ['BOOKED', 'PICKUP_SCHEDULED'].includes(s.status)) : ships;
        if (pickupTalk && !usable.length && courier && party !== 'OURS') {
          const pending = await this.prisma.redFlag.findMany({ where: { brandId, courierCode: courier.code, resolvedAt: null, pickupId: { not: null } }, include: { pickup: { include: { warehouse: true } } }, take: 2 });
          if (pending.length === 1) {
            await this.issues.logChat(pending[0].id, { party, who: l.sender, body: l.body, kind: r.kind, promiseAt: r.promiseAt, at: l.sentAt }, now);
            flagIds.push(pending[0].id);
            updated.add(pending[0].id);
            href = `/issues/${pending[0].id}`;
            did.push(`Updated ${pending[0].title} (the only pickup open with ${courier.name})`);
          } else {
            did.push('Pickup message with no AWB, and the last parcel talked of is already picked up: asked which pickup');
            await this.room.post(brandId, courier.code, 'TRIAGE', `@${l.sender.split(' ')[0]}, which pickup is this about? Please send the AWB or the vendor name.`, { toGroup: true, reason: 'No AWB in the message and no single open pickup to match it to.', confidence: 'HIGH', at: new Date(now.getTime() + 1), key: `ask-which:${courier.code}:${l.sender}:${Math.floor(now.getTime() / 3_600_000)}` });
          }
        }
        for (const s of usable) {
          const type = r.type && RAISED[r.type] ? r.type : typeForStatus(s.status);
          const key = groupOf(type) === 'PICKUPS' && s.pickupId ? `p:${s.pickupId}` : `s:${s.id}`;
          if (done.has(key)) continue;
          done.add(key);
          const res = await this.fileOnShipment(brandId, s, type, l, r, party, me, now);
          if (!res) continue;
          await this.logOpened(brandId, res, s.courierCode, l, r, now);
          (res.created ? opened : updated).add(res.id);
          flagIds.push(res.id);
          href = `/issues/${res.id}`;
          did.push(`${res.created ? 'Opened' : 'Updated'} ${RAISED[type]?.label.toLowerCase() ?? 'case'} for #${s.order.orderNumber} (${s.courier.name})`);
        }
        if (unmatched.length && courier && (party === 'OURS' || r.kind !== 'INFO')) {
          // AWBs still booked outside D2C Logistics (another panel or the courier's own): one case per courier and problem, with the list.
          const res = await this.fileOnCourier(brandId, courier, r.type && RAISED[r.type] ? r.type : 'PICKUP_PENDING', l, r, party, unmatched, me, now);
          if (res) {
            await this.logOpened(brandId, res, courier.code, l, r, now);
            (res.created ? opened : updated).add(res.id);
            flagIds.push(res.id);
            href ??= `/issues/${res.id}`;
            did.push(`${plural(unmatched.length, 'AWB')} not on D2C Logistics: ${res.created ? 'opened' : 'added to'} the ${courier.name} case`);
          }
        } else if (unmatched.length) {
          did.push(`${plural(unmatched.length, 'AWB')} not on D2C Logistics${courier ? '' : '. Pick the courier for this chat to open a case for them'}`);
        }
        unmatched.forEach((u) => unmatchedAll.add(u));
      } else if ((r.kind === 'MONEY' || r.kind === 'BLOCKED') && courier && r.type) {
        const res = await this.fileOnCourier(brandId, courier, r.type, l, r, party, [], me, now);
        if (res) {
          await this.logOpened(brandId, res, courier.code, l, r, now);
          (res.created ? opened : updated).add(res.id);
          flagIds.push(res.id);
          href = `/issues/${res.id}`;
          did.push(`${res.created ? 'Opened' : 'Updated'} ${RAISED[r.type].label.toLowerCase()} with ${courier.name}`);
        }
      }
      const promiseAt = r.promiseAt && r.promiseAt > now ? r.promiseAt : null;
      if (promiseAt && flagIds.length) {
        promises++;
        did.push(`Promise logged: ${timeLabel(promiseAt, now)}. The chaser checks back then`);
      } else if (r.kind === 'PROMISE' && !promiseAt && flagIds.length) {
        did.push('Says it will be done, but gave no time. Reminders continue until a time is given');
      }
      if (!did.length) did.push(refs.length ? 'Nothing to file' : 'Noted (no AWB or case in it)');

      await this.prisma.chatMessage.create({
        data: {
          brandId,
          source,
          courierCode: courier?.code ?? null,
          sender: l.sender,
          party: l.party,
          sentAt: l.sentAt,
          body: l.body.slice(0, 4000),
          refs,
          kind: r.kind,
          issueType: r.type,
          promiseAt,
          flagIds,
          unmatched,
          readBy,
          hash,
          photoId: l.photoId ?? null,
          createdAt: now,
        },
      });
      // Live from the group: the agents answer in the room (an imported export is history, not answered).
      if ((source === 'WEBHOOK' || source === 'PANEL') && courier) {
        await this.room.afterLine({ brandId, courier, sender: l.sender, party: l.party, body: l.body, sentAt: l.sentAt, reading: r, readBy, refs, flagIds, photoId: l.photoId ?? null, now }).catch((e) => this.log.warn(`Room: ${(e as Error).message}`));
      }
      items.push({
        at: l.sentAt,
        sender: l.sender,
        party: l.party,
        text: l.body.slice(0, 280),
        kind: r.kind,
        did,
        tone: flagIds.length ? (r.kind === 'PROMISE' || r.kind === 'DONE' ? 'green' : r.kind === 'CLAIM' || r.kind === 'BLOCKED' ? 'red' : 'amber') : 'grey',
        href,
      });
    }

    const fresh = lines.length - skipped;
    const summary = `Read ${plural(fresh, 'message')}${skipped ? ` (${skipped} already read before)` : ''}${courier ? ` from the ${courier.name} chat` : ''}: opened ${plural(opened.size, 'case')}, updated ${updated.size}, logged ${plural(promises, 'promise')}.${unmatchedAll.size ? ` ${plural(unmatchedAll.size, 'AWB')} are not on D2C Logistics yet.` : ''}`;
    if (fresh) {
      await this.prisma.agentMessage.create({
        data: {
          brandId,
          role: 'AGENT',
          body: summary,
          data: { intent: 'triage', actions: opened.size + updated.size + promises, items: items.filter((i) => i.href).slice(0, 10).map((i) => ({ label: `${i.sender}: ${i.text.slice(0, 80)}`, sub: i.did[0], tone: i.tone, href: i.href })) } as Prisma.InputJsonValue,
          createdAt: new Date(now.getTime() + 1),
        },
      });
    }
    return { summary, read: fresh, skipped, opened: opened.size, updated: updated.size, promises, unmatched: [...unmatchedAll], items };
  }

  /** The AWBs last talked about in this courier's chat, so a later "done" or "tomorrow" knows what it is about. */
  /** A reply by item number to the last grouped message in this group: each answer lands on its own case. */
  private async numberedReply(brandId: string, courier: { code: string; name: string }, l: Line, hash: string, source: string, now: Date) {
    const list = await this.prisma.chatMessage.findFirst({
      where: { brandId, courierCode: courier.code, party: 'AGENT', toGroup: true, agent: { in: ['CHASER', 'CLOCK'] }, body: { contains: ' 1. ' }, sentAt: { lte: l.sentAt, gte: new Date(l.sentAt.getTime() - 24 * HOUR) } },
      orderBy: { sentAt: 'desc' },
      select: { flagIds: true, body: true },
    });
    // Only the latest numbered message counts: after a pickup list, "1 - ..." is about that list, not an older one.
    if (!list || list.flagIds.length < 2 || !/problems need you:|still waiting on you:/.test(list.body)) return null;
    const parts = numberedParts(l.body, Math.min(list.flagIds.length, 10));
    if (!parts.length) return null;
    const flags = await this.prisma.redFlag.findMany({ where: { id: { in: list.flagIds } }, select: { id: true, title: true, resolvedAt: true, shipment: { select: { awb: true } } } });
    const byId = new Map(flags.map((f) => [f.id, f]));
    const party = l.party === 'UNKNOWN' ? 'COURIER' : l.party;
    const name = cleanName(l.sender).split(' ')[0] || l.sender;
    const flagIds: string[] = [];
    const refs: string[] = [];
    const said: string[] = [];
    let promises = 0;
    let first: Date | null = null;
    for (const p of parts) {
      const f = byId.get(list.flagIds[p.n - 1]);
      if (!f) continue;
      const awb = f.shipment?.awb ?? null;
      let r = read(p.text, l.sentAt);
      if (r.kind === 'INFO') r = { ...r, kind: 'REPLY' };
      const promiseAt = r.promiseAt && r.promiseAt > now ? r.promiseAt : null;
      const label = awb ? `AWB ${awb}` : f.title;
      if (f.resolvedAt || !(await this.issues.logChat(f.id, { party, who: l.sender, body: `${p.n}. ${p.text}`, kind: r.kind, promiseAt, at: l.sentAt }, now))) {
        said.push(`${p.n}. ${label}: already closed.`);
        continue;
      }
      flagIds.push(f.id);
      if (awb) refs.push(awb);
      if (promiseAt) {
        promises++;
        if (!first || promiseAt < first) first = promiseAt;
        said.push(`${p.n}. ${label}: by ${timeLabel(promiseAt, now)}.`);
      } else if (r.kind === 'DONE') said.push(`${p.n}. ${label}: closes when the scan shows it.`);
      else said.push(`${p.n}. ${label}: still needs a time.`);
    }
    const open = list.flagIds.slice(0, 10).map((id, i) => ({ n: i + 1, f: byId.get(id) })).filter((x) => x.f && !x.f.resolvedAt && !parts.some((p) => p.n === x.n));
    const kind = promises ? 'PROMISE' : 'REPLY';
    await this.prisma.chatMessage.create({
      data: { brandId, source, courierCode: courier.code, sender: l.sender, party: l.party, sentAt: l.sentAt, body: l.body.slice(0, 4000), refs, kind, issueType: null, promiseAt: first, flagIds, unmatched: [], readBy: 'RULES', hash, photoId: l.photoId ?? null, createdAt: now },
    });
    if ((source === 'WEBHOOK' || source === 'PANEL') && flagIds.length) {
      const rest = open.length ? ` Still waiting on ${open.map((x) => x.n).join(', ')}: please reply with a name and a time.` : '';
      await this.room
        .post(brandId, courier.code, 'CHASER', `Noted @${name}: ${said.join(' ')}${rest}`, {
          toGroup: true,
          reason: `Read by rules: a numbered answer to the last list, item by item. Each time is held on its own parcel; items with no answer keep their reminders.`,
          confidence: 'HIGH',
          flagIds,
          refs,
          at: new Date(l.sentAt.getTime() + 1),
        })
        .catch((e) => this.log.warn(`Room: ${(e as Error).message}`));
    }
    const item: TriageItem = { at: l.sentAt, sender: l.sender, party: l.party, text: l.body.slice(0, 280), kind, did: [`Answered ${plural(flagIds.length, 'item')} on the list by number${promises ? `, ${plural(promises, 'promise')} logged` : ''}`], tone: flagIds.length ? 'green' : 'grey', href: flagIds[0] ? `/issues/${flagIds[0]}` : undefined };
    return { flagIds, promises, item };
  }

  private async lastContext(brandId: string, courierCode: string | null, before: Date) {
    const recent = await this.prisma.chatMessage.findMany({
      where: { brandId, courierCode, sentAt: { lte: before, gte: new Date(before.getTime() - 24 * HOUR) }, NOT: { refs: { isEmpty: true } } },
      orderBy: { sentAt: 'desc' },
      take: 20,
    });
    // The last message about one of our parcels: a mistyped or unknown AWB is not what a later "warehouse band tha" is about.
    const ours = new Set(
      (await this.prisma.shipment.findMany({ where: { brandId, awb: { in: [...new Set(recent.flatMap((m) => m.refs))] } }, select: { awb: true } })).map((x) => x.awb),
    );
    const m = recent.find((x) => x.refs.some((r) => ours.has(r)));
    return m ? { refs: m.refs.filter((r) => ours.has(r)), at: m.sentAt } : null;
  }

  /** Files a message on the parcel's case: the open one if there is one, else a new one. */
  private async fileOnShipment(brandId: string, s: Ship, type: string, l: Line, r: Reading, party: Exclude<Party, 'UNKNOWN'>, me: Actor, now: Date) {
    const pickupCase = groupOf(type) === 'PICKUPS' && s.pickupId;
    // The parcel's own case first: a reply naming this AWB is about it, not another parcel on the same pickup.
    const open =
      pickCase(await this.prisma.redFlag.findMany({ where: { brandId, resolvedAt: null, shipmentId: s.id }, orderBy: { createdAt: 'asc' } }), l.body, type) ??
      (pickupCase ? await this.prisma.redFlag.findFirst({ where: { brandId, resolvedAt: null, pickupId: s.pickupId }, orderBy: { createdAt: 'asc' } }) : null);
    if (open) {
      await this.issues.logChat(open.id, { party, who: l.sender, body: l.body, kind: r.kind, promiseAt: r.promiseAt, at: l.sentAt }, now);
      if (r.kind === 'CLAIM' && open.pickupId) await this.issues.hoursCheck(open.id, open.pickupId, l.sentAt);
      return { id: open.id, created: false };
    }
    // Nothing to open for a parcel that is done, unless someone says it is not.
    if (s.status === 'DELIVERED' && type !== 'NOT_RECEIVED' && type !== 'DAMAGED') return null;
    if (r.kind === 'DONE') return null;
    const raised = (await this.issues.raise(
      {
        type: r.kind === 'CLAIM' ? 'PICKUP_CLAIM' : type,
        body: `From the ${s.courier.name} WhatsApp group, ${l.sender}: ${l.body}`.slice(0, 2000),
        ...(pickupCase ? { pickupId: s.pickupId! } : { orderId: s.order.orderNumber }),
        waitingOn: party === 'OURS' ? 'COURIER' : 'OURS',
      },
      me,
      now,
    )) as { id: string };
    if (party !== 'OURS' && r.promiseAt) await this.issues.logChat(raised.id, { party, who: l.sender, body: l.body, kind: r.kind, promiseAt: r.promiseAt, at: l.sentAt }, now);
    return { id: raised.id, created: true };
  }

  /** A courier-level case: money owed, bookings blocked, or AWBs we do not hold here. */
  private async fileOnCourier(brandId: string, courier: { code: string; name: string }, type: string, l: Line, r: Reading, party: Exclude<Party, 'UNKNOWN'>, awbs: string[], me: Actor, now: Date) {
    const open = await this.prisma.redFlag.findFirst({ where: { brandId, type, courierCode: courier.code, shipmentId: null, pickupId: null, resolvedAt: null } });
    const list = awbs.length ? ` AWBs: ${awbs.join(', ')}.` : '';
    if (open) {
      await this.issues.logChat(open.id, { party, who: l.sender, body: `${l.body}${list}`.slice(0, 2000), kind: r.kind, promiseAt: r.promiseAt, at: l.sentAt }, now);
      if (r.amount && !open.amount) await this.prisma.redFlag.update({ where: { id: open.id }, data: { amount: r.amount } });
      if (awbs.length) {
        // The case title always names every AWB on it, so the courier sees which parcels without opening it.
        const known = [...new Set([...(/AWBs?: ([\d,\s A-Z-]+)/.exec(open.message)?.[1] ?? '').split(/[,\s]+/).filter((x) => x.length >= 8), ...awbs])];
        await this.prisma.redFlag.update({ where: { id: open.id }, data: { title: this.awbTitle(courier.name, type, known), message: `${open.message.replace(/ AWBs?: [\d,\s A-Z-]+\.?$/, '')} AWBs: ${known.join(', ')}.`.slice(0, 2000) } });
      }
      return { id: open.id, created: false };
    }
    if (r.kind === 'DONE') return null;
    const raised = (await this.issues.raise(
      {
        type,
        title: awbs.length ? this.awbTitle(courier.name, type, awbs) : undefined,
        body: `From the ${courier.name} WhatsApp group, ${l.sender}: ${l.body}${list}`.slice(0, 2000),
        courierCode: courier.code,
        waitingOn: party === 'OURS' ? 'COURIER' : 'OURS',
        ...(r.amount && ['CREDIT_NOTE_PENDING', 'OVERCHARGED', 'CLAIM_NOT_PAID'].includes(type) ? { amount: r.amount } : {}),
      },
      me,
      now,
    )) as { id: string };
    if (party !== 'OURS' && r.promiseAt) await this.issues.logChat(raised.id, { party, who: l.sender, body: l.body, kind: r.kind, promiseAt: r.promiseAt, at: l.sentAt }, now);
    return { id: raised.id, created: true };
  }

  /** "Xpressbees: pickup pending · 375731260024, 375731164629 +1" */
  private awbTitle(courier: string, type: string, awbs: string[]) {
    const shown = awbs.slice(0, 2).join(', ');
    return `${courier}: ${RAISED[type].label.toLowerCase()} · ${shown}${awbs.length > 2 ? ` +${awbs.length - 2}` : ''}`.slice(0, 120);
  }

  /** The Resolve Hub ledger: what was read, newest first. */
  async ledger(courierCode?: string) {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.chatMessage.findMany({ where: { brandId, ...(courierCode ? { courierCode } : {}) }, orderBy: { sentAt: 'desc' }, take: 100 });
    const [total, filed, promised] = await Promise.all([
      this.prisma.chatMessage.count({ where: { brandId } }),
      this.prisma.chatMessage.count({ where: { brandId, NOT: { flagIds: { isEmpty: true } } } }),
      this.prisma.chatMessage.count({ where: { brandId, promiseAt: { not: null } } }),
    ]);
    return {
      stats: { total, filed, promised },
      rows: rows.map((m) => ({ id: m.id, at: m.sentAt, sender: m.sender, party: m.party, courierCode: m.courierCode, body: m.body, kind: m.kind, refs: m.refs, unmatched: m.unmatched, flagIds: m.flagIds, promiseAt: m.promiseAt, readBy: m.readBy })),
    };
  }
}

/**
 * A parcel can have several open cases (a new address, a failed delivery, the
 * customer's "nobody came"): a courier message goes to the one it is about.
 */
export function pickCase<T extends { type: string; waitingOn: string | null }>(open: T[], body: string, type: string): T | null {
  if (!open.length) return null;
  // In order of priority: the customer's own word first.
  const by = (types: string[]) => types.map((t) => open.find((f) => f.type === t)).find(Boolean);
  if (NOT_AVAILABLE.test(body)) {
    const f = by(['FAKE_ATTEMPT', 'RTO_REQUESTED', 'NDR', 'NDR_36H', 'REATTEMPT_REQUESTED']);
    if (f) return f;
  }
  if (CONFIRMED.test(body)) {
    const f = by(/address|phone|number/i.test(body) ? ['DETAILS_CHANGED'] : /prepaid|cod|cash/i.test(body) ? ['COD_TO_PREPAID'] : /rto|return/i.test(body) ? ['RTO_REQUESTED'] : ['DETAILS_CHANGED', 'COD_TO_PREPAID', 'RTO_REQUESTED']);
    if (f) return f;
  }
  return open.find((f) => f.type === type) ?? open.find((f) => groupOf(f.type) === groupOf(type)) ?? open.find((f) => f.waitingOn === 'COURIER') ?? open[0];
}
