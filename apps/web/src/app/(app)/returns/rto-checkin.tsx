"use client";

import { SHIPPER_ROLES, useShell } from "@/components/shell/app-shell";

import { useState } from "react";
import { Badge, Button, Card, inputClass } from "@/components/ui/primitives";
import { checkInRto, getRto, type RtoRow } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

const FOUND: Array<["OK" | "DAMAGED" | "WRONG_ITEM" | "MISSING", string]> = [
  ["OK", "All fine, back in stock"],
  ["DAMAGED", "Damaged"],
  ["WRONG_ITEM", "Wrong item"],
  ["MISSING", "Empty / not here"],
];
const SAID: Record<string, string> = { OK: "Back in stock", DAMAGED: "Damaged: claim raised", WRONG_ITEM: "Wrong item: claim raised", MISSING: "Missing: claim raised" };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");

/** Parcels returned to us (RTO): a person checks each one in; the courier's scan alone does not put stock back. */
function RtoCheckInCard() {
  const { data, refresh } = useLive(getRto, 60_000);
  if (!data) return <Card className="mt-6 h-32 animate-pulse" />;
  return (
    <Card className="mt-6 overflow-hidden">
      <div className="border-b border-line px-5 py-3">
        <div className="font-display text-[15px] font-bold text-navy">Returned parcels (RTO) · check them in</div>
        <p className="text-[12.5px] text-muted">
          Undelivered parcels the courier brings back. Check each one in when it reaches the warehouse. Anything damaged, wrong or missing becomes a claim on the
          courier; a parcel not checked in 2 days after the courier says it is back becomes an urgent issue.
        </p>
      </div>
      {data.rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted">Nothing coming back right now.</p>
      ) : (
        <ul className="divide-y divide-line">
          {data.rows.map((r) => (
            <Row key={r.id} r={r} onDone={refresh} />
          ))}
        </ul>
      )}
      {data.checked.length ? (
        <div className="border-t border-line px-5 py-3 text-[12.5px] text-muted">
          Last checked in:{" "}
          {data.checked.slice(0, 5).map((c, i) => (
            <span key={c.id}>
              {i ? " · " : ""}
              {c.orderNumber} ({SAID[c.condition] ?? c.condition}, {day(c.at)})
            </span>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

function Row({ r, onDone }: { r: RtoRow; onDone: () => void }) {
  const [pick, setPick] = useState<(typeof FOUND)[number][0] | null>(null);
  const [note, setNote] = useState("");
  const [grams, setGrams] = useState("");
  const [short, setShort] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      const res = await checkInRto(r.id, pick, note, grams ? Math.round(Number(grams) * 1000) : undefined);
      if (res.short) {
        setShort(true);
        setTimeout(onDone, 2500);
      } else onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="px-5 py-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <span className="font-semibold text-ink">{r.orderNumber}</span> <span className="text-muted">· {r.courier} {r.awb}{r.product ? ` · ${r.product}` : ""} · {formatINR(r.value)}</span>
        </span>
        <Badge tone={r.status === "BACK" ? "amber" : "blue"}>{r.status === "BACK" ? `Courier says back${r.since ? ` (${day(r.since)})` : ""}` : "On the way back"}</Badge>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {FOUND.map(([k, label]) => (
          <Button key={k} size="sm" variant={pick === k ? "primary" : "secondary"} onClick={() => setPick(k)}>
            {label}
          </Button>
        ))}
      </div>
      {pick ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <input value={grams} onChange={(e) => setGrams(e.target.value.replace(/[^\d.]/g, ""))} placeholder="Weight on our scale (kg)" inputMode="decimal" className={`${inputClass} w-48`} aria-label="Weight on our scale" />
          {pick !== "OK" ? <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was wrong (keep the box and a photo)" className={`${inputClass} min-w-64 flex-1`} /> : null}
          <Button size="sm" disabled={busy || (pick !== "OK" && note.trim().length < 3)} onClick={() => void save()}>
            {busy ? "Saving…" : "Check in"}
          </Button>
        </div>
      ) : null}
      {short ? <p className="mt-2 rounded-lg bg-flag-red-soft px-3 py-2 font-medium text-flag-red">Far lighter than it left: a claim against the courier is open in Issues.</p> : null}
      {error ? <p className="mt-2 rounded-lg bg-flag-red-soft px-3 py-2 font-medium text-flag-red">{error}</p> : null}
    </li>
  );
}

/** Only for the roles that may use it; others do not see an empty card. */
export function RtoCheckIn() {
  const { me } = useShell();
  if (!me || !SHIPPER_ROLES.includes(me.role)) return null;
  return <RtoCheckInCard />;
}
