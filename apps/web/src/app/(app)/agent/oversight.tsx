"use client";

import clsx from "clsx";
import { ShieldCheck } from "lucide-react";
import { useCallback, useState } from "react";
import { Card } from "@/components/ui/primitives";
import { type ApprovalCard, checkDecision, batchApproveLowRisk, decideAgent, getAgentDecisions, getAgentKpis, getApprovalCards, getToCheck, getTrackRecord, reverseDecision } from "@/lib/api";
import { formatINR } from "@/lib/format";
import { useLive } from "@/lib/use-live";

const MODE: Record<string, { label: string; cls: string }> = {
  AUTO: { label: "Does it", cls: "bg-brand-green-soft text-[#0e6e05]" },
  DRAFT: { label: "Drafts for you", cls: "bg-brand-amber-soft text-[#b54708]" },
  PERSON: { label: "Person only", cls: "bg-brand-blue-soft text-brand-blue" },
  TWO_PEOPLE: { label: "Two people", cls: "bg-flag-red/10 text-flag-red" },
};
const when = (at: string) => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * What the agents may do, what they did, and how often people agreed: approvals with the
 * evidence first, the digest, decisions picked for a check, each tool's record, the agents' numbers.
 */
export function Oversight() {
  const cards = useLive(getApprovalCards, 15_000);
  const track = useLive(getTrackRecord, 60_000);
  const kpis = useLive(getAgentKpis, 60_000);
  const toCheck = useLive(getToCheck, 30_000);
  const [page, setPage] = useState(1);
  const loadLog = useCallback(() => getAgentDecisions(page), [page]);
  const log = useLive(loadLog, 30_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const go = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg((e as Error).message);
    }
    await Promise.all([cards.refresh(), track.refresh(), toCheck.refresh(), log.refresh(), kpis.refresh()]);
    setBusy(null);
  };
  const Card_ = ({ a }: { a: ApprovalCard }) => (
    <li className="rounded-xl border border-line p-3">
      <ul className="space-y-1 text-[13px] text-ink">
        {a.evidence.length ? a.evidence.map((e) => <li key={e}>• {e}</li>) : <li className="text-muted">No evidence attached</li>}
      </ul>
      <p className="mt-2 text-[13.5px] font-semibold text-ink">{a.summary}</p>
      <p className="mt-1 text-[12px] text-muted">
        {a.tool}
        {a.confidence ? ` · confidence ${a.confidence.toLowerCase().replace("_", " ")}` : ""}
        {a.amount !== null ? ` · ${formatINR(a.amount)}` : ""}
        {a.rule ? ` · ${a.rule}` : ""}
      </p>
      {a.undo ? <p className="mt-0.5 text-[12px] text-muted">To undo: {a.undo}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button disabled={busy !== null} onClick={() => go(a.id, () => decideAgent(a.id, true))} className="rounded-lg bg-brand-green px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-50">
          {a.needs > 1 ? (a.approvedOnce ? "Second approval" : "First approval") : "Approve"}
        </button>
        <button
          disabled={busy !== null}
          onClick={() => {
            // L9: a refusal says why, so the agent's record and the next person can learn from it.
            const reason = window.prompt("Why not? (the agent's record keeps it)");
            if (!reason || reason.trim().length < 3) return;
            void go(a.id, () => decideAgent(a.id, false, reason.trim()));
          }}
          className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-medium text-ink-2 disabled:opacity-50"
        >
          No
        </button>
        {a.needs > 1 ? <span className="text-[12px] font-medium text-flag-red">Above ₹5,000: two different people approve</span> : null}
      </div>
    </li>
  );
  return (
    <div className="mt-6 space-y-5">
      <div className="flex items-center gap-2">
        <ShieldCheck size={18} className="text-brand-green" />
        <h2 className="font-display text-[19px] font-bold text-navy">Agent oversight</h2>
        <span className="text-[13px] text-muted">Every agent action has a risk mode, a log and a record.</span>
      </div>
      {msg ? <p className="rounded-lg bg-flag-red-soft px-3 py-2 text-[13px] font-medium text-flag-red">{msg}</p> : null}
      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="p-5">
          <h3 className="text-[15px] font-semibold text-ink">Waiting for your OK ({cards.data?.now.length ?? 0})</h3>
          {cards.data?.now.length ? <ul className="mt-3 space-y-2">{cards.data.now.map((a) => <Card_ key={a.id} a={a} />)}</ul> : <p className="mt-2 text-[13px] text-muted">Nothing waiting. When an agent wants to do something that changes money or a booking, it asks here first.</p>}
          {cards.data?.recent.length ? (
            <div className="mt-4 rounded-xl bg-page p-3">
              <p className="text-[13px] font-semibold text-ink">Just approved: change your mind within 10 minutes</p>
              <ul className="mt-2 space-y-2">
                {cards.data.recent.map((a) => (
                  <li key={a.id} className="text-[12.5px]">
                    <span className="text-ink">{a.summary}</span>
                    <span className="block text-muted">
                      {a.result ? `${a.result} · ` : ""}until {when(a.undoBy)}
                      {a.undo ? ` · To undo: ${a.undo}` : ""}
                    </span>
                    <button
                      disabled={busy !== null}
                      onClick={() => {
                        if (window.confirm(`Mark this as a mistake?${a.undo ? ` Then: ${a.undo}` : ""}`)) void go(`r${a.id}`, () => reverseDecision(a.decisionId));
                      }}
                      className="mt-1 rounded-lg border border-line bg-white px-2.5 py-1 font-semibold text-ink-2 disabled:opacity-50"
                    >
                      I changed my mind
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {cards.data?.digest.length ? (
            <details className="mt-4" open={cards.data.digest.some((a) => a.lowRisk)}>
              <summary className="cursor-pointer text-[13px] font-semibold text-ink-2">In the digest ({cards.data.digest.length}): more than one person should handle in an hour</summary>
              {(() => {
                const low = cards.data.digest.filter((a) => a.lowRisk);
                if (!low.length) return null;
                const total = low.reduce((n, a) => n + (a.amount ?? 0), 0);
                return (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-green bg-brand-green-soft px-3 py-2">
                    <p className="text-[13px] text-ink">
                      <b>{low.length}</b> low-risk item{low.length > 1 ? "s" : ""} (each under {formatINR(cards.data.lowRiskBelow ?? 50)}, {formatINR(total)} in all). Each is approved and logged on its own.
                    </p>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() =>
                        go("batch", async () => {
                          const r = await batchApproveLowRisk(low.map((a) => a.id));
                          setMsg(`Approved ${r.approved} of ${low.length}. Each has its own entry in the audit log (batch ${r.batchId}).`);
                        })
                      }
                      className="min-h-10 rounded-lg bg-brand-green px-3 text-[13px] font-semibold text-white disabled:opacity-50"
                    >
                      Batch approve low-risk (&lt; {formatINR(cards.data.lowRiskBelow ?? 50)})
                    </button>
                  </div>
                );
              })()}
              <ul className="mt-2 space-y-2">{cards.data.digest.map((a) => <Card_ key={a.id} a={a} />)}</ul>
            </details>
          ) : null}
        </Card>
        <Card className="p-5">
          <h3 className="text-[15px] font-semibold text-ink">Check these ({toCheck.data?.length ?? 0})</h3>
          <p className="text-[12.5px] text-muted">5% of the agents’ decisions, at least 20 a week per courier, picked for a person to check.</p>
          <ul className="mt-3 divide-y divide-line">
            {(toCheck.data ?? []).slice(0, 8).map((d) => (
              <li key={d.id} className="py-2 text-[13px]">
                <p className="text-ink">{d.why}</p>
                <p className="text-[12px] text-muted">{d.label} · {d.agent.toLowerCase()} · {when(d.createdAt)}</p>
                <div className="mt-1 flex gap-2">
                  <button disabled={busy !== null} onClick={() => go(d.id, () => checkDecision(d.id, true))} className="rounded-md border border-line px-2.5 py-1 text-[12px] font-semibold text-[#0e6e05]">Right</button>
                  <button disabled={busy !== null} onClick={() => go(d.id, () => checkDecision(d.id, false))} className="rounded-md border border-line px-2.5 py-1 text-[12px] font-semibold text-flag-red">Wrong</button>
                </div>
              </li>
            ))}
            {toCheck.data && !toCheck.data.length ? <li className="py-2 text-[13px] text-muted">Nothing to check right now.</li> : null}
          </ul>
        </Card>
      </div>

      <Card className="overflow-x-auto p-5">
        <h3 className="text-[15px] font-semibold text-ink">What each agent tool may do, and its record (last 14 days)</h3>
        <table className="mt-3 w-full min-w-[640px] text-left text-[13px]">
          <thead className="text-[12px] text-muted">
            <tr>
              <th className="py-1.5 pr-3 font-medium">Tool</th>
              <th className="py-1.5 pr-3 font-medium">Mode now</th>
              <th className="py-1.5 pr-3 font-medium">Record</th>
              <th className="py-1.5 font-medium">Why this mode</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {(track.data ?? []).map((t) => (
              <tr key={t.tool}>
                <td className="py-2 pr-3 text-ink">{t.label}</td>
                <td className="py-2 pr-3">
                  <span className={clsx("rounded-full px-2 py-0.5 text-[11.5px] font-semibold", MODE[t.modeNow]?.cls)}>{MODE[t.modeNow]?.label ?? t.modeNow}</span>
                </td>
                <td className="py-2 pr-3 text-ink-2">{t.text}</td>
                <td className="py-2 text-[12px] text-muted">{t.why.join(" · ") || (t.setMode === "AUTO" ? "Low risk, easy to undo" : t.setMode === "PERSON" ? "Changes money or a booking" : "Needs a look first")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {kpis.data ? (
        <Card className="overflow-x-auto p-5">
          <h3 className="text-[15px] font-semibold text-ink">The agents’ numbers (last {kpis.data.days} days)</h3>
          <p className="text-[12.5px] text-muted">
            {kpis.data.approvalsPerHour} approvals an hour on average{kpis.data.medianMinutesToApprove !== null ? ` · usually answered in ${kpis.data.medianMinutesToApprove} min` : ""}
          </p>
          <table className="mt-3 w-full min-w-[640px] text-left text-[13px]">
            <thead className="text-[12px] text-muted">
              <tr>
                {["Agent", "Decisions", "Did itself", "Drafted", "Stepped back", "Reversed by people", "Checks right"].map((h) => (
                  <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {kpis.data.agents.map((a) => (
                <tr key={a.agent}>
                  <td className="py-2 pr-3 font-medium text-ink">{a.agent.charAt(0) + a.agent.slice(1).toLowerCase()}</td>
                  <td className="py-2 pr-3">{a.decisions}</td>
                  <td className="py-2 pr-3">{a.autoPct}%</td>
                  <td className="py-2 pr-3">{a.draftedPct}%</td>
                  <td className="py-2 pr-3">{a.abstainPct}%</td>
                  <td className={clsx("py-2 pr-3", a.reversalPct > 10 ? "font-semibold text-flag-red" : "")}>{a.reversalPct}%</td>
                  <td className="py-2 pr-3">{a.checkedRightPct === null ? "–" : `${a.checkedRightPct}% of ${a.checked}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      <Card className="p-5">
        <h3 className="text-[15px] font-semibold text-ink">Decision log ({log.data?.total ?? 0})</h3>
        <ul className="mt-2 divide-y divide-line">
          {(log.data?.rows ?? []).map((d) => (
            <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 py-2 text-[13px]">
              <span className={clsx("rounded-full px-2 py-0.5 text-[11px] font-semibold", MODE[d.mode]?.cls)}>{d.outcome.toLowerCase()}</span>
              <span className="min-w-0 flex-1 text-ink">{d.why}</span>
              <span className="text-[12px] text-muted">{d.label} · {when(d.createdAt)}</span>
              {d.reversedAt ? <span className="text-[12px] font-medium text-flag-red">reversed</span> : d.outcome === "DONE" ? (
                <button disabled={busy !== null} onClick={() => go(d.id, () => reverseDecision(d.id))} className="text-[12px] font-medium text-brand-blue hover:underline">Mark wrong</button>
              ) : null}
            </li>
          ))}
        </ul>
        {log.data && log.data.pages > 1 ? (
          <div className="mt-2 flex items-center justify-end gap-2 text-[12.5px]">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border border-line px-2 py-1 disabled:opacity-40">Newer</button>
            <span>Page {page} of {log.data.pages}</span>
            <button disabled={page >= log.data.pages} onClick={() => setPage(page + 1)} className="rounded border border-line px-2 py-1 disabled:opacity-40">Older</button>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
