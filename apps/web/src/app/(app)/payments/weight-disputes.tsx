"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Card } from "@/components/ui/primitives";
import { getWeightSummary, importWeightFile, type WeightImport } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

/** Couriers bill more weight than we declared; each overcharge becomes a dispute, already written, before the window closes. */
export function WeightDisputes({ canImport }: { canImport: boolean }) {
  const { data, refresh } = useLive(getWeightSummary, 60_000);
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WeightImport | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const upload = async () => {
    setBusy(true);
    setErr(null);
    try {
      setResult(await importWeightFile(csv));
      setCsv("");
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mt-6 p-5">
      <h2 className="text-[15px] font-semibold text-ink">Weight overcharges</h2>
      <p className="mt-1 max-w-2xl text-[13px] text-muted">
        Paste the courier&apos;s weight file. Every parcel billed above what we declared becomes a dispute with the box size and the vendor&apos;s photo of the packed
        parcel on the scale, ready to send before the courier&apos;s window closes. Nothing is taken from the wallet until a person decides the dispute.
      </p>
      {data ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-page px-4 py-3">
            <p className="font-display text-[22px] font-bold text-flag-red">{formatINR(data.overcharged)}</p>
            <p className="text-[12.5px] text-muted">Overcharged, last {data.days} days</p>
          </div>
          <div className="rounded-2xl bg-page px-4 py-3">
            <p className="font-display text-[22px] font-bold text-brand-green">{formatINR(data.recovered)}</p>
            <p className="text-[12.5px] text-muted">Won back</p>
          </div>
          <Link href="/issues?group=WEIGHT" className="rounded-2xl bg-page px-4 py-3 hover:bg-line/40">
            <p className="font-display text-[22px] font-bold text-ink">{formatINR(data.openAmount)}</p>
            <p className="text-[12.5px] text-muted">{data.open} disputes open → Issues</p>
          </Link>
        </div>
      ) : null}
      {canImport ? (
        <div className="mt-4 space-y-2">
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={3} placeholder={"AWB,Billed weight,Extra charge\nFMPC3746764198,1.5,62"} className="w-full rounded-lg border border-line px-3 py-2 font-mono text-xs" />
          <Button size="sm" disabled={busy || !csv.trim()} onClick={upload}>
            {busy ? "Checking…" : "Check the weight file"}
          </Button>
          {err ? <p className="rounded-lg bg-flag-red-soft px-3 py-2 text-[13px] font-medium text-flag-red">{err}</p> : null}
          {result ? (
            <p className="rounded-lg bg-page px-3 py-2 text-[13px] text-ink">
              {result.matched} of {result.rows} parcels matched · <b>{result.disputes} disputes opened for {formatINR(result.extra)}</b>
              {result.errors.length ? ` · ${result.errors.length} lines skipped` : ""}
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
