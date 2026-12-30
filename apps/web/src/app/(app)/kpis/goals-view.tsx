"use client";

import { HelpTip } from "@/components/ui/help-tip";
import clsx from "clsx";
import { Target } from "lucide-react";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/primitives";
import { answerSurvey, getGoals, getMe, getSurvey, setGoalTarget, type Goals, type KeyResult, type NpsBlock } from "@/lib/api";

const fmt = (v: number | null, unit: string) => (v === null ? "—" : `${v}${unit === "%" ? "%" : unit === "h" ? " h" : ""}`);
const scoreTone = (s: number | null) => (s === null ? "bg-page text-muted" : s >= 0.7 ? "bg-emerald-50 text-emerald-700" : s >= 0.4 ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700");

function Kr({ kr, admin, onSaved }: { kr: KeyResult; admin: boolean; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [target, setTarget] = useState(String(kr.target));
  const [owner, setOwner] = useState(kr.owner ?? "");
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setErr(null);
    try {
      await setGoalTarget(kr.key, Number(target), owner);
      setEdit(false);
      onSaved();
    } catch (e) {
      setErr(String(e));
    }
  };
  return (
    <li className="border-t border-line py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="min-w-0 flex-1 text-ink">{kr.label}</span>
        <span className="tabular-nums text-ink-2">
          now <b className="text-ink">{fmt(kr.value, kr.unit)}</b> · target {kr.better === "DOWN" ? "at most" : "at least"} {fmt(kr.target, kr.unit)}
        </span>
        <span className={clsx("rounded px-1.5 py-0.5 text-[12px] font-semibold tabular-nums", scoreTone(kr.score))} title="0 to 1 against the target; 0.7 or more is on track">
          {kr.score === null ? "no data" : kr.score.toFixed(2)}
        </span>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-muted">
        <span>{kr.owner ? `Owner: ${kr.owner}` : "No owner yet"}</span>
        {!kr.targetSet ? <span>· suggested target</span> : null}
        {admin && !edit ? (
          <button type="button" className="font-medium text-brand-blue hover:underline" onClick={() => setEdit(true)}>
            Set target
          </button>
        ) : null}
      </div>
      {edit ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
          <input aria-label="Target" className="h-9 w-24 rounded-lg border border-line px-2 tabular-nums" value={target} onChange={(e) => setTarget(e.target.value)} inputMode="decimal" />
          <input aria-label="Owner" className="h-9 w-44 rounded-lg border border-line px-2" placeholder="Owner (name)" value={owner} onChange={(e) => setOwner(e.target.value)} />
          <button type="button" className="h-9 rounded-full bg-ink px-4 font-semibold text-white" onClick={save}>
            Save
          </button>
          <button type="button" className="h-9 px-2 text-muted" onClick={() => setEdit(false)}>
            Cancel
          </button>
          {err ? <span className="text-red-700">{err}</span> : null}
        </div>
      ) : null}
    </li>
  );
}

function Nps({ title, n, hint }: { title: string; n: NpsBlock; hint: string }) {
  const bar = (x: number) => (n.answers ? `${Math.round((x / n.answers) * 100)}%` : "0%");
  return (
    <div>
      <p className="text-[12px] font-medium text-muted">{title}</p>
      <p className="mt-1 text-[24px] font-semibold tabular-nums text-ink">{n.nps === null ? "—" : n.nps}</p>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-page" aria-hidden>
        <div className="bg-emerald-500" style={{ width: bar(n.promoters) }} />
        <div className="bg-slate-300" style={{ width: bar(n.passives) }} />
        <div className="bg-red-500" style={{ width: bar(n.detractors) }} />
      </div>
      <p className="mt-1.5 text-[12px] text-muted">
        {n.promoters} would recommend · {n.passives} neutral · {n.detractors} would not · {n.answers} answers. {hint}
      </p>
    </div>
  );
}

/** N1: the monthly question to brand admins, shown once a month until answered. */
function Survey() {
  const [q, setQ] = useState<{ due: boolean; question: string } | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    getSurvey().then(setQ).catch(() => setQ(null));
  }, []);
  if (!q?.due && !done) return null;
  if (done) return <Card className="p-4 text-[13px] text-ink">{done}</Card>;
  return (
    <Card className="p-4">
      <p className="text-[13px] font-semibold text-ink">{q!.question}</p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Score 0 to 10">
        {Array.from({ length: 11 }, (_, i) => (
          <button key={i} type="button" role="radio" aria-checked={score === i} onClick={() => setScore(i)} className={clsx("h-9 w-9 rounded-lg border text-[13px] font-semibold tabular-nums", score === i ? "border-ink bg-ink text-white" : "border-line text-ink")}>
            {i}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <input className="h-9 min-w-0 flex-1 rounded-lg border border-line px-2 text-[13px]" placeholder="The one thing we should fix or keep (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="button" disabled={score === null} className="h-9 rounded-full bg-ink px-4 text-[13px] font-semibold text-white disabled:opacity-40" onClick={async () => setDone((await answerSurvey(score!, note)).message)}>
          Send
        </button>
      </div>
    </Card>
  );
}

/**
 * N2 + N1 + A6: what we are aiming for (objectives with key results and targets), whether
 * customers would recommend us, and first-attempt delivery by area type.
 */
export function GoalsView() {
  const [data, setData] = useState<Goals | null>(null);
  const [admin, setAdmin] = useState(false);
  const load = () => getGoals().then(setData).catch(() => setData(null));
  useEffect(() => {
    load();
    getMe().then((m) => setAdmin(m.role === "ADMIN")).catch(() => setAdmin(false));
  }, []);
  if (!data) return null;
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex items-center gap-2">
          <Target size={16} className="text-brand-blue" />
          <h3 className="flex items-center gap-1 text-[15px] font-semibold text-ink">Targets: what we are aiming for <HelpTip topic="goals" /></h3>
        </div>
        <p className="mb-2 mt-0.5 text-[12px] text-muted">{data.howScored}</p>
        <div className="space-y-4">
          {data.objectives.map((o) => (
            <div key={o.objective}>
              <div className="flex items-center justify-between">
                <p className="text-[13.5px] font-semibold text-ink">{o.objective}</p>
                <span className={clsx("rounded px-1.5 py-0.5 text-[12px] font-semibold tabular-nums", scoreTone(o.score))}>{o.score === null ? "—" : o.score.toFixed(2)}</span>
              </div>
              <ul>
                {o.keyResults.map((k) => (
                  <Kr key={k.key} kr={k} admin={admin} onSaved={load} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>
      {admin ? <Survey /> : null}
      <Card className="grid gap-5 p-5 md:grid-cols-2">
        <Nps title="Customers: would recommend the shop" n={data.nps.customers} hint="Asked after delivery." />
        <Nps title="Brands: would recommend D2C Logistics" n={data.nps.brand} hint="Asked once a month." />
        {data.nps.detractorNotes.length ? (
          <div className="md:col-span-2">
            <p className="text-[12px] font-medium text-muted">What unhappy customers said</p>
            <ul className="mt-1 space-y-1 text-[13px] text-ink-2">
              {data.nps.detractorNotes.map((d, i) => (
                <li key={i}>
                  “{d.note}” <span className="text-muted">({d.recommend}/10)</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>
      <Card className="p-5">
        <h3 className="text-[15px] font-semibold text-ink">Delivered on the first attempt, by area type</h3>
        <p className="mb-2 text-[12px] text-muted">Unplanned areas are harder to find, so their target is lower and the customer is promised one more day.</p>
        <ul className="space-y-1.5 text-[13px]">
          {data.zones.map((z) => (
            <li key={z.zone} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-1.5">
              <span className="text-ink">{z.label}</span>
              <span className="tabular-nums text-ink-2">
                <b className={clsx(z.met === false ? "text-red-700" : "text-ink")}>{z.firstAttemptPct === null ? "—" : `${z.firstAttemptPct}%`}</b> of {z.parcels} · target {z.target}% · promise {z.promiseHours} h
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
