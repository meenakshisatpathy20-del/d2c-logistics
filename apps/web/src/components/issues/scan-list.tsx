"use client";

import clsx from "clsx";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { type ChainCheck, getDisputePack, getParcelScans, type ParcelScans, verifyParcelChain } from "@/lib/api";

const when = (at: string) => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Every scan of one parcel: plain words first, then where it came from, when it reached us and
 * how late, with the courier's original message one tap below. The scans that explain the
 * parcel's status are on top; the rest follow, newest first.
 */
export function ScanTable({ p }: { p: ParcelScans }) {
  const [raw, setRaw] = useState<string | null>(null);
  return (
    <div>
      <p className="text-[13px] text-ink">
        <b>{p.plain.label}</b> <span className="text-muted">· next: {p.plain.next}</span>
      </p>
      <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
        {p.scans.map((e, k) => (
          <li key={e.id} className={clsx("px-3 py-2 text-[12.5px]", e.explains ? "bg-brand-orange-soft/40" : "")}>
            {k === 0 && e.explains ? <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-brand-orange-dark">Explains the status</p> : null}
            {k > 0 && e.explains === false && p.scans[k - 1].explains ? <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Other scans</p> : null}
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium text-ink">{e.plain}</span>
              {e.place ? <span className="text-muted">{e.place}</span> : null}
              <span className="text-muted">· {when(e.at)}</span>
              {e.late ? <span className="rounded bg-brand-amber-soft px-1.5 text-[11px] font-semibold text-[#b54708]">arrived out of order</span> : null}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted">
              <span>{e.source}</span>
              <span>· reached us {when(e.reachedUs)}</span>
              {e.lagMinutes !== null && e.lagMinutes >= 30 ? <span className="text-[#b54708]">· {e.lagMinutes >= 120 ? `${Math.round(e.lagMinutes / 60)} h` : `${e.lagMinutes} min`} late</span> : null}
              {e.courierCode ? <span className="font-mono">· code {e.courierCode}</span> : null}
              {e.repeats ? <span>· sent {e.repeats + 1}× by the courier</span> : null}
              {e.original ? (
                <button onClick={() => setRaw(raw === e.id ? null : e.id)} className="font-medium text-brand-blue hover:underline">
                  {raw === e.id ? "Hide" : "Show"} the courier’s message
                </button>
              ) : null}
            </div>
            {raw === e.id ? <pre className="mt-1.5 max-h-56 overflow-auto rounded-lg bg-page p-2 font-mono text-[11px] text-ink-2">{JSON.stringify(e.original, null, 2)}</pre> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Collapsed by default in a case room: loads the parcel's scans when opened. */
export function ScanList({ shipmentId }: { shipmentId: string }) {
  const [open, setOpen] = useState(false);
  const [p, setP] = useState<ParcelScans | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (open && !p) getParcelScans(shipmentId).then(setP, (e) => setErr((e as Error).message));
  }, [open, p, shipmentId]);
  return (
    <div className="rounded-2xl border border-line bg-white">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 px-5 py-3 text-left text-[14px] font-semibold text-ink">
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />} Every scan, with the courier’s own message
      </button>
      {open ? (
        <div className="px-5 pb-4">
          {err ? <p className="text-[13px] text-flag-red">{err}</p> : p ? <><Proof shipmentId={shipmentId} awb={p.awb} /><ScanTable p={p} /></> : <p className="text-[13px] text-muted">Loading…</p>}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Each saved scan carries a hash of itself and the scan before it, and each day is sealed with
 * one hash. If anyone edits or deletes a scan, this check fails, so the history can be shown
 * to a courier or in a dispute as it was received.
 */
function Proof({ shipmentId, awb }: { shipmentId: string; awb: string }) {
  const [c, setC] = useState<ChainCheck | null>(null);
  useEffect(() => {
    verifyParcelChain(shipmentId).then(setC, () => setC(null));
  }, [shipmentId]);
  const download = async () => {
    const pack = await getDisputePack(shipmentId);
    const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `dispute-pack-${awb}.json` });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
      {c ? (
        <span className={c.ok ? "rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700" : "rounded-full bg-red-50 px-2 py-0.5 font-medium text-flag-red"}>
          {c.ok ? `History untouched · ${c.scans} scans checked` : `History changed at scan ${c.brokenAt}: ${c.reason}`}
        </span>
      ) : null}
      <button onClick={download} className="font-medium text-brand-blue hover:underline">Download dispute pack</button>
    </div>
  );
}
