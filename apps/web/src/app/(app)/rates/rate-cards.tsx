"use client";

import clsx from "clsx";
import { AlertTriangle, Loader2, Pencil } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useShell } from "@/components/shell/app-shell";
import { Badge, Button, Card, inputClass } from "@/components/ui/primitives";
import { getContracts, getRateCards, type ContractRow, type RateCard, saveRateCard } from "@/lib/api";
import { formatINR } from "@/lib/format";

/** The weights every card should cover, shown as columns. */
const COLUMNS = [500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000];
const kg = (g: number) => `${g / 1000} kg`;

/** Price for a weight from a card: the smallest slab it fits, or nothing (a missing slab). */
const priceFor = (slabs: { upToGrams: number; price: number }[], g: number) => slabs.find((s) => s.upToGrams >= g)?.price ?? null;

/**
 * Every courier's contract card per zone and weight slab. A quote uses the
 * smallest slab a parcel fits; a weight the card does not cover is shown red,
 * so finance completes the card before the courier bills its own price.
 */
function RateCardsCard() {
  const { me } = useShell();
  const canEdit = me?.role === "ADMIN" || me?.role === "FINANCE";
  const [cards, setCards] = useState<RateCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ code: string; zone: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => getRateCards().then(setCards, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  const missing = cards?.flatMap((c) => c.zones.filter((z) => z.missing).map((z) => `${c.courierName} ${z.zone.toLowerCase()}`)) ?? [];

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      // "0.5=40, 1=75, 10=420": weight in kg = price.
      const slabs = editing.text
        .split(/[\n,]+/)
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => {
          const [w, p] = x.split(/\s*[=:]\s*/);
          return { upToKg: Number(w), price: Number(p) };
        });
      await saveRateCard(editing.code, editing.zone, slabs);
      setEditing(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="text-[14.5px] font-semibold text-ink">Rate cards by weight slab</h2>
          <p className="text-[12.5px] text-muted">Freight before the COD charge. A parcel is priced at the smallest slab it fits; red means the card has no price for that weight yet.</p>
        </div>
        {missing.length ? (
          <Badge tone="red">
            <AlertTriangle size={11} /> {missing.length} card{missing.length > 1 ? "s" : ""} incomplete
          </Badge>
        ) : cards ? (
          <Badge tone="green">Every card complete</Badge>
        ) : null}
      </div>
      {error ? <p className="px-5 pt-3 text-[13px] font-medium text-flag-red">{error}</p> : null}
      {!cards ? (
        <p className="px-5 py-10 text-center text-sm text-muted">
          <Loader2 size={16} className="mr-2 inline animate-spin" /> Loading rate cards…
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-[12.5px] tabular-nums">
            <thead className="border-b border-line bg-page/60 text-[11px] font-semibold uppercase tracking-wide text-muted">
              <tr>
                <th className="px-5 py-2.5">Courier · zone</th>
                {COLUMNS.map((g) => (
                  <th key={g} className="py-2.5 pr-3 text-right">
                    {kg(g)}
                  </th>
                ))}
                <th className="py-2.5 pr-5" />
              </tr>
            </thead>
            <tbody>
              {cards.flatMap((c) =>
                c.zones.map((z, i) => (
                  <tr key={`${c.courierCode}:${z.zone}`} className={clsx("border-b border-line/70", i === 0 && "border-t border-line")}>
                    <td className="px-5 py-2">
                      <span className="font-medium text-ink">{i === 0 ? c.courierName : ""}</span>
                      <span className="ml-1 text-muted">{z.zone.toLowerCase()}</span>
                      {z.missing ? <span className="block text-[11px] font-medium text-flag-red">{z.missing}</span> : null}
                    </td>
                    {COLUMNS.map((g) => {
                      const p = priceFor(z.slabs, g);
                      return (
                        <td key={g} className={clsx("py-2 pr-3 text-right", p === null ? "bg-flag-red-soft/60 text-flag-red" : "text-ink-2")}>
                          {p === null ? "missing" : formatINR(p)}
                        </td>
                      );
                    })}
                    <td className="py-2 pr-5 text-right">
                      {canEdit ? (
                        <button
                          onClick={() => setEditing({ code: c.courierCode, zone: z.zone, text: z.slabs.map((s) => `${s.upToGrams / 1000}=${s.price}`).join(", ") })}
                          className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-blue hover:underline"
                        >
                          <Pencil size={12} /> Edit
                        </button>
                      ) : null}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
      {editing ? (
        <div className="border-t border-line bg-page/60 px-5 py-4">
          <p className="text-[13px] font-semibold text-ink">
            {cards?.find((c) => c.courierCode === editing.code)?.courierName} · {editing.zone.toLowerCase()} card
          </p>
          <p className="text-[12px] text-muted">Weight in kg = price in ₹, one slab each, from the courier&apos;s contract. Example: 0.5=40, 1=75, 2=140, 5=330, 10=620</p>
          <textarea className={clsx(inputClass, "mt-2 h-20 py-2 font-mono text-[12.5px]")} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} aria-label="Rate card slabs" />
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Close
            </Button>
            <Button onClick={save} disabled={busy}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : null} Save card
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

/** Only for the roles that may use it; others do not see an empty card. */
export function RateCards() {
  const { me } = useShell();
  if (!me || !["ADMIN", "OPS", "FINANCE"].includes(me.role)) return null;
  return <RateCardsCard />;
}

/** E3: what each courier's contract covers, so money lost to a courier can be claimed back. */
export function ContractChecklist() {
  const [rows, setRows] = useState<ContractRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    getContracts().then(setRows).catch(() => setRows([]));
  }, []);
  if (!rows?.length) return null;
  return (
    <Card className="mt-6 overflow-hidden">
      <div className="border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-semibold text-ink">Courier contracts: what must be written down</h2>
        <p className="text-[12.5px] text-muted">Each line is money we can claim back only if the contract says so. Proof decides a dispute.</p>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.code} className="border-b border-line last:border-0">
            <button type="button" className="flex w-full items-center justify-between px-5 py-3 text-left text-[13px]" onClick={() => setOpen(open === r.code ? null : r.code)} aria-expanded={open === r.code}>
              <span className="font-medium text-ink">
                {r.name}
                {r.backupOnly ? <span className="ml-2 text-[12px] font-normal text-muted">backup only</span> : null}
              </span>
              <span className={clsx("tabular-nums", r.inContract < r.total ? "text-[#b54708]" : "text-[#0e6e05]")}>
                {r.inContract} of {r.total} agreed
              </span>
            </button>
            {open === r.code ? (
              <ul className="space-y-1.5 px-5 pb-4 text-[12.5px]">
                {r.lines.map((l) => (
                  <li key={l.item} className="flex gap-2">
                    <span className={l.status === "IN_CONTRACT" ? "text-[#0e6e05]" : "text-[#b54708]"}>{l.status === "IN_CONTRACT" ? "✓" : "○"}</span>
                    <span className="text-ink-2">
                      <b className="font-medium text-ink">{l.item}</b>
                      {l.value ? `: ${l.value}` : ": still to agree"} <span className="text-muted">· {l.why}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
