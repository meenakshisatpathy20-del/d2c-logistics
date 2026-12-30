"use client";

import clsx from "clsx";
import { Gauge } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { getKpis, type QualityRow } from "@/lib/api";
import { useLive } from "@/lib/use-live";
import { EvidenceView } from "./evidence-view";
import { GoalsView } from "./goals-view";

const tone = (score: number) => (score >= 90 ? "text-emerald-700 bg-emerald-50" : score >= 75 ? "text-amber-700 bg-amber-50" : "text-red-700 bg-red-50");
const hrs = (h: number | null) => (h === null ? "—" : h < 1 ? `${Math.round(h * 60)} min` : `${h} h`);

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card className="p-4">
      <p className="text-[12px] font-medium text-muted">{label}</p>
      <p className="mt-1 text-[24px] font-semibold text-ink tabular-nums">{value}</p>
      <p className="mt-1 text-[12px] text-muted">{hint}</p>
    </Card>
  );
}

function Quality({ rows }: { rows: QualityRow[] }) {
  if (!rows.length) return <p className="text-[13px] text-muted">No courier scans this week yet.</p>;
  return (
    <table className="w-full text-[13px]">
      <thead className="text-left text-muted">
        <tr>
          <th className="py-1.5 font-medium">Courier</th>
          <th className="font-medium">Score</th>
          <th className="font-medium">Scans</th>
          <th className="font-medium">Late</th>
          <th className="font-medium">Sent twice</th>
          <th className="font-medium">Can’t be right</th>
          <th className="font-medium">Unreadable</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.courierCode} className="border-t border-line">
            <td className="py-1.5 text-ink">{r.courier}</td>
            <td><span className={clsx("rounded px-1.5 py-0.5 font-semibold tabular-nums", tone(r.score))}>{r.score}</span></td>
            <td className="tabular-nums">{r.scans}</td>
            <td className="tabular-nums">{r.latePct}%</td>
            <td className="tabular-nums">{r.duplicatePct}%</td>
            <td className="tabular-nums">{r.contradictoryPct}%</td>
            <td className="tabular-nums">{r.unreadablePct}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The numbers that say whether the platform is doing its job: are courier scans good enough to
 * trust, are cases right, how fast people act, and how often agents are overruled.
 */
export function KpiView() {
  const { data, error } = useLive(getKpis, 60_000);
  if (error) return <p className="p-6 text-[13px] text-red-700">{String(error)}</p>;
  if (!data) return <p className="p-6 text-[13px] text-muted">Loading…</p>;
  const b = data.backlog;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Gauge size={18} className="text-brand-blue" />
        <h2 className="text-[17px] font-semibold text-ink">Is it working? Last {data.days} days</h2>
      </div>
      <GoalsView />
      <EvidenceView />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Cases that were right" value={data.casePrecisionPct === null ? "—" : `${data.casePrecisionPct}%`} hint={`${data.casesJudged} judged by a person`} />
        <Tile label="Time to take a case on" value={hrs(data.medianHoursToAcknowledge)} hint="Half of cases are taken on faster" />
        <Tile label="Time to fix a case" value={hrs(data.medianHoursToResolve)} hint="Half of cases are closed faster" />
        <Tile label="Cases reopened" value={String(data.repeats)} hint="Closed too early, came back" />
        <Tile label="Agent overruled" value={data.agentReversalPct === null ? "—" : `${data.agentReversalPct}%`} hint="Agent actions a person undid or marked wrong" />
        <Tile label="Approvals per hour" value={String(data.approvalsPerHour)} hint="Agent asks a person had to answer" />
        <Tile label="Open cases" value={String(b.total)} hint={`${b.under1d} today · ${b.d1to3} 1–3 days · ${b.d3to7} 3–7 days · ${b.over7d} older`} />
        <Tile label="Incidents" value={String(data.incidentsByCause.reduce((a, x) => a + x.count, 0))} hint="Many parcels, one cause" />
      </div>
      <Card className="p-5">
        <h3 className="text-[15px] font-semibold text-ink">Courier data quality this week</h3>
        <p className="mb-3 text-[12px] text-muted">{data.definitions.dataQuality}. Lowest first.</p>
        <Quality rows={data.dataQuality} />
      </Card>
      <Card className="p-5">
        <h3 className="mb-3 text-[15px] font-semibold text-ink">Incidents by cause</h3>
        {data.incidentsByCause.length ? (
          <ul className="space-y-1.5 text-[13px]">
            {data.incidentsByCause.map((i) => (
              <li key={`${i.kind}:${i.cause}`} className="flex justify-between border-b border-line pb-1.5">
                <span className="text-ink">{i.cause}</span>
                <span className="tabular-nums text-muted">{i.count}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted">No incidents in this time.</p>
        )}
      </Card>
    </div>
  );
}
