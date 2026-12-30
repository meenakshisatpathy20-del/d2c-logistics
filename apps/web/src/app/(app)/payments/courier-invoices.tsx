"use client";

import { DownloadCsv } from "@/components/ui/download-csv";
import { useState } from "react";
import { Badge, Button, Card, inputClass } from "@/components/ui/primitives";
import { checkInvoice, getCouriers, getInvoice, getInvoices, type InvoiceLine } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

const SAMPLE = "AWB,Type,Amount\nFMPC3746764198,FREIGHT,62\nFMPC3746764198,COD,25\nFMPC3746764201,RTO,58\nFMPC3746764201,CREDIT,-120";

/**
 * Paste a courier's invoice: every line is checked against what we booked,
 * the rate card, weight decisions and parcel status. Wrong lines are held and
 * sent back to the courier as one case; promised credit notes are matched.
 */
export function CourierInvoices({ canCheck }: { canCheck: boolean }) {
  const { data, refresh } = useLive(getInvoices, 120_000);
  const { data: couriers } = useLive(getCouriers, 600_000);
  const [courier, setCourier] = useState("");
  const [number, setNumber] = useState("");
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; number: string; courier: string; lines: InvoiceLine[] } | null>(null);

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await checkInvoice(courier, number.trim(), csv);
      setOpen({ id: r.id, number: r.number, courier: r.courier, lines: r.lines });
      setCsv("");
      setNumber("");
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const show = async (id: string) => {
    if (open?.id === id) return setOpen(null);
    const r = await getInvoice(id);
    setOpen({ id: r.id, number: r.number, courier: r.courier, lines: r.lines });
  };

  return (
    <Card className="mt-6 p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-ink">Courier invoices</h2>
        <DownloadCsv name="courier-invoices" rows={(data ?? []) as unknown as Record<string, unknown>[]} />
      </div>
      <p className="mt-1 max-w-2xl text-[13px] text-muted">
        Paste the courier&apos;s invoice before paying it. Each line is checked against our booking, the rate card, the weight decision and the parcel&apos;s status. Wrong
        lines are held and go back to the courier as one case; credit notes they promised are matched and closed.
      </p>

      {data?.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-left text-[12px] text-muted">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Invoice</th>
                <th className="py-1.5 pr-3 font-medium">Billed</th>
                <th className="py-1.5 pr-3 font-medium">Pay</th>
                <th className="py-1.5 pr-3 font-medium">Held</th>
                <th className="py-1.5 pr-3 font-medium">Credits</th>
                <th className="py-1.5 font-medium">Checked</th>
              </tr>
            </thead>
            <tbody>
              {data.map((i) => (
                <tr key={i.id} onClick={() => void show(i.id)} className="cursor-pointer border-t border-line hover:bg-page">
                  <td className="py-2 pr-3 font-medium text-ink">
                    {i.courier} · {i.number}
                  </td>
                  <td className="py-2 pr-3">{formatINR(i.billed)}</td>
                  <td className="py-2 pr-3 font-semibold text-brand-green">{formatINR(i.approved)}</td>
                  <td className="py-2 pr-3">{i.held > 0 ? <span className="font-semibold text-flag-red">{formatINR(i.held)}</span> : "—"}</td>
                  <td className="py-2 pr-3">{i.credits > 0 ? formatINR(i.credits) : "—"}</td>
                  <td className="py-2 text-muted">
                    {i.checkedBy} · {new Date(i.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {open ? (
        <div className="mt-4 rounded-2xl border border-line p-3">
          <p className="text-[13px] font-semibold text-ink">
            {open.courier} invoice {open.number}
          </p>
          <ul className="mt-2 divide-y divide-line text-[12.5px]">
            {open.lines.map((l, n) => (
              <li key={`${l.awb}-${l.kind}-${n}`} className="flex flex-wrap items-center gap-2 py-1.5">
                <Badge tone={l.status === "HELD" ? "red" : l.status === "CREDIT" ? "blue" : "green"}>{l.status === "HELD" ? "Held" : l.status === "CREDIT" ? "Credit" : "OK"}</Badge>
                <span className="font-mono">{l.awb}</span>
                <span className="text-muted">{l.kind.toLowerCase()}</span>
                <span className="font-medium text-ink">{formatINR(l.billed)}</span>
                {l.status === "HELD" && l.expected !== null ? <span className="text-muted">pay {formatINR(l.expected)}</span> : null}
                {l.reason ? <span className="text-muted">· {l.reason}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canCheck ? (
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap gap-2">
            <select value={courier} onChange={(e) => setCourier(e.target.value)} className={`${inputClass} w-44`}>
              <option value="">Courier…</option>
              {(couriers ?? []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
            <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Invoice number" className={`${inputClass} w-48`} />
          </div>
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={4} placeholder={SAMPLE} className="w-full rounded-lg border border-line px-3 py-2 font-mono text-xs" />
          <Button size="sm" disabled={busy || !courier || number.trim().length < 2 || !csv.trim()} onClick={run}>
            {busy ? "Checking…" : "Check the invoice"}
          </Button>
          {err ? <p className="rounded-lg bg-flag-red-soft px-3 py-2 text-[13px] font-medium text-flag-red">{err}</p> : null}
        </div>
      ) : null}
    </Card>
  );
}
