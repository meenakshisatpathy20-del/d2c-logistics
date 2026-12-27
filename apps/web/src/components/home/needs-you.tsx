"use client";

import clsx from "clsx";
import { ArrowRight, CheckCircle2, CircleAlert, Clock } from "lucide-react";
import Link from "next/link";
import { getAttention } from "@/lib/api";
import { useLive } from "@/lib/use-live";

const WAITING: Record<string, string> = {
  COURIER: "waiting on the courier: the agents are chasing",
  CUSTOMER: "waiting on the customer: they have been asked",
  VENDOR: "waiting on the vendor",
};

const LEVEL = {
  critical: { dot: "bg-flag-red", ring: "border-flag-red/40", tag: "Act now" },
  urgent: { dot: "bg-brand-orange", ring: "border-brand-orange/40", tag: "Overdue" },
  normal: { dot: "bg-brand-yellow", ring: "border-line", tag: "Today" },
} as const;

/**
 * The first thing on Home: only what needs a person today, one line per cause, the costliest
 * first. Parcels that are fine are summed up in one line; nothing open says "All clear".
 */
export function NeedsYou() {
  const { data } = useLive(getAttention, 20_000);
  if (!data) return <section className="h-28 animate-pulse rounded-[24px] bg-white" aria-label="Loading what needs you" />;
  return (
    <section className="rounded-[24px] border border-line bg-white p-5 sm:p-6" aria-labelledby="needs-you">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="needs-you" className="font-display text-[20px] font-bold text-ink">
          {data.allClear ? "All clear" : "Needs you today"}
        </h2>
        <p className="text-[13px] text-muted">
          <b className="text-brand-green">{data.onTrack.toLocaleString("en-IN")}</b> parcels on track
          {data.nextPickup ? ` · next pickup ${data.nextPickup.label}, ${data.nextPickup.courier} at ${data.nextPickup.warehouse} (${data.nextPickup.parcels})` : ""}
        </p>
      </div>
      {data.allClear ? (
        <p className="mt-3 flex items-center gap-2 text-[14px] text-ink-2">
          <CheckCircle2 size={18} className="text-brand-green" /> Nothing is waiting on you. The agents are watching every parcel.
        </p>
      ) : (
        <ul className="mt-4 space-y-2">
          {data.items.map((i) => {
            const l = LEVEL[i.level];
            return (
              <li key={i.key}>
                <Link
                  href={`/issues?group=${i.group}${i.waitingOnUs ? "&waiting=OURS" : ""}`}
                  className={clsx("flex items-center gap-3 rounded-2xl border px-4 py-3 transition-colors hover:bg-page", l.ring)}
                >
                  <span className={clsx("size-2.5 shrink-0 rounded-full", l.dot)} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-semibold text-ink">{i.headline}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        {i.level === "normal" ? <Clock size={12} /> : <CircleAlert size={12} />} {l.tag}
                        {i.overdue ? ` · ${i.overdue} overdue` : ""}
                      </span>
                      <span>· {i.waitingOnUs ? `${i.waitingOnUs} waiting on us` : WAITING[i.waitingOn ?? ""] ?? "waiting on someone else"}</span>
                    </span>
                  </span>
                  <span className="hidden max-w-[260px] shrink-0 items-center gap-1 text-[13px] font-bold text-brand-orange-dark sm:flex" title={i.action}>
                    <span className="truncate">{i.action}</span> <ArrowRight size={14} className="shrink-0" />
                  </span>
                </Link>
              </li>
            );
          })}
          {data.more ? (
            <li>
              <Link href="/issues" className="block px-4 py-1 text-[13px] font-semibold text-brand-orange-dark">
                {data.more} more → all issues
              </Link>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}
