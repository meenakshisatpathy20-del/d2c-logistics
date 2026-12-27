"use client";

import clsx from "clsx";
import { ArrowRight, Play, ShieldCheck, Sparkles } from "lucide-react";
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { JarvisCard } from "@/components/home/jarvis-card";
import { NeedsYou } from "@/components/home/needs-you";
import { SetupChecklist } from "@/app/(app)/setup/setup-wizard";
import { ParcelJourney } from "@/components/home/parcel-journey";
import { getAgentsToday, getRoom, getRooms, getSetup, playDemoChat, type RoomMessage } from "@/lib/api";
import { useLive } from "@/lib/use-live";
import { useViewMode } from "@/lib/view-mode";

const TEAM = {
  TRIAGE: { name: "Triage", job: "Reads every courier message and photo, finds the AWBs, files the ask, promise or excuse.", face: "bg-brand-orange text-white", soft: "bg-brand-orange-soft", bar: "bg-brand-orange" },
  CHASER: { name: "Chaser", job: "Answers in the group, asks the named person for a time and holds them to it.", face: "bg-brand-pink text-white", soft: "bg-brand-pink-soft", bar: "bg-brand-pink" },
  PROOF: { name: "Proof", job: "Checks “warehouse closed”: the photo’s own time, vendor hours, the pickup scan.", face: "bg-navy text-white", soft: "bg-page", bar: "bg-navy" },
  PAYMENT: { name: "Payment", job: "Nothing ships until the money is in our account and not refunded.", face: "bg-brand-yellow text-navy", soft: "bg-brand-amber-soft", bar: "bg-brand-yellow" },
} as const;
type AgentKey = keyof typeof TEAM;
/** Reminders on the watch clock are the Chaser at work. */
const CLOCK = TEAM.CHASER;

type FeedItem = RoomMessage & { room: string; roomCode: string };

/** Every agent action across the courier groups, newest first. */
async function loadFeed(): Promise<FeedItem[]> {
  const { rooms } = await getRooms();
  const busy = rooms.filter((r) => r.messages > 0).slice(0, 8);
  const feeds = await Promise.all(busy.map((r) => getRoom(r.code).then((f) => ({ r, f }))));
  return feeds
    .flatMap(({ r, f }) => f.messages.filter((m) => m.agent).map((m) => ({ ...m, room: r.name, roomCode: r.code })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 14);
}

const ago = (at: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

function CountUp({ to }: { to: number }) {
  const v = useMotionValue(0);
  const shown = useTransform(v, (x) => Math.round(x).toLocaleString("en-IN"));
  useEffect(() => {
    const c = animate(v, to, { duration: 1.1, ease: "easeOut" });
    return () => c.stop();
  }, [to, v]);
  return <motion.span>{shown}</motion.span>;
}

export function MissionControl() {
  const { data: setup } = useLive(getSetup, 60_000);
  const [mode, setMode] = useViewMode();

  return (
    <div className="space-y-6">
      {/* A new company: the setup checklist stays until all 5 steps are done. */}
      {setup ? <SetupChecklist s={setup} /> : null}
      {/* First: only what needs a person today, grouped by cause, costliest first. */}
      <NeedsYou />
      {/* Simple view stops here: a new user sees only what to do. */}
      {mode === "simple" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-dashed border-line bg-white/70 px-6 py-4">
          <p className="text-[13.5px] text-ink-2">
            Simple view shows only what needs you. The AI team, the founder&apos;s briefing, courier scores and live numbers are in the full view.
          </p>
          <button type="button" onClick={() => setMode("full")} className="flex h-10 items-center gap-2 rounded-full bg-navy px-4 text-[13px] font-semibold text-white">
            Show everything <ArrowRight size={15} />
          </button>
        </div>
      ) : (
        <FullHome />
      )}
    </div>
  );
}

function FullHome() {
  const router = useRouter();
  const { data: stats } = useLive(getAgentsToday, 15_000);
  const { data: feed, refresh } = useLive(loadFeed, 8_000);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const playDemo = async () => {
    setBusy(true);
    setErr(null);
    try {
      await playDemoChat();
      await refresh();
      router.push("/room?c=XPRESSBEES");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const lastBy = (k: AgentKey) => feed?.find((m) => m.agent === k || (k === "CHASER" && m.agent === "CLOCK"));
  const tiles = [
    { n: stats?.read ?? 0, label: "courier messages read", tone: "bg-brand-orange" },
    { n: stats?.said ?? 0, label: "replies sent in the groups", tone: "bg-brand-pink" },
    { n: stats?.rejected ?? 0, label: "excuses rejected with proof", tone: "bg-navy" },
    { n: stats?.promises ?? 0, label: "promises on the clock", tone: "bg-brand-yellow" },
    { n: stats?.incidentsResolved ?? 0, label: "incidents fixed and verified", tone: "bg-brand-green" },
  ];

  return (
    <>
      {/* Then the founder's briefing, with the money at stake. */}
      <JarvisCard />

      {/* The AI team at work */}
      <motion.section
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45 }}
        className="relative overflow-hidden rounded-[28px] bg-brand-orange px-6 py-6 text-white shadow-[0_20px_50px_rgba(31,79,209,0.28)] sm:px-10 sm:py-7"
      >
        <motion.div aria-hidden className="pointer-events-none absolute -right-24 -top-28 hidden size-72 rounded-full bg-brand-yellow lg:block" animate={{ scale: [1, 1.06, 1] }} transition={{ duration: 6, repeat: Infinity }} />
        <div aria-hidden className="pointer-events-none absolute -bottom-24 -left-10 size-72 rounded-full bg-brand-pink/50 blur-3xl" />
        <div className="relative grid items-center gap-8 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3.5 py-1.5 text-[11.5px] font-bold uppercase tracking-[0.14em] text-brand-yellow">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-yellow opacity-70" />
                <span className="relative inline-flex size-2 rounded-full bg-brand-yellow" />
              </span>
              AI ops team · live
            </span>
            <h2 className="mt-3 font-display text-[24px] font-bold leading-[1.15] tracking-tight sm:text-[30px]">
              Your couriers are being chased. <span className="text-brand-yellow">Not by you.</span>
            </h2>
            <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-white/85">
              Four AI agents sit in your courier WhatsApp groups. They read every message, hold every promise, check every excuse and every payment, until the parcel is delivered.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <motion.button
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
                disabled={busy}
                onClick={playDemo}
                className="flex h-11 items-center gap-2 rounded-full bg-brand-yellow px-5 text-[14px] font-bold text-navy shadow-[0_8px_20px_rgba(17,17,20,0.25)] disabled:opacity-70"
              >
                <Play size={16} fill="currentColor" /> {busy ? "Starting the chat…" : "Watch the agents work"}
              </motion.button>
              <Link href="/room" className="flex h-11 items-center gap-2 rounded-full border border-white/40 px-5 text-[14px] font-semibold text-white transition-colors hover:bg-white/10">
                Open the live room <ArrowRight size={16} />
              </Link>
            </div>
            {err ? <p className="mt-3 text-[13px] font-medium text-brand-yellow">{err}</p> : null}
          </div>
          <div className="rounded-3xl bg-white/10 p-4 ring-1 ring-white/20 backdrop-blur-sm">
            <ParcelJourney dark />
          </div>
        </div>
      </motion.section>

      {/* Live numbers */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t, k) => (
          <motion.div
            key={t.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 + k * 0.06 }}
            className="relative overflow-hidden rounded-3xl border border-line bg-white px-5 pb-4 pt-5 shadow-[var(--shadow-card)]"
          >
            <span className={clsx("absolute inset-x-0 top-0 h-1.5", t.tone)} />
            <p className="font-display text-[30px] font-bold text-navy">
              <CountUp to={t.n} />
            </p>
            <p className="text-[12.5px] leading-snug text-muted">{t.label}</p>
          </motion.div>
        ))}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* The team */}
        <section>
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="font-display text-[20px] font-bold text-navy">Meet the team</h2>
              <p className="text-[13px] text-muted">Each agent has one job. Code decides; the AI reads and writes.</p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(TEAM) as AgentKey[]).map((k, i) => {
              const a = TEAM[k];
              const last = lastBy(k);
              return (
                <motion.div
                  key={k}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2 + i * 0.07 }}
                  whileHover={{ y: -4 }}
                  className="group relative overflow-hidden rounded-3xl border border-line bg-white p-5 shadow-[var(--shadow-card)]"
                >
                  <div className="flex items-center gap-3">
                    <span className={clsx("relative grid size-12 place-items-center rounded-2xl font-display text-[18px] font-bold", a.face)}>
                      {a.name[0]}
                      <motion.span className="absolute -bottom-1 -right-1 size-3.5 rounded-full border-2 border-white bg-brand-green" animate={{ scale: [1, 1.25, 1] }} transition={{ duration: 2, repeat: Infinity, delay: i * 0.4 }} />
                    </span>
                    <div>
                      <p className="font-display text-[16px] font-bold text-navy">{a.name}</p>
                      <p className="text-[11.5px] font-semibold uppercase tracking-wide text-brand-green">On duty</p>
                    </div>
                  </div>
                  <p className="mt-3 text-[13px] leading-relaxed text-ink-2">{a.job}</p>
                  <div className={clsx("mt-3 rounded-2xl px-3 py-2.5", a.soft)}>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-faint">Last action</p>
                    <p className="mt-0.5 line-clamp-2 text-[12.5px] text-ink">{last ? last.body : k === "PAYMENT" ? "Watching every prepaid order and COD advance." : "Waiting for the next courier message."}</p>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </section>

        {/* Live feed */}
        <section className="flex flex-col">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="font-display text-[20px] font-bold text-navy">Live agent feed</h2>
              <p className="text-[13px] text-muted">What the agents did in your courier groups.</p>
            </div>
            <span className="flex items-center gap-1.5 rounded-full bg-brand-pink px-3 py-1 text-[11.5px] font-bold text-white">
              <span className="size-1.5 animate-pulse rounded-full bg-brand-pink" /> LIVE
            </span>
          </div>
          <div className="flex-1 overflow-hidden rounded-3xl border border-line bg-white p-2 shadow-[var(--shadow-card)]">
            {feed && !feed.length ? (
              <div className="grid h-full place-items-center px-6 py-14 text-center">
                <div>
                  <Sparkles className="mx-auto text-brand-pink" />
                  <p className="mt-2 font-semibold text-ink">No agent actions yet</p>
                  <p className="mt-1 text-[13px] text-muted">Press “Watch the agents work” to send a courier chat through them.</p>
                </div>
              </div>
            ) : (
              <ul className="max-h-[520px] space-y-1 overflow-y-auto">
                <AnimatePresence initial={false}>
                  {(feed ?? []).map((m) => {
                    const a = m.agent && m.agent in TEAM ? TEAM[m.agent as AgentKey] : CLOCK;
                    return (
                      <motion.li key={m.id} layout initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                        <Link href={`/room?c=${m.roomCode}`} className="flex gap-3 rounded-2xl px-3 py-2.5 transition-colors hover:bg-page">
                          <span className={clsx("grid size-9 shrink-0 place-items-center rounded-xl text-[12px] font-bold", a.face)}>{a.name[0]}</span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 text-[12px]">
                              <b className="text-ink">{a.name}</b>
                              <span className="text-muted">in {m.room}</span>
                              {m.toGroup ? <span className="rounded-full bg-brand-green-soft px-1.5 text-[10.5px] font-bold text-[#0f7a3e]">said in group</span> : null}
                              <span className="ml-auto text-faint">{ago(m.at)}</span>
                            </span>
                            <span className="mt-0.5 line-clamp-2 block text-[13px] text-ink-2">{m.body}</span>
                          </span>
                        </Link>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* How it works */}
      <section className="overflow-hidden rounded-[28px] bg-brand-orange px-6 py-7 text-white sm:px-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11.5px] font-bold uppercase tracking-[0.14em] text-brand-yellow">How it works</p>
            <h2 className="mt-1 font-display text-[22px] font-bold">One WhatsApp message to a delivered parcel</h2>
          </div>
          <span className="flex items-center gap-1.5 text-[12.5px] text-white/70">
            <ShieldCheck size={15} className="text-brand-yellow" /> No agent refunds money or cancels a paid order
          </span>
        </div>
        <div className="mt-6 grid gap-3 md:grid-cols-5">
          {[
            ["Courier group", "“pickup attempted, warehouse band tha” + photo", "bg-white/10"],
            ["Triage", "Finds the AWB, files it as an excuse on the case", "bg-brand-orange-dark"],
            ["Proof", "Photo taken 3 h ago, vendor open till 7 pm: rejected", "bg-white text-navy"],
            ["Chaser", "“@Ravi, by what time today?” and holds the answer", "bg-brand-pink"],
            ["Closed on a scan", "Only a real pickup scan closes the case", "bg-brand-yellow text-navy"],
          ].map(([t, d, c], k) => (
            <motion.div
              key={t}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4 + k * 0.12 }}
              className={clsx("relative rounded-2xl p-4", c)}
            >
              <p className="text-[11px] font-bold opacity-70">STEP {k + 1}</p>
              <p className="mt-1 font-display text-[15px] font-bold">{t}</p>
              <p className="mt-1 text-[12.5px] leading-snug opacity-85">{d}</p>
              {k < 4 ? (
                <motion.span
                  aria-hidden
                  className="absolute -right-2.5 top-1/2 z-10 hidden size-5 -translate-y-1/2 place-items-center rounded-full bg-brand-yellow text-[11px] font-bold text-navy md:grid"
                  animate={{ x: [0, 3, 0] }}
                  transition={{ duration: 1.2, repeat: Infinity, delay: k * 0.2 }}
                >
                  →
                </motion.span>
              ) : null}
            </motion.div>
          ))}
        </div>
      </section>
    </>
  );
}
