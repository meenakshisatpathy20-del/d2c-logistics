"use client";

import clsx from "clsx";
import { ArrowRight } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { getBriefing, getTrust } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

/** J.A.R.V.I.S.: what needs a person today, ranked by money, and who keeps their word. */
export function JarvisCard() {
  const { data: b } = useLive(getBriefing, 30_000);
  const { data: t } = useLive(getTrust, 120_000);
  return (
    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="relative overflow-hidden rounded-[28px] border border-line bg-white p-6 shadow-[var(--shadow-card)]">
        <span className="absolute inset-x-0 top-0 h-1.5 bg-brand-orange" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-[20px] font-bold text-brand-orange">J.A.R.V.I.S. briefing</p>
          <span className="rounded-full bg-brand-yellow/40 px-3 py-1 text-[12px] font-semibold text-navy">Every morning at 9 · or ask “Jarvis, aaj kya atka hai?”</span>
        </div>
        {b ? (
          <>
            <p className="mt-2 text-[15px] text-ink-2">
              {b.items.length ? (
                <>
                  <b className="text-navy">{b.items.length} things need you today</b>, {formatINR(b.atRisk)} at stake. Today: {b.today.pickups} pickups, {b.today.parcels} parcels.
                </>
              ) : (
                "Nothing is stuck right now."
              )}
            </p>
            <ol className="mt-4 space-y-2">
              {b.items.map((i, k) => (
                <motion.li key={i.key} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: k * 0.06 }}>
                  <Link href={i.link} className="flex items-center gap-3 rounded-2xl bg-page px-4 py-3 transition-colors hover:bg-brand-orange-soft">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-yellow text-[12px] font-bold text-navy">{k + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-ink">
                        {i.title}: {i.count}
                      </span>
                      <span className="block truncate text-[12.5px] text-muted">{i.detail}</span>
                    </span>
                    {i.amount ? <span className="shrink-0 font-display text-[15px] font-bold text-brand-orange">{formatINR(i.amount)}</span> : null}
                    <ArrowRight size={15} className="shrink-0 text-faint" />
                  </Link>
                </motion.li>
              ))}
            </ol>
          </>
        ) : (
          <div className="mt-4 h-32 animate-pulse rounded-2xl bg-page" />
        )}
      </div>
      <div className="rounded-[28px] border border-line bg-white p-6 shadow-[var(--shadow-card)]">
        <p className="font-display text-[18px] font-bold text-navy">Courier Trust Score</p>
        <p className="mt-1 text-[13px] text-muted">Promised times kept, from every chat and app reply. Scores start after 3 promises.</p>
        <ul className="mt-4 space-y-2.5">
          {(t?.people ?? []).slice(0, 6).map((p) => (
            <li key={`${p.courierCode}:${p.person}`} className="flex items-center gap-3 text-[13.5px]">
              <span className="min-w-0 flex-1">
                <b className="text-ink">{p.person}</b> <span className="text-muted">· {p.courier}</span>
                <span className="block text-[12px] text-muted">
                  kept {p.kept} · broke {p.broken}
                  {p.pending ? ` · ${p.pending} due` : ""}
                </span>
              </span>
              <span
                className={clsx(
                  "shrink-0 rounded-full px-2.5 py-0.5 text-[12.5px] font-bold",
                  p.score === null ? "bg-page text-muted" : p.score >= 80 ? "bg-brand-green-soft text-[#0f7a3e]" : p.score >= 60 ? "bg-brand-amber-soft text-[#a15c00]" : "bg-flag-red-soft text-flag-red",
                )}
              >
                {p.score === null ? "new" : `${p.score}`}
              </span>
            </li>
          ))}
          {t && !t.people.length ? <li className="text-[13px] text-muted">No courier promises yet. Scores appear as couriers give times in the groups.</li> : null}
        </ul>
      </div>
    </section>
  );
}
