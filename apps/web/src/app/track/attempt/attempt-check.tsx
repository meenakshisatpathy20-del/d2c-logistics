"use client";

import { Check, UserX } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/ui/logo";
import { PortalBar } from "@/components/ui/portal-bar";
import { API_URL } from "@/lib/api";
import { HANDOFF } from "../track-view";

type Info = { orderNumber: string; courier: string; at: string; remark: string | null; language: "en" | "hi"; answered: "CAME" | "NOBODY_CAME" | null };

async function post<T>(path: string, body: object): Promise<T> {
  const res = await fetch(`${API_URL}/api/track/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(Array.isArray(out.message) ? out.message[0] : out.message ?? "Something went wrong");
  return out as T;
}
const when = (d: string) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * The link in the "we could not deliver" message. One tap, no sign-in: did the
 * courier really come? "No" becomes a case on the courier and a new attempt.
 */
export function AttemptCheck() {
  const token = useSearchParams().get("t") ?? "";
  const router = useRouter();
  const [info, setInfo] = useState<Info | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    post<Info>("attempt/info", { token }).then(setInfo, (e: Error) => setErr(e.message));
  }, [token]);

  const answer = async (came: boolean) => {
    setBusy(true);
    try {
      const r = await post<{ message: string; token: string }>("attempt", { token, came, note: note.trim() || undefined });
      sessionStorage.setItem(HANDOFF, r.token);
      setDone(r.message);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const hi = info?.language === "hi";

  return (
    <div className="min-h-screen bg-page pb-16">
      <PortalBar side="customer" />
      <header className="mx-auto max-w-xl px-5 pb-2 pt-5">
        <Logo compact />
      </header>
      <main className="mx-auto max-w-xl px-5">
        {err ? <p className="mt-6 rounded-2xl bg-white px-4 py-4 text-[15px] text-ink">{err} <a href="/track" className="font-bold text-brand-orange-dark underline">Track your order</a></p> : null}
        {info && !done && !info.answered ? (
          <section className="mt-5 rounded-[28px] bg-white p-6 shadow-[0_12px_32px_rgba(17,17,20,0.08)]">
            <p className="text-[13px] font-semibold text-muted">Order {info.orderNumber} · {info.courier}</p>
            <h1 className="mt-1 font-display text-[26px] font-bold leading-tight text-navy">{hi ? "क्या कूरियर सच में आया था?" : "Did the courier really come?"}</h1>
            <p className="mt-2 text-[15px] text-ink-2">
              {hi ? "कूरियर ने लिखा" : "The courier marked it"} <b>“{info.remark ?? (hi ? "डिलीवरी नहीं हुई" : "not delivered")}”</b> {hi ? "समय" : "on"} {when(info.at)}.
            </p>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={hi ? "कुछ बताना है? (ज़रूरी नहीं)" : "Anything to add? e.g. I was home, no call (optional)"} className="mt-4 h-20 w-full rounded-2xl border border-line px-4 py-3 text-[15px] focus:border-brand-orange focus:outline-none" />
            <div className="mt-3 grid gap-2">
              <button disabled={busy} onClick={() => answer(false)} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-brand-orange text-[16px] font-bold text-white disabled:opacity-60">
                <UserX size={18} /> {hi ? "नहीं, कोई नहीं आया और कॉल भी नहीं आया" : "No, nobody came or called"}
              </button>
              <button disabled={busy} onClick={() => answer(true)} className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-line bg-white text-[16px] font-bold text-ink disabled:opacity-60">
                <Check size={18} /> {hi ? "हाँ, आया था" : "Yes, they came"}
              </button>
            </div>
          </section>
        ) : null}
        {info?.answered && !done ? <p className="mt-6 rounded-2xl bg-white px-4 py-4 text-[15px]">{hi ? "आपका जवाब हमें मिल गया है." : "We already have your answer."} <a href="/track" className="font-bold text-brand-orange-dark underline">{hi ? "ऑर्डर देखें" : "See your order"}</a></p> : null}
        {done ? (
          <section className="mt-5 rounded-[28px] bg-brand-green-soft p-6">
            <p className="text-[16px] font-semibold text-[#0f7a3e]">{done}</p>
            <button onClick={() => router.push("/track")} className="mt-4 h-12 w-full rounded-2xl bg-brand-orange text-[16px] font-bold text-white">{hi ? "दिन चुनें या पता ठीक करें" : "Pick a day or fix the address"}</button>
          </section>
        ) : null}
      </main>
    </div>
  );
}
