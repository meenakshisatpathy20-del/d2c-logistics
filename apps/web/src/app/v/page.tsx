"use client";

import clsx from "clsx";
import { Camera, CalendarClock, Check, CheckCircle2, FileText, HandHelping, Loader2, LogOut, Printer, Truck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cacheGet, cacheSet, enqueueHandover, flushHandovers, isNetworkError, LIST_KEY, onQueueChange, type QueuedHandover, queued } from "@/lib/offline";
import { Logo } from "@/components/ui/logo";
import { Badge, DemoBadge, type Tone } from "@/components/ui/primitives";
import {
  API_URL,
  getMe,
  getVendorIssues,
  getVendorToday,
  handOverPickup,
  logout,
  markPacked,
  photoUrl,
  postponePickup,
  reportStillHere,
  type UpcomingPickup,
  uploadPackingPhoto,
  type VendorIssue,
  vendorReply,
  type VendorToday,
} from "@/lib/api";
import { formatINR } from "@/lib/format";

const STATE: Record<string, { label: string; tone: Tone }> = {
  SCHEDULED: { label: "Courier not confirmed yet", tone: "amber" },
  CONFIRMED: { label: "Courier confirmed", tone: "blue" },
  PICKED_UP: { label: "Picked up", tone: "green" },
  MISSED: { label: "Missed · moved to next slot", tone: "red" },
  REASSIGNED: { label: "Moved to another courier", tone: "red" },
  POSTPONED: { label: "Postponed", tone: "amber" },
};

/** Phones take large photos: shrink to 1280 px JPEG before sending. */
function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL("image/jpeg", 0.75));
    };
    img.onerror = () => reject(new Error("Could not read this photo"));
    img.src = URL.createObjectURL(file);
  });
}

export default function VendorHome() {
  const [data, setData] = useState<VendorToday | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Offline: the list saved on this phone, and when it was saved.
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<QueuedHandover[]>([]);
  const [synced, setSynced] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const fresh = await getVendorToday();
      setData(fresh);
      cacheSet(LIST_KEY, fresh);
      setSavedAt(null);
      setError(null);
    } catch (e) {
      const cached = cacheGet<VendorToday>(LIST_KEY);
      if (cached && isNetworkError(e)) {
        setData((d) => d ?? cached.data);
        setSavedAt(cached.savedAt);
      } else setError((e as Error).message);
    }
  }, []);

  // Handovers saved offline go out, in order, as soon as the phone is online again.
  const sync = useCallback(async () => {
    const r = await flushHandovers((h) => handOverPickup(h.pickupId, { count: h.count, name: h.name, ...(h.phone ? { phone: h.phone } : {}), at: h.at }));
    if (r.sent || r.refused.length) {
      setSynced(
        [r.sent ? `${r.sent} handover${r.sent > 1 ? "s" : ""} saved offline sent` : "", ...r.refused.map((x) => `Not sent (${x.item.count} parcels to ${x.item.name}): ${x.reason}`)].filter(Boolean).join(". "),
      );
      void load();
    }
  }, [load]);

  useEffect(() => {
    // The page itself opens with no signal too (production only: the dev server rebuilds files).
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/v-sw.js", { scope: "/v" }).catch(() => {});
    const read = () => setWaiting(queued());
    const first = setTimeout(() => {
      read();
      void sync();
    }, 0);
    const off = onQueueChange(read);
    const online = () => {
      void sync();
      void load();
    };
    window.addEventListener("online", online);
    return () => {
      clearTimeout(first);
      off();
      window.removeEventListener("online", online);
    };
  }, [sync, load]);

  useEffect(() => {
    getMe().then(
      (m) => {
        // Our own team uses the full app, not this phone view.
        if (m.role !== "VENDOR") window.location.replace("/");
      },
      () => {},
    );
    const first = setTimeout(load, 0);
    const timer = setInterval(load, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  const all = data?.days.flatMap((d) => d.pickups) ?? [];
  const today = data?.days.find((d) => d.day === "Today")?.pickups ?? [];
  const parcels = today.flatMap((p) => p.parcels);

  return (
    <div className="pb-10">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-white px-4 py-3">
        <Logo compact />
        <span className="flex-1" />
        <button
          onClick={async () => {
            await logout().catch(() => {});
            window.location.replace("/v/login");
          }}
          className="grid size-10 place-items-center rounded-xl text-ink-2 hover:bg-page"
          aria-label="Sign out"
        >
          <LogOut size={18} />
        </button>
      </header>

      <div className="px-4 pt-5">
        {error && !data ? (
          <p className="rounded-xl bg-flag-red-soft p-4 text-sm font-medium text-flag-red">{error}</p>
        ) : !data ? (
          <div className="flex items-center justify-center gap-2 py-24 text-muted">
            <Loader2 size={18} className="animate-spin" /> Loading your pickups…
          </div>
        ) : (
          <>
            {savedAt ? (
              <p role="status" className="mb-3 rounded-xl bg-brand-amber-soft px-3 py-2 text-[13px] font-medium text-ink">
                No signal: showing the list saved at {new Date(savedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}. Handovers are saved on this phone and sent when the signal is back.
              </p>
            ) : null}
            {waiting.length ? (
              <p role="status" className="mb-3 rounded-xl bg-brand-blue-soft px-3 py-2 text-[13px] font-medium text-ink">
                {waiting.length} handover{waiting.length > 1 ? "s" : ""} waiting to be sent: {waiting.map((w) => `${w.count} to ${w.name}`).join(", ")}
              </p>
            ) : null}
            {synced ? (
              <p role="status" className="mb-3 rounded-xl bg-brand-green-soft px-3 py-2 text-[13px] font-medium text-ink">
                {synced}
              </p>
            ) : null}
            <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-brand-orange">{data.warehouse.name}</p>
            <h1 className="mt-1 font-display text-[26px] font-bold leading-tight text-navy">
              {today.length ? `${today.length} pickup${today.length === 1 ? "" : "s"} today` : "No pickups today"}
            </h1>
            <p className="mt-1 text-[15px] text-muted">
              {parcels.length
                ? `${parcels.filter((p) => p.packed).length} of ${parcels.length} parcels packed and ready`
                : "New pickups show here as soon as orders are booked."}
            </p>

            <VendorIssues />

            <div className="mt-5 space-y-6">
              {data.days.map((d) => (
                <section key={d.day}>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{d.day}</p>
                  <div className="space-y-4">
                    {d.pickups.map((p) => (
                      <PickupCard key={p.id} p={p} onChanged={load} />
                    ))}
                  </div>
                </section>
              ))}
              {all.length === 0 ? (
                <div className="rounded-2xl border border-line bg-white p-8 text-center">
                  <Truck size={26} className="mx-auto text-faint" />
                  <p className="mt-2 text-[15px] font-medium text-ink">Nothing to pack right now</p>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PickupCard({ p, onChanged }: { p: UpcomingPickup; onChanged: () => void }) {
  const st = STATE[p.status] ?? { label: p.status, tone: "grey" as const };
  const open = ["SCHEDULED", "CONFIRMED"].includes(p.status);
  const [busy, setBusy] = useState(false);
  const [postponing, setPostponing] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const unpacked = p.parcels.filter((x) => !x.packed);

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ ok: true, text: ok });
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]">
      <div className="px-4 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-[22px] font-bold leading-none text-navy">{p.slot}</p>
            <p className="mt-1.5 flex items-center gap-1.5 text-[14px] text-ink-2">
              {p.courier} <DemoBadge />
            </p>
          </div>
          <Badge tone={st.tone} dot>
            {st.label}
          </Badge>
        </div>
        {p.executive && p.status === "CONFIRMED" ? <p className="mt-2 text-[13.5px] text-ink-2">Executive: {p.executive}</p> : null}
        {p.postponeReason ? <p className="mt-2 text-[13px] text-muted">Reason: {p.postponeReason}</p> : null}
        {p.handedOverAt ? (
          <p className="mt-2 rounded-xl bg-brand-green-soft px-3 py-2 text-[13.5px] text-[#0e6e05]">
            Handed {p.handedCount} parcel{p.handedCount === 1 ? "" : "s"} to {p.handedTo} at{" "}
            {new Date(p.handedOverAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}. If the courier shows no pickup scan, we chase them with this.
          </p>
        ) : null}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <a
            href={`${API_URL}/api/vendor/pickups/${p.id}/labels.pdf`}
            target="_blank"
            rel="noreferrer"
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-line text-[14px] font-medium text-ink-2"
          >
            <Printer size={16} /> Labels
          </a>
          <a
            href={`${API_URL}/api/vendor/pickups/${p.id}/manifest.pdf`}
            target="_blank"
            rel="noreferrer"
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-line text-[14px] font-medium text-ink-2"
          >
            <FileText size={16} /> Manifest
          </a>
        </div>
      </div>

      <ul className="mt-4 divide-y divide-line border-t border-line">
        {p.parcels.map((x) => (
          <ParcelRow key={x.id} x={x} editable={open && !x.scanned} onChanged={onChanged} />
        ))}
      </ul>

      {p.canHandOver ? <HandOver p={p} onChanged={onChanged} /> : null}

      {open ? (
        <div className="space-y-2 border-t border-line p-4">
          {unpacked.length ? (
            <button
              disabled={busy}
              onClick={() => run(() => markPacked(unpacked.map((u) => u.id)), "Marked packed and ready. The courier will collect in this slot.")}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-orange text-[16px] font-semibold text-white disabled:opacity-60"
            >
              {busy ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />} All {unpacked.length} packed and ready
            </button>
          ) : (
            <p className="flex h-12 items-center justify-center gap-2 rounded-xl bg-brand-green-soft text-[15px] font-semibold text-[#0e6e05]">
              <Check size={18} /> All packed and ready
            </p>
          )}
          {p.canPostpone ? (
            postponing ? (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    const r = await postponePickup(p.id, reason.trim());
                    setPostponing(false);
                    setMsg({ ok: true, text: `Moved to ${r.movedTo}. D2C operations has been told.` });
                  });
                }}
              >
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why? e.g. stock not ready"
                  className="h-11 min-w-0 flex-1 rounded-xl border border-line px-3 text-[15px] focus:border-brand-blue focus:outline-none"
                  autoFocus
                />
                <button disabled={busy || reason.trim().length < 3} className="h-11 rounded-xl bg-navy px-4 text-[14px] font-semibold text-white disabled:opacity-50">
                  Move
                </button>
              </form>
            ) : (
              <button
                onClick={() => setPostponing(true)}
                className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-line text-[14px] font-medium text-ink-2"
              >
                <CalendarClock size={16} /> Not ready? Move to next slot
              </button>
            )
          ) : null}
          {msg ? <p className={clsx("text-center text-[13.5px] font-medium", msg.ok ? "text-[#0e6e05]" : "text-flag-red")}>{msg.text}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Record the handover: how many parcels went, and to whom. It is our proof if no pickup scan follows. */
function HandOver({ p, onChanged }: { p: UpcomingPickup; onChanged: () => void }) {
  const waiting = p.parcels.filter((x) => !x.scanned).length;
  const [openForm, setOpenForm] = useState(false);
  const [count, setCount] = useState(String(waiting));
  const [name, setName] = useState(p.executive ?? "");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queuedNote, setQueuedNote] = useState(false);
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= waiting && name.trim().length >= 2 && (!phone || /^[6-9]\d{9}$/.test(phone));

  if (!openForm)
    return (
      <div className="border-t border-line px-4 pt-4">
        {queuedNote ? (
          <p role="status" className="mb-2 rounded-xl bg-brand-blue-soft px-3 py-2 text-[13px] text-ink">
            Saved on this phone with the time. It is sent by itself when the signal is back.
          </p>
        ) : null}
        <button
          onClick={() => setOpenForm(true)}
          className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-brand-blue text-[14px] font-semibold text-brand-blue"
        >
          <HandHelping size={16} /> Handed to the pickup executive
        </button>
      </div>
    );
  return (
    <form
      className="space-y-2 border-t border-line px-4 pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const h = { pickupId: p.id, count: n, name: name.trim(), ...(phone ? { phone } : {}) };
        try {
          if (typeof navigator !== "undefined" && navigator.onLine === false) throw new TypeError("offline");
          await handOverPickup(p.id, { count: h.count, name: h.name, ...(h.phone ? { phone: h.phone } : {}) });
          onChanged();
        } catch (err) {
          // No signal: kept on the phone with this time, sent by itself when the phone is back online.
          if (isNetworkError(err)) {
            enqueueHandover(h);
            setQueuedNote(true);
            setOpenForm(false);
          } else setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-[14px] font-semibold text-ink">Who took the parcels?</p>
      <div className="flex gap-2">
        <label className="w-24 shrink-0 text-[12.5px] text-muted">
          Parcels
          <input
            value={count}
            onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            className="mt-1 h-11 w-full rounded-xl border border-line px-3 text-[15px] text-ink focus:border-brand-blue focus:outline-none"
          />
        </label>
        <label className="min-w-0 flex-1 text-[12.5px] text-muted">
          Executive&apos;s name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-line px-3 text-[15px] text-ink focus:border-brand-blue focus:outline-none"
          />
        </label>
      </div>
      <label className="block text-[12.5px] text-muted">
        Executive&apos;s phone (optional)
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
          inputMode="tel"
          placeholder="10-digit mobile"
          className="mt-1 h-11 w-full rounded-xl border border-line px-3 text-[15px] text-ink focus:border-brand-blue focus:outline-none"
        />
      </label>
      <button disabled={busy || !valid} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-navy text-[14px] font-semibold text-white disabled:opacity-50">
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Save handover
      </button>
      {error ? <p className="text-center text-[13px] font-medium text-flag-red">{error}</p> : null}
    </form>
  );
}

function ParcelRow({ x, editable, onChanged }: { x: UpcomingPickup["parcels"][number]; editable: boolean; onChanged: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reported, setReported] = useState(false);
  const cod = x.payment.startsWith("COD");

  async function addPhoto(f: File) {
    setBusy(true);
    setError(null);
    try {
      await uploadPackingPhoto(x.id, await shrink(f));
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <button
          disabled={!editable || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await markPacked([x.id], !x.packed);
              onChanged();
            } finally {
              setBusy(false);
            }
          }}
          aria-label={x.packed ? `Order ${x.orderNumber} packed. Tap to undo` : `Mark order ${x.orderNumber} packed`}
          aria-pressed={x.packed}
          className={clsx(
            "mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border-2",
            x.packed ? "border-brand-green bg-brand-green text-white" : "border-line bg-white",
          )}
        >
          {x.packed ? <Check size={16} strokeWidth={3} /> : null}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-ink">
            #{x.orderNumber} <span className="font-normal text-muted">· {x.brand}</span>
          </p>
          <p className="truncate text-[13.5px] text-ink-2">{x.product}</p>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {x.city || x.pincode} {x.pincode} · {x.weightKg} kg ·{" "}
            <span className={cod ? "font-semibold text-brand-orange-dark" : ""}>{cod ? `COD ${formatINR(Number(x.payment.slice(4)))}` : "Prepaid"}</span>
          </p>
          <p className="mt-0.5 font-mono text-[11.5px] text-muted">AWB {x.awb}</p>
          {x.keepBack ? (
            <p role="alert" className="mt-1.5 rounded-lg bg-flag-red-soft px-2.5 py-1.5 text-[13px] font-semibold text-flag-red">
              Do not hand over: payment not confirmed. Keep it at the warehouse; our team is checking.
            </p>
          ) : null}
          {x.scanned ? (
            reported ? (
              <p className="mt-1.5 text-[12.5px] font-medium text-[#0e6e05]">Reported. D2C operations will make the courier collect it.</p>
            ) : (
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await reportStillHere(x.id);
                    setReported(true);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="mt-1.5 rounded-lg border border-line px-2.5 py-1 text-[12.5px] font-medium text-ink-2"
              >
                Courier scanned it, but it is still with us
              </button>
            )
          ) : null}
        </div>
        {editable ? (
          <>
            <input
              ref={file}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void addPhoto(f);
              }}
            />
            <button
              onClick={() => file.current?.click()}
              disabled={busy}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line px-3 text-[13px] font-medium text-ink-2"
              aria-label={`Add packing photo for order ${x.orderNumber}`}
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />} {x.photos.length || ""}
            </button>
          </>
        ) : null}
      </div>
      {x.photos.length ? (
        <div className="mt-2 flex gap-2 pl-10">
          {x.photos.map((id) => (
            <a key={id} href={photoUrl(id)} target="_blank" rel="noreferrer" className="block size-14 overflow-hidden rounded-lg border border-line bg-page">
              {/* Private photos come from the API, so a plain img is used. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(id)} alt={`Packing photo for order ${x.orderNumber}`} className="size-full object-cover" />
            </a>
          ))}
        </div>
      ) : editable ? (
        <p className="mt-1.5 pl-10 text-[12px] text-muted">Add a photo of the packed parcel on the scale: it protects us in weight disputes.</p>
      ) : null}
      {error ? <p className="mt-1.5 pl-10 text-[12.5px] font-medium text-flag-red">{error}</p> : null}
    </li>
  );
}

/** Issues about this vendor's pickups: answer in one tap, on the record, instead of a WhatsApp group. */
function VendorIssues() {
  const [rows, setRows] = useState<VendorIssue[] | null>(null);
  const load = useCallback(() => getVendorIssues().then(setRows, () => setRows([])), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    const i = setInterval(load, 60_000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [load]);
  if (!rows || rows.length === 0) return null;
  return (
    <section className="mt-5">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-flag-red">Needs your answer</p>
      <div className="space-y-3">
        {rows.map((r) => (
          <VendorIssueCard key={r.id} r={r} onDone={load} />
        ))}
      </div>
    </section>
  );
}

function VendorIssueCard({ r, onDone }: { r: VendorIssue; onDone: () => void }) {
  const [mode, setMode] = useState<null | "NOT_READY" | "MESSAGE">(null);
  const [text, setText] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(kind: "READY" | "NOT_READY" | "MESSAGE") {
    setBusy(true);
    setError(null);
    try {
      await vendorReply(r.id, { kind, body: text || undefined, promiseAt: time ? new Date(`${time}:00+05:30`).toISOString() : undefined });
      setMode(null);
      setText("");
      setTime("");
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const last = r.recent[0];
  return (
    <div className={clsx("rounded-2xl border bg-white p-4", r.yourTurn ? "border-flag-red/40" : "border-line")}>
      <p className="text-[15px] font-semibold text-ink">{r.title}</p>
      <p className="text-[13px] text-muted">{r.about}</p>
      {last ? (
        <p className="mt-2 rounded-lg bg-page px-3 py-2 text-[13px] text-ink-2">
          <span className="font-medium">{last.by}:</span> {last.body}
        </p>
      ) : null}
      {r.yourTurn ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button disabled={busy} onClick={() => send("READY")} className="h-11 rounded-xl bg-[#0f7a3b] text-[14px] font-semibold text-white disabled:opacity-60">
              Open and ready
            </button>
            <button disabled={busy} onClick={() => setMode(mode === "NOT_READY" ? null : "NOT_READY")} className="h-11 rounded-xl border border-line text-[14px] font-medium text-ink-2">
              Not ready yet
            </button>
          </div>
          <button onClick={() => setMode(mode === "MESSAGE" ? null : "MESSAGE")} className="mt-2 w-full text-center text-[13px] font-medium text-brand-blue">
            Write a message
          </button>
        </>
      ) : (
        <p className="mt-2 text-[12.5px] text-muted">Answered. D2C team is on it.</p>
      )}
      {mode ? (
        <div className="mt-3 space-y-2">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === "NOT_READY" ? "Why? e.g. stock arriving" : "Message"} className="h-11 w-full rounded-xl border border-line px-3 text-[15px]" />
          {mode === "NOT_READY" ? (
            <label className="block text-[13px] text-muted">
              Ready by
              <input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} className="mt-1 h-11 w-full rounded-xl border border-line px-3 text-[15px]" />
            </label>
          ) : null}
          <button disabled={busy || (mode === "NOT_READY" ? !time : !text.trim())} onClick={() => send(mode)} className="h-11 w-full rounded-xl bg-navy text-[15px] font-semibold text-white disabled:opacity-50">
            Send
          </button>
        </div>
      ) : null}
      {error ? <p className="mt-2 text-[13px] font-medium text-flag-red">{error}</p> : null}
    </div>
  );
}
