"use client";

import clsx from "clsx";
import { DemoLogins } from "@/components/ui/demo-logins";
import { ArrowLeft, CalendarDays, PhoneCall, Volume2, Check, Clock, CreditCard, Crosshair, Languages, MapPin, MessageCircle, PackageCheck, PackageX, Phone, RotateCcw, ShieldAlert, Truck, UserX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Logo } from "@/components/ui/logo";
import { API_URL } from "@/lib/api";
import { BottomDrawer } from "@/components/ui/drawer";
import { brandSwatch, readableBrand } from "@/lib/contrast";
import { PortalBar } from "@/components/ui/portal-bar";

type View = {
  brand: { name: string; logoUrl: string | null; color: string | null };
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
  requests: { title: string; at: string; open: boolean; outcome: string | null; ref: string; replyBy: string | null; call: boolean; note?: string | null }[];
  addressCheck: string | null;
  canReturn: boolean;
  returnDays: number;
  returnReasons: Record<string, string>;
  return: { status: string; kind: "RETURN" | "EXCHANGE"; exchangeFor: string | null; exchangeAwb: string | null; reverseAwb: string | null; refundAmount: number | null; refundRef: string | null; refundedAt: string | null; rejectReason: string | null } | null;
  deliveryCode: string | null;
  canRate: boolean;
  language: "en" | "hi";
  deliverySlot: "MORNING" | "DAYTIME" | "EVENING" | null;
  altAddress: string | null;
  altPhone: string | null;
  digipin: string | null;
  pinned: boolean;
  codCheck: boolean;
  nobodyCameOpen: boolean;
};
type Kind = "RESCHEDULE" | "ADDRESS" | "NOT_RECEIVED" | "NOBODY_CAME" | "REATTEMPT" | "QUESTION" | "CONFIRM_ADDRESS" | "RETURN" | "LATE" | "DAMAGED" | "PAY_ONLINE" | "PHONE" | "CONFIRM_COD" | "NOT_MY_ORDER" | "CALL_ME";
type MyOrder = {
  id: string;
  orderNumber: string;
  shop: string;
  placedAt: string;
  status: string;
  expectedDelivery: string | null;
  courier: string | null;
  items: string;
  payOnDelivery: number;
  returnStatus: string | null;
  openRequests: number;
};
type Challenge = { challenge: string; sentTo: string; demoCode?: string };

const RETURN_STATUS: Record<string, string> = {
  REQUESTED: "Asked: our team is checking it",
  PICKUP_BOOKED: "Approved: the courier will pick it up in 1-2 days",
  PICKED_UP: "Picked up: on its way back to us",
  RECEIVED: "Received and checked: refund being sent",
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
/** Return reasons in Hindi; the API keeps the English ones for our team. */
const REASON_HI: Record<string, string> = {
  WRONG_SIZE: "साइज़ या फिटिंग सही नहीं",
  DAMAGED: "टूटा हुआ आया",
  WRONG_ITEM: "गलत सामान भेजा",
  NOT_AS_SHOWN: "वेबसाइट पर जैसा दिखाया वैसा नहीं",
  CHANGED_MIND: "मन बदल गया",
};

const HEADLINE_HI: Record<string, string> = {
  NOT_SHIPPED: "आपका ऑर्डर तैयार हो रहा है",
  BOOKED: "आपका ऑर्डर पैक हो गया है",
  PICKUP_SCHEDULED: "आपका ऑर्डर पैक हो गया है",
  PICKED_UP: "आपका ऑर्डर कूरियर के पास है",
  IN_TRANSIT: "आपका ऑर्डर रास्ते में है",
  OUT_FOR_DELIVERY: "आज पहुँचेगा",
  NDR: "डिलीवरी नहीं हो पाई",
  DELIVERED: "डिलीवर हो गया",
  RTO_INITIATED: "हमें वापस भेजा जा रहा है",
  RTO_DELIVERED: "हमें वापस मिल गया",
  CANCELLED: "रद्द",
};
/** The order a customer opened from the one-tap link after a failed delivery. */
export const HANDOFF = "track-view-token";
const KEEP = "track-open-order";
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

/** Courier scan words in plain language for the customer ("NDR" means nothing to them). */
const EVENT_EN: Record<string, string> = {
  BOOKED: "Order booked",
  PICKUP_SCHEDULED: "Pickup arranged",
  PICKED_UP: "Picked up",
  IN_TRANSIT: "On the way",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  NDR: "Delivery attempt failed",
  RTO_INITIATED: "Going back to the seller",
  RTO_DELIVERED: "Returned to the seller",
};
const EVENT_HI: Record<string, string> = {
  BOOKED: "ऑर्डर बुक हुआ",
  PICKUP_SCHEDULED: "पिकअप तय हुआ",
  PICKED_UP: "पिकअप हुआ",
  IN_TRANSIT: "रास्ते में",
  OUT_FOR_DELIVERY: "आज डिलीवरी",
  DELIVERED: "डिलीवर हुआ",
  NDR: "डिलीवरी नहीं हो पाई",
  RTO_INITIATED: "सेलर को वापस जा रहा है",
  RTO_DELIVERED: "सेलर को वापस पहुँचा",
};

export function TrackView() {
  const params = useSearchParams();
  const [mode, setMode] = useState<"phone" | "order">(params.get("o") ? "order" : "phone");
  const [ref, setRef] = useState(params.get("o") ?? "");
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [phoneToken, setPhoneToken] = useState<string | null>(null);
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (t: string) => setView(await call<View>("order", { token: t })), []);
  // Arrived from the "did the courier come?" page: open that order straight away, no second code.
  useEffect(() => {
    // Or a refresh of this tab: the order stays open (the pass lasts only as long as the tab and its expiry).
    const t = sessionStorage.getItem(HANDOFF) ?? sessionStorage.getItem(KEEP);
    if (!t) return;
    sessionStorage.removeItem(HANDOFF);
    call<View>("order", { token: t }).then(
      (v) => {
        setView(v);
        setToken(t);
      },
      () => sessionStorage.removeItem(KEEP),
    );
  }, []);
  useEffect(() => {
    if (token) sessionStorage.setItem(KEEP, token);
  }, [token]);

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
    run(async () =>
      setChallenge(mode === "phone" ? await call("phone/start", { method: "POST", body: JSON.stringify({ phone, ...(params.get("brand") ? { brand: params.get("brand") } : {}) }) }) : await call("start", { method: "POST", body: JSON.stringify({ ref, phone }) })),
    );
  };
  const verify = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (mode === "phone") {
        const r = await call<{ token: string }>("phone/verify", { method: "POST", body: JSON.stringify({ challenge: challenge!.challenge, code }) });
        setPhoneToken(r.token);
        setOrders(await call<MyOrder[]>("orders", { token: r.token }));
        return;
      }
      const r = await call<{ token: string }>("verify", { method: "POST", body: JSON.stringify({ challenge: challenge!.challenge, code }) });
      setToken(r.token);
      await load(r.token);
    });
  };
  const openOrder = (id: string) =>
    run(async () => {
      const r = await call<{ token: string }>(`orders/${id}/open`, { method: "POST", token: phoneToken! });
      setToken(r.token);
      await load(r.token);
      window.scrollTo({ top: 0 });
    });
  const backToOrders = () =>
    run(async () => {
      setView(null);
      setToken(null);
      sessionStorage.removeItem(KEEP);
      setOrders(await call<MyOrder[]>("orders", { token: phoneToken! }));
    });
  const switchMode = (m: "phone" | "order") => {
    setMode(m);
    setChallenge(null);
    setCode("");
    setErr(null);
  };

  return (
    <div className="min-h-screen bg-page pb-16">
      <PortalBar side="customer" />
      <header className="mx-auto flex max-w-xl items-center justify-between px-5 pb-2 pt-5">
        {view ? <BrandMark b={view.brand} /> : <Logo compact />}
        <a href="/track/help" className="text-[13px] font-semibold text-brand-orange-dark underline-offset-2 hover:underline">
          Help
        </a>
      </header>
      <main className="mx-auto max-w-xl px-5">
          {view ? (
            <div key="view" className="fade-up">
              {phoneToken ? (
                <button onClick={backToOrders} disabled={busy} className="mt-4 flex items-center gap-1.5 text-[14px] font-semibold text-ink-2">
                  <ArrowLeft size={16} /> All my orders
                </button>
              ) : null}
              <OrderCard v={view} />
              <Actions v={view} token={token!} onDone={() => load(token!)} jump={params.get("do")} />
            </div>
          ) : orders ? (
            <div key="orders" className="fade-up mt-5">
              <h1 className="font-display text-[26px] font-bold leading-tight text-navy">Your orders</h1>
              <p className="mt-1 text-[14px] text-muted">Every order on your mobile number. Tap one to track it or get help.</p>
              <ul className="mt-4 space-y-2.5">
                {orders.map((o) => (
                  <li key={o.id}>
                    <button onClick={() => openOrder(o.id)} disabled={busy} className="w-full rounded-2xl border border-line bg-white px-4 py-3.5 text-left transition hover:border-brand-orange disabled:opacity-60">
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block text-[15px] font-bold text-ink">Order {o.orderNumber}</span>
                          <span className="block text-[12.5px] text-muted">
                            {o.shop} · {day(o.placedAt)}
                          </span>
                        </span>
                        <span className={clsx("shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold", tone(o.status))}>{SHORT[o.status] ?? o.status.replace(/_/g, " ").toLowerCase()}</span>
                      </span>
                      <span className="mt-1.5 block truncate text-[13.5px] text-ink-2">{o.items}</span>
                      <span className="mt-1 block text-[12.5px] text-muted">
                        {o.status === "DELIVERED" ? "Delivered" : o.expectedDelivery && !o.status.startsWith("RTO") && o.status !== "CANCELLED" ? `Expected by ${day(o.expectedDelivery)}` : "We will update you soon"}
                        {o.payOnDelivery > 0 ? ` · Pay ₹${o.payOnDelivery.toLocaleString("en-IN")} on delivery` : ""}
                        {o.returnStatus ? ` · Return: ${(RETURN_STATUS[o.returnStatus] ?? o.returnStatus).split(":")[0]}` : ""}
                        {o.openRequests ? ` · ${o.openRequests} request${o.openRequests > 1 ? "s" : ""} with our team` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {err ? <p className="mt-3 text-[13px] font-semibold text-flag-red">{err}</p> : null}
            </div>
          ) : (
            <div key="find" className="fade-up mt-5 rounded-[28px] bg-brand-orange p-6 text-white shadow-[0_20px_50px_rgba(31,79,209,0.25)]">
              <h1 className="font-display text-[28px] font-bold leading-tight">Where is my order?</h1>
              <p className="mt-1 text-[15px] text-white/85">No call needed. Track it, pick a delivery day or tell us if something is wrong.</p>
              <div role="tablist" className="mt-5 grid grid-cols-2 gap-1 rounded-2xl bg-white/15 p-1 text-[13.5px] font-semibold">
                {(
                  [
                    ["phone", "All my orders"],
                    ["order", "One order number"],
                  ] as const
                ).map(([m, label]) => (
                  <button key={m} role="tab" aria-selected={mode === m} onClick={() => switchMode(m)} className={clsx("h-10 rounded-xl", mode === m ? "bg-white text-navy" : "text-white")}>
                    {label}
                  </button>
                ))}
              </div>
              {!challenge ? (
                <form onSubmit={find} className="mt-3 space-y-3">
                  {mode === "order" ? <input className={input} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Order number or AWB" aria-label="Order number or AWB" required /> : null}
                  <input className={input} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Your mobile number" inputMode="tel" aria-label="Mobile number" required />
                  <button disabled={busy} className="h-12 w-full rounded-2xl bg-brand-yellow text-[16px] font-bold text-navy disabled:opacity-60">{busy ? "Finding…" : mode === "phone" ? "Send me a code" : "Find my order"}</button>
                </form>
              ) : null}
              {!challenge ? (
                <DemoLogins
                  kind="customer"
                  tone="dark"
                  onPick={(o, ph) => {
                    switchMode("order");
                    setRef(o);
                    setPhone(ph);
                  }}
                />
              ) : (
                <form onSubmit={verify} className="mt-3 space-y-3">
                  <p className="text-[14px] text-white/85">We sent a 6-digit code to {challenge.sentTo}.</p>
                  {challenge.demoCode ? <p className="rounded-xl bg-white/15 px-3 py-2 text-[13px]">Demo code: <b>{challenge.demoCode}</b></p> : null}
                  <input className={clsx(input, "tracking-[0.4em]")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••••" inputMode="numeric" aria-label="6-digit code" required />
                  <button disabled={busy || code.length !== 6} className="h-12 w-full rounded-2xl bg-brand-yellow text-[16px] font-bold text-navy disabled:opacity-60">{busy ? "Checking…" : mode === "phone" ? "Show my orders" : "Show my order"}</button>
                  <button type="button" onClick={() => setChallenge(null)} className="w-full text-[13px] font-semibold text-white/80 underline">Use another number</button>
                </form>
              )}
              {err ? <p className="mt-3 rounded-xl bg-white/15 px-3 py-2 text-[13px] font-semibold">{err}</p> : null}
            </div>
          )}
        <p className="mt-8 text-center text-[12px] text-muted">Track your order · ऑर्डर ट्रैक करें · Free, no app needed</p>
      </main>
    </div>
  );
}

const SHORT: Record<string, string> = {
  NOT_SHIPPED: "Preparing",
  BOOKED: "Packed",
  PICKUP_SCHEDULED: "Packed",
  PICKED_UP: "With courier",
  IN_TRANSIT: "On the way",
  OUT_FOR_DELIVERY: "Arriving today",
  NDR: "Delivery missed",
  DELIVERED: "Delivered",
  RTO_INITIATED: "Coming back",
  RTO_DELIVERED: "Returned",
  CANCELLED: "Cancelled",
};
const tone = (status: string) =>
  status === "DELIVERED" ? "bg-brand-green-soft text-[#0f7a3e]" : status === "NDR" || status.startsWith("RTO") || status === "CANCELLED" ? "bg-brand-pink/15 text-brand-pink" : "bg-brand-orange/10 text-brand-orange-dark";

function OrderCard({ v }: { v: View }) {
  const rank = RANK[v.status] ?? 0;
  const hi = v.language === "hi";
  const off = v.status.startsWith("RTO") || v.status === "CANCELLED";
  return (
    <section className="mt-5 overflow-hidden rounded-[28px] bg-white shadow-[0_12px_32px_rgba(17,17,20,0.08)]">
      <div
        className={clsx("px-6 pb-5 pt-6 text-white", v.delivered ? "bg-brand-green" : v.status === "NDR" || off ? "bg-brand-pink" : "bg-brand-orange")}
        // L15: the shop's own colour while the parcel is on its way (problems and delivered keep their colours).
        style={!v.delivered && v.status !== "NDR" && !off && readableBrand(v.brand.color) ? { backgroundColor: readableBrand(v.brand.color)! } : undefined}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-[13px] font-semibold text-white">Hi {v.customerName} · Order {v.orderNumber}</p>
          <Listen v={v} />
        </div>
        <h1 className="mt-1 font-display text-[26px] font-bold leading-tight">{(v.language === "hi" ? HEADLINE_HI[v.status] : HEADLINE[v.status]) ?? v.status}</h1>
        <p className="mt-1 text-[14px] text-white">
          {v.delivered && v.deliveredAt
            ? `${hi ? "डिलीवर हुआ" : "Delivered on"} ${fmt(v.deliveredAt)}`
            : v.expectedDelivery && !off
              ? `${hi ? "पहुँचने की तारीख" : "Expected by"} ${day(v.expectedDelivery)}`
              : v.courier
                ? `${hi ? "कूरियर" : "With"} ${v.courier}`
                : hi
                  ? "ट्रैकिंग की जानकारी जल्द भेजेंगे"
                  : "We will send you the tracking details soon"}
        </p>
        {v.status === "NDR" && v.events.at(-1)?.status === "NDR" && v.events.at(-1)?.remark ? (
          // What the courier wrote, so the customer can say "that is not true" with one tap below.
          <p className="mt-1 text-[13.5px] text-white">
            {hi ? "कूरियर का कहना है" : "The courier says"}: “{v.events.at(-1)!.remark}”
          </p>
        ) : null}
        {v.payOnDelivery > 0 && !v.delivered ? (
          <p className="mt-3 inline-block rounded-full bg-black/25 px-3 py-1 text-[13px] font-semibold">{hi ? `डिलीवरी पर ₹${v.payOnDelivery.toLocaleString("en-IN")} सिर्फ़ कूरियर को दें` : `Pay ₹${v.payOnDelivery.toLocaleString("en-IN")} on delivery, to the courier only`}</p>
        ) : v.paymentMode === "PREPAID" && !v.delivered && !off ? (
          // Prepaid: say so, so nobody pays twice when a delivery person asks for cash.
          <p className="mt-3 inline-block rounded-full bg-black/25 px-3 py-1 text-[13px] font-semibold">{hi ? "पेमेंट हो चुका है: डिलीवरी पर कुछ न दें" : "Paid online: nothing to pay at the door"}</p>
        ) : null}
      </div>
      {!off ? (
        <ol className="grid grid-cols-5 gap-1 px-5 pt-5">
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex flex-col items-center text-center">
              <span
                style={{ animationDelay: `${i * 80}ms` }}
                className={clsx("pop-in grid size-8 place-items-center rounded-full text-[13px] font-bold", i <= rank ? "bg-brand-green text-white" : "bg-page text-faint")}
              >
                {i <= rank ? <Check size={15} /> : i + 1}
              </span>
              <span className={clsx("mt-1.5 text-[11.5px] font-semibold leading-tight", i <= rank ? "text-ink" : "text-muted")}>{s.label}</span>
              <span className="text-[10.5px] text-muted">{s.hi}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="space-y-1 px-6 py-5 text-[14px] text-ink-2">
        <p className="flex items-start gap-2"><MapPin size={16} className="mt-0.5 shrink-0 text-muted" /> {v.addressLine.toLowerCase().includes(v.city.toLowerCase()) ? v.addressLine : `${v.addressLine}, ${v.city}`} {v.pincode}{v.digipin ? ` · DIGIPIN ${v.digipin}` : ""}</p>
        {v.altPhone ? <p className="flex items-center gap-2"><Phone size={16} className="text-muted" /> {hi ? "दूसरा नंबर" : "Also call"} {v.altPhone}</p> : null}
        {v.courier ? <p className="flex items-center gap-2"><Truck size={16} className="text-muted" /> {v.courier}{v.awb ? ` · AWB ${v.awb}` : ""}</p> : null}
        <p className="flex items-center gap-2"><PackageCheck size={16} className="text-muted" /> {v.items.map((i) => `${i.name}${i.qty > 1 ? ` × ${i.qty}` : ""}`).join(", ")}</p>
      </div>
      {v.events.length ? (
        <details className="border-t border-line px-6 py-4">
          <summary className="cursor-pointer text-[14px] font-semibold text-ink">{hi ? "सारे अपडेट" : "Every update"} ({v.events.length})</summary>
          <ul className="mt-3 space-y-2.5">
            {[...v.events].reverse().map((e, i) => (
              <li key={i} className="flex gap-3 text-[13.5px]">
                <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", i === 0 ? "bg-brand-orange" : "bg-line")} />
                <span>
                  <b className="text-ink">{(hi ? EVENT_HI : EVENT_EN)[e.status] ?? e.status.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</b>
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

/** I4: the screen a message link opens on (?do=…). */
const JUMP: Record<string, Kind> = { day: "RESCHEDULE", reattempt: "REATTEMPT", pay: "PAY_ONLINE", question: "QUESTION", return: "RETURN" };
/** What goes in the "Change delivery details" sheet: the screen itself shows the parcel and one thing to do. */
const DRAWER_KINDS: Kind[] = ["RESCHEDULE", "ADDRESS", "PHONE"];

function Actions({ v, token, onDone, jump }: { v: View; token: string; onDone: () => void; jump?: string | null }) {
  const [open, setOpen] = useState<Kind | null>(jump && JUMP[jump] ? JUMP[jump] : null);
  // Progressive disclosure: delivery changes live in a bottom sheet, opened by one button.
  const [sheet, setSheet] = useState(jump === "time" || (!!jump && DRAWER_KINDS.includes(JUMP[jump])));
  useEffect(() => {
    // The delivery-time and rating boxes are always open: scroll to them.
    const el = jump === "time" ? document.getElementById("delivery-time") : jump === "rate" ? document.getElementById("rate") : jump && JUMP[jump] ? document.getElementById(`act-${JUMP[jump]}`) : null;
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [jump]);
  const [date, setDate] = useState("");
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [swap, setSwap] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mobile, setMobile] = useState("");
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const hi = v.language === "hi";
  const live = !v.delivered && !v.status.startsWith("RTO") && v.status !== "CANCELLED";
  // L12: one main thing the customer can do now, shown first and filled.
  const main: Kind | null = v.codCheck ? null : v.status === "NDR" || v.status === "RTO_INITIATED" ? "REATTEMPT" : v.payOnDelivery > 0 && live ? "PAY_ONLINE" : v.addressCheck ? "CONFIRM_ADDRESS" : null;
  const callOpen = v.requests.some((r) => r.call && r.open);

  const options: { kind: Kind; label: string; hi: string; icon: typeof CalendarDays; show: boolean }[] = [
    { kind: "CONFIRM_ADDRESS", label: "Yes, this address is right", hi: "हाँ, यह पता सही है", icon: MapPin, show: !!v.addressCheck },
    { kind: "RESCHEDULE", label: "Pick another delivery day", hi: "डिलीवरी का दूसरा दिन चुनें", icon: CalendarDays, show: v.canChange },
    { kind: "ADDRESS", label: "Change the address or drop a map pin", hi: "पता बदलें या नक्शे पर लोकेशन दें", icon: MapPin, show: v.canChange },
    { kind: "PHONE", label: "Add another number for the delivery person", hi: "डिलीवरी के लिए दूसरा नंबर दें", icon: Phone, show: v.canChange },
    { kind: "REATTEMPT", label: "I still want it: deliver again", hi: "मुझे अब भी चाहिए: फिर से डिलीवर करें", icon: RotateCcw, show: v.status === "NDR" || v.status === "RTO_INITIATED" },
    { kind: "NOBODY_CAME", label: "Nobody came to deliver", hi: "कोई डिलीवरी करने नहीं आया", icon: UserX, show: (v.status === "NDR" || v.status.startsWith("RTO")) && !v.nobodyCameOpen },
    { kind: "LATE", label: "My order is late", hi: "मेरा ऑर्डर लेट है", icon: Clock, show: !v.delivered && !v.status.startsWith("RTO") && v.status !== "CANCELLED" },
    { kind: "PAY_ONLINE", label: "Pay online instead of cash", hi: "नकद की जगह ऑनलाइन पेमेंट करें", icon: CreditCard, show: v.payOnDelivery > 0 && !v.delivered && !v.status.startsWith("RTO") && v.status !== "CANCELLED" && !v.codCheck },
    { kind: "NOT_RECEIVED", label: "Shows delivered, I did not get it", hi: "डिलीवर दिखा रहा है, पर मुझे नहीं मिला", icon: ShieldAlert, show: v.delivered },
    { kind: "DAMAGED", label: "Arrived damaged, opened or items missing", hi: "टूटा, खुला या सामान कम आया", icon: PackageX, show: v.delivered },
    { kind: "RETURN", label: `Return or exchange (within ${v.returnDays} days)`, hi: `वापस करें या बदलें (${v.returnDays} दिन में)`, icon: PackageCheck, show: v.canReturn },
    { kind: "QUESTION", label: "Ask us something", hi: "हमसे कुछ पूछें", icon: MessageCircle, show: true },
  ];
  const setLanguage = async (language: "en" | "hi") => {
    await call("language", { method: "POST", token, body: JSON.stringify({ language }) }).catch(() => null);
    onDone();
  };
  const locate = () => {
    if (!navigator.geolocation) return setErr("Your phone did not share a location. Write a landmark instead.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPin({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 });
        setLocating(false);
      },
      () => {
        setErr("Location is off. Allow it, or write a landmark instead.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };
  const quick = async (kind: Kind) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await call<{ message: string; reference?: string }>("request", { method: "POST", token, body: JSON.stringify({ kind }) });
      setMsg(r.message);
      setDone(r.reference ?? null);
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const [tomorrow] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await call<{ message: string; reference?: string }>("request", {
        method: "POST",
        token,
        body: JSON.stringify({ kind: open, date: date || undefined, address: address || undefined, pincode: pincode || undefined, text: text || undefined, reason: open === "RETURN" ? reason : undefined, exchangeFor: open === "RETURN" && swap.trim() ? swap.trim() : undefined, phone: open === "PHONE" ? mobile : undefined, ...(open === "ADDRESS" && pin ? pin : {}) }),
      });
      setMsg(r.message);
      setDone(r.reference ?? null);
      if (open && DRAWER_KINDS.includes(open)) setSheet(false);
      setOpen(null);
      setText("");
      setPin(null);
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const card = (o: (typeof options)[number]) => {
    const Icon = o.icon;
    const isMain = o.kind === main;
    return (
      <div key={o.kind} id={`act-${o.kind}`} className={clsx("overflow-hidden rounded-2xl border bg-white", isMain ? "border-brand-orange" : "border-line")} style={isMain && readableBrand(v.brand.color) ? { borderColor: readableBrand(v.brand.color)! } : undefined}>
        <button
          onClick={() => setOpen(open === o.kind ? null : o.kind)}
          aria-expanded={open === o.kind}
          className={clsx("flex min-h-12 w-full items-center gap-3 px-4 py-3.5 text-left text-[15px] font-semibold", isMain ? "bg-brand-orange text-white" : "text-ink")}
          // L15: the shop's colour on the one main action.
          // U4: the brand colour kept: white text if it reads, dark text on a light colour, or the colour darkened.
          style={isMain && brandSwatch(v.brand.color) ? { backgroundColor: brandSwatch(v.brand.color)!.bg, color: brandSwatch(v.brand.color)!.fg } : undefined}
        >
          <Icon size={18} className={isMain ? "" : "text-brand-orange"} aria-hidden /> {hi ? o.hi : o.label}
        </button>
        {open === o.kind ? (
          <form onSubmit={send} className="space-y-2 border-t border-line px-4 pb-4 pt-3">
            <StepBar step={1} hi={hi} />
            {o.kind === "RESCHEDULE" || o.kind === "REATTEMPT" ? <input type="date" min={tomorrow} className={input} value={date} onChange={(e) => setDate(e.target.value)} required={o.kind === "RESCHEDULE"} aria-label="Delivery day" /> : null}
            {o.kind === "RETURN" ? (
              <select className={input} value={reason} onChange={(e) => setReason(e.target.value)} required aria-label="Why are you returning it?">
                <option value="">{hi ? "वापस क्यों कर रहे हैं?" : "Why are you returning it?"}</option>
                {Object.entries(v.returnReasons).map(([k, label]) => (
                  <option key={k} value={k}>
                    {hi ? (REASON_HI[k] ?? label) : label}
                  </option>
                ))}
              </select>
            ) : null}
            {o.kind === "RETURN" ? (
              <input className={input} value={swap} onChange={(e) => setSwap(e.target.value)} maxLength={80} placeholder={hi ? "बदलना है? नया साइज़ या रंग लिखें (वरना पैसे वापस)" : "Want an exchange? Write the size or colour (leave empty for a refund)"} aria-label="Exchange for" />
            ) : null}
            {o.kind === "ADDRESS" ? (
              <>
                <input className={input} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={hi ? "मकान नंबर, गली, इलाका" : "House number, street, area"} required={!pin} aria-label="New address" />
                <input className={input} value={pincode} onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder={`Pincode (${v.pincode})`} inputMode="numeric" aria-label="Pincode" />
                <button type="button" onClick={locate} disabled={locating} className={clsx("flex h-11 w-full items-center justify-center gap-2 rounded-2xl border text-[14px] font-bold", pin ? "border-brand-green bg-brand-green-soft text-[#0f7a3e]" : "border-line bg-white text-ink")}>
                  <Crosshair size={16} /> {pin ? (hi ? "लोकेशन मिल गई" : "Location pinned") : locating ? "…" : hi ? "मेरी अभी की लोकेशन दें" : "Use my current location"}
                </button>
                <p className="text-[12px] text-muted">{hi ? "लोकेशन से डिलीवरी वाले को आपका सही दरवाज़ा मिलेगा (DIGIPIN)." : "Your pin is turned into a DIGIPIN and sent to the courier, so the delivery person finds your door."}</p>
              </>
            ) : null}
            {o.kind === "PHONE" ? (
              <input className={input} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder={hi ? "10 अंकों का मोबाइल नंबर" : "10-digit mobile number"} inputMode="numeric" required aria-label="Another mobile number" />
            ) : null}
            <textarea className={clsx(input, "h-24 py-3")} value={text} onChange={(e) => setText(e.target.value)} placeholder={o.kind === "QUESTION" ? "Your question" : o.kind === "DAMAGED" ? "What was wrong? Our team will ask for photos" : o.kind === "CONFIRM_ADDRESS" || o.kind === "ADDRESS" ? (hi ? "पास की पहचान, जैसे SBI ATM के सामने (ज़रूरी नहीं)" : "Landmark, e.g. opposite SBI ATM (optional)") : "Anything we should know (optional)"} required={o.kind === "QUESTION" || o.kind === "DAMAGED"} aria-label="Message" />
            {err ? <p className="text-[13px] font-semibold text-flag-red">{err}</p> : null}
            <button disabled={busy} className="h-11 w-full rounded-2xl bg-brand-orange text-[15px] font-bold text-white disabled:opacity-60">{busy ? "…" : hi ? "भेजें" : "Send"}</button>
          </form>
        ) : null}
      </div>
    );
  };
  const shown = options.filter((o) => o.show);
  const primary = shown.find((o) => o.kind === main) ?? null;
  // The sheet is for a parcel still on its way that can still be changed; otherwise there is nothing to change.
  const sheetOn = v.canChange && live;
  const inSheet = sheetOn ? shown.filter((o) => DRAWER_KINDS.includes(o.kind) && o.kind !== main) : [];
  const rest = shown.filter((o) => o.kind !== main && !inSheet.includes(o));
  const closeSheet = useCallback(() => {
    setSheet(false);
    setOpen((k) => (k && DRAWER_KINDS.includes(k) ? null : k));
  }, []);
  /* I3: a person calls back, with a time we keep. */
  const callMe = (
    <button
      disabled={busy || callOpen}
      onClick={() => quick("CALL_ME")}
      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-navy bg-white px-4 text-[15px] font-bold text-navy disabled:opacity-60"
    >
      <PhoneCall size={18} aria-hidden /> {callOpen ? (hi ? "हम आपको फ़ोन करेंगे" : "We will call you: see your requests below") : hi ? "मुझे फ़ोन करें" : "Call me"}
    </button>
  );

  return (
    <section className="mt-4 space-y-2">
      <div className="flex items-center justify-end gap-1 text-[13px] font-semibold">
        <Languages size={15} className="text-muted" />
        {(["en", "hi"] as const).map((l) => (
          <button key={l} onClick={() => setLanguage(l)} aria-pressed={v.language === l} className={clsx("rounded-full px-3 py-1", v.language === l ? "bg-navy text-white" : "text-ink-2")}>
            {l === "en" ? "English" : "हिंदी"}
          </button>
        ))}
      </div>
      {v.codCheck ? (
        <div className="rounded-2xl border border-brand-amber bg-brand-amber-soft px-4 py-3 text-[14px] text-[#8a4b00]">
          <p className="font-bold">{hi ? "कृपया अपना ऑर्डर कन्फ़र्म करें" : "Please confirm your order before we ship it"}</p>
          <p className="mt-1">{hi ? `डिलीवरी पर ₹${v.payOnDelivery.toLocaleString("en-IN")} नकद देने होंगे.` : `You will pay ₹${v.payOnDelivery.toLocaleString("en-IN")} in cash on delivery.`}</p>
          <div className="mt-3 grid gap-2">
            <button disabled={busy} onClick={() => quick("CONFIRM_COD")} className="h-11 rounded-2xl bg-brand-orange font-bold text-white disabled:opacity-60">{hi ? "हाँ, मैंने ऑर्डर किया है, डिलीवरी पर पैसे दूँगा" : "Yes, it is my order: I will pay on delivery"}</button>
            <button disabled={busy} onClick={() => quick("PAY_ONLINE")} className="h-11 rounded-2xl border border-brand-orange bg-white font-bold text-brand-orange-dark disabled:opacity-60">{hi ? "अभी ऑनलाइन पेमेंट करें" : "Pay online now instead"}</button>
            <button disabled={busy} onClick={() => quick("NOT_MY_ORDER")} className="text-[13px] font-semibold underline">{hi ? "यह ऑर्डर मैंने नहीं किया" : "I did not place this order"}</button>
          </div>
        </div>
      ) : null}
      {v.deliveryCode ? (
        <div className="rounded-2xl border border-navy bg-white px-4 py-3 text-[14px]">
          <p className="font-bold text-ink">{hi ? "डिलीवरी कोड" : "Your delivery code"}: <span className="font-mono text-[18px] tracking-[0.2em]">{v.deliveryCode}</span></p>
          <p className="mt-1 text-[13px] text-muted">{hi ? "पार्सल हाथ में आने के बाद ही यह कोड डिलीवरी वाले को बताएं." : "Give it to the delivery person only once the parcel is in your hands. Nobody from us will ask for it on a call."}</p>
        </div>
      ) : null}
      {v.return ? <ReturnBox r={v.return} hi={hi} /> : null}
      {v.canRate ? <Rate token={token} hi={hi} onDone={onDone} /> : null}
      {v.addressCheck ? (
        <div className="rounded-2xl border border-brand-amber bg-brand-amber-soft px-4 py-3 text-[14px] text-[#8a4b00]">
          <p className="font-bold">Please confirm your address before we ship</p>
          <p className="mt-1">{v.addressLine}, {v.pincode}</p>
          <p className="mt-1 text-[13px]">The courier may not find it: {v.addressCheck}. Confirm it below (add a landmark if you can), or change it.</p>
        </div>
      ) : null}
      {msg ? (
        <div role="status" className="rounded-2xl bg-brand-green-soft px-4 py-3 text-[14px] font-semibold text-[#0f7a3e]">
          {done ? <StepBar step={2} hi={hi} /> : null}
          <p>{msg}</p>
        </div>
      ) : null}
      {primary ? card(primary) : null}
      {sheetOn ? (
        <button
          type="button"
          onClick={() => setSheet(true)}
          aria-haspopup="dialog"
          className={clsx("flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-bold", primary ? "border-2 border-navy bg-white text-navy" : "bg-navy text-white")}
        >
          <Truck size={18} aria-hidden /> {hi ? "डिलीवरी की जानकारी बदलें" : "Change delivery details"}
        </button>
      ) : null}
      {!sheetOn ? callMe : null}
      {rest.length ? <p className="pt-2 text-[13px] font-semibold text-muted">{hi ? "मदद चाहिए?" : "Need help?"}</p> : null}
      {rest.map(card)}
      <BottomDrawer open={sheetOn && sheet} onClose={closeSheet} title={hi ? "डिलीवरी की जानकारी बदलें" : "Change delivery details"} closeLabel={hi ? "बंद करें" : "Close"}>
        <div className="space-y-2">
          {err && !open ? <p className="text-[13px] font-semibold text-flag-red">{err}</p> : null}
          {inSheet.map(card)}
          {v.canChange && !v.delivered ? <DeliveryTime token={token} hi={hi} slot={v.deliverySlot} alt={v.altAddress} onDone={onDone} /> : null}
          {callMe}
        </div>
      </BottomDrawer>
      {v.requests.length ? (
        <div className="rounded-2xl bg-white px-4 py-3">
          <p className="text-[13px] font-semibold text-ink">{hi ? "आपकी रिक्वेस्ट" : "Your requests"}</p>
          {v.requests.map((r, i) => (
            <p key={i} className="mt-1 text-[13px] text-muted">
              {r.title} · {fmt(r.at)} · <b className={r.open ? "text-brand-orange" : "text-brand-green"}>{r.open ? (r.note ? (hi ? "अगली बार में डिलीवर हो गया। छूटी हुई कोशिश की जाँच कूरियर के साथ चल रही है" : r.note) : hi ? "हमारी टीम देख रही है" : "Our team is on it") : r.outcome ?? (hi ? "हो गया" : "Done")}</b>
              {/* I7: the reference and when we will come back, so the customer can hold us to it. */}
              <span className="block text-[12px]">
                Ref {r.ref}
                {r.open && r.replyBy ? ` · ${r.call ? (hi ? "फ़ोन आएगा" : "we call by") : hi ? "जवाब" : "reply by"} ${fmt(r.replyBy)}` : ""}
              </span>
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** The return or exchange, step by step, with the refund's bank reference once it is paid. */
function ReturnBox({ r, hi }: { r: NonNullable<View["return"]>; hi: boolean }) {
  const exchange = r.kind === "EXCHANGE";
  const steps = exchange
    ? [
        { done: true, label: hi ? `बदलाव माँगा: ${r.exchangeFor}` : `Exchange asked: ${r.exchangeFor}` },
        { done: ["PICKUP_BOOKED", "PICKED_UP", "RECEIVED"].includes(r.status), label: r.exchangeAwb ? (hi ? `नया सामान भेजा: AWB ${r.exchangeAwb}` : `New item shipped: AWB ${r.exchangeAwb}`) : hi ? "मंज़ूरी के बाद नया सामान भेजा जाएगा" : "New item ships once approved" },
        { done: ["PICKED_UP", "RECEIVED"].includes(r.status), label: hi ? `पुराना सामान लिया गया${r.reverseAwb ? ` (AWB ${r.reverseAwb})` : ""}` : `Old item collected${r.reverseAwb ? ` (AWB ${r.reverseAwb})` : ""}` },
      ]
    : [
        { done: true, label: hi ? "वापसी माँगी" : "Return asked" },
        { done: r.status !== "REQUESTED" && r.status !== "REJECTED", label: hi ? `मंज़ूर, पिकअप बुक${r.reverseAwb ? ` (AWB ${r.reverseAwb})` : ""}` : `Approved, pickup booked${r.reverseAwb ? ` (AWB ${r.reverseAwb})` : ""}` },
        { done: ["PICKED_UP", "RECEIVED", "REFUNDED"].includes(r.status), label: hi ? "आपसे लिया गया" : "Picked up from you" },
        { done: ["RECEIVED", "REFUNDED"].includes(r.status), label: hi ? "हमें मिला और जाँचा गया" : "Received and checked" },
        {
          done: r.status === "REFUNDED",
          label:
            r.status === "REFUNDED"
              ? `${hi ? "पैसे भेजे" : "Refunded"}${r.refundAmount ? ` ₹${r.refundAmount.toLocaleString("en-IN")}` : ""}${r.refundRef ? ` · ${hi ? "बैंक रेफ़" : "bank ref"} ${r.refundRef}` : ""}${r.refundedAt ? ` · ${new Date(r.refundedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}`
              : r.status === "RECEIVED" && r.refundAmount === 0
                ? hi ? "हमारी टीम आपसे बात करेगी" : "Our team will talk to you about it"
                : hi ? "पैसे वापस (3-5 कार्यदिवस में खाते में)" : "Refund (shows in 3-5 working days)",
        },
      ];
  return (
    <div className="rounded-2xl border border-line bg-white px-4 py-3 text-[14px]">
      <p className="font-bold text-ink">{exchange ? (hi ? "आपका बदलाव" : "Your exchange") : hi ? "आपकी वापसी" : "Your return"}</p>
      {r.status === "REJECTED" ? (
        <p className="mt-1 text-muted">{RETURN_STATUS.REJECTED}{r.rejectReason ? `: ${r.rejectReason}` : ""}</p>
      ) : (
        <ol className="mt-2 space-y-1">
          {steps.map((x, i) => (
            <li key={i} className={clsx("flex items-center gap-2", x.done ? "text-ink" : "text-muted")}>
              <span className={clsx("grid h-5 w-5 place-items-center rounded-full text-[11px]", x.done ? "bg-brand-green text-white" : "border border-line")}>{x.done ? <Check size={12} /> : i + 1}</span>
              {x.label}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** A5: when the customer is home, and a second address (office) if they are not. */
function DeliveryTime({ token, hi, slot, alt, onDone }: { token: string; hi: boolean; slot: "MORNING" | "DAYTIME" | "EVENING" | null; alt: string | null; onDone: () => void }) {
  const [pick, setPick] = useState(slot);
  const [second, setSecond] = useState(alt ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slots = [
    { k: "MORNING", en: "Morning", hiL: "सुबह", time: "9–12" },
    { k: "DAYTIME", en: "Afternoon", hiL: "दोपहर", time: "12–5" },
    { k: "EVENING", en: "Evening", hiL: "शाम", time: "5–8" },
  ] as const;
  const save = async () => {
    setBusy(true);
    const r = await call<{ message: string }>("preferences", { method: "POST", token, body: JSON.stringify({ slot: pick, altAddress: second.trim() || null }) }).catch(() => null);
    setBusy(false);
    setMsg(r ? (hi ? "सेव हो गया. कूरियर को बता दिया है." : r.message) : hi ? "सेव नहीं हुआ, फिर से कोशिश करें." : "Could not save. Try again.");
    if (r) onDone();
  };
  return (
    <div id="delivery-time" className="rounded-2xl border border-line bg-white px-4 py-3 text-[14px]">
      <p className="font-bold text-ink">{hi ? "आप कब घर पर होते हैं?" : "When are you usually home?"}</p>
      <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label={hi ? "डिलीवरी का समय" : "Delivery time"}>
        {slots.map((x) => (
          <button key={x.k} type="button" role="radio" aria-checked={pick === x.k} onClick={() => setPick(x.k)} className={clsx("rounded-xl border px-2 py-2 text-center", pick === x.k ? "border-navy bg-navy text-white" : "border-line text-ink")}>
            <span className="block font-semibold">{hi ? x.hiL : x.en}</span>
            <span className={clsx("block text-[12px]", pick === x.k ? "text-white/80" : "text-muted")}>{x.time}</span>
          </button>
        ))}
      </div>
      <label className="mt-3 block text-[13px] text-muted">
        {hi ? "दूसरा पता (जैसे ऑफ़िस), अगर घर पर न हों" : "Second address (like your office), if you are not home"}
        <input className="mt-1 h-10 w-full rounded-xl border border-line px-3 text-[14px] text-ink" value={second} onChange={(e) => setSecond(e.target.value)} maxLength={300} />
      </label>
      <button type="button" disabled={busy || (!pick && !second.trim())} onClick={save} className="mt-3 h-10 w-full rounded-2xl bg-navy text-[14px] font-bold text-white disabled:opacity-50">
        {hi ? "सेव करें" : "Save"}
      </button>
      {msg ? <p className="mt-2 text-[13px] text-ink-2" role="status">{msg}</p> : null}
    </div>
  );
}

/** One tap after delivery: stars, whether the delivery person called first, and would you recommend the shop (N1). */
function Rate({ token, hi, onDone }: { token: string; hi: boolean; onDone: () => void }) {
  const [stars, setStars] = useState(0);
  const [called, setCalled] = useState<boolean | null>(null);
  const [recommend, setRecommend] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    const r = await call<{ share?: { text: string } }>("rate", { method: "POST", token, body: JSON.stringify({ stars, calledFirst: called ?? undefined, recommend: recommend ?? undefined }) }).catch(() => null);
    setBusy(false);
    // A happy customer gets one tap to tell a friend; everyone else goes straight back.
    if (r?.share) setShare(r.share.text);
    else onDone();
  };
  if (share) {
    const text = `${share} ${typeof window !== "undefined" ? window.location.origin : ""}`;
    return (
      <div className="rounded-2xl border border-line bg-white px-4 py-3 text-[14px]">
        <p className="font-bold text-ink">{hi ? "धन्यवाद! दोस्तों को बताएं?" : "Thank you! Tell a friend?"}</p>
        <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className="mt-2 flex h-10 items-center justify-center rounded-2xl bg-brand-green text-[14px] font-bold text-white">
          {hi ? "WhatsApp पर भेजें" : "Share on WhatsApp"}
        </a>
        <button type="button" onClick={onDone} className="mt-2 h-9 w-full text-[13px] text-muted">
          {hi ? "अभी नहीं" : "Not now"}
        </button>
      </div>
    );
  }
  return (
    <div id="rate" className="rounded-2xl border border-line bg-white px-4 py-3 text-[14px]">
      <p className="font-bold text-ink">{hi ? "डिलीवरी कैसी रही?" : "How was the delivery?"}</p>
      <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} of 5`} onClick={() => setStars(n)} className={clsx("text-[26px] leading-none", n <= stars ? "text-brand-amber" : "text-line")}>
            ★
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2 text-[13px]">
        <span className="text-muted">{hi ? "डिलीवरी वाले ने पहले फ़ोन किया?" : "Did the delivery person call first?"}</span>
        {[true, false].map((b) => (
          <button key={String(b)} type="button" aria-pressed={called === b} onClick={() => setCalled(b)} className={clsx("rounded-full border px-3 py-0.5 font-semibold", called === b ? "border-navy bg-navy text-white" : "border-line")}>
            {b ? (hi ? "हाँ" : "Yes") : hi ? "नहीं" : "No"}
          </button>
        ))}
      </div>
      <div className="mt-3 text-[13px]">
        <p className="text-muted">{hi ? "क्या आप इस दुकान को दोस्तों को सुझाएंगे? (0 = बिल्कुल नहीं, 10 = ज़रूर)" : "Would you recommend this shop to a friend? (0 = no, 10 = surely)"}</p>
        <div className="mt-1.5 grid grid-cols-11 gap-1" role="radiogroup" aria-label={hi ? "0 से 10" : "0 to 10"}>
          {Array.from({ length: 11 }, (_, i) => (
            <button key={i} type="button" role="radio" aria-checked={recommend === i} onClick={() => setRecommend(i)} className={clsx("h-9 rounded-lg border text-[13px] font-semibold tabular-nums", recommend === i ? "border-navy bg-navy text-white" : "border-line text-ink")}>
              {i}
            </button>
          ))}
        </div>
      </div>
      <button disabled={!stars || busy} onClick={send} className="mt-3 h-10 w-full rounded-2xl bg-brand-orange text-[14px] font-bold text-white disabled:opacity-50">
        {hi ? "भेजें" : "Send rating"}
      </button>
    </div>
  );
}

/** M14/L15: the shop's logo (or name) on its customers' page; the platform's own name stays out of the way. */
function BrandMark({ b }: { b: View["brand"] }) {
  return b.logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={b.logoUrl} alt={b.name} className="h-9 max-w-[160px] object-contain" />
  ) : (
    <span className="font-display text-[19px] font-bold" style={{ color: readableBrand(b.color) ?? undefined }}>
      {b.name}
    </span>
  );
}

/** Voices the phone has; they load late on Android Chrome, so this waits for them once. */
function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null);
  useEffect(() => {
    const has = typeof window !== "undefined" && "speechSynthesis" in window;
    const read = () => setVoices(has ? window.speechSynthesis.getVoices() : []);
    if (has) window.speechSynthesis.addEventListener("voiceschanged", read);
    // Read once at once (as a task), then again after 1.5 s: some phones never fire voiceschanged.
    const first = setTimeout(read, 0);
    const t = setTimeout(read, 1500);
    return () => {
      if (has) window.speechSynthesis.removeEventListener("voiceschanged", read);
      clearTimeout(first);
      clearTimeout(t);
    };
  }, []);
  return voices;
}

/** M8: the best voice for a language: an exact match (hi-IN), then any of that language (hi). */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: string) {
  const want = lang.toLowerCase();
  return voices.find((x) => x.lang.toLowerCase().replace("_", "-") === want) ?? voices.find((x) => x.lang.toLowerCase().startsWith(want.split("-")[0])) ?? null;
}

/**
 * I1/L10: the order read out loud, for people who find reading hard. Hindi or English.
 * M8: a phone with no Hindi voice reads it in English (and says so) instead of mangling Hindi with
 * an English voice; with no speech at all the button is not shown.
 */
function Listen({ v }: { v: View }) {
  const [on, setOn] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const voices = useVoices();
  const wantHi = v.language === "hi";
  if (voices === null || typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const hiVoice = pickVoice(voices, "hi-IN");
  // Voices can be empty on a desktop browser that speaks with its default: then try, and let onerror tell us.
  const hi = wantHi && (hiVoice !== null || voices.length === 0);
  const say = () => {
    if (on) {
      window.speechSynthesis.cancel();
      return setOn(false);
    }
    const head = (hi ? HEADLINE_HI[v.status] : HEADLINE[v.status]) ?? "";
    const when = v.delivered || !v.expectedDelivery ? "" : hi ? `पहुँचने की तारीख ${day(v.expectedDelivery)}.` : `Expected by ${day(v.expectedDelivery)}.`;
    const cash = v.payOnDelivery > 0 && !v.delivered ? (hi ? `डिलीवरी पर ${v.payOnDelivery} रुपये देने हैं.` : `Please keep ${v.payOnDelivery} rupees ready.`) : "";
    const u = new SpeechSynthesisUtterance(`${head}. ${when} ${cash}`);
    u.lang = hi ? "hi-IN" : "en-IN";
    const voice = hi ? hiVoice : pickVoice(voices, "en-IN") ?? pickVoice(voices, "en-GB");
    try {
      if (voice) u.voice = voice;
    } catch {
      // A browser that will not take this voice still reads with its default one.
    }
    u.rate = 0.95;
    u.onend = () => setOn(false);
    u.onerror = () => {
      setOn(false);
      setNote(wantHi ? "इस फ़ोन पर आवाज़ नहीं चल पाई।" : "This phone could not read it out.");
    };
    if (wantHi && !hi) setNote("इस फ़ोन में हिंदी आवाज़ नहीं है, इसलिए अंग्रेज़ी में सुना रहे हैं।");
    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      setOn(true);
    } catch {
      setNote(wantHi ? "इस फ़ोन पर आवाज़ नहीं चल पाई।" : "This phone could not read it out.");
    }
  };
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <button onClick={say} aria-pressed={on} aria-label={wantHi ? "सुनें" : "Listen"} className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-black/25 px-3 text-[13px] font-semibold">
        <Volume2 size={16} aria-hidden /> {on ? (wantHi ? "रोकें" : "Stop") : wantHi ? "सुनें" : "Listen"}
      </button>
      {note ? (
        <p role="status" className="max-w-[180px] text-right text-[11.5px] text-white">
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** I2/L11: where the customer is in a request: fill it in, then done with a reference. */
function StepBar({ step, hi }: { step: 1 | 2; hi: boolean }) {
  return (
    <p className="mb-1 flex items-center gap-2 text-[12px] font-bold uppercase tracking-wide">
      <span className={clsx("h-1.5 w-8 rounded-full", "bg-brand-green")} />
      <span className={clsx("h-1.5 w-8 rounded-full", step === 2 ? "bg-brand-green" : "bg-line")} />
      <span className={step === 2 ? "text-[#0f7a3e]" : "text-muted"}>{hi ? `चरण ${step} / 2` : `Step ${step} of 2`}{step === 2 ? (hi ? " · हो गया" : " · Done") : hi ? " · भरें" : " · Fill in"}</span>
    </p>
  );
}
