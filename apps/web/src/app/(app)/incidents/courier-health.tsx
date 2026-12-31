"use client";

import clsx from "clsx";
import { Activity, CalendarOff } from "lucide-react";
import { useState } from "react";
import { Button, Card } from "@/components/ui/primitives";
import { addDowntime, checkCourierHealth, getCourierNormals, type HealthCheck } from "@/lib/api";
import { useLive } from "@/lib/use-live";

const UNIT: Record<HealthCheck["check"], (v: number | null) => string> = {
  LAG: (v) => (v === null ? "no scans" : `${Math.round(v)} min`),
  SILENT: (v) => (v === null ? "not enough data" : `${Math.round(v)} min`),
  SYNC: (v) => `${v ?? 0} failing`,
  UNREADABLE: (v) => `${v ?? 0} today`,
};
const SHORT: Record<HealthCheck["check"], string> = { LAG: "Scan delay", SILENT: "Quiet for", SYNC: "Calls", UNREADABLE: "Unreadable" };

/**
 * Each courier against its own last 14 days, not one number for all: a courier that is always
 * slow is not flagged every day, and a fast one that slows down is. Two bad checks in a row
 * raise a case; a holiday or announced downtime keeps it quiet.
 */
export function CourierHealth() {
  const { data, refresh } = useLive(getCourierNormals, 30_000);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const couriers = [...new Set((data?.checks ?? []).map((c) => c.courierCode))];
  return (
    <Card className="mt-2 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Activity size={17} className="text-brand-blue" />
        <h3 className="text-[15px] font-semibold text-ink">Courier health, against each courier’s own normal</h3>
        <span className="ml-auto flex gap-2">
          <Button variant="secondary" disabled={busy} onClick={async () => { setBusy(true); await checkCourierHealth().catch(() => {}); await refresh(); setBusy(false); }}>
            {busy ? "Checking…" : "Check now"}
          </Button>
          <Button variant="secondary" onClick={() => setForm(!form)}>
            <CalendarOff size={15} /> Holiday or downtime
          </Button>
        </span>
      </div>
      {data?.downtime.length ? (
        <p className="mt-2 rounded-lg bg-brand-amber-soft px-3 py-1.5 text-[12.5px] text-[#b54708]">
          Alerts paused: {data.downtime.map((d) => `${d.courierCode ?? "all couriers"} (${d.reason}) until ${new Date(d.until).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`).join(" · ")}
        </p>
      ) : null}
      {form ? (
        <form
          className="mt-3 grid gap-2 rounded-xl border border-line bg-page/50 p-3 sm:grid-cols-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setErr(null);
            try {
              await addDowntime({ courierCode: (f.get("courier") as string) || null, from: new Date(`${f.get("from")}:00+05:30`).toISOString(), until: new Date(`${f.get("until")}:00+05:30`).toISOString(), reason: f.get("reason") as string });
              setForm(false);
              await refresh();
            } catch (x) {
              setErr((x as Error).message);
            }
          }}
        >
          <select name="courier" className="h-9 rounded-lg border border-line bg-white px-2 text-[13px]">
            <option value="">All couriers (holiday)</option>
            {couriers.filter((c) => c !== "*").map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input required name="from" type="datetime-local" className="h-9 rounded-lg border border-line bg-white px-2 text-[13px]" aria-label="From" />
          <input required name="until" type="datetime-local" className="h-9 rounded-lg border border-line bg-white px-2 text-[13px]" aria-label="Until" />
          <input required minLength={3} name="reason" placeholder="Reason, e.g. Diwali" className="h-9 rounded-lg border border-line bg-white px-2 text-[13px]" />
          <Button type="submit">Pause alerts</Button>
          {err ? <p className="text-[12.5px] text-flag-red sm:col-span-5">{err}</p> : null}
        </form>
      ) : null}
      {data && !data.checks.length ? <p className="mt-3 text-[13px] text-muted">No checks yet. They run every 15 minutes once couriers send scans.</p> : null}
      {data?.checks.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-[13px]">
            <thead className="text-[12px] text-muted">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Courier</th>
                {(["LAG", "SILENT", "SYNC", "UNREADABLE"] as const).map((k) => (
                  <th key={k} className="py-1.5 pr-3 font-medium">{SHORT[k]}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {couriers.map((code) => {
                const row = data.checks.filter((c) => c.courierCode === code);
                return (
                  <tr key={code}>
                    <td className="py-2 pr-3 font-medium text-ink">{row[0]?.courier}</td>
                    {(["LAG", "SILENT", "SYNC", "UNREADABLE"] as const).map((k) => {
                      const c = row.find((x) => x.check === k);
                      if (!c) return <td key={k} className="py-2 pr-3 text-faint">–</td>;
                      return (
                        <td key={k} className="py-2 pr-3" title={c.label}>
                          <span className={clsx("inline-flex items-center gap-1.5", c.ok ? "text-ink-2" : "font-semibold text-flag-red")}>
                            <span className={clsx("size-2 rounded-full", c.ok ? "bg-brand-green" : c.alerted ? "bg-flag-red" : "bg-brand-amber")} />
                            {UNIT[k](c.value)}
                          </span>
                          {c.normal !== null && (k === "LAG" || k === "SILENT") ? <span className="block text-[11px] text-muted">usual {UNIT[k](c.normal)}</span> : null}
                          {!c.ok && !c.alerted ? <span className="block text-[11px] text-[#b54708]">1 bad check, watching</span> : null}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}
