"use client";

import clsx from "clsx";
import { FlaskConical } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { type EvidenceSide, type EvidenceVerdict, getEvidence } from "@/lib/api";
import { useLive } from "@/lib/use-live";

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const range = (s: EvidenceSide) => (s.orders ? `${pct(s.rate)} (${pct(s.low)}–${pct(s.high)})` : "—");
const VERDICT: Record<EvidenceVerdict, { label: string; cls: string }> = {
  WORKS: { label: "Works", cls: "bg-emerald-50 text-emerald-800" },
  NO_CLEAR_EFFECT: { label: "No clear effect", cls: "bg-amber-50 text-amber-800" },
  OPPOSITE: { label: "Opposite of expected", cls: "bg-red-50 text-red-800" },
  NOT_ENOUGH_DATA: { label: "Not enough data yet", cls: "bg-gray-100 text-ink-2" },
};
const Badge = ({ v }: { v: EvidenceVerdict }) => <span className={clsx("whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold", VERDICT[v].cls)}>{VERDICT[v].label}</span>;

/**
 * Evidence audit: is each rule we act on borne out by what happened? Return rate where a rule fired
 * against where it did not, with 95% ranges; the prepaid discount against a held-back group; and the
 * oversight limits against what the team really does. Below 30 orders a side it says so and nothing more.
 */
export function EvidenceView() {
  const { data } = useLive(() => getEvidence(180), 120_000);
  if (!data) return null;
  const o = data.oversight;
  return (
    <section aria-labelledby="evidence-h" className="space-y-4">
      <div className="flex items-center gap-2">
        <FlaskConical className="h-5 w-5 text-ink-2" aria-hidden />
        <h2 id="evidence-h" className="text-[18px] font-semibold text-ink">
          Do our rules work? (last {data.days} days)
        </h2>
      </div>
      {data.basis === "DEMO" ? <p className="rounded-lg bg-brand-amber-soft px-3 py-2 text-[13px] text-ink">Demo parcels only: these numbers show how the check works, not whether the rules work. It switches to live parcels by itself.</p> : null}

      <Card className="overflow-x-auto p-4">
        <h3 className="text-[15px] font-semibold text-ink">Return risk rules</h3>
        <p className="mt-0.5 text-[12.5px] text-muted">Return rate when the rule fired, and when it did not. The range is where the true rate is, 95 times in 100. A verdict needs {data.minPerSide} orders on each side.</p>
        <table className="mt-3 w-full min-w-[620px] text-[13px]">
          <thead className="text-left text-muted">
            <tr>
              <th className="py-1.5 font-medium">Rule</th>
              <th className="font-medium">Fired: returned</th>
              <th className="font-medium">Did not fire</th>
              <th className="font-medium">Times as likely</th>
              <th className="font-medium">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {data.rules.map((r) => (
              <tr key={r.code} className="border-t border-line">
                <td className="py-1.5 text-ink">{r.label}</td>
                <td className="tabular-nums">
                  {range(r.fired)} <span className="text-muted">of {r.fired.orders}</span>
                </td>
                <td className="tabular-nums">
                  {range(r.notFired)} <span className="text-muted">of {r.notFired.orders}</span>
                </td>
                <td className="tabular-nums">{r.lift == null ? "—" : `${r.lift.toFixed(1)}×`}</td>
                <td>
                  <Badge v={r.verdict} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h3 className="text-[15px] font-semibold text-ink">Address score against returns</h3>
          <ul className="mt-2 space-y-1 text-[13px]">
            {data.address.map((b) => (
              <li key={b.band} className="flex justify-between border-b border-line pb-1">
                <span className="text-ink">{b.band === "GOOD" ? "Good (80+)" : b.band === "OK" ? "OK (60–79)" : "Weak (under 60)"}</span>
                <span className="tabular-nums">
                  {range(b)} <span className="text-muted">of {b.orders}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-ink">Prepaid discount against a held-back group</h3>
            <Badge v={data.prepaid.verdict} />
          </div>
          <p className="mt-0.5 text-[12.5px] text-muted">{Math.round(data.prepaid.holdoutShare * 100)}% of eligible orders, picked at random, are offered nothing, so we can see what the discount really changes.</p>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-[13px]">
            <div>
              <dt className="text-muted">Offered: paid online</dt>
              <dd className="tabular-nums text-ink">
                {range(data.prepaid.offered)} of {data.prepaid.offered.orders}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Held back: paid online</dt>
              <dd className="tabular-nums text-ink">
                {range(data.prepaid.holdout)} of {data.prepaid.holdout.orders}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-muted">Difference the discount makes</dt>
              <dd className="tabular-nums text-ink">
                {data.prepaid.upliftPoints.value.toFixed(1)} points ({data.prepaid.upliftPoints.low.toFixed(1)} to {data.prepaid.upliftPoints.high.toFixed(1)})
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      <Card className="p-4">
        <h3 className="text-[15px] font-semibold text-ink">Oversight limits against what really happens (4 weeks)</h3>
        <ul className="mt-2 space-y-1 text-[13px] text-ink">
          <li>
            Approvals per person per hour: limit {o.approvalsPerPersonHour.limit}; usual {o.approvalsPerPersonHour.seen.median}, busy hours {o.approvalsPerPersonHour.seen.p90}, most {o.approvalsPerPersonHour.seen.max} ({o.approvalsPerPersonHour.seen.hours} hours with approvals)
          </li>
          <li>
            Agent messages per courier group per hour: limit {o.groupMessagesPerHour.limitChase} chasers, {o.groupMessagesPerHour.limitAll} in all; usual {o.groupMessagesPerHour.seen.median}, busy {o.groupMessagesPerHour.seen.p90}, most {o.groupMessagesPerHour.seen.max}
          </li>
          <li>
            Safety switch: a tool stops acting alone when more than {Math.round(o.breaker.maxReversedShare * 100)}% of at least {o.breaker.minDecisions} actions in {o.breaker.days} days were undone.
            {o.breaker.tools.length ? ` Now: ${o.breaker.tools.map((t) => `${t.tool.replace(/_/g, " ")} ${t.reversed}/${t.done} undone`).join(", ")}.` : " No actions yet."}
          </li>
        </ul>
        <p className="mt-2 text-[12px] text-muted">{o.note}</p>
      </Card>
    </section>
  );
}
