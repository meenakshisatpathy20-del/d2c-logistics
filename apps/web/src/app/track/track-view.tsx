"use client";

import clsx from "clsx";
import { CalendarDays, Check, MapPin, MessageCircle, PackageCheck, RotateCcw, ShieldAlert, Truck, UserX } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useCallback, useState } from "react";
import { Logo } from "@/components/ui/logo";
import { API_URL } from "@/lib/api";

type View = {
  orderNumber: string;
  customerName: string;
  city: string;
  pincode: string;
  addressLine: string;
  items: { name: string; qty: number }[];
  paymentMode: string;
  payOnDelivery: number;
  status: string;
  courier: string | null;
  awb: string | null;
  expectedDelivery: string | null;
  deliveredAt: string | null;
  canChange: boolean;
  delivered: boolean;
  events: { status: string; at: string; place: string | null; remark: string | null }[];
  requests: { title: string; at: string; open: boolean; outcome: string | null }[];
  addressCheck: string | null;
  canReturn: boolean;
  returnDays: number;
  returnReasons: Record<string, string>;
  return: { status: string; reverseAwb: string | null; refundAmount: number | null; rejectReason: string | null } | null;
};
type Kind = "RESCHEDULE" | "ADDRESS" | "NOT_RECEIVED" | "NOBODY_CAME" | "REATTEMPT" | "QUESTION" | "CONFIRM_ADDRESS" | "RETURN";

const RETURN_STATUS: Record<string, string> = {
  REQUESTED: "Asked: our team is checking it",
  PICKUP_BOOKED: "Approved: the courier will pick it up in 1-2 days",
  PICKED_UP: "Picked up: on its way back to us",
  RECEIVED: "Received: refund on its way",
  REFUNDED: "Refunded",
  REJECTED: "Not accepted",
};

const STEPS = [
  { key: "BOOKED", label: "Order packed", hi: "पैक हुआ" },
  { key: "PICKED_UP", label: "Picked up", hi: "पिकअप हुआ" },
  { key: "IN_TRANSIT", label: "On the way", hi: "रास्ते में" },
  { key: "OUT_FOR_DELIVERY", label: "Out for delivery", hi: "आज डिलीवरी" },
  { key: "DELIVERED", label: "Delivered", hi: "डिलीवर हुआ" },
];
const RANK: Record<string, number> = { NOT_SHIPPED: -1, BOOKED: 0, PICKUP_SCHEDULED: 0, PICKED_UP: 1, IN_TRANSIT: 2, NDR: 3, OUT_FOR_DELIVERY: 3, DELIVERED: 4 };
const HEADLINE: Record<string, string> = {
  NOT_SHIPPED: "Your order is being prepared",
  BOOKED: "Your order is packed",
  PICKUP_SCHEDULED: "Your order is packed",
  PICKED_UP: "Your order is with the courier",
  IN_TRANSIT: "Your order is on the way",
  OUT_FOR_DELIVERY: "Arriving today",
  NDR: "Delivery could not be completed",
  DELIVERED: "Delivered",
  RTO_INITIATED: "Being sent back to us",
  RTO_DELIVERED: "Returned to us",
  CANCELLED: "Cancelled",
};
const fmt = (d: string) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });

async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const res = await fetch(`${API_URL}/api/track/${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init.token ? { "x-track-token": init.token } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(Array.isArray(body.message) ? body.message[0] : body.message ?? "Something went wrong");
  return body as T;
}

const input = "h-12 w-full rounded-2xl border border-line bg-white px-4 text-[16px] text-ink placeholder:text-faint focus:border-brand-orange focus:outline-none focus:ring-4 focus:ring-brand-orange/10";

export function TrackView() {
  const params = useSearchParams();
  const [ref, setRef] = useState(params.get("o") ?? "");
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<{ challenge: string; sentTo: string; demoCode?: string } | null>(null);
  const [code, setCode] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (t: string) => setView(await call<View>("order", { token: t })), []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const find = (e: FormEvent) => {
    e.preventDefault();
    run(async () => setChallenge(await call("start", { method: "POST", body: JSON.stringify({ ref, phone }) })));
  };
  const verify = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = await call<{ token: string }>("verify", { method: "POST", body: JSON.stringify({ challenge: challenge!.challenge, code }) });
      setToken(r.token);
      await load(r.token);
    });
  };

  return (
    <div className="min-h-screen bg-page pb-16">
      <header className="mx-auto flex max-w-xl items-center justify-between px-5 pb-2 pt-6">
        <Logo compact />
        <span className="rounded-full bg-brand-orange px-3 py-1 text-[11.5px] font-bold uppercase tracking-[0.12em] text-white">Customer portal</span>
      </header>
      <main className="mx-auto max-w-xl px-5">
        <AnimatePresence mode="wait">
          {!view ? (
            <motion.div key="find" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-6 rounded-[28px] bg-brand-orange p-6 text-white shadow-[0_20px_50px_rgba(31,79,209,0.25)]">
              <h1 className="font-display text-[28px] font-bold leading-tight">Where is my order?</h1>
              <p className="mt-1 text-[15px] text-white/85">No call needed. Track it, pick a delivery day or tell us if something is wrong.</p>
              {!challenge ? (
                <form onSubmit={find} className="mt-5 space-y-3">
                  <input className={input} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Order number or AWB" aria-label="Order number or AWB" required />
                  <input className={input} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Mobile number on the order" inputMode="tel" aria-label="Mobile number" required />
                  <button disabled={busy} className="h-12 w-full rounded-2xl bg-brand-yellow text-[16px] font-bold text-navy disabled:opacity-60">{busy ? "Finding…" : "Find my order"}</button>
                </form>
              ) : (
                <form onSubmit={verify} className="mt-5 space-y-3">
                  <p className="text-[14px] text-white/85">We sent a 6-digit code to {challenge.sentTo}.</p>
                  {challenge.demoCode ? <p className="rounded-xl bg-white/15 px-3 py-2 text-[13px]">Demo code: <b>{challenge.demoCode}</b></p> : null}
                  <input className={clsx(input, "tracking-[0.4em]")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••••" inputMode="numeric" aria-label="6-digit code" required />
                  <button disabled={busy || code.length !== 6} className="h-12 w-full rounded-2xl bg-brand-yellow text-[16px] font-bold text-navy disabled:opacity-60">{busy ? "Checking…" : "Show my order"}</button>
                  <button type="button" onClick={() => setChallenge(null)} className="w-full text-[13px] font-semibold text-white/80 underline">Use another number</button>
                </form>
              )}
              {err ? <p className="mt-3 rounded-xl bg-white/15 px-3 py-2 text-[13px] font-semibold">{err}</p> : null}
            </motion.div>
          ) : (
            <motion.div key="view" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <OrderCard v={view} />
              <Actions v={view} token={token!} onDone={() => load(token!)} />
            </motion.div>
          )}
        </AnimatePresence>
        <p className="mt-8 text-center text-[12px] text-faint">Track your order · ऑर्डर ट्रैक करें · Free, no app needed</p>
        <p className="mt-1 text-center text-[12px] text-faint">
          Shipping for a business?{" "}
          <a href="/welcome" className="font-semibold text-muted underline">
            Business portal
          </a>
        </p>
      </main>
    </div>
  );
}

function OrderCard({ v }: { v: View }) {
  const rank = RANK[v.status] ?? 0;
  const off = v.status.startsWith("RTO") || v.status === "CANCELLED";
  return (
    <section className="mt-5 overflow-hidden rounded-[28px] bg-white shadow-[0_12px_32px_rgba(17,17,20,0.08)]">
      <div className={clsx("px-6 pb-5 pt-6 text-white", v.delivered ? "bg-brand-green" : v.status === "NDR" || off ? "bg-brand-pink" : "bg-brand-orange")}>
        <p className="text-[13px] font-semibold text-white/80">Hi {v.customerName} · Order {v.orderNumber}</p>
        <h1 className="mt-1 font-display text-[26px] font-bold leading-tight">{HEADLINE[v.status] ?? v.status}</h1>
        <p className="mt-1 text-[14px] text-white/90">
          {v.delivered && v.deliveredAt ? `Delivered on ${fmt(v.deliveredAt)}` : v.expectedDelivery && !off ? `Expected by ${day(v.expectedDelivery)}` : v.courier ? `With ${v.courier}` : "We will send you the tracking details soon"}
        </p>
        {v.payOnDelivery > 0 && !v.delivered ? (
          <p className="mt-3 inline-block rounded-full bg-white/20 px-3 py-1 text-[13px] font-semibold">Pay ₹{v.payOnDelivery.toLocaleString("en-IN")} on delivery, to the courier only</p>
        ) : null}
      </div>
      {!off ? (
        <ol className="grid grid-cols-5 gap-1 px-5 pt-5">
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex flex-col items-center text-center">
              <motion.span
                initial={{ scale: 0.6 }}
                animate={{ scale: 1 }}
                transition={{ delay: i * 0.08 }}
                className={clsx("grid size-8 place-items-center rounded-full text-[13px] font-bold", i <= rank ? "bg-brand-green text-white" : "bg-page text-faint")}
              >
                {i <= rank ? <Check size={15} /> : i + 1}
              </motion.span>
              <span className={clsx("mt-1.5 text-[11.5px] font-semibold leading-tight", i <= rank ? "text-ink" : "text-faint")}>{s.label}</span>
              <span className="text-[10.5px] text-faint">{s.hi}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="space-y-1 px-6 py-5 text-[14px] text-ink-2">
        <p className="flex items-start gap-2"><MapPin size={16} className="mt-0.5 shrink-0 text-muted" /> {v.addressLine}, {v.city} {v.pincode}</p>
        {v.courier ? <p className="flex items-center gap-2"><Truck size={16} className="text-muted" /> {v.courier}{v.awb ? ` · AWB ${v.awb}` : ""}</p> : null}
        <p className="flex items-center gap-2"><PackageCheck size={16} className="text-muted" /> {v.items.map((i) => `${i.name}${i.qty > 1 ? ` × ${i.qty}` : ""}`).join(", ")}</p>
      </div>
      {v.events.length ? (
        <details className="border-t border-line px-6 py-4">
          <summary className="cursor-pointer text-[14px] font-semibold text-ink">Every update ({v.events.length})</summary>
          <ul className="mt-3 space-y-2.5">
            {[...v.events].reverse().map((e, i) => (
              <li key={i} className="flex gap-3 text-[13.5px]">
                <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", i === 0 ? "bg-brand-orange" : "bg-line")} />
                <span>
                  <b className="text-ink">{e.status.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</b>
                  <span className="text-muted"> · {fmt(e.at)}{e.place ? ` · ${e.place}` : ""}</span>
                  {e.remark ? <span className="block text-muted">{e.remark}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function Actions({ v, token, onDone }: { v: View; token: string; onDone: () => void }) {
  const [open, setOpen] = useState<Kind | null>(null);
  const [date, setDate] = useState("");
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const options: { kind: Kind; label: string; icon: typeof CalendarDays; show: boolean }[] = [
    { kind: "CONFIRM_ADDRESS", label: "Yes, this address is right", icon: MapPin, show: !!v.addressCheck },
    { kind: "RESCHEDULE", label: "Pick another delivery day", icon: CalendarDays, show: v.canChange },
    { kind: "ADDRESS", label: "Change the delivery address", icon: MapPin, show: v.canChange },
    { kind: "REATTEMPT", label: "I still want it: deliver again", icon: RotateCcw, show: v.status === "NDR" || v.status === "RTO_INITIATED" },
    { kind: "NOBODY_CAME", label: "Nobody came to deliver", icon: UserX, show: v.status === "NDR" || v.status.startsWith("RTO") },
    { kind: "NOT_RECEIVED", label: "Shows delivered, I did not get it", icon: ShieldAlert, show: v.delivered },
    { kind: "RETURN", label: `Return this order (within ${v.returnDays} days)`, icon: PackageCheck, show: v.canReturn },
    { kind: "QUESTION", label: "Ask us something", icon: MessageCircle, show: true },
  ];
  const [tomorrow] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await call<{ message: string }>("request", { method: "POST", token, body: JSON.stringify({ kind: open, date: date || undefined, address: address || undefined, pincode: pincode || undefined, text: text || undefined, reason: open === "RETURN" ? reason : undefined }) });
      setMsg(r.message);
      setOpen(null);
      setText("");
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-4 space-y-2">
      {v.return ? (
        <div className="rounded-2xl border border-line bg-white px-4 py-3 text-[14px]">
          <p className="font-bold text-ink">Your return</p>
          <p className="mt-1 text-muted">
            {RETURN_STATUS[v.return.status] ?? v.return.status}
            {v.return.reverseAwb ? ` · pickup AWB ${v.return.reverseAwb}` : ""}
            {v.return.status === "REJECTED" && v.return.rejectReason ? `: ${v.return.rejectReason}` : ""}
            {v.return.status === "REFUNDED" && v.return.refundAmount ? ` · ₹${v.return.refundAmount.toLocaleString("en-IN")}` : ""}
          </p>
        </div>
      ) : null}
      {v.addressCheck ? (
        <div className="rounded-2xl border border-brand-amber bg-brand-amber-soft px-4 py-3 text-[14px] text-[#8a4b00]">
          <p className="font-bold">Please confirm your address before we ship</p>
          <p className="mt-1">{v.addressLine}, {v.pincode}</p>
          <p className="mt-1 text-[13px]">The courier may not find it: {v.addressCheck}. Confirm it below (add a landmark if you can), or change it.</p>
        </div>
      ) : null}
      {msg ? <p className="rounded-2xl bg-brand-green-soft px-4 py-3 text-[14px] font-semibold text-[#0f7a3e]">{msg}</p> : null}
      {options.filter((o) => o.show).map((o) => {
        const Icon = o.icon;
        return (
          <div key={o.kind} className="overflow-hidden rounded-2xl border border-line bg-white">
            <button onClick={() => setOpen(open === o.kind ? null : o.kind)} aria-expanded={open === o.kind} className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-[15px] font-semibold text-ink">
              <Icon size={18} className="text-brand-orange" /> {o.label}
            </button>
            {open === o.kind ? (
              <form onSubmit={send} className="space-y-2 border-t border-line px-4 pb-4 pt-3">
                {o.kind === "RESCHEDULE" || o.kind === "REATTEMPT" ? <input type="date" min={tomorrow} className={input} value={date} onChange={(e) => setDate(e.target.value)} required={o.kind === "RESCHEDULE"} aria-label="Delivery day" /> : null}
                {o.kind === "RETURN" ? (
                  <select className={input} value={reason} onChange={(e) => setReason(e.target.value)} required aria-label="Why are you returning it?">
                    <option value="">Why are you returning it?</option>
                    {Object.entries(v.returnReasons).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                ) : null}
                {o.kind === "ADDRESS" ? (
                  <>
                    <input className={input} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="House, street, area, landmark" required aria-label="New address" />
                    <input className={input} value={pincode} onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Pincode" inputMode="numeric" required aria-label="Pincode" />
                  </>
                ) : null}
                <textarea className={clsx(input, "h-24 py-3")} value={text} onChange={(e) => setText(e.target.value)} placeholder={o.kind === "QUESTION" ? "Your question" : o.kind === "CONFIRM_ADDRESS" ? "Landmark, e.g. opposite SBI ATM (optional)" : "Anything we should know (optional)"} required={o.kind === "QUESTION"} aria-label="Message" />
                {err ? <p className="text-[13px] font-semibold text-flag-red">{err}</p> : null}
                <button disabled={busy} className="h-11 w-full rounded-2xl bg-brand-orange text-[15px] font-bold text-white disabled:opacity-60">{busy ? "Sending…" : "Send"}</button>
              </form>
            ) : null}
          </div>
        );
      })}
      {v.requests.length ? (
        <div className="rounded-2xl bg-white px-4 py-3">
          <p className="text-[13px] font-semibold text-ink">Your requests</p>
          {v.requests.map((r, i) => (
            <p key={i} className="mt-1 text-[13px] text-muted">
              {r.title} · {fmt(r.at)} · <b className={r.open ? "text-brand-orange" : "text-brand-green"}>{r.open ? "Our team is on it" : r.outcome ?? "Done"}</b>
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
