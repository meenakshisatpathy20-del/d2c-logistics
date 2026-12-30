import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { BrandService } from '../common/brand.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { APPROVALS_PER_PERSON_HOUR, BREAKER, breakerOpen, type Confidence, GROUP_ALL_PER_HOUR, GROUP_MESSAGES_PER_HOUR, modeNow, SAMPLE_SHARE, SAMPLE_WEEK_MIN, sureEnough, TOOLS } from './guard.js';

/** Batch triage: digest items under this many rupees may be approved together. */
export const LOW_RISK_BELOW = Number(process.env.LOW_RISK_BELOW ?? 50);
const BATCH_MAX = 50;
/** Never batched, whatever the amount: a person decides each one (refunds and cancellations above all). */
const NEVER_BATCH = new Set(['refund_customer', 'cancel_order', 'switch_courier', 'REFUND', 'CANCEL_ORDER', 'SWITCH_COURIER']);
export const lowRisk = (a: { kind: string; amount: unknown; needs: number }) => a.amount !== null && Number(a.amount) < LOW_RISK_BELOW && a.needs < 2 && !NEVER_BATCH.has(a.kind);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Actor = { id: string; name: string };
type Exec = (params: Record<string, unknown>, actor: Actor, now: Date) => Promise<string>;

export type Act<T> = {
  brandId: string;
  agent: string;
  tool: string;
  /** One line a person reads first: what the agent wants to do and why. */
  why: string;
  confidence?: Confidence | null;
  rule?: string;
  evidence?: string[];
  courierCode?: string | null;
  subjectId?: string | null;
  amount?: number | null;
  /** What a draft needs to run later, when a person approves it. */
  params?: Record<string, unknown>;
  run: () => Promise<T>;
  now: Date;
};
export type Acted<T> = { done: true; result: T; decisionId: string } | { done: false; outcome: 'DRAFTED' | 'ABSTAINED' | 'REFUSED'; approvalId?: string; decisionId: string; why: string[] };

/**
 * J1–J9 in one place: every agent write passes through here. It checks the tool is allowed,
 * abstains when the agent is not sure, applies the mode for the risk (with the circuit breaker
 * and the new-tool rule), keeps people's approvals inside an hourly budget, logs every decision
 * with its evidence, and picks a share of them for a person to check.
 */
/** L5: how long a person can change their mind after approving. */
export const UNDO_MINUTES = 10;

@Injectable()
export class GuardService {
  private exec = new Map<string, Exec>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: BrandService,
    private readonly alerts: AlertsService,
  ) {}

  /** A tool that can run later from an approved draft. */
  register(tool: string, fn: Exec) {
    this.exec.set(tool, fn);
  }

  async act<T>(d: Act<T>): Promise<Acted<T>> {
    const tool = TOOLS[d.tool];
    const base = { brandId: d.brandId, agent: d.agent, tool: d.tool, why: d.why.slice(0, 1000), confidence: d.confidence ?? null, rule: d.rule ?? null, evidence: (d.evidence ?? []).map((e) => e.slice(0, 500)), courierCode: d.courierCode ?? null, subjectId: d.subjectId ?? null, amount: d.amount ?? null, createdAt: d.now };
    if (!tool) {
      const x = await this.prisma.agentDecision.create({ data: { ...base, mode: 'PERSON', outcome: 'REFUSED' } });
      return { done: false, outcome: 'REFUSED', decisionId: x.id, why: ['not a tool the agents may use'] };
    }
    // J4: not sure enough, so the agent steps back and a person decides.
    if (!sureEnough(d.confidence, tool.minConfidence)) {
      const x = await this.prisma.agentDecision.create({ data: { ...base, mode: tool.mode, outcome: 'ABSTAINED' } });
      if (d.subjectId && (await this.prisma.redFlag.count({ where: { id: d.subjectId } }))) {
        await this.prisma.issueEvent.create({ data: { flagId: d.subjectId, kind: 'SYSTEM', actorName: 'Agent guard', actorParty: 'SYSTEM', body: `The agent was not sure enough to ${tool.label.toLowerCase()} (confidence ${(d.confidence ?? 'not sure').toLowerCase().replace('_', ' ')}), so a person decides. ${d.why}`, createdAt: d.now } });
      }
      return { done: false, outcome: 'ABSTAINED', decisionId: x.id, why: [`confidence below ${tool.minConfidence?.toLowerCase()}`] };
    }
    const { reversed, decided } = await this.record(d.brandId, d.tool, d.now);
    // Audit H6: chasing has its own 20 an hour; replies count too, so a flood of courier messages
    // cannot make the agent flood the group back (and get the company number banned).
    const overLimit =
      d.courierCode && d.tool === 'chase_in_group'
        ? (await this.groupMessagesLastHour(d.brandId, d.courierCode, d.now, ['chase_in_group'])) >= GROUP_MESSAGES_PER_HOUR
        : d.courierCode && d.tool === 'reply_in_group'
          ? (await this.groupMessagesLastHour(d.brandId, d.courierCode, d.now, ['chase_in_group', 'reply_in_group'])) >= GROUP_ALL_PER_HOUR
          : false;
    const m = modeNow(tool, { amount: d.amount, now: d.now, reversed, decided, overLimit });
    if (m.mode === 'AUTO') {
      const result = await d.run();
      const x = await this.prisma.agentDecision.create({ data: { ...base, mode: 'AUTO', outcome: 'DONE', sampled: Math.random() < SAMPLE_SHARE } });
      return { done: true, result, decisionId: x.id };
    }
    if (breakerOpen(reversed, decided)) await this.breakerAlert(d.brandId, d.tool, reversed, decided, d.now);
    const approval = await this.request(d.brandId, { kind: d.tool, agent: d.agent, summary: d.why, params: (d.params ?? {}) as Prisma.InputJsonValue, evidence: base.evidence, confidence: base.confidence, rule: [d.rule, ...m.why].filter(Boolean).join(' · ') || null, undo: tool.undo, amount: d.amount ?? null, needs: m.mode === 'TWO_PEOPLE' ? 2 : 1 }, d.now);
    const x = await this.prisma.agentDecision.create({ data: { ...base, mode: m.mode, outcome: 'DRAFTED', approvalId: approval.id } });
    await this.prisma.agentApproval.update({ where: { id: approval.id }, data: { decisionId: x.id } });
    return { done: false, outcome: 'DRAFTED', approvalId: approval.id, decisionId: x.id, why: m.why };
  }

  /** Log a decision that is itself the safe step (opening a case for a person): no gate, still on the record. */
  async note(d: Omit<Act<unknown>, 'run' | 'params'>) {
    return this.prisma.agentDecision.create({
      data: { brandId: d.brandId, agent: d.agent, tool: d.tool, mode: 'AUTO', outcome: 'DONE', why: d.why.slice(0, 1000), confidence: d.confidence ?? null, rule: d.rule ?? null, evidence: d.evidence ?? [], courierCode: d.courierCode ?? null, subjectId: d.subjectId ?? null, sampled: Math.random() < SAMPLE_SHARE, createdAt: d.now },
    });
  }

  /** J2: at most 15 approvals per person per hour interrupt anyone; the rest wait in the digest. */
  async request(brandId: string, a: { kind: string; agent?: string | null; summary: string; params: Prisma.InputJsonValue; evidence?: string[]; confidence?: string | null; rule?: string | null; undo?: string | null; amount?: number | null; needs?: number; requestedBy?: string | null }, now: Date) {
    const people = await this.prisma.user.count({ where: { brandId, active: true, role: { in: ['ADMIN', 'OPS'] } } });
    const lastHour = await this.prisma.agentApproval.count({ where: { brandId, digest: false, createdAt: { gte: new Date(now.getTime() - HOUR), lte: now } } });
    const digest = lastHour >= APPROVALS_PER_PERSON_HOUR * Math.max(1, people);
    return this.prisma.agentApproval.create({ data: { brandId, ...a, evidence: a.evidence ?? [], digest, createdAt: now } });
  }

  /**
   * A person's yes or no on a draft. Two-person approvals need a second, different person.
   * A no counts against the tool's record, like a reversal.
   */
  async decide(id: string, confirm: boolean, actor: Actor, now = new Date(), reason?: string) {
    const brandId = await this.brands.currentBrandId();
    const a = await this.prisma.agentApproval.findFirst({ where: { id, brandId } });
    if (!a) throw new NotFoundException('Request not found');
    if (a.status !== 'PENDING') throw new BadRequestException('This was already decided');
    if (!confirm) {
      // L9: why it was refused, kept with the request so the agent's record shows it.
      await this.prisma.agentApproval.update({ where: { id }, data: { status: 'CANCELLED', decidedBy: actor.id, decidedAt: now, result: reason ? `Refused: ${reason.slice(0, 300)}` : null } });
      if (a.decisionId) await this.prisma.agentDecision.update({ where: { id: a.decisionId }, data: { reversedAt: now, reversedBy: actor.name } });
      return { status: 'CANCELLED', result: `Cancelled by ${actor.name}${reason ? ` (${reason.slice(0, 300)})` : ''}. Nothing was changed.` };
    }
    if (a.needs >= 2) {
      if (a.firstBy === actor.id) throw new BadRequestException('A second, different person must approve this');
      if (!a.firstBy) {
        const first = await this.prisma.agentApproval.updateMany({ where: { id, status: 'PENDING', firstBy: null }, data: { firstBy: actor.id, firstAt: now } });
        if (first.count) return { status: 'PENDING', result: `First approval from ${actor.name}. A second person must approve before it runs.` };
      }
    }
    const claimed = await this.prisma.agentApproval.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'RUNNING', decidedBy: actor.id, decidedAt: now } });
    if (!claimed.count) throw new BadRequestException('This was already decided');
    const run = this.exec.get(a.kind);
    try {
      const result = run ? await run(a.params as Record<string, unknown>, actor, now) : `Approved by ${actor.name}. No automatic step: do it by hand.`;
      await this.prisma.agentApproval.update({ where: { id }, data: { status: 'DONE', result } });
      if (a.decisionId) await this.prisma.agentDecision.update({ where: { id: a.decisionId }, data: { outcome: 'DONE' } });
      return { status: 'DONE', result };
    } catch (e) {
      await this.prisma.agentApproval.update({ where: { id }, data: { status: 'FAILED', result: (e as Error).message } });
      return { status: 'FAILED', result: (e as Error).message };
    }
  }

  /**
   * Batch triage: a person approves, in one go, the small digest items they are looking at: each under
   * ₹50, one-person, never a refund or cancellation. Each runs through the same single approval as a
   * tap would, and each gets its own audit entry, so the record is the same as approving them one by one.
   */
  async batchApproveLowRisk(ids: string[], actor: Actor, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.agentApproval.findMany({ where: { brandId, id: { in: ids.slice(0, BATCH_MAX) }, status: 'PENDING', digest: true } });
    const batchId = `batch_${now.getTime().toString(36)}_${actor.id.slice(-6)}`;
    const results: { id: string; status: string; result: string }[] = [];
    for (const a of rows) {
      if (!lowRisk(a)) {
        results.push({ id: a.id, status: 'SKIPPED', result: 'Not low-risk: decide it on its own' });
        continue;
      }
      const r = await this.decide(a.id, true, actor, now).catch((e: Error) => ({ status: 'FAILED', result: e.message }));
      await this.prisma.auditLog.create({
        data: { brandId, actorId: actor.id || null, action: 'AGENT_APPROVAL_BATCH', entityType: 'AgentApproval', entityId: a.id, after: { batchId, kind: a.kind, amount: a.amount === null ? null : Number(a.amount), summary: a.summary, status: r.status, result: r.result.slice(0, 300) }, createdAt: now },
      });
      results.push({ id: a.id, status: r.status, result: r.result });
    }
    return { batchId, approved: results.filter((r) => r.status === 'DONE').length, results };
  }

  /** The approvals waiting for a person: evidence first. Over the budget they sit in the digest. */
  async approvals() {
    const brandId = await this.brands.currentBrandId();
    const rows = await this.prisma.agentApproval.findMany({ where: { brandId, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 200 });
    const card = (a: (typeof rows)[number]) => ({
      id: a.id, kind: a.kind, tool: TOOLS[a.kind]?.label ?? a.kind, agent: a.agent, summary: a.summary, evidence: a.evidence, confidence: a.confidence, rule: a.rule, undo: a.undo ?? TOOLS[a.kind]?.undo ?? null,
      amount: a.amount === null ? null : Number(a.amount), needs: a.needs, approvedOnce: !!a.firstBy, createdAt: a.createdAt,
    });
    // L5: approved in the last 10 minutes: a person can still say they changed their mind, with the steps to undo it.
    const done = await this.prisma.agentApproval.findMany({ where: { brandId, status: 'DONE', decidedAt: { gte: new Date(Date.now() - UNDO_MINUTES * 60_000) } }, orderBy: { decidedAt: 'desc' }, take: 20 });
    const decisions = await this.prisma.agentDecision.findMany({ where: { id: { in: done.map((a) => a.decisionId).filter((x): x is string => !!x) } }, select: { id: true, reversedAt: true } });
    const recent = done
      .filter((a) => a.decisionId && !decisions.find((d) => d.id === a.decisionId)?.reversedAt)
      .map((a) => ({ ...card(a), decisionId: a.decisionId!, result: a.result, undoBy: new Date(a.decidedAt!.getTime() + UNDO_MINUTES * 60_000) }));
    return { now: rows.filter((a) => !a.digest).map(card), digest: rows.filter((a) => a.digest).map((a) => ({ ...card(a), lowRisk: lowRisk(a) })), recent, lowRiskBelow: LOW_RISK_BELOW };
  }

  /** J6: a person says an agent decision was wrong (or the case it closed was reopened). */
  async reverse(id: string, actor: Actor, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const d = await this.prisma.agentDecision.findFirst({ where: { id, brandId } });
    if (!d) throw new NotFoundException('Decision not found');
    await this.prisma.agentDecision.update({ where: { id }, data: { reversedAt: d.reversedAt ?? now, reversedBy: d.reversedBy ?? actor.name } });
    return this.track(d.tool, now);
  }

  /** Reopening a case the agent closed counts against the tool that closed it. */
  async reversedFor(subjectId: string, tools: string[], by: string, now: Date) {
    await this.prisma.agentDecision.updateMany({ where: { subjectId, tool: { in: tools }, outcome: 'DONE', reversedAt: null }, data: { reversedAt: now, reversedBy: by } });
  }

  /** J5: the person's check of a sampled decision. Wrong counts like a reversal. */
  async check(id: string, right: boolean, actor: Actor, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const d = await this.prisma.agentDecision.findFirst({ where: { id, brandId } });
    if (!d) throw new NotFoundException('Decision not found');
    await this.prisma.agentDecision.update({ where: { id }, data: { sampled: true, checkedBy: actor.name, checkedAt: now, checkRight: right } });
    return this.track(d.tool, now);
  }

  /** J5 + F2: top the week's sample up to 20 per courier group (5% are picked at random already). */
  async sampleWeek(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - 7 * DAY);
    const groups = await this.prisma.agentDecision.groupBy({ by: ['courierCode'], where: { brandId, outcome: 'DONE', createdAt: { gte: from } }, _count: true });
    let picked = 0;
    for (const g of groups) {
      const have = await this.prisma.agentDecision.count({ where: { brandId, courierCode: g.courierCode, sampled: true, createdAt: { gte: from } } });
      const need = Math.min(SAMPLE_WEEK_MIN, g._count) - have;
      if (need <= 0) continue;
      const pool = await this.prisma.agentDecision.findMany({ where: { brandId, courierCode: g.courierCode, outcome: 'DONE', sampled: false, createdAt: { gte: from } }, select: { id: true }, take: 500 });
      const ids = pool.map((p) => p.id).sort(() => Math.random() - 0.5).slice(0, need);
      if (ids.length) picked += (await this.prisma.agentDecision.updateMany({ where: { id: { in: ids } }, data: { sampled: true } })).count;
    }
    return picked;
  }

  private hourDone = new Map<string, number>();

  /** Once an hour: top up the week's sample, and one notice for approvals waiting in the digest. */
  async hourly(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const hour = Math.floor(now.getTime() / HOUR);
    if (this.hourDone.get(brandId) === hour) return null;
    this.hourDone.set(brandId, hour);
    const sampled = await this.sampleWeek(now);
    const waiting = await this.prisma.agentApproval.count({ where: { brandId, status: 'PENDING', digest: true } });
    if (waiting) {
      const ops = await this.prisma.user.findFirst({ where: { brandId, role: 'OPS', active: true }, orderBy: { createdAt: 'asc' } }) ?? (await this.prisma.user.findFirst({ where: { brandId, role: 'ADMIN', active: true }, orderBy: { createdAt: 'asc' } }));
      if (ops) await this.alerts.send({ brandId, userId: ops.id, channel: 'APP', to: ops.name, kind: 'AGENT_DIGEST', title: `${waiting} agent request${waiting > 1 ? 's' : ''} in the digest`, body: 'More requests than one person should handle in an hour came in; these wait here instead of interrupting. Look when you have a moment.', link: '/agent', dedupeKey: `digest:${hour}`, now });
    }
    return { sampled, digest: waiting };
  }

  /** The sampled decisions still waiting for a person's check. */
  async toCheck() {
    const brandId = await this.brands.currentBrandId();
    return this.prisma.agentDecision.findMany({ where: { brandId, sampled: true, checkedAt: null }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  /** J6 decision log, newest first. */
  async log(q: { tool?: string; agent?: string; page?: number }) {
    const brandId = await this.brands.currentBrandId();
    const where = { brandId, ...(q.tool ? { tool: q.tool } : {}), ...(q.agent ? { agent: q.agent } : {}) };
    const page = Math.max(1, q.page ?? 1);
    const [total, rows] = await Promise.all([this.prisma.agentDecision.count({ where }), this.prisma.agentDecision.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50 })]);
    return { total, page, pages: Math.max(1, Math.ceil(total / 50)), rows: rows.map((r) => ({ ...r, amount: r.amount === null ? null : Number(r.amount), label: TOOLS[r.tool]?.label ?? r.tool })) };
  }

  /** J7: each tool's track record, "right 46 of 50", and the mode it runs under now. */
  async track(only?: string, now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const out = [];
    for (const [key, t] of Object.entries(TOOLS)) {
      if (only && key !== only) continue;
      const { reversed, decided } = await this.record(brandId, key, now);
      const m = modeNow(t, { now, reversed, decided });
      out.push({ tool: key, label: t.label, setMode: t.mode, modeNow: m.mode, why: m.why, decided, right: decided - reversed, reversed, text: decided ? `Right ${decided - reversed} of ${decided}` : 'No decisions yet' });
    }
    return only ? out[0] : out;
  }

  /** F3: the agents' own numbers. */
  async kpis(now = new Date()) {
    const brandId = await this.brands.currentBrandId();
    const from = new Date(now.getTime() - BREAKER.days * DAY);
    const rows = await this.prisma.agentDecision.findMany({ where: { brandId, createdAt: { gte: from } }, select: { agent: true, outcome: true, reversedAt: true, checkRight: true, checkedAt: true, sampled: true } });
    const approvals = await this.prisma.agentApproval.findMany({ where: { brandId, createdAt: { gte: from }, decidedAt: { not: null } }, select: { createdAt: true, decidedAt: true } });
    const waits = approvals.map((a) => (a.decidedAt!.getTime() - a.createdAt.getTime()) / 60_000).sort((a, b) => a - b);
    const agents = [...new Set(rows.map((r) => r.agent))];
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
    return {
      days: BREAKER.days,
      approvalsPerHour: Math.round((approvals.length / (BREAKER.days * 24)) * 10) / 10,
      medianMinutesToApprove: waits.length ? Math.round(waits[Math.floor(waits.length / 2)]) : null,
      agents: agents.map((agent) => {
        const mine = rows.filter((r) => r.agent === agent);
        const done = mine.filter((r) => r.outcome === 'DONE');
        const checked = mine.filter((r) => r.checkedAt);
        return {
          agent,
          decisions: mine.length,
          autoPct: pct(done.length, mine.length),
          abstainPct: pct(mine.filter((r) => r.outcome === 'ABSTAINED').length, mine.length),
          draftedPct: pct(mine.filter((r) => r.outcome === 'DRAFTED').length, mine.length),
          reversalPct: pct(mine.filter((r) => r.reversedAt || r.checkRight === false).length, done.length),
          checked: checked.length,
          checkedRightPct: checked.length ? pct(checked.filter((r) => r.checkRight).length, checked.length) : null,
        };
      }),
    };
  }

  private async record(brandId: string, tool: string, now: Date) {
    const where = { brandId, tool, outcome: { in: ['DONE', 'DRAFTED'] }, createdAt: { gte: new Date(now.getTime() - BREAKER.days * DAY), lte: now } };
    const [decided, reversed] = await Promise.all([this.prisma.agentDecision.count({ where }), this.prisma.agentDecision.count({ where: { ...where, OR: [{ reversedAt: { not: null } }, { checkRight: false }] } })]);
    return { decided, reversed };
  }

  /** F2: unprompted messages to one courier group in the last hour (answers in a conversation do not count). */
  private groupMessagesLastHour(brandId: string, courierCode: string, now: Date, tools: string[]) {
    return this.prisma.agentDecision.count({ where: { brandId, courierCode, tool: { in: tools }, outcome: 'DONE', createdAt: { gte: new Date(now.getTime() - HOUR), lte: now } } });
  }

  private async breakerAlert(brandId: string, tool: string, reversed: number, decided: number, now: Date) {
    const founder = await this.prisma.user.findFirst({ where: { brandId, role: 'ADMIN', active: true }, orderBy: { createdAt: 'asc' } });
    if (!founder) return;
    const week = Math.floor(now.getTime() / (7 * DAY));
    await this.alerts.send({ brandId, userId: founder.id, channel: 'APP', to: founder.name, kind: 'AGENT_BREAKER', title: `Agent now drafts "${TOOLS[tool]?.label ?? tool}" for a person`, body: `People reversed ${reversed} of its last ${decided} decisions (over 1 in 10), so it asks first until that improves.`, link: '/agent', dedupeKey: `breaker:${tool}:${week}`, now });
  }
}
