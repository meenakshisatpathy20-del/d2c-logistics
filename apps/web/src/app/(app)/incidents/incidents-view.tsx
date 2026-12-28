"use client";

import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Clock3, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { approveIncident, closeIncident, demoIncident, demoScans, getIncident, getIncidentDrill, getIncidents, type IncidentRow, type ParcelScans, undoIncident } from "@/lib/api";
import { ScanTable } from "@/components/issues/scan-list";
import { CourierHealth } from "./courier-health";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

const CAUSE: Record<string, string> = {
  COURIER_HUB: "Courier missing pickups at this vendor",
  VENDOR_NOT_PACKED: "Vendor not ready",
  GATEWAY_DOWN: "This payment gateway is down",
  CHECKOUT_BROKEN: "The store checkout is broken (every gateway failing)",
  SAME_PROBLEM: "One problem behind many parcels (same courier, area and reason)",
};
const CLOSE_WITH = ["Moving again", "Attempt recorded", "Delivered", "Returned to seller", "Declared lost, claim raised", "Claim raised with the courier"];
const CONF: Record<string, { label: string; tone: "green" | "amber" | "grey" }> = {
  HIGH: { label: "High", tone: "green" },
  MEDIUM: { label: "Medium", tone: "amber" },
  NOT_SURE: { label: "Not sure", tone: "grey" },
};
const STATUS: Record<IncidentRow["status"], { label: string; tone: "orange" | "blue" | "green" | "red"; icon: typeof Clock3 }> = {
  OPEN: { label: "Waiting for approval", tone: "orange", icon: Clock3 },
  VERIFYING: { label: "Fix running, checking the scans", tone: "blue", icon: Loader2 },
  RESOLVED: { label: "Resolved, verified by the scans", tone: "green", icon: CheckCircle2 },
  ESCALATED: { label: "Escalated: the scans did not confirm it", tone: "red", icon: AlertTriangle },
};
// For payment incidents the proof is new payments, not scans.
const PAY_LABEL: Partial<Record<IncidentRow["status"], string>> = {
  VERIFYING: "Fix running, checking new payments",
  RESOLVED: "Resolved, verified by new payments",
  ESCALATED: "Escalated: payments did not recover",
};
const when = (at: string) => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function IncidentsView() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: list, refresh: refreshList } = useLive(getIncidents, 10_000);
  const id = params.get("i") ?? list?.[0]?.id ?? null;
  const loadOne = useCallback(() => (id ? getIncident(id) : Promise.resolve(null)), [id]);
  const { data: inc, refresh } = useLive(loadOne, 5_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const go = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      await Promise.all([refresh(), refreshList()]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="space-y-3">
        {(list ?? []).map((r, k) => {
          const st = STATUS[r.status];
          return (
            <motion.button
              key={r.id}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: k * 0.04 }}
              whileHover={{ y: -2 }}
              onClick={() => router.replace(`/incidents?i=${r.id}`)}
              className={clsx("block w-full rounded-2xl border bg-white p-4 text-left shadow-[0_4px_14px_rgba(16,24,40,0.05)]", r.id === id ? "border-brand-orange ring-2 ring-brand-orange/15" : "border-line")}
            >
              <p className="text-[14px] font-semibold leading-snug text-ink">{r.title}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge tone={st.tone} dot>
                  {r.status === "OPEN" ? "Needs approval" : r.status.toLowerCase()}
                </Badge>
                <span className="text-[12px] text-muted">{formatINR(r.valueHeld)} held · {when(r.createdAt)}</span>
              </div>
            </motion.button>
          );
        })}
        {list && !list.length ? (
          <Card className="p-5 text-[13.5px] text-ink-2">
            No incidents. When three or more parcels are stuck at one vendor with one courier, or a payment gateway starts failing, they show here as one incident with its cause.
          </Card>
        ) : null}
        <Button variant="secondary" className="w-full" disabled={busy !== null} onClick={() => go("demo", async () => { const r = await demoIncident(); if (r.incidentId) router.replace(`/incidents?i=${r.incidentId}`); })}>
          <Sparkles size={16} /> {busy === "demo" ? "Setting up…" : "Load the demo scenario (demo couriers)"}
        </Button>
      </div>

      <AnimatePresence mode="wait">
        {inc ? (
          <motion.div key={inc.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }} className="space-y-5">
            <Card className="overflow-hidden">
              <div className="bg-gradient-to-r from-brand-orange-soft to-white px-6 py-5">
                <p className="text-[12px] font-semibold uppercase tracking-wide text-brand-orange-dark">
                  {inc.kind === "GATEWAY" ? `Payments · ${inc.gateway ?? "all gateways"}` : inc.kind === "SCAN" ? `${inc.courier} · in transit` : `${inc.courier} · ${inc.vendor}`}
                </p>
                <h2 className="mt-1 font-display text-[22px] font-bold text-navy">{inc.title}</h2>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {(() => {
                    const st = STATUS[inc.status];
                    const Icon = st.icon;
                    return (
                      <Badge tone={st.tone}>
                        <Icon size={13} className={inc.status === "VERIFYING" ? "animate-spin" : ""} /> {(inc.kind === "GATEWAY" && PAY_LABEL[inc.status]) || st.label}
                      </Badge>
                    );
                  })()}
                  <Badge tone={CONF[inc.confidence].tone}>Confidence: {CONF[inc.confidence].label}</Badge>
                </div>
              </div>
              <div className="grid gap-4 px-6 py-5 sm:grid-cols-3">
                {(inc.kind === "GATEWAY"
                  ? [
                      ["Failed payments value", formatINR(inc.valueHeld)],
                      ["Failing gateway", inc.gateway ?? "All"],
                      ["Working backup", inc.backup ?? "None"],
                    ]
                  : [
                      ["Parcels stuck", String(inc.parcelsCount)],
                      ["Order value held", formatINR(inc.valueHeld)],
                      ["COD at risk", formatINR(inc.codAtRisk)],
                    ]
                ).map(([l, v], k) => (
                  <motion.div key={l} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + k * 0.08 }} className="rounded-2xl bg-page px-4 py-3">
                    <p className="font-display text-[24px] font-bold text-navy">{v}</p>
                    <p className="text-[12.5px] text-muted">{l}</p>
                  </motion.div>
                ))}
              </div>
              <p className="px-6 pb-2 text-[11.5px] text-faint">
                {inc.kind === "GATEWAY" ? "Value of the payments that failed in the window: customers who tried to pay and could not." : "Money figures are the orders’ value, an estimate of what is held up."}
              </p>
            </Card>

            <div className="grid gap-5 xl:grid-cols-2">
              <Card className="p-5">
                <h3 className="text-[15px] font-semibold text-ink">Likely cause: {CAUSE[inc.cause]}</h3>
                {inc.explain ? (
                  <p className="mt-2 rounded-xl bg-brand-blue-soft px-3 py-2 text-[13px] text-ink-2">
                    <b className="text-brand-blue">AI explains: </b>
                    {inc.explain}
                  </p>
                ) : null}
                <p className="mt-3 text-[12px] font-semibold uppercase tracking-wide text-faint">Evidence the rules scored</p>
                <ul className="mt-2 space-y-2">
                  {inc.evidence.map((e, k) => (
                    <motion.li key={e.text} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + k * 0.07 }} className="flex items-start gap-2 text-[13.5px] text-ink">
                      <span className={clsx("mt-0.5 shrink-0 rounded-md px-1.5 text-[11px] font-bold", e.for === inc.cause ? "bg-brand-orange-soft text-brand-orange-dark" : "bg-page text-muted")}>+{e.points}</span>
                      {e.text}
                    </motion.li>
                  ))}
                </ul>
              </Card>

              <Card className="p-5">
                <h3 className="text-[15px] font-semibold text-ink">The fix</h3>
                <p className="mt-2 text-[13.5px] text-ink">{inc.action}</p>
                <p className="mt-2 flex items-start gap-1.5 text-[12.5px] text-ink-2">
                  <ShieldCheck size={15} className="mt-0.5 shrink-0 text-brand-green" />
                  {inc.kind === "GATEWAY"
                    ? "Counts as fixed only when 9 in 10 new payments go through after the fix. Otherwise it is Escalated, never shown as done."
                    : inc.kind === "SCAN"
                      ? "One message in the courier’s group asks about every parcel. Counts as fixed only when every case closes within 24 hours, by a scan or an answer. Otherwise it is Escalated."
                      : "Counts as fixed only when every parcel has a pickup scan within 4 hours. Otherwise it is Escalated, never shown as done."}
                </p>
                {inc.status === "OPEN" ? (
                  <motion.div whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }} className="mt-4">
                    <Button className="w-full" disabled={busy !== null} onClick={() => go("approve", () => approveIncident(inc.id))}>
                      {busy === "approve" ? "Running the fix…" : "Approve and run the fix"}
                    </Button>
                  </motion.div>
                ) : null}
                {inc.result ? <p className="mt-4 rounded-xl bg-page px-3 py-2.5 text-[13px] leading-snug text-ink">{inc.result}</p> : null}
                {inc.kind === "GATEWAY" && inc.approvedAt && (inc.status === "VERIFYING" || inc.status === "ESCALATED") ? (
                  <Button variant="secondary" className="mt-3 w-full" disabled={busy !== null} onClick={() => go("undo", () => undoIncident(inc.id))}>
                    {busy === "undo" ? "Undoing…" : "Undo the switch"}
                  </Button>
                ) : null}
                {inc.kind === "PICKUP" && inc.status === "VERIFYING" ? (
                  <Button variant="secondary" className="mt-3 w-full" disabled={busy !== null} onClick={() => go("scans", () => demoScans(inc.id))}>
                    {busy === "scans" ? "Sending scans…" : "Demo courier: send the pickup scans"}
                  </Button>
                ) : null}
                {inc.kind === "SCAN" && (inc.status === "OPEN" || inc.status === "VERIFYING") ? (
                  <div className="mt-3 flex gap-2">
                    <select id="close-with" defaultValue="" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-white px-2 text-[13px]">
                      <option value="" disabled>
                        Solved? Pick what fixed it…
                      </option>
                      {CLOSE_WITH.map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                    <Button
                      variant="secondary"
                      disabled={busy !== null}
                      onClick={() => {
                        const v = (document.getElementById("close-with") as HTMLSelectElement | null)?.value;
                        if (v) void go("close", () => closeIncident(inc.id, v));
                      }}
                    >
                      {busy === "close" ? "Closing…" : "Close all its cases"}
                    </Button>
                  </div>
                ) : null}
                {inc.approvedBy ? <p className="mt-2 text-[12px] text-muted">Approved by {inc.approvedBy}{inc.approvedAt ? ` · ${when(inc.approvedAt)}` : ""}</p> : null}
                {err ? <p className="mt-2 text-[13px] font-medium text-flag-red">{err}</p> : null}
              </Card>
            </div>

            {inc.kind === "PICKUP" ? (
            <Card className="overflow-x-auto p-5">
              <h3 className="text-[15px] font-semibold text-ink">Parcels in this incident</h3>
              <table className="mt-3 w-full min-w-[560px] text-left text-[13px]">
                <thead className="text-[12px] text-muted">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">Order</th>
                    <th className="py-1.5 pr-3 font-medium">AWB</th>
                    <th className="py-1.5 pr-3 font-medium">Courier now</th>
                    <th className="py-1.5 pr-3 font-medium">Packed</th>
                    <th className="py-1.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {inc.parcels.map((p) => (
                    <tr key={p.id}>
                      <td className="py-1.5 pr-3">
                        <Link href={`/orders/${p.orderId}`} className="font-medium text-ink hover:text-brand-blue">
                          #{p.orderNumber}
                        </Link>
                      </td>
                      <td className="py-1.5 pr-3 font-mono text-[12px] text-ink-2">{p.awb}</td>
                      <td className="py-1.5 pr-3">{p.courier}</td>
                      <td className="py-1.5 pr-3">{p.packed ? "Yes" : "No"}</td>
                      <td className="py-1.5">
                        <Badge tone={["BOOKED", "PICKUP_SCHEDULED"].includes(p.status) ? "amber" : "green"}>{p.status.replace(/_/g, " ").toLowerCase()}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            ) : null}
            {inc.kind === "SCAN" ? <Drill id={inc.id} parcels={inc.parcelsCount} /> : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
      <div className="lg:col-span-2">
        <CourierHealth />
      </div>
    </div>
  );
}

/** Incident → parcels → each scan, the ones that explain the status first. */
function Drill({ id, parcels }: { id: string; parcels: number }) {
  const [data, setData] = useState<ParcelScans[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">The {parcels} parcels and their scans</h3>
        {!data ? (
          <Button variant="secondary" onClick={() => getIncidentDrill(id).then((r) => { setData(r.parcels); setOpen(r.parcels[0]?.id ?? null); }, (e) => setErr((e as Error).message))}>
            Show every scan
          </Button>
        ) : null}
      </div>
      {err ? <p className="mt-2 text-[13px] text-flag-red">{err}</p> : null}
      {data ? (
        <ul className="mt-3 space-y-2">
          {data.map((p) => (
            <li key={p.id} className="rounded-xl border border-line">
              <button onClick={() => setOpen(open === p.id ? null : p.id)} className="flex w-full flex-wrap items-baseline gap-x-2 px-3 py-2 text-left text-[13px]">
                <span className="font-semibold text-ink">#{p.orderNumber}</span>
                <span className="font-mono text-[12px] text-ink-2">{p.awb}</span>
                <span className="text-muted">· {p.plain.label}</span>
              </button>
              {open === p.id ? (
                <div className="border-t border-line px-3 py-3">
                  <ScanTable p={p} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
