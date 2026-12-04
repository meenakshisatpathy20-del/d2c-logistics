"use client";

import clsx from "clsx";
import { Camera, ChevronRight, Radio, Send, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ParcelJourney } from "@/components/home/parcel-journey";
import { Badge } from "@/components/ui/primitives";
import { getRoom, getRooms, playDemoChat, postToRoom, type RoomMessage, roomPhotoUrl } from "@/lib/api";
import { shrinkPhoto } from "@/lib/photo";
import { useLive } from "@/lib/use-live";

const AGENT: Record<string, { name: string; ring: string; chip: string }> = {
  TRIAGE: { name: "Triage", ring: "border-brand-orange", chip: "bg-brand-orange text-white" },
  CHASER: { name: "Chaser", ring: "border-brand-pink", chip: "bg-brand-pink text-white" },
  PROOF: { name: "Proof", ring: "border-navy", chip: "bg-navy text-white" },
  PAYMENT: { name: "Payment", ring: "border-brand-yellow", chip: "bg-brand-yellow text-navy" },
  CLOCK: { name: "Chaser · reminder", ring: "border-brand-pink", chip: "bg-brand-pink-soft text-brand-pink" },
};
const CONF: Record<string, { label: string; tone: "green" | "amber" | "grey" }> = {
  HIGH: { label: "Confidence: High", tone: "green" },
  MEDIUM: { label: "Confidence: Medium", tone: "amber" },
  NOT_SURE: { label: "Confidence: Not sure", tone: "grey" },
};
const time = (at: string) => new Date(at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

function Bubble({ m }: { m: RoomMessage }) {
  if (m.party === "AGENT") {
    const a = AGENT[m.agent ?? "CHASER"];
    return (
      <div className="flex justify-center">
        <div className={clsx("w-full max-w-[640px] rounded-2xl border-l-4 bg-white/95 px-4 py-3 shadow-[0_6px_20px_rgba(16,24,40,0.08)] backdrop-blur", a.ring)}>
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className={clsx("rounded-full px-2 py-0.5 font-semibold", a.chip)}>{a.name}</span>
            <span className="text-muted">{m.toGroup ? "said in the group" : "in the app"}</span>
            {m.confidence ? <Badge tone={CONF[m.confidence].tone}>{CONF[m.confidence].label}</Badge> : null}
            <span className="ml-auto text-faint">{time(m.at)}</span>
          </div>
          <p className="mt-1.5 text-[14px] leading-snug text-ink">{m.body}</p>
          {m.reason ? (
            <p className="mt-1.5 rounded-lg bg-page px-2.5 py-1.5 text-[12.5px] leading-snug text-ink-2">
              <b className="text-ink">Why: </b>
              {m.reason}
            </p>
          ) : null}
          {m.flagId ? (
            <Link href={`/issues/${m.flagId}`} className="mt-1 inline-flex items-center gap-0.5 text-[12px] text-brand-blue hover:underline">
              Open the case <ChevronRight size={12} />
            </Link>
          ) : null}
        </div>
      </div>
    );
  }
  const ours = m.party === "OURS";
  return (
    <div className={clsx("flex", ours ? "justify-end" : "justify-start")}>
      <div className={clsx("max-w-[85%] px-3.5 py-2 sm:max-w-[70%] shadow-[0_2px_6px_rgba(16,24,40,0.08)]", ours ? "rounded-2xl rounded-br-md bg-[#D9FDD3]" : "rounded-2xl rounded-bl-md bg-white")}>
        <p className={clsx("text-[12px] font-semibold", ours ? "text-[#0e6e05]" : "text-brand-orange-dark")}>{m.sender}</p>
        {m.photoId ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={roomPhotoUrl(m.photoId)} alt="Photo sent in the group" className="my-1 max-h-56 rounded-lg object-cover" />
        ) : null}
        <p className="whitespace-pre-line break-words text-[14px] text-ink">{m.body}</p>
        <p className="mt-0.5 text-right text-[11px] text-muted">{time(m.at)}</p>
      </div>
    </div>
  );
}

export function RoomView() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: list } = useLive(getRooms, 5_000);
  const code = (params.get("c") ?? "XPRESSBEES").toUpperCase();
  const load = useCallback(() => getRoom(code), [code]);
  const { data: feed, refresh } = useLive(load, 4_000);
  const [sender, setSender] = useState("");
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const room = list?.rooms.find((r) => r.code === code);
  const people = [...(feed?.contacts ?? []).map((c) => c.name.replace(/\s*\(demo\)$/, "")), "Sakshi (D2C Logistics)"];
  const who = sender || people[0] || "Courier";

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [feed?.messages.length]);

  const onPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setPhoto(await shrinkPhoto(f).catch(() => null));
    e.target.value = "";
  };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || (!text.trim() && !photo)) return;
    setBusy(true);
    setErr(null);
    try {
      await postToRoom(code, { sender: who, text: text.trim(), photo: photo ?? undefined });
      setText("");
      setPhoto(null);
      await refresh();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[240px_minmax(0,1fr)_300px]">
      {/* Phone and tablet: the groups as chips above the chat. */}
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 xl:hidden">
        {(list?.rooms ?? []).map((r) => (
          <button key={r.code} onClick={() => router.replace(`/room?c=${r.code}`)} className={clsx("shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold", r.code === code ? "bg-[#0F7A45] text-white" : "bg-white text-ink-2 ring-1 ring-line")}>
            {r.name}
            {r.openCases ? <span className="ml-1 opacity-80">· {r.openCases}</span> : null}
          </button>
        ))}
      </div>
      <aside className="hidden rounded-3xl border border-line bg-white p-3 shadow-[0_4px_14px_rgba(16,24,40,0.05)] xl:block">
        <p className="px-2 pb-2 text-[12px] font-semibold uppercase tracking-wide text-faint">Courier groups</p>
        <ul className="space-y-0.5">
          {(list?.rooms ?? []).map((r) => (
            <li key={r.code}>
              <button onClick={() => router.replace(`/room?c=${r.code}`)} className={clsx("flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors duration-150", r.code === code ? "bg-brand-orange-soft ring-1 ring-brand-orange/20" : "hover:bg-page")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-ink">{r.name}</span>
                  <span className="block truncate text-[12px] text-muted">{r.last ? `${r.last.sender}: ${r.last.body}` : "No messages yet"}</span>
                </span>
                {r.openCases ? <span className="rounded-full bg-flag-red-soft px-1.5 text-[11px] font-semibold text-flag-red">{r.openCases}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="flex h-[calc(100vh-7rem)] min-h-[560px] min-w-0 flex-col overflow-hidden rounded-3xl border border-line shadow-[0_10px_30px_rgba(16,24,40,0.08)]">
        <header className="flex items-center gap-3 bg-gradient-to-r from-[#0F7A45] to-[#128C7E] px-5 py-3.5 text-white">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[16px] font-semibold">D2C × {room?.name ?? code}</h1>
            <p className="truncate text-[12px] text-white/80">Courier WhatsApp group · our team, the courier and the D2C Logistics agents</p>
          </div>
          {feed?.bridge ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-semibold">
              <motion.span className="size-2 rounded-full bg-[#7CFC9A]" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />
              <Radio size={13} /> Live WhatsApp
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-semibold" title="No WhatsApp number is linked: messages are posted from the panel below">
              Simulated group
            </span>
          )}
        </header>
        <div className="flex-1 space-y-3 overflow-y-auto bg-[#EFE7DC] bg-[radial-gradient(rgba(16,24,40,0.05)_1px,transparent_1px)] [background-size:18px_18px] px-4 py-5">
          {feed && !feed.messages.length ? (
            <div className="mx-auto mt-6 max-w-xl rounded-3xl bg-white/95 p-6 text-center shadow-[0_6px_20px_rgba(16,24,40,0.08)]">
              <ParcelJourney />
              <p className="mt-3 font-display text-[17px] font-bold text-navy">Watch the agents work</p>
              <p className="mt-1.5 text-[13px] text-ink-2">Play a short courier chat through the real agents, or post below as the courier or as our team.</p>
              <motion.button
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setErr(null);
                  try {
                    await playDemoChat();
                    await refresh();
                  } catch (x) {
                    setErr((x as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="mt-4 rounded-full bg-[#0F7A45] px-5 py-2 text-[13.5px] font-semibold text-white shadow-sm disabled:opacity-60"
              >
                {busy ? "Playing…" : "Play the demo chat"}
              </motion.button>
            </div>
          ) : null}
          <AnimatePresence initial={false}>
            {(feed?.messages ?? []).map((m) => (
              <motion.div
                key={m.id}
                layout="position"
                initial={{ opacity: 0, y: 14, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: "spring", stiffness: 380, damping: 30, delay: m.party === "AGENT" ? 0.15 : 0 }}
              >
                <Bubble m={m} />
              </motion.div>
            ))}
          </AnimatePresence>
          <AnimatePresence>
            {busy ? (
              <motion.div key="typing" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex justify-center">
                <span className="inline-flex items-center gap-2 rounded-full bg-white/90 px-3.5 py-1.5 text-[12.5px] text-ink-2 shadow-sm">
                  <span className="flex gap-1">
                    {[0, 1, 2].map((i) => (
                      <motion.span key={i} className="size-1.5 rounded-full bg-brand-orange" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1, repeat: Infinity, delay: i * 0.18 }} />
                    ))}
                  </span>
                  Agents are reading it…
                </span>
              </motion.div>
            ) : null}
          </AnimatePresence>
          <div ref={end} />
        </div>
        <form onSubmit={send} className="border-t border-line bg-white px-3 pb-3 pt-2">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className="text-muted">Post as</span>
            <select value={who} onChange={(e) => setSender(e.target.value)} className="h-8 rounded-lg border border-line px-2 text-[13px]">
              {people.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            {photo ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-green-soft px-2 py-0.5 text-[12px] text-[#0e6e05]">
                Photo added
                <button type="button" onClick={() => setPhoto(null)} aria-label="Remove photo">
                  <X size={12} />
                </button>
              </span>
            ) : null}
            {err ? <span className="font-medium text-flag-red">{err}</span> : null}
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-line py-1.5 pl-3 pr-1.5 focus-within:border-brand-blue">
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder='e.g. "pickup attempted, warehouse band tha"' className="h-9 flex-1 bg-transparent text-[14px] outline-none" />
            <label className="grid size-9 cursor-pointer place-items-center rounded-lg text-ink-2 hover:bg-page" aria-label="Add a photo">
              <Camera size={18} />
              <input type="file" accept="image/*" className="hidden" onChange={onPhoto} />
            </label>
            <motion.button whileTap={{ scale: 0.9 }} whileHover={{ scale: 1.05 }} disabled={busy || (!text.trim() && !photo)} className="grid size-10 place-items-center rounded-full bg-[#0F7A45] text-white shadow-sm disabled:bg-line" aria-label="Send">
              <Send size={17} />
            </motion.button>
          </div>
        </form>
      </motion.section>

      <aside className="min-w-0 space-y-4">
        <div className="rounded-3xl border border-line bg-white p-4 shadow-[0_4px_14px_rgba(16,24,40,0.05)]">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-faint">Open cases · {room?.name ?? code}</p>
          <ul className="mt-2 space-y-2">
            {(feed?.cases ?? []).slice(0, 8).map((c) => (
              <li key={c.id}>
                <Link href={`/issues/${c.id}`} className="block rounded-lg px-1 py-1 hover:bg-page">
                  <span className="block text-[13px] font-medium text-ink">{c.title}</span>
                  <span className="text-[12px] text-muted">
                    Waiting on {(c.waitingOn ?? "us").toLowerCase()}
                    {c.promiseAt ? ` · promised ${time(c.promiseAt)}` : ""}
                    {c.promisesBroken ? ` · ${c.promisesBroken} broken` : ""}
                  </span>
                </Link>
              </li>
            ))}
            {feed && !feed.cases.length ? <li className="text-[13px] text-muted">Nothing open.</li> : null}
          </ul>
        </div>
        <div className="rounded-3xl border border-line bg-white p-4 shadow-[0_4px_14px_rgba(16,24,40,0.05)]">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-faint">Incidents</p>
          <ul className="mt-2 space-y-2">
            {(feed?.incidents ?? []).map((i) => (
              <li key={i.id}>
                <Link href={`/incidents?i=${i.id}`} className="block rounded-lg px-1 py-1 hover:bg-page">
                  <span className="block text-[13px] font-medium text-ink">{i.title}</span>
                  <span className="text-[12px] text-muted">{i.status.toLowerCase()} · {i.parcels} parcels</span>
                </Link>
              </li>
            ))}
            {feed && !feed.incidents.length ? <li className="text-[13px] text-muted">None open.</li> : null}
          </ul>
        </div>
        {feed && !feed.bridge ? (
          <div className="rounded-3xl border border-[#0F7A45]/25 bg-[#EEF8F1] p-4 text-[12.5px] text-ink-2 shadow-[0_4px_14px_rgba(16,24,40,0.05)]">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-[#0F7A45]">Connect WhatsApp</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4">
              <li>Add a spare company number to each courier group, named like “D2C × {room?.name ?? "Xpressbees"}”.</li>
              <li>On a laptop, open the <b>bridge</b> folder of the code and run <b>start.cmd</b>.</li>
              <li>Scan the QR with that phone: WhatsApp → Linked devices.</li>
            </ol>
            <p className="mt-2">This room then shows <b>Live WhatsApp</b> and the agents reply in the real group. Until then, post from the panel below.</p>
          </div>
        ) : null}
        <div className="rounded-3xl border border-line bg-white p-4 shadow-[0_4px_14px_rgba(16,24,40,0.05)] text-[12.5px] text-ink-2">
          <p className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-faint">
            <ShieldCheck size={14} /> Guardrails
          </p>
          <p className="mt-2">The AI reads messages and photos and words the replies. Rules decide deadlines, whose turn it is and every action. Nothing is refunded or cancelled by an agent.</p>
        </div>
      </aside>
    </div>
  );
}
