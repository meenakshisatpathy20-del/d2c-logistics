import { termsFor } from './claims.js';
import { Injectable, NotFoundException, type OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { BookingRequest, BookingResult, CourierAdapter, LaneBlocks, RateQuote, RateRequest } from './courier.types.js';
import { DemoCourierAdapter } from './demo/demo-courier.adapter.js';
import { liveAdapter } from './live/registry.js';
import { DEMO_COURIERS } from './demo/profiles.js';
import { goLive } from '../common/go-live.js';

/**
 * Registry of courier adapters. Today every courier is in DEMO mode;
 * when a live account is ready, its live adapter replaces the demo one here.
 */
/**
 * E4: couriers reached through an aggregator (set in AGGREGATOR_CODES, comma separated) are a backup only:
 * never recommended, and tried at booking only after every direct courier failed.
 */
export const isAggregator = (code: string) => (process.env.AGGREGATOR_CODES ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean).includes(code.toUpperCase());

/** Per courier per area (first 3 digits of the pin code), from our own last 90 days. */
export type LaneStat = { delivered: number; rto: number; fake?: number; tried?: number; onTime?: number; p50?: number | null; p90?: number | null };

/** Couriers below this pickup on-time % are never recommended while a reliable one is available. */
export const RELIABLE_PICKUP_PCT = 85;
/** Parcels to an area before its delivery success counts. */
export const LANE_MIN = 10;
/** A complete rate card covers parcels up to this weight. */
export const CARD_TOP_GRAMS = 10_000;

/** A courier's booking connection failed; carries which courier, for failover and the issue. */
export class BookingError extends Error {
  constructor(
    readonly courierCode: string,
    readonly courierName: string,
    readonly reason: string,
    /** No answer (timeout, dropped connection): the courier may have booked it. */
    readonly unknown = false,
  ) {
    super(`${courierName}: ${reason}`);
  }
}

/** A failure where we cannot know whether the courier acted: a timeout or a dropped connection. */
export const noAnswer = (e: unknown) => {
  const err = e as { name?: string; message?: string; cause?: { code?: string } };
  return err?.name === 'TimeoutError' || err?.name === 'AbortError' || /fetch failed|timed? ?out|ECONNRESET|socket hang up/i.test(err?.message ?? '') || ['ECONNRESET', 'UND_ERR_SOCKET', 'ETIMEDOUT'].includes(err?.cause?.code ?? '');
};

@Injectable()
export class CouriersService implements OnModuleInit {
  // A courier with all its API keys set books live (live/registry.ts); every other courier stays in demo.
  private readonly adapters = new Map<string, CourierAdapter>(DEMO_COURIERS.map((p) => [p.code, liveAdapter(p) ?? new DemoCourierAdapter(p)]));
  /** Couriers switched off by our team (account on hold, too many misses): never offered or used. */
  private readonly off = new Set<string>();
  /** Demo only: couriers set to fail every booking, to show failover and connection health. */
  private readonly failing = new Map<string, string>();
  /** Last booking result per courier, so a courier failing right now is not recommended. */
  private readonly lastResult = new Map<string, { ok: boolean; at: number }>();
  /** Contract rate cards: "COURIER:ZONE" to its slabs, lightest first. */
  private slabs = new Map<string, { upTo: number; price: number }[]>();

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async onModuleInit() {
    if (!this.prisma) return;
    // The go-live checklist and screens read the mode from the database: keep it true to the adapter.
    for (const a of this.adapters.values()) await this.prisma.courier.updateMany({ where: { code: a.code, NOT: { mode: a.mode } }, data: { mode: a.mode } });
    const rows = await this.prisma.courier.findMany({ select: { code: true, active: true, simulateError: true, lastBookedAt: true, lastFailedAt: true } });
    for (const r of rows) {
      if (!r.active) this.off.add(r.code);
      if (r.lastFailedAt && (!r.lastBookedAt || r.lastFailedAt > r.lastBookedAt)) this.lastResult.set(r.code, { ok: false, at: r.lastFailedAt.getTime() });
      if (r.simulateError) this.failing.set(r.code, r.simulateError);
    }
    await this.loadSlabs();
  }

  /** Reads every rate card from the database (on start, and after a card is saved). */
  async loadSlabs() {
    if (!this.prisma) return;
    const rows = await this.prisma.rateSlab.findMany({ orderBy: { upToGrams: 'asc' } });
    const next = new Map<string, { upTo: number; price: number }[]>();
    for (const r of rows) next.set(`${r.courierCode}:${r.zone}`, [...(next.get(`${r.courierCode}:${r.zone}`) ?? []), { upTo: r.upToGrams, price: Number(r.price) }]);
    this.slabs = next;
  }

  /** Every courier's card per zone it serves, with what is missing, for the Rates screen. */
  rateCards() {
    return DEMO_COURIERS.map((p) => ({
      courierCode: p.code,
      courierName: p.name,
      zones: p.zones.map((zone) => {
        const slabs = this.slabs.get(`${p.code}:${zone}`) ?? [];
        const top = slabs.at(-1)?.upTo ?? 0;
        return {
          zone,
          slabs: slabs.map((x) => ({ upToGrams: x.upTo, price: x.price })),
          missing: !slabs.length ? 'No card for this zone' : top < CARD_TOP_GRAMS ? `Nothing above ${top / 1000} kg` : null,
        };
      }),
    }));
  }

  /**
   * A quote priced from the courier's rate card: the smallest slab the parcel
   * fits. Heavier than the card covers, or no card for the zone: the per-500 g
   * rate, flagged so the card gets completed.
   */
  private priced(code: string, q: RateQuote): RateQuote {
    const kg = (g: number) => `${g / 1000} kg`;
    const card = this.slabs.get(`${code}:${q.zone}`);
    if (!card?.length) return this.slabs.size ? { ...q, rateSource: 'FORMULA', slabMissing: `No ${q.zone.toLowerCase()} rate card: priced at the per-500 g rate` } : { ...q, rateSource: 'FORMULA' };
    const slab = card.find((x) => x.upTo >= q.chargedWeightGrams);
    if (!slab) return { ...q, rateSource: 'FORMULA', slabMissing: `No ${kg(q.chargedWeightGrams)} slab on the ${q.zone.toLowerCase()} card (it stops at ${kg(card.at(-1)!.upTo)}): priced at the per-500 g rate` };
    const freight = slab.price;
    return { ...q, freight, total: Math.round((freight + q.codCharge) * 100) / 100, rateSource: 'SLAB', slab: `up to ${kg(slab.upTo)}` };
  }

  /**
   * Books through the courier's connection and records its health: when it last
   * worked, when it last failed and why, and how many failures in 24 hours.
   */
  async bookWith(code: string, req: BookingRequest, now: Date = new Date()): Promise<BookingResult> {
    const adapter = this.get(code);
    try {
      const simulated = this.failing.get(code);
      if (simulated) throw new Error(simulated);
      const result = await adapter.book(req, now);
      // What we owe the courier follows its rate card, not a formula.
      const card = this.priced(code, adapter.quote(req));
      if (card.rateSource === 'SLAB') result.chargedAmount = card.total;
      this.lastResult.set(code, { ok: true, at: now.getTime() });
      if (this.prisma) await this.prisma.courier.update({ where: { code }, data: { lastBookedAt: now } });
      return result;
    } catch (e) {
      const message = (e as Error).message || 'Booking failed';
      this.lastResult.set(code, { ok: false, at: now.getTime() });
      if (this.prisma) {
        const c = await this.prisma.courier.findUnique({ where: { code } });
        const recent = c?.lastFailedAt && now.getTime() - c.lastFailedAt.getTime() < 24 * 3600_000;
        await this.prisma.courier.update({
          where: { code },
          data: { lastFailedAt: now, lastError: message.slice(0, 300), failures24h: recent ? { increment: 1 } : 1 },
        });
      }
      throw new BookingError(code, adapter.name, message, noAnswer(e));
    }
  }

  /**
   * Morning connection check for one courier: its login is tested with a
   * harmless call. A failure marks it failing, so it is not recommended until
   * a booking or the next check works.
   */
  async ping(code: string, now: Date = new Date()): Promise<{ ok: boolean; note: string }> {
    const a = this.get(code);
    const simulated = this.failing.get(code);
    const r = simulated ? { ok: false, note: simulated } : a.ping ? await a.ping() : { ok: true, note: 'Demo connection' };
    if (!r.ok) this.lastResult.set(code, { ok: false, at: now.getTime() });
    if (this.prisma) await this.prisma.courier.update({ where: { code }, data: { lastCheckAt: now, lastCheckOk: r.ok, lastCheckNote: r.note.slice(0, 300) } });
    return r;
  }

  /** Demo switch: make a courier's bookings fail (e.g. "Courier authentication failed"), or clear it. */
  async simulateFailure(code: string, message: string | null) {
    this.get(code);
    if (this.prisma) await this.prisma.courier.update({ where: { code }, data: { simulateError: message } });
    if (message) this.failing.set(code, message);
    else this.failing.delete(code);
  }

  /** Connection health per courier, for Settings. */
  async health(now: Date = new Date()) {
    const rows = this.prisma ? await this.prisma.courier.findMany() : [];
    return this.list().map((c) => {
      const r = rows.find((x) => x.code === c.code);
      const failedRecently = !!r?.lastFailedAt && now.getTime() - r.lastFailedAt.getTime() < 24 * 3600_000;
      const okAfterFailure = !!r?.lastBookedAt && !!r?.lastFailedAt && r.lastBookedAt > r.lastFailedAt;
      return {
        ...c,
        lastBookedAt: r?.lastBookedAt ?? null,
        lastFailedAt: r?.lastFailedAt ?? null,
        lastError: r?.lastError ?? null,
        failures24h: failedRecently ? (r?.failures24h ?? 0) : 0,
        health: !c.active ? 'off' : failedRecently && !okAfterFailure ? 'failing' : 'ok',
        simulated: this.failing.get(c.code) ?? null,
      };
    });
  }

  isActive(code: string) {
    // GO_LIVE: a courier still in demo mode is never offered or booked, so no real order gets a made-up AWB.
    if (goLive() && this.adapters.get(code)?.mode === 'DEMO') return false;
    return !this.off.has(code);
  }

  /** Switch a courier off or on; takes effect for every new booking and every pickup move at once. */
  async setActive(code: string, active: boolean) {
    this.get(code);
    if (this.prisma) await this.prisma.courier.update({ where: { code }, data: { active } });
    if (active) this.off.delete(code);
    else this.off.add(code);
  }

  list() {
    return [...this.adapters.values()].map((a) => ({
      code: a.code,
      name: a.name,
      mode: a.mode,
      active: this.isActive(a.code),
      pickupOnTimePct: this.pickupOnTimePct(a.code),
    }));
  }

  /** Delivered vs returned per courier per area ("EKART:400"), from our own parcels. */
  private lanes: Record<string, LaneStat> = {};

  setLaneStats(stats: Record<string, LaneStat>) {
    this.lanes = stats;
  }

  /** Delivery success to this pin code's area, once there are at least LANE_MIN parcels to judge by. */
  laneSuccess(code: string, pincode: string): { pct: number | null; parcels: number; fake: number } {
    const l = this.lanes[`${code}:${pincode.slice(0, 3)}`];
    const parcels = l ? l.delivered + l.rto : 0;
    return { pct: l && parcels >= LANE_MIN ? Math.round((l.delivered / parcels) * 100) : null, parcels, fake: l?.fake ?? 0 };
  }

  /** E1: how reliably this courier reaches this area: on-time %, typical and slow days to the first attempt. */
  laneTiming(code: string, pincode: string): { onTimePct: number | null; daysTypical: number | null; daysSlow: number | null; tried: number } {
    const l = this.lanes[`${code}:${pincode.slice(0, 3)}`];
    const tried = l?.tried ?? 0;
    if (!l || tried < LANE_MIN) return { onTimePct: null, daysTypical: null, daysSlow: null, tried };
    const r = (x: number | null | undefined) => (x == null ? null : Math.round(x * 10) / 10);
    return { onTimePct: Math.round(((l.onTime ?? 0) / tried) * 100), daysTypical: r(l.p50), daysSlow: r(l.p90), tried };
  }

  /**
   * A3: share of this courier's delivery attempts that customers disputed ("nobody came"), all areas,
   * once there are 20 attempts to judge by. Used in courier choice; the rule is not shown to couriers.
   */
  disputePct(code: string): number | null {
    let tried = 0;
    let fake = 0;
    for (const [k, l] of Object.entries(this.lanes)) {
      if (!k.startsWith(`${code}:`)) continue;
      tried += l.tried ?? 0;
      fake += l.fake ?? 0;
    }
    return tried >= 20 ? Math.round((fake / tried) * 1000) / 10 : null;
  }

  /** Earned pickup on-time %, from the scorecards (refreshed with the job loop). */
  private earned: Record<string, number> = {};

  setEarnedPickupPct(byCode: Record<string, number>) {
    this.earned = byCode;
  }

  /** The figure in the contract, used until we have enough history of our own. */
  contractPickupPct(code: string): number {
    return DEMO_COURIERS.find((p) => p.code === code)?.pickupOnTimePct ?? 90;
  }

  /** Pickup on-time %: earned from our own pickups when there is enough history, else the contract figure. */
  pickupOnTimePct(code: string): number {
    return this.earned[code] ?? this.contractPickupPct(code);
  }

  pickupPctSource(code: string): 'earned' | 'contract' {
    return code in this.earned ? 'earned' : 'contract';
  }

  /** The courier a missed or unconfirmed pickup moves to: the most reliable one. */
  backupFor(code: string): string {
    const ranked = [...DEMO_COURIERS]
      .filter((p) => p.code !== code && p.zones.length > 1)
      .sort((a, b) => this.pickupOnTimePct(b.code) - this.pickupOnTimePct(a.code));
    return ranked[0].code;
  }

  /** Every courier adapter, live and demo. */
  all(): CourierAdapter[] {
    return [...this.adapters.values()];
  }

  /** The courier's name, or the code if it is not one of ours. */
  nameOf(code: string): string {
    return this.adapters.get(code)?.name ?? code;
  }

  get(code: string): CourierAdapter {
    const adapter = this.adapters.get(code);
    if (!adapter) throw new NotFoundException(`Unknown courier ${code}`);
    return adapter;
  }

  /**
   * Quotes from every courier: serviceable first, then cheapest, then fastest on a price tie.
   * One quote is marked recommended: among couriers whose pickups are reliable, the
   * cheapest once its returns to this area are counted (our own delivery history),
   * so a courier that keeps missing pickups or bringing parcels back is not suggested just because it is cheap.
   */
  compareRates(req: RateRequest, blocks: LaneBlocks = { embargoed: {}, stuck: {} }): RateQuote[] {
    const quotes = [...this.adapters.values()]
      .map((a) => {
        const lane = this.laneSuccess(a.code, req.destinationPincode);
        const base = this.priced(a.code, a.quote(req));
        // A parcel that comes back costs the forward freight again for the return, and the sale.
        // Attempts the customer told us never happened: each one is a wasted day and often a return, so it counts against the courier here.
        const fakeShare = lane.parcels ? Math.min(1, lane.fake / lane.parcels) : lane.fake > 0 ? 1 : 0;
        const effectiveCost = Math.round(base.total + (lane.pct === null ? 0 : ((100 - lane.pct) / 100) * 2 * base.total) + fakeShare * base.total);
        const t = this.laneTiming(a.code, req.destinationPincode);
        const q = { ...base, liabilityCap: termsFor(a.code).liabilityCap, pickupOnTimePct: this.pickupOnTimePct(a.code), pickupPctSource: this.pickupPctSource(a.code), deliveredPct: lane.pct, laneParcels: lane.parcels, fakeAttempts: lane.fake, effectiveCost, onTimePct: t.onTimePct, daysTypical: t.daysTypical, daysSlow: t.daysSlow };
        if (!this.isActive(a.code)) return { ...q, serviceable: false, switchedOff: true };
        if (blocks.embargoed[a.code] && q.serviceable) return { ...q, serviceable: false, embargoed: blocks.embargoed[a.code] };
        return blocks.stuck[a.code] ? { ...q, stuck: blocks.stuck[a.code] } : q;
      })
      .sort(
        (a, b) =>
          Number(b.serviceable) - Number(a.serviceable) || a.total - b.total || a.etaDays - b.etaDays,
      );
    // A courier whose last booking failed in the past 30 minutes is shown, but not recommended.
    const failingNow = (code: string) => {
      const r = this.lastResult.get(code);
      return !!r && !r.ok && Date.now() - r.at < 30 * 60_000;
    };
    const serviceable = quotes.filter((q) => q.serviceable);
    const direct = serviceable.filter((q) => !isAggregator(q.courierCode));
    const healthy = (direct.length ? direct : serviceable).filter((q) => !failingNow(q.courierCode) && !q.stuck);
    // Recommended: among couriers that pick up reliably, the lowest price once returns to this area are counted.
    const byEffective = (xs: RateQuote[]) => [...xs].sort((a, b) => (a.effectiveCost ?? a.total) - (b.effectiveCost ?? b.total) || a.etaDays - b.etaDays)[0];
    // E1: first the couriers most likely to keep the promised date here (within 10 points of the best
    // on-time record), then the cheapest of those. Without enough history, price decides as before.
    // A3: a courier whose customers often say "nobody came" (5% or more of attempts) is picked only if nobody else can go.
    const honest = healthy.filter((q) => (this.disputePct(q.courierCode) ?? 0) < 5);
    const reliable = (honest.length ? honest : healthy).filter((q) => q.pickupOnTimePct >= RELIABLE_PICKUP_PCT);
    const known = reliable.filter((q) => q.onTimePct != null);
    const best = known.length ? Math.max(...known.map((q) => q.onTimePct!)) : null;
    const keeps = best === null ? reliable : reliable.filter((q) => q.onTimePct == null || q.onTimePct >= best - 10);
    const cheap = byEffective(keeps) ?? byEffective(reliable) ?? healthy[0] ?? serviceable[0];
    // A day sooner cuts returns, above all on COD: a faster reliable courier wins for at most ₹10 or 5% more.
    const cost = (q: RateQuote) => q.effectiveCost ?? q.total;
    const sooner = cheap ? byEffective(keeps.filter((q) => q.etaDays < cheap.etaDays && cost(q) - cost(cheap) <= Math.max(10, cost(cheap) * 0.05))) : undefined;
    const pick = sooner ?? cheap;
    const why = pick ? this.whyPicked(pick, cheap, sooner, serviceable, reliable) : undefined;
    return quotes.map((q) => ({ ...q, recommended: q === pick, ...(q === pick && why ? { why } : {}), ...(failingNow(q.courierCode) ? { failingNow: true } : {}) }));
  }

  /** One plain line on why this courier is recommended, naming the cheaper ones it beat. */
  private whyPicked(pick: RateQuote, cheap: RateQuote | undefined, sooner: RateQuote | undefined, serviceable: RateQuote[], reliable: RateQuote[]): string {
    const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
    const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
    const parts =
      sooner && cheap && sooner !== cheap
        ? [`${days(cheap.etaDays - sooner.etaDays)} faster than ${cheap.courierName} for ${rs(sooner.total - cheap.total)} more; a sooner delivery means fewer returns`]
        : [`Lowest cost of the couriers that pick up on time (${RELIABLE_PICKUP_PCT}%+)${pick.deliveredPct != null ? ', counting returns to this area' : ''}`];
    const skipped = serviceable.filter((q) => q !== pick && q.total <= pick.total && !reliable.includes(q));
    if (skipped.length) parts.push(`Not ${skipped.map((q) => `${q.courierName}: picks up on time only ${q.pickupOnTimePct}%`).join('; ')}`);
    return parts.join('. ');
  }
}
