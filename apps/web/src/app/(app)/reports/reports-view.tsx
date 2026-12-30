"use client";

import { HelpTip } from "@/components/ui/help-tip";
import { Loader2, Send } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { useShell } from "@/components/shell/app-shell";
import { Card, DemoBadge } from "@/components/ui/primitives";
import { getDelayCost, getLatestSummary, getMoneyReport, getSavings, getScorecards, getOrders, getToday, sendSummaryNow, setAggregatorFee, type Summary } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

const loadCounts = () => getOrders({ size: 5 });

export function ReportsView() {
  const { me } = useShell();
  const { data: today } = useLive(getToday, 60_000);
  const { data: orders } = useLive(loadCounts, 60_000);
  const c = orders?.counts;
  const finished = c ? c.DELIVERED + c.RTO : 0;
  const rtoPct = c && finished ? Math.round((c.RTO / finished) * 100) : 0;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {me && ["ADMIN", "FINANCE", "OPS"].includes(me.role) ? <SavingsCard /> : null}
      {me && ["ADMIN", "FINANCE", "OPS"].includes(me.role) ? <RtoMoneyCard /> : null}
      <DailySummaryCard />
      <ScorecardsCard />
      <DelayCostCard />
      <Card className="p-5">
        <h2 className="text-[15px] font-semibold text-ink">Delivery outcome</h2>
        {c ? (
          <dl className="mt-4 grid grid-cols-3 gap-4 text-center">
            <Stat label="Delivered" value={String(c.DELIVERED)} />
            <Stat label="Returned (RTO)" value={String(c.RTO)} />
            <Stat label="RTO rate" value={`${rtoPct}%`} warn={rtoPct > 10} />
          </dl>
        ) : null}
      </Card>
      <Card className="p-5">
        <h2 className="text-[15px] font-semibold text-ink">Our brands today</h2>
        <table className="mt-3 w-full text-[13px]">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1.5">Brand</th>
              <th className="py-1.5 text-right">Ordered</th>
              <th className="py-1.5 text-right">Shipped</th>
            </tr>
          </thead>
          <tbody>
            {today && today.brands.length === 0 ? (
              <tr>
                <td colSpan={3} className="py-6 text-center text-muted">
                  No new orders yet today.
                </td>
              </tr>
            ) : null}
            {(today?.brands ?? []).map((b) => (
              <tr key={b.name} className="border-t border-line">
                <td className="py-2 font-medium text-ink">{b.name}</td>
                <td className="py-2 text-right tabular-nums">{b.orders}</td>
                <td className="py-2 text-right tabular-nums">{b.shipped}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/** What the platform saved this period: the aggregator fee not paid, and money the checks held back or chased. */
function SavingsCard() {
  const { me } = useShell();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const load = useCallback(() => getSavings(days), [days]);
  const { data, refresh } = useLive(load, 60_000);
  const [fee, setFee] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSetFee = me?.role === "ADMIN" || me?.role === "FINANCE";
  async function saveFee() {
    const n = Number(fee);
    if (!fee.trim() || !Number.isFinite(n) || n < 0) return setError("Enter the fee in rupees, e.g. 35");
    setBusy(true);
    setError(null);
    try {
      await setAggregatorFee(n);
      setFee("");
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Money saved</h2>
          <p className="mt-0.5 text-[13px] text-muted">The aggregator fee we no longer pay, plus money our checks held back or chased. Counted from real orders and cases.</p>
        </div>
        <div className="flex rounded-lg border border-line p-0.5 text-[12.5px]">
          {([7, 30, 90] as const).map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} className={`rounded-md px-2.5 py-1 ${days === d ? "bg-navy text-white" : "text-ink-2"}`}>
              {d} days
            </button>
          ))}
        </div>
      </div>
      {data ? (
        <>
          <dl className="mt-4 grid grid-cols-3 gap-4 text-center">
            <Stat label="Fee saved" value={formatINR(data.saved)} />
            <Stat label="Protected or recovered" value={formatINR(data.protected)} />
            <Stat label="Total" value={formatINR(data.total)} />
          </dl>
          <table className="mt-4 w-full text-[13px]">
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.key} className="border-t border-line">
                  <td className="py-2 pr-3">
                    <div className="font-medium text-ink">{l.label}</div>
                    <div className="text-xs text-muted">{l.how}</div>
                  </td>
                  <td className="py-2 text-right tabular-nums text-ink-2">{l.count}</td>
                  <td className={`py-2 text-right font-semibold tabular-nums ${l.amount > 0 ? "text-brand-green" : "text-muted"}`}>{formatINR(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {canSetFee ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
              <span className="text-ink-2">Aggregator fee per parcel: {data.fee > 0 ? formatINR(data.fee) : "not set"}</span>
              <input
                value={fee}
                onChange={(e) => setFee(e.target.value)}
                inputMode="decimal"
                placeholder="e.g. 35"
                aria-label="Aggregator fee per parcel in rupees"
                className="w-24 rounded-lg border border-line px-2 py-1"
              />
              <button type="button" onClick={saveFee} disabled={busy} className="rounded-lg bg-navy px-3 py-1 text-white disabled:opacity-60">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
              </button>
              {error ? <span className="text-flag-red">{error}</span> : null}
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** Earned from what happened, not typed in. The pickup figure decides "Recommended" at booking. */
function ScorecardsCard() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const load = useCallback(() => getScorecards(days), [days]);
  const { data } = useLive(load, 60_000);
  const rows = [...(data ?? [])].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Courier scorecards</h2>
          <p className="mt-0.5 text-[13px] text-muted">From our own pickups, deliveries and issues. Pickups on time decides &ldquo;Recommended&rdquo; when booking.</p>
        </div>
        <div className="flex rounded-lg border border-line p-0.5 text-[12.5px]">
          {([7, 30, 90] as const).map((d) => (
            <button key={d} onClick={() => setDays(d)} className={`rounded-md px-2.5 py-1 font-medium ${days === d ? "bg-navy text-white" : "text-ink-2"}`}>
              {d} days
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[860px] text-[13px]">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1.5">Courier</th>
              <th className="py-1.5 text-right">Score</th>
              <th className="py-1.5 text-right">Pickups on time</th>
              <th className="py-1.5 text-right">Delivered on time</th>
              <th className="py-1.5 text-right">Failed deliveries</th>
              <th className="py-1.5 text-right">Returns</th>
              <th className="py-1.5 text-right" title="Failed attempts the customer says never happened">&ldquo;Nobody came&rdquo;</th>
              <th className="py-1.5 text-right">Answered in 2 h</th>
              <th className="py-1.5 text-right">Reminders ignored</th>
              <th className="py-1.5 text-right">Promises broken</th>
              <th className="py-1.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.code} className="border-t border-line">
                <td className="py-2 font-medium text-ink">
                  {c.name}
                  {!c.active ? <span className="ml-1.5 text-xs font-normal text-flag-red">switched off</span> : null}
                </td>
                <td className={`py-2 text-right font-semibold tabular-nums ${c.score === null ? "text-faint" : c.score < 70 ? "text-flag-red" : c.score < 85 ? "text-[#b54708]" : "text-[#0e6e05]"}`}>{c.score ?? "–"}</td>
                <Pct v={c.pickups.pct} n={c.pickups.due} bad={85} />
                <Pct v={c.deliveries.pct} n={c.deliveries.done} bad={85} />
                <Pct v={c.failedDeliveryPct} high={20} />
                <Pct v={c.rtoPct} high={15} />
                <Pct v={c.disputes?.pct ?? null} high={5} />
                <Pct v={c.issues.answerPct} n={c.issues.askedOfThem} bad={80} />
                <Num v={c.issues.remindersIgnored} warn={3} />
                <Num v={c.issues.promisesBroken} warn={1} />
                <td className="py-2 text-right">
                  <Link href={`/reports/couriers/${c.code}`} className="text-[12.5px] font-medium text-brand-blue hover:underline">
                    Review pack
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">&ldquo;–&rdquo; = fewer than 5 to judge by yet; booking then uses the contract figure.</p>
    </Card>
  );
}

function Pct({ v, n, bad, high }: { v: number | null; n?: number; bad?: number; high?: number }) {
  const red = v !== null && ((bad !== undefined && v < bad) || (high !== undefined && v > high));
  return (
    <td className={`py-2 text-right tabular-nums ${red ? "font-semibold text-flag-red" : ""}`}>
      {v === null ? <span className="text-faint">–</span> : `${v}%`}
      {n !== undefined && v !== null ? <span className="ml-1 text-xs font-normal text-faint">of {n}</span> : null}
    </td>
  );
}

function Num({ v, warn }: { v: number; warn: number }) {
  return <td className={`py-2 text-right tabular-nums ${v >= warn ? "font-semibold text-flag-red" : ""}`}>{v || "–"}</td>;
}

/** Open problems in money, per courier: what is held up, COD not collected, and how they answer. */
function DelayCostCard() {
  const { data } = useLive(getDelayCost, 60_000);
  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-ink">What open problems are costing us</h2>
        {data ? (
          <span className="text-[13px] text-ink-2">
            {formatINR(data.total.value)} of orders held up · {formatINR(data.total.cod)} COD not collected
          </span>
        ) : null}
      </div>
      <table className="mt-3 w-full text-[13px]">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1.5">Courier</th>
            <th className="py-1.5 text-right">Open issues</th>
            <th className="py-1.5 text-right">Waiting on them</th>
            <th className="py-1.5 text-right">Held up</th>
            <th className="py-1.5 text-right">COD stuck</th>
            <th className="py-1.5 text-right">Most days late</th>
            <th className="py-1.5 text-right">Reminders ignored</th>
            <th className="py-1.5 text-right">Promises broken</th>
          </tr>
        </thead>
        <tbody>
          {data && data.rows.length === 0 ? (
            <tr>
              <td colSpan={8} className="py-6 text-center text-muted">
                Nothing open with any courier.
              </td>
            </tr>
          ) : null}
          {(data?.rows ?? []).map((r) => (
            <tr key={r.code} className="border-t border-line">
              <td className="py-2 font-medium text-ink">{r.courier}</td>
              <td className="py-2 text-right tabular-nums">{r.issues}</td>
              <td className="py-2 text-right tabular-nums">{r.waitingOnThem}</td>
              <td className="py-2 text-right tabular-nums">{formatINR(r.value)}</td>
              <td className="py-2 text-right tabular-nums">{formatINR(r.cod)}</td>
              <td className={`py-2 text-right tabular-nums ${r.maxDaysLate >= 3 ? "font-semibold text-flag-red" : ""}`}>{r.maxDaysLate || "–"}</td>
              <td className={`py-2 text-right tabular-nums ${r.remindersIgnored >= 3 ? "font-semibold text-flag-red" : ""}`}>{r.remindersIgnored || "–"}</td>
              <td className={`py-2 text-right tabular-nums ${r.promisesBroken ? "font-semibold text-flag-red" : ""}`}>{r.promisesBroken || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-xl bg-page p-3">
      <dd className={`font-display text-2xl font-bold ${warn ? "text-flag-red" : "text-navy"}`}>{value}</dd>
      <dt className="mt-0.5 text-xs text-muted">{label}</dt>
    </div>
  );
}

function DailySummaryCard() {
  const { me } = useShell();
  const { data, refresh } = useLive(getLatestSummary, 60_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = (data as Summary)?.data;
  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Daily summary {data ? <span className="font-normal text-muted">· {new Date(`${data.day}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span> : null}</h2>
          <p className="mt-0.5 text-[13px] text-muted">Sent to management every day at 9 pm in the app and by email.</p>
        </div>
        <span className="flex items-center gap-2">
          <DemoBadge />
          {me?.role === "ADMIN" ? (
            <button
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await sendSummaryNow();
                  await refresh();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
              disabled={busy}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-navy px-3 text-[13px] font-medium text-white hover:bg-navy-2 disabled:opacity-60"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send today’s now
            </button>
          ) : null}
        </span>
      </div>
      {error ? <p className="mt-2 text-[13px] text-flag-red">{error}</p> : null}
      {!s ? (
        <p className="mt-4 text-sm text-muted">No summary yet. The first one goes out at 9 pm.</p>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
            <Stat label="Booked" value={String(s.booked)} />
            <Stat label="Picked up" value={String(s.pickedUp)} />
            <Stat label="Delivered" value={String(s.delivered)} />
            <Stat label="RTO started" value={String(s.rtoStarted)} warn={s.rtoStarted > 0} />
            <Stat label="Pickups done" value={`${s.pickups.done}/${s.pickups.due}`} />
            <Stat label="Stuck 48 h+" value={String(s.stuck)} warn={s.stuck > 0} />
            <Stat label="Issues open" value={String(s.redFlagsOpen)} warn={s.critical > 0} />
            <Stat label="COD with couriers" value={formatINR(s.codPending)} />
          </dl>
          {s.topProblems.length ? (
            <div className="mt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Top problems</p>
              <ol className="mt-2 space-y-1 text-[13px] text-ink-2">
                {s.topProblems.map((p, i) => (
                  <li key={i}>
                    {i + 1}. <span className="font-medium text-ink">{p.title}</span> · {p.owner}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}

/** D3 + D8: what returns cost in rupees, what one delivered order costs, and what the fast reattempt saved. */
function RtoMoneyCard() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const load = useCallback(() => getMoneyReport(days), [days]);
  const { data } = useLive(load, 120_000);
  return (
    <Card className="p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1 text-[15px] font-semibold text-ink">Money lost to returns <HelpTip topic="money" /></h2>
          <p className="mt-0.5 text-[13px] text-muted">What each returned parcel costs us, and what the fast reattempt saved.</p>
        </div>
        <div className="flex rounded-lg border border-line p-0.5 text-[12.5px]">
          {([7, 30, 90] as const).map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} className={`rounded-md px-2.5 py-1 ${days === d ? "bg-navy text-white" : "text-ink-2"}`}>
              {d} days
            </button>
          ))}
        </div>
      </div>
      {data ? (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-4 text-center md:grid-cols-4">
            <Stat label="Sales that came back" value={formatINR(data.rto.salesLost)} warn={data.rto.salesLost > 0} />
            <Stat label={`Freight and handling on ${data.rto.parcels} returns`} value={formatINR(data.rto.logisticsLost)} warn={data.rto.logisticsLost > 0} />
            <Stat label="Per return" value={data.rto.perReturn === null ? "–" : formatINR(data.rto.perReturn)} />
            <Stat label="Shipping cost per delivered order" value={data.costPerDelivered === null ? "–" : formatINR(data.costPerDelivered)} />
          </dl>
          {data.rto.codStuck ? <p className="mt-3 text-[12.5px] text-ink-2">{formatINR(data.rto.codStuck)} of the returned sales was cash on delivery, never collected.</p> : null}
          <p className="mt-2 text-[12.5px] text-ink-2">
            The fast reattempt saved <b className="text-ink">{data.reattempts.saved}</b> of {data.reattempts.tried} parcels that failed once: {formatINR(data.reattempts.salesSaved)} in sales kept and {formatINR(data.reattempts.returnCostAvoided)} of return cost avoided.
          </p>
          <p className="mt-2 text-[12px] text-muted">{data.note}</p>
        </>
      ) : null}
    </Card>
  );
}
