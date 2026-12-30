"use client";

import clsx from "clsx";
import { BellRing, Clock, Handshake, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { type CaseStage, type IssueRow, type Party, waited } from "@/lib/api";

export const PARTY_TONE: Record<string, string> = {
  OURS: "bg-brand-orange-soft text-brand-orange-dark",
  COURIER: "bg-brand-blue-soft text-brand-blue",
  VENDOR: "bg-brand-amber-soft text-[#b54708]",
  CUSTOMER: "bg-brand-green-soft text-[#0e6e05]",
  SYSTEM: "bg-page text-ink-2",
};
export const PARTY_NAME: Record<string, string> = { OURS: "Us", COURIER: "Courier", VENDOR: "Vendor", CUSTOMER: "Customer", SYSTEM: "System" };

/** "Waiting on Courier · Rohit S. · 3 h 20 m": whose turn it is, by name, and for how long. */
export function WaitingOn({ party, person, minutes, compact = false }: { party: Party | string; person: string; minutes: number; compact?: boolean }) {
  const long = minutes >= 120;
  return (
    <span className={clsx("inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium", PARTY_TONE[party])}>
      <Clock size={12} className="shrink-0" />
      <span className="truncate">
        Waiting on {party === "OURS" ? "us" : PARTY_NAME[party].toLowerCase()}
        {!compact ? ` · ${person}` : ""} · <span className={clsx(long && "font-bold")}>{waited(minutes)}</span>
      </span>
    </span>
  );
}

export function IssueChips({ r }: { r: Pick<IssueRow, "reminders" | "promiseAt" | "promisesBroken" | "overdue" | "escalationLevel"> & Partial<Pick<IssueRow, "claimBy" | "claimDaysLeft">> }) {
  const claimDays = r.claimDaysLeft ?? null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {r.claimBy && claimDays !== null ? (
        <Chip tone={claimDays <= 2 ? "red" : "amber"} icon={<TriangleAlert size={11} />}>
          {claimDays < 0 ? "Claim window closed" : `Claim by ${new Date(r.claimBy).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}`}
        </Chip>
      ) : null}
      {r.promiseAt ? (
        <Chip tone="blue" icon={<Handshake size={11} />}>
          Promised {new Date(r.promiseAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", day: "numeric", month: "short" })}
        </Chip>
      ) : null}
      {r.reminders ? (
        <Chip tone="amber" icon={<BellRing size={11} />}>
          Ignored {r.reminders}×
        </Chip>
      ) : null}
      {r.promisesBroken ? (
        <Chip tone="red" icon={<TriangleAlert size={11} />}>
          {r.promisesBroken} broken promise{r.promisesBroken > 1 ? "s" : ""}
        </Chip>
      ) : null}
      {r.escalationLevel ? <Chip tone="red">Escalated</Chip> : null}
    </span>
  );
}

function Chip({ tone, icon, children }: { tone: "blue" | "amber" | "red"; icon?: React.ReactNode; children: React.ReactNode }) {
  const cls = { blue: "bg-brand-blue-soft text-brand-blue", amber: "bg-brand-amber-soft text-[#b54708]", red: "bg-flag-red-soft text-flag-red" }[tone];
  return <span className={clsx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold", cls)}>{icon}{children}</span>;
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** "₹4,500 held up · ₹1,500 COD · 3 days late": what the delay costs, in plain money. */
export function costText(c: IssueRow["cost"]): string | null {
  if (!c || (!c.value && !c.cod && !c.daysLate)) return null;
  return [
    c.value ? `${inr(c.value)} held up${c.parcels > 1 ? ` (${c.parcels} orders)` : ""}` : null,
    c.cod ? `${inr(c.cod)} COD` : null,
    c.daysLate ? `${c.daysLate} day${c.daysLate > 1 ? "s" : ""} late` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** One issue in a list: what, about what, whose turn, how long. */
/** Priority from the impact score: P1 is money or a customer at risk now. */
export const LEVEL: Record<"P1" | "P2" | "P3" | "P4", { label: string; cls: string }> = {
  P1: { label: "P1 · act now", cls: "bg-flag-red text-white" },
  P2: { label: "P2 · today", cls: "bg-brand-orange-soft text-brand-orange-dark" },
  P3: { label: "P3 · this week", cls: "bg-page text-ink-2" },
  P4: { label: "P4 · watching", cls: "bg-page text-muted" },
};
export const STAGE: Record<CaseStage, string> = {
  NEW: "New",
  TRIAGED: "Taken on",
  UNDER_REVIEW: "Being worked",
  RESOLVED: "Solved",
  ACCEPTED: "Solved, confirmed right",
  CLOSED: "Closed",
};

export function LevelChip({ r }: { r: Pick<IssueRow, "impact" | "resolvedAt"> }) {
  if (!r.impact || r.resolvedAt) return null;
  const l = LEVEL[r.impact.level];
  return (
    <span title={r.impact.why} className={clsx("rounded-full px-2 py-0.5 text-[11.5px] font-semibold", l.cls)}>
      {l.label}
    </span>
  );
}

export function IssueLine({ r }: { r: IssueRow }) {
  return (
    <Link href={`/issues/${r.id}`} className="block px-4 py-3 transition-colors hover:bg-page/70">
      <div className="flex items-start gap-3">
        <span className={clsx("mt-1.5 size-2 shrink-0 rounded-full", r.resolvedAt ? "bg-brand-green" : r.severity === "critical" ? "bg-flag-red" : "bg-brand-amber")} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="text-[13.5px] font-semibold text-ink">{r.title}</span>
            <span className="text-xs text-muted">{r.owner ? `Owner: ${r.owner.name}` : "No owner yet"}</span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-muted sm:line-clamp-1">
            {r.about ? `${r.about.label} · ${r.about.sub} · ` : ""}
            {r.message}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {r.resolvedAt ? (
              <span className="rounded-full bg-brand-green-soft px-2 py-0.5 text-[12px] font-medium text-[#0e6e05]">
                Solved: {r.outcome}
                {r.faultParty && r.faultParty !== "NONE" ? ` · fault: ${PARTY_NAME[r.faultParty].toLowerCase()}` : ""}
              </span>
            ) : (
              <WaitingOn party={r.waitingOn} person={r.waitingPerson} minutes={r.waitedMinutes} />
            )}
            <LevelChip r={r} />
            {r.stage === "NEW" && !r.resolvedAt ? <span className="rounded-full border border-dashed border-line px-2 py-0.5 text-[11.5px] text-muted">Not taken on yet</span> : null}
            {r.incidentId && !r.resolvedAt ? (
              <span className="rounded-full bg-brand-blue-soft px-2 py-0.5 text-[11.5px] font-medium text-brand-blue">Part of an incident</span>
            ) : null}
            {r.verdict === "WRONG" ? <span className="rounded-full bg-flag-red/10 px-2 py-0.5 text-[11.5px] font-medium text-flag-red">Marked wrong</span> : null}
            {!r.resolvedAt ? <IssueChips r={r} /> : null}
            {!r.resolvedAt && costText(r.cost) ? <span className="text-[12px] font-medium text-ink-2">{costText(r.cost)}</span> : null}
          </div>
        </div>
      </div>
    </Link>
  );
}

/** A row in the inbox: the parcel's lead case, with its other open cases listed inside it. */
export function ParcelLine({ r }: { r: IssueRow }) {
  if (!r.alsoOpen?.length) return <IssueLine r={r} />;
  return (
    <div>
      <IssueLine r={r} />
      <ul className="-mt-1 space-y-1 pb-3 pl-9 pr-4">
        {r.alsoOpen.map((o) => (
          <li key={o.id}>
            <Link href={`/issues/${o.id}`} className="flex flex-wrap items-baseline gap-x-2 rounded-md border border-line bg-page/50 px-2.5 py-1.5 text-[12.5px] hover:bg-page">
              <span className="text-muted">Same parcel:</span>
              <span className="font-medium text-ink">{o.title}</span>
              <span className="text-muted">· waiting on {o.waitingOnLabel.toLowerCase()}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
