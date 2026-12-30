"use client";

import { HelpTip } from "@/components/ui/help-tip";
import { DownloadCsv } from "@/components/ui/download-csv";
import clsx from "clsx";
import { FileUp } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, inputClass } from "@/components/ui/primitives";
import { getCod, importCodPayout } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });

/** Every delivered COD parcel's money, matched to the courier's payout file by AWB. */
export function CodPayouts({ canImport }: { canImport: boolean }) {
  const { data, refresh } = useLive(getCod, 60_000);
  const [csv, setCsv] = useState("");
  const [courier, setCourier] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof importCodPayout>> | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const upload = async () => {
    setBusy(true);
    setErr(null);
    try {
      setResult(await importCodPayout(csv, courier || null));
      setCsv("");
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Card className="mt-6 h-40 animate-pulse" />;
  const tiles = [
    { k: "OVERDUE", label: `Not paid after ${data.remitDays} days`, tone: "text-flag-red" },
    { k: "SHORT", label: "Paid short", tone: "text-brand-pink" },
    { k: "DUE", label: "Due, not late yet", tone: "text-ink" },
    { k: "RECEIVED", label: "Received in full", tone: "text-brand-green" },
  ] as const;
  return (
    <Card className="mt-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-3 text-[15px] font-semibold text-ink">
            COD payouts, parcel by parcel <HelpTip topic="cod" /> <DownloadCsv name="cod-payouts" rows={data.couriers as unknown as Record<string, unknown>[]} />
          </h2>
          <p className="mt-1 max-w-2xl text-[13px] text-muted">
            Every delivered COD parcel must come back as money within {data.remitDays} days. The courier&apos;s payout file is matched by AWB; late or short
            payouts open a money case on that courier, and the agents chase it until a UTR covers every AWB.
          </p>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.k} className="rounded-2xl bg-page px-4 py-3">
            <p className={clsx("font-display text-[22px] font-bold", t.tone)}>{formatINR(data.totals[t.k].amount)}</p>
            <p className="text-[12.5px] text-muted">
              {t.label} · {data.totals[t.k].count} parcels
            </p>
          </div>
        ))}
      </div>

      {data.byVia?.some((v) => v.count) ? (
        <div className="mt-3 flex flex-wrap gap-2 text-[12.5px]" aria-label="Money not yet with us, by how it was collected">
          {data.byVia
            .filter((v) => v.count)
            .map((v) => (
              <span key={v.via} className="rounded-full border border-line px-3 py-1 text-ink-2">
                <span className="font-semibold text-ink">{v.via === "CASH" ? "Cash" : v.via === "UPI" ? "Agent UPI / QR" : "Not known yet"}</span>
                {" · "}
                {formatINR(v.amount)} in {v.count} parcels
                {v.overdue > 0 ? <span className="text-flag-red"> · {formatINR(v.overdue)} overdue</span> : null}
                {v.oldestDays > 0 ? ` · oldest ${v.oldestDays} days` : null}
              </span>
            ))}
        </div>
      ) : null}

      {data.couriers.length ? (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-[13px]">
            <thead className="text-[12px] text-muted">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Courier</th>
                <th className="py-1.5 pr-3 font-medium">Overdue</th>
                <th className="py-1.5 pr-3 font-medium">Short</th>
                <th className="py-1.5 pr-3 font-medium">Due</th>
                <th className="py-1.5 font-medium">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.couriers.map((c) => (
                <tr key={c.code}>
                  <td className="py-1.5 pr-3 font-medium text-ink">{c.name}</td>
                  <td className={clsx("py-1.5 pr-3", c.OVERDUE.count && "font-semibold text-flag-red")}>{formatINR(c.OVERDUE.amount)} · {c.OVERDUE.count}</td>
                  <td className={clsx("py-1.5 pr-3", c.SHORT.count && "font-semibold text-brand-pink")}>{formatINR(c.SHORT.amount)} · {c.SHORT.count}</td>
                  <td className="py-1.5 pr-3">{formatINR(c.DUE.amount)} · {c.DUE.count}</td>
                  <td className="py-1.5">{formatINR(c.RECEIVED.amount)} · {c.RECEIVED.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-4 text-[13px] text-muted">No delivered COD parcels in the last 90 days.</p>
      )}

      {data.open.length ? (
        <details className="mt-4" open>
          <summary className="cursor-pointer text-[13.5px] font-semibold text-ink">Parcels the couriers still owe ({data.open.length})</summary>
          <ul className="mt-2 divide-y divide-line">
            {data.open.slice(0, 30).map((p) => (
              <li key={p.shipmentId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
                <Badge tone={p.state === "OVERDUE" ? "red" : "amber"}>{p.state === "OVERDUE" ? "Overdue" : "Short"}</Badge>
                <Link href={`/orders/${p.orderId}`} className="font-medium text-ink hover:text-brand-blue">#{p.orderNumber}</Link>
                <span className="font-mono text-[12px] text-ink-2">{p.awb}</span>
                <span className="text-muted">{p.courier} · delivered {day(p.deliveredAt)} · due {day(p.dueAt)}</span>
                <span className="ml-auto font-semibold text-ink">{formatINR(p.missing)} owed</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {canImport ? (
        <div className="mt-5 rounded-2xl border border-dashed border-line p-4">
          <p className="text-[13px] font-semibold text-ink">Add a courier&apos;s payout file</p>
          <p className="mt-0.5 text-[12.5px] text-muted">Paste the CSV: AWB, amount, UTR (or payout ID) and date. Column names like Waybill, COD Amount and UTR No work too.</p>
          <select value={courier} onChange={(e) => setCourier(e.target.value)} className={clsx(inputClass, "mt-2 max-w-xs")} aria-label="Courier who sent this file">
            <option value="">Courier who sent this file…</option>
            {data.couriers.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </select>
          <textarea
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            rows={4}
            className={clsx(inputClass, "mt-2 h-auto py-2 font-mono text-[12px]")}
            placeholder={"AWB,Amount,UTR,Date\n1490496633752,1299,UTR778899,2026-11-28"}
            aria-label="Payout CSV"
          />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button disabled={busy || csv.trim().length < 10} onClick={upload}>
              <FileUp size={16} /> {busy ? "Matching…" : "Match the payout"}
            </Button>
            {err ? <span className="text-[13px] font-medium text-flag-red">{err}</span> : null}
          </div>
          {result ? (
            <div className="mt-3 text-[13px] text-ink-2">
              <p className="font-medium text-ink">
                {result.matched} of {result.rows} lines matched our parcels.
                {result.errors.length ? ` ${result.errors.length} lines skipped.` : ""}
              </p>
              <ul className="mt-1 space-y-0.5">
                {[...result.outcomes.filter((o) => o.result !== "Paid in full"), ...result.errors.map((e) => ({ awb: "", result: e }))].slice(0, 12).map((o, i) => (
                  <li key={i}>
                    {o.awb ? <span className="font-mono text-[12px]">{o.awb}</span> : null} {o.result}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
