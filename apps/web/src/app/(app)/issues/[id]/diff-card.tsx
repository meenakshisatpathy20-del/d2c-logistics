"use client";

import clsx from "clsx";
import { Card } from "@/components/ui/primitives";
import { API_URL, type IssueDiff } from "@/lib/api";

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const val = (n: number | null, unit: string) => (n == null ? "—" : unit === "g" ? `${(n / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} kg` : rupees(n));

/**
 * Scannable diff: what we declared, what the courier billed, and what it costs us, in three columns,
 * with the packing photos that prove our side, so the decision takes seconds, not a hunt through text.
 */
export function DiffCard({ d }: { d: IssueDiff }) {
  return (
    <Card className="p-4" aria-labelledby="diff-h">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="diff-h" className="text-[15px] font-semibold text-ink">
          {d.kind === "WEIGHT" ? "Declared vs billed weight" : "Booked vs billed on the invoice"}
        </h3>
        {d.impact != null ? (
          <p className="text-[13px] text-muted">
            At stake <span className="text-[18px] font-bold tabular-nums text-flag-red">{rupees(d.impact)}</span>
          </p>
        ) : null}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] text-[13.5px]" data-testid="diff-table">
          <thead className="text-left text-[12px] text-muted">
            <tr>
              <th scope="col" className="py-1 font-medium">{d.kind === "WEIGHT" ? "" : "AWB"}</th>
              <th scope="col" className="font-medium">{d.kind === "WEIGHT" ? "Declared (ours)" : "Booked"}</th>
              <th scope="col" className="font-medium">Billed (courier)</th>
              <th scope="col" className="text-right font-medium">₹ impact</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => {
              const up = r.declared != null && r.billed != null && r.billed > r.declared;
              return (
                <tr key={r.label} className="border-t border-line align-top">
                  <th scope="row" className="py-1.5 pr-2 text-left font-medium text-ink">
                    {r.label}
                    {r.reason ? <span className="block text-[12px] font-normal text-muted">{r.reason}</span> : null}
                  </th>
                  <td className="tabular-nums text-ink">{val(r.declared, r.unit)}</td>
                  <td className={clsx("tabular-nums", up ? "font-semibold text-flag-red" : "text-ink")}>
                    {val(r.billed, r.unit)}
                    {up && r.declared ? <span className="ml-1 text-[12px]">(+{Math.round(((r.billed! - r.declared) / r.declared) * 100)}%)</span> : null}
                  </td>
                  <td className="text-right tabular-nums font-semibold text-ink">{r.impact == null ? "—" : rupees(r.impact)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {d.box ? (
        <p className="mt-2 text-[12.5px] text-muted">
          Box {d.box.cm} cm · scale {val(d.box.weightG, "g")} · volumetric {val(d.box.volumetricG, "g")} (L×B×H ÷ 5000)
        </p>
      ) : null}
      {d.kind === "WEIGHT" ? (
        d.photos.length ? (
          <ul className="mt-3 flex gap-2 overflow-x-auto" aria-label="Packing photos">
            {d.photos.map((src, i) => (
              <li key={src} className="shrink-0">
                <a href={src.startsWith("/") ? `${API_URL}${src}` : src} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src.startsWith("/") ? `${API_URL}${src}` : src} alt={`Packing photo ${i + 1} of ${d.photos.length}`} loading="lazy" className="h-24 w-24 rounded-lg border border-line object-cover" />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-lg bg-brand-amber-soft px-3 py-2 text-[12.5px] text-ink">No packing photo for this parcel: the courier usually wins a dispute without one.</p>
        )
      ) : null}
    </Card>
  );
}
