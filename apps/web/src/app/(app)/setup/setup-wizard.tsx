"use client";

import clsx from "clsx";
import { Check, ChevronRight } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useShell } from "@/components/shell/app-shell";
import { inputClass } from "@/components/ui/primitives";
import { addWarehouse, API_URL, getBookedElsewhere, getSetup, importBookedElsewhere, saveBrandTax, skipSetupStep, type SetupState, type SwitchOver } from "@/lib/api";
import { useLive } from "@/lib/use-live";

/** The guided setup (L3): one step at a time with a "Step 2 of 5" bar; every step can be skipped and resumed. */
export function SetupWizard() {
  const { data, refresh } = useLive(getSetup, 10_000);
  const [pick, setPick] = useState<number | null>(null);
  if (!data) return <div className="h-40 animate-pulse rounded-3xl bg-white" />;
  const at = pick ?? (data.current >= 0 ? data.current : 0);
  const step = data.steps[at];
  const skip = async (skipIt: boolean) => {
    await skipSetupStep(step.key, skipIt);
    setPick(null);
    await refresh();
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
      <nav aria-label="Setup steps" className="rounded-3xl border border-line bg-white p-4">
        <p className="px-2 text-[13px] font-semibold text-muted">
          {data.complete ? "All 5 steps done" : `Step ${at + 1} of ${data.total}`} · {data.done} done
        </p>
        <div className="mx-2 mt-2 h-1.5 overflow-hidden rounded-full bg-page" aria-hidden>
          <div className="h-full rounded-full bg-brand-green transition-all" style={{ width: `${(data.done / data.total) * 100}%` }} />
        </div>
        <ol className="mt-3 space-y-1">
          {data.steps.map((x, i) => (
            <li key={x.key}>
              <button onClick={() => setPick(i)} aria-current={i === at ? "step" : undefined} className={clsx("flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left text-[14px]", i === at ? "bg-page font-semibold text-ink" : "text-ink-2 hover:bg-page/60")}>
                <span className={clsx("grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold", x.done ? "bg-brand-green text-white" : x.skipped ? "border border-dashed border-muted text-muted" : "border border-line text-ink-2")}>
                  {x.done ? <Check size={13} /> : i + 1}
                </span>
                <span className="flex-1">{x.title}</span>
                {x.skipped ? <span className="text-[11px] text-muted">skipped</span> : null}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <section className="rounded-3xl border border-line bg-white p-6">
        <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-faint">Step {at + 1} of {data.total}</p>
        <h2 className="mt-1 font-display text-[22px] font-bold text-ink">{step.title}</h2>
        <p className="mt-1 text-[14px] text-muted">{step.detail}</p>
        <div className="mt-5">
          {step.key === "BRAND" ? <BrandStep onDone={refresh} /> : null}
          {step.key === "WAREHOUSE" ? <WarehouseStep onDone={refresh} /> : null}
          {step.key === "STORE" ? <StoreStep slug={data.slug} /> : null}
          {step.key === "COURIERS" ? <p className="text-[14px] text-ink-2">Delhivery books live once its API key is added on the server; Blue Dart, Ekart, Xpressbees, Shadowfax, DTDC, Ecom Express and Amazon Shipping run in demo until their contracts and keys arrive. Booking always recommends the best one for each pincode.</p> : null}
          {step.key === "TEST_PARCEL" ? <TestParcelStep /> : null}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          {at < data.total - 1 ? (
            <button onClick={() => setPick(at + 1)} className="inline-flex h-10 items-center gap-1 rounded-2xl bg-navy px-4 text-[14px] font-bold text-white">
              Next step <ChevronRight size={16} />
            </button>
          ) : null}
          {!step.done ? (
            step.skipped ? (
              <button onClick={() => skip(false)} className="text-[13px] font-semibold text-brand-orange-dark underline">Do this step now</button>
            ) : (
              <button onClick={() => skip(true)} className="text-[13px] font-semibold text-muted underline">Skip for now</button>
            )
          ) : (
            <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-green"><Check size={15} /> Done</span>
          )}
        </div>
      </section>
      <SwitchOverCard />
    </div>
  );
}

/**
 * For a brand moving from another shipping platform: its parcels still running there are listed,
 * so they are never booked a second time here, and a courier asking about one is told where it is.
 */
function SwitchOverCard() {
  const { data: had, refresh } = useLive(getBookedElsewhere, 300_000);
  const [platform, setPlatform] = useState("");
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<SwitchOver | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const total = (had ?? []).reduce((a, r) => a + r.orders, 0);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      setRes(await importBookedElsewhere(csv, platform.trim() || "Previous platform"));
      setCsv("");
      void refresh();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="switch-title" className="rounded-3xl border border-line bg-white p-6 lg:col-span-2">
      <h2 id="switch-title" className="font-display text-[18px] font-bold text-ink">Moving from another shipping platform?</h2>
      <p className="mt-1 text-[14px] text-muted">
        Paste the orders you already booked there (order number and AWB, one per line, or their CSV export). We never book them again, and a courier asking about one is told it was booked on your previous platform.
      </p>
      {total ? <p className="mt-2 text-[13px] font-semibold text-brand-green">{total} order{total === 1 ? "" : "s"} from your previous platform are kept apart.</p> : null}
      <form onSubmit={submit} className="mt-4 grid gap-3">
        <label className="grid gap-1 text-[13px] font-semibold text-ink">
          Previous platform name
          <input className={inputClass} value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="e.g. the platform you used before" maxLength={30} />
        </label>
        <label className="grid gap-1 text-[13px] font-semibold text-ink">
          Orders already booked there
          <textarea className={clsx(inputClass, "h-28 py-2 font-mono text-[12.5px]")} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"Order ID,AWB\n1042,1234567890123\n1043,1234567890124"} required />
        </label>
        <div className="flex items-center gap-3">
          <button disabled={busy || !csv.trim()} className="h-10 rounded-full bg-brand-blue px-5 text-[14px] font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Keep these apart"}</button>
          {err ? <span role="alert" className="text-[13px] font-semibold text-flag-red">{err}</span> : null}
        </div>
      </form>
      {res ? (
        <div role="status" className="mt-3 rounded-2xl bg-page p-3 text-[13px] text-ink-2">
          <p><b className="text-ink">{res.added} new</b> order{res.added === 1 ? "" : "s"} kept apart.{res.skipped.length ? ` ${res.skipped.length} line(s) not read: ${res.skipped.slice(0, 3).join(", ")}.` : ""}</p>
          {res.doubleBooked.length ? <p className="mt-1 font-semibold text-flag-red">Booked twice, cancel one: {res.doubleBooked.slice(0, 5).join(" · ")}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

function useSubmit(fn: () => Promise<unknown>, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, submit };
}

function BrandStep({ onDone }: { onDone: () => void }) {
  const [legalName, setLegalName] = useState("");
  const [gstin, setGstin] = useState("");
  const { busy, err, submit } = useSubmit(() => saveBrandTax({ legalName, gstin }), onDone);
  return (
    <form onSubmit={submit} className="grid max-w-md gap-3">
      <input className={inputClass} value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Legal name, e.g. Star Apparel Pvt Ltd" required aria-label="Legal name" />
      <input className={inputClass} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="GSTIN, e.g. 27ABCDE1234F1Z5" required maxLength={15} aria-label="GSTIN" />
      {err ? <p className="text-[13px] font-semibold text-flag-red">{err}</p> : null}
      <button disabled={busy} className="h-10 w-fit rounded-2xl bg-brand-orange px-5 text-[14px] font-bold text-white disabled:opacity-60">{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}

function WarehouseStep({ onDone }: { onDone: () => void }) {
  const [w, setW] = useState({ code: "", name: "", address: "", city: "", state: "", pincode: "", contactName: "", contactPhone: "" });
  const set = (k: keyof typeof w) => (e: { target: { value: string } }) => setW({ ...w, [k]: e.target.value });
  const { busy, err, submit } = useSubmit(() => addWarehouse({ ...w, code: w.code.toUpperCase(), opensAt: 10, closesAt: 19 } as Parameters<typeof addWarehouse>[0]), onDone);
  const f: Array<[keyof typeof w, string]> = [["name", "Warehouse name"], ["code", "Short code, e.g. MUM1"], ["address", "Full address"], ["city", "City"], ["state", "State"], ["pincode", "Pincode"], ["contactName", "Person who hands over parcels"], ["contactPhone", "Their mobile"]];
  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      {f.map(([k, label]) => (
        <input key={k} className={clsx(inputClass, k === "address" && "sm:col-span-2")} value={w[k]} onChange={set(k)} placeholder={label} aria-label={label} required />
      ))}
      <p className="text-[12px] text-muted sm:col-span-2">Pickups are booked between 10 am and 7 pm; change the hours later in Settings.</p>
      {err ? <p className="text-[13px] font-semibold text-flag-red sm:col-span-2">{err}</p> : null}
      <button disabled={busy} className="h-10 w-fit rounded-2xl bg-brand-orange px-5 text-[14px] font-bold text-white disabled:opacity-60">{busy ? "Saving…" : "Add warehouse"}</button>
    </form>
  );
}

function StoreStep({ slug }: { slug: string }) {
  const { openBooking } = useShell();
  const base = `${API_URL}/api/orders`;
  return (
    <div className="space-y-3 text-[14px] text-ink-2">
      <p><b className="text-ink">Shopify:</b> Settings → Notifications → Webhooks → Order creation → <code className="rounded bg-page px-1.5 py-0.5 text-[12.5px]">{base}/shopify?brand={slug}</code></p>
      <p><b className="text-ink">WooCommerce:</b> Settings → Advanced → Webhooks → Order created → <code className="rounded bg-page px-1.5 py-0.5 text-[12.5px]">{base}/woocommerce?brand={slug}</code></p>
      <p className="text-[13px] text-muted">We set the signing secret for your store on the server; ask us for it. Place a test order in your store: this step turns green when it arrives.</p>
      <button onClick={() => openBooking("bulk")} className="h-10 rounded-2xl border border-line px-4 text-[14px] font-bold text-ink">Or upload a CSV of orders</button>
    </div>
  );
}

function TestParcelStep() {
  const { openBooking, canShip } = useShell();
  return (
    <button disabled={!canShip} onClick={() => openBooking("single")} className="h-11 rounded-2xl bg-brand-orange px-5 text-[15px] font-bold text-white disabled:opacity-50">
      Book a test parcel
    </button>
  );
}

export function SetupChecklist({ s }: { s: SetupState }) {
  if (s.complete) return null;
  return (
    <a href="/setup" className="flex items-center gap-4 rounded-[24px] border border-brand-orange/30 bg-brand-orange-soft px-5 py-4">
      <span className="font-display text-[22px] font-bold text-brand-orange-dark">{s.done}/{s.total}</span>
      <span className="flex-1 text-[14px] text-ink">
        <b>Finish setting up:</b> {s.steps.filter((x) => !x.done).map((x) => x.title).join(" · ")}
      </span>
      <ChevronRight size={18} className="text-brand-orange-dark" />
    </a>
  );
}
