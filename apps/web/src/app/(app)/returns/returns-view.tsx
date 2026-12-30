"use client";

import { DownloadCsv } from "@/components/ui/download-csv";
import clsx from "clsx";
import { useCallback, useState } from "react";
import { useShell } from "@/components/shell/app-shell";
import { Badge, Button, Card, type Tone } from "@/components/ui/primitives";
import { approveReturn, getReturns, rejectReturn, returnReceived, returnRefunded, type ReturnRow } from "@/lib/api";
import { useLive } from "@/lib/use-live";

const STATUS: Record<string, { label: string; tone: Tone }> = {
  REQUESTED: { label: "To decide", tone: "amber" },
  PICKUP_BOOKED: { label: "Pickup booked", tone: "blue" },
  PICKED_UP: { label: "Coming back", tone: "blue" },
  RECEIVED: { label: "Received", tone: "orange" },
  REFUNDED: { label: "Refunded", tone: "green" },
  REJECTED: { label: "Rejected", tone: "grey" },
};
const TABS = ["REQUESTED", "PICKUP_BOOKED", "PICKED_UP", "RECEIVED", "REFUNDED", "REJECTED", "ALL"];
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");

export function ReturnsView() {
  const [tab, setTab] = useState("REQUESTED");
  const load = useCallback(() => getReturns(tab), [tab]);
  const { data, refresh } = useLive(load, 30_000);
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={clsx("rounded-full px-3 py-1.5 text-[13px] font-medium", tab === t ? "bg-navy text-white" : "text-ink-2 hover:bg-page")}>
            {t === "ALL" ? "All" : STATUS[t].label}
            {t !== "ALL" && data?.counts[t] ? <span className="ml-1 font-bold">{data.counts[t]}</span> : null}
          </button>
        ))}
        <span className="flex-1" />
        <DownloadCsv name="returns" rows={(data?.rows ?? []) as unknown as Record<string, unknown>[]} />
      </div>
      {!data ? (
        <div className="h-48 animate-pulse" />
      ) : data.rows.length === 0 ? (
        <p className="px-5 py-14 text-center text-sm text-muted">Nothing here. Returns and exchanges that customers ask for on their order page appear here, for a person to approve or refuse.</p>
      ) : (
        <ul className="divide-y divide-line">
          {data.rows.map((r) => (
            <ReturnItem key={r.id} r={r} onDone={refresh} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function ReturnItem({ r, onDone }: { r: ReturnRow; onDone: () => void }) {
  const { me } = useShell();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<null | "reject" | "received" | "refunded">(null);
  const [text, setText] = useState("");
  const [condition, setCondition] = useState("OK");
  const [grams, setGrams] = useState("");
  const money = !!me && ["ADMIN", "FINANCE", "OPS"].includes(me.role);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      setForm(null);
      setText("");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const s = STATUS[r.status] ?? { label: r.status, tone: "grey" as Tone };
  return (
    <li className="px-5 py-4 text-[13px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">
            #{r.orderNumber} · {r.product} · {rupees(r.value)} {r.paymentMode === "COD" ? "COD" : "prepaid"}
          </p>
          <p className="mt-0.5 text-muted">
            {r.customer} · {r.city} · asked {day(r.createdAt)} · <b className="text-ink-2">{r.reason}</b>
            {r.note ? ` · “${r.note}”` : ""}
          </p>
          {r.reverseAwb ? (
            <p className="mt-0.5 text-muted">
              Return pickup {r.courier} {r.reverseAwb}
              {r.pickedUpAt ? ` · picked up ${day(r.pickedUpAt)}` : ""}
            </p>
          ) : null}
          {r.condition ? <p className="mt-0.5 text-muted">Checked: {r.condition.toLowerCase().replace("_", " ")}{r.refundAmount ? ` · refund ${rupees(r.refundAmount)}` : " · no refund yet: decide with the customer"}</p> : null}
          {r.refundRef ? <p className="mt-0.5 text-muted">Refunded {day(r.refundedAt)} · ref {r.refundRef}</p> : null}
          {r.rejectReason ? <p className="mt-0.5 text-muted">Rejected: {r.rejectReason}</p> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge tone={s.tone}>{s.label}</Badge>
          {r.status === "REQUESTED" ? (
            <>
              <Button size="sm" disabled={busy} onClick={() => run(() => approveReturn(r.id))}>
                Approve & book pickup
              </Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setForm(form === "reject" ? null : "reject")}>
                Reject
              </Button>
            </>
          ) : null}
          {r.status === "PICKUP_BOOKED" || r.status === "PICKED_UP" ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setForm(form === "received" ? null : "received")}>
              Received at warehouse
            </Button>
          ) : null}
          {r.status === "RECEIVED" && r.refundAmount && money ? (
            <Button size="sm" disabled={busy} onClick={() => setForm(form === "refunded" ? null : "refunded")}>
              Mark refunded
            </Button>
          ) : null}
        </div>
      </div>
      {form ? (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => (form === "reject" ? rejectReturn(r.id, text) : form === "received" ? returnReceived(r.id, condition, text || undefined, grams ? Math.round(Number(grams) * 1000) : undefined) : returnRefunded(r.id, text)));
          }}
        >
          {form === "received" ? (
            <select value={condition} onChange={(e) => setCondition(e.target.value)} className="h-9 rounded-lg border border-line px-2" aria-label="Condition">
              <option value="OK">Good condition: refund</option>
              <option value="DAMAGED">Damaged</option>
              <option value="WRONG_ITEM">Wrong item came back</option>
              <option value="MISSING">Parcel empty or missing</option>
            </select>
          ) : null}
          {form === "received" ? (
            <input value={grams} onChange={(e) => setGrams(e.target.value.replace(/[^\d.]/g, ""))} placeholder="Weight (kg)" inputMode="decimal" className="h-9 w-32 rounded-lg border border-line px-3" aria-label="Weight on our scale" />
          ) : null}
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            required={form !== "received"}
            placeholder={form === "reject" ? "Reason the customer will see" : form === "refunded" ? "UPI / bank reference" : "Note (optional)"}
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-line px-3"
          />
          <Button size="sm" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          {/* L9: say what the click will do before it is done. */}
          {form === "refunded" && r.refundAmount ? <p className="w-full text-[12.5px] text-ink-2">Records {rupees(r.refundAmount)} as refunded to the customer with this reference, and tells them by SMS. Pay it in your bank or UPI first.</p> : null}
          {form === "reject" ? <p className="w-full text-[12.5px] text-ink-2">The customer sees this reason on their order page. Nothing is picked up and nothing is refunded.</p> : null}
        </form>
      ) : null}
      {err ? <p className="mt-2 rounded-lg bg-flag-red-soft px-3 py-2 font-medium text-flag-red">{err}</p> : null}
    </li>
  );
}
