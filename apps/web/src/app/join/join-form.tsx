"use client";

import { type FormEvent, useState } from "react";
import { API_URL } from "@/lib/api";

const input = "h-11 w-full rounded-xl border border-line bg-white px-3 text-[14.5px] text-ink focus:border-brand-orange focus:outline-none focus:ring-4 focus:ring-brand-orange/10";

/** N4: one short form. A person calls back; nothing is created until then. */
export function JoinForm() {
  const [f, setF] = useState({ name: "", company: "", phone: "", email: "", ordersMonth: "", codShare: "", note: "", website: "" });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`${API_URL}/api/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: f.name, company: f.company, phone: f.phone, email: f.email || undefined, note: f.note || undefined, website: f.website || undefined,
          ordersMonth: f.ordersMonth ? Number(f.ordersMonth) : undefined, codShare: f.codShare ? Number(f.codShare) : undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(Array.isArray(body?.message) ? body.message.join(", ") : (body?.message ?? "Please try again"));
      setDone(body.message);
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  };
  if (done) return <p role="status" className="rounded-2xl bg-brand-green-soft p-5 text-[15px] font-semibold text-[#0f7a3e]">{done}</p>;
  return (
    <form onSubmit={send} className="space-y-3 rounded-[24px] bg-white p-5 shadow-[0_12px_32px_rgba(17,17,20,0.08)]">
      <h2 className="font-display text-[20px] font-bold text-navy">Ask for a call</h2>
      <label className="block text-[13px] font-semibold text-ink-2">Your name<input className={input} value={f.name} onChange={set("name")} required minLength={2} autoComplete="name" /></label>
      <label className="block text-[13px] font-semibold text-ink-2">Brand<input className={input} value={f.company} onChange={set("company")} required minLength={2} autoComplete="organization" /></label>
      <label className="block text-[13px] font-semibold text-ink-2">Mobile<input className={input} value={f.phone} onChange={set("phone")} required inputMode="tel" autoComplete="tel" /></label>
      <label className="block text-[13px] font-semibold text-ink-2">Work email (optional)<input className={input} type="email" value={f.email} onChange={set("email")} autoComplete="email" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-[13px] font-semibold text-ink-2">Orders a month<input className={input} value={f.ordersMonth} onChange={set("ordersMonth")} inputMode="numeric" pattern="\d*" /></label>
        <label className="block text-[13px] font-semibold text-ink-2">% paid by COD<input className={input} value={f.codShare} onChange={set("codShare")} inputMode="numeric" pattern="\d*" max={100} /></label>
      </div>
      <label className="block text-[13px] font-semibold text-ink-2">Biggest shipping problem (optional)<textarea className={`${input} h-20 py-2`} value={f.note} onChange={set("note")} maxLength={500} /></label>
      <input tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={f.website} onChange={set("website")} />
      {err ? <p className="text-[13px] font-semibold text-flag-red">{err}</p> : null}
      <button disabled={busy} className="h-12 w-full rounded-2xl bg-brand-orange text-[16px] font-bold text-white disabled:opacity-60">{busy ? "Sending…" : "Ask for a call"}</button>
    </form>
  );
}
