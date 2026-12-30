/**
 * J1: what each agent may do on its own. Every agent write goes through one of these named
 * tools; anything not listed is refused. The mode is set by risk:
 *  AUTO        low risk and easy to undo: the agent does it and logs it.
 *  DRAFT       the agent prepares it; a person sends it with one tap.
 *  PERSON      only a person can do it; the agent may only ask.
 *  TWO_PEOPLE  two different people approve (money above Rs 5,000).
 * Refunds and cancellations are PERSON only, always.
 */
export type Mode = 'AUTO' | 'DRAFT' | 'PERSON' | 'TWO_PEOPLE';
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NOT_SURE';

export type Tool = {
  label: string;
  mode: Mode;
  /** Below this the agent does not act: it hands the case to a person (J4, abstain). */
  minConfidence?: Confidence;
  /** Above this amount the mode becomes TWO_PEOPLE. */
  twoPeopleAbove?: number;
  /** What a person does to undo it, shown on the approval card. */
  undo: string;
  /** New tools start as DRAFT for 2 weeks from this date, whatever their mode (J8). */
  since?: string;
};

export const TOOLS: Record<string, Tool> = {
  open_case: { label: 'Open or update a case from a chat message', mode: 'AUTO', undo: 'Close the case as "Not a problem"' },
  reply_in_group: { label: 'Answer in the courier group, in a conversation', mode: 'AUTO', undo: 'Send a correction in the group' },
  chase_in_group: { label: 'Chase or remind in the courier group, unprompted', mode: 'AUTO', undo: 'Send a correction in the group' },
  set_waiting_on: { label: 'Say whose turn it is on a case', mode: 'AUTO', undo: 'Change the turn on the case' },
  close_case_not_ours: { label: 'Close a case about an AWB that is not ours', mode: 'AUTO', minConfidence: 'HIGH', undo: 'Reopen the case' },
  close_case_on_confirm: { label: 'Close a booking-change case when the courier confirms it', mode: 'AUTO', minConfidence: 'HIGH', undo: 'Reopen the case' },
  postpone_pickup: { label: 'Move a pickup when the vendor is closed', mode: 'AUTO', minConfidence: 'MEDIUM', undo: 'Book the pickup again for the old slot' },
  switch_courier: { label: 'Move a pickup to another courier', mode: 'PERSON', undo: 'Book the old courier again; the new booking is cancelled' },
  raise_claim: { label: 'Raise a money claim with the courier', mode: 'DRAFT', twoPeopleAbove: 5000, undo: 'Withdraw the claim in the courier group' },
  refund_customer: { label: 'Refund a customer', mode: 'PERSON', undo: 'Refunds cannot be undone' },
  cancel_order: { label: 'Cancel an order', mode: 'PERSON', undo: 'Book the order again' },
};

/**
 * Evidence audit: these limits are starting values, not proven ones. Each can be set per deployment
 * (env), and the oversight report (/api/evidence) shows what is really happening against each, so they
 * can be tuned from our own numbers.
 */
const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
export const BREAKER = { days: num('BREAKER_DAYS', 14), minDecisions: num('BREAKER_MIN_DECISIONS', 10), maxReversedShare: num('BREAKER_MAX_REVERSED', 0.1) };
export const NEW_TOOL_DAYS = 14;
export const APPROVALS_PER_PERSON_HOUR = num('APPROVALS_PER_PERSON_HOUR', 15);
export const SAMPLE_SHARE = num('SAMPLE_SHARE', 0.05);
export const SAMPLE_WEEK_MIN = 20;
export const GROUP_MESSAGES_PER_HOUR = num('GROUP_MESSAGES_PER_HOUR', 20);
/** Audit H6: every agent message to one group in an hour, replies included. Above this, a person approves each one. */
export const GROUP_ALL_PER_HOUR = num('GROUP_ALL_PER_HOUR', 40);

const RANK: Record<Confidence, number> = { NOT_SURE: 0, LOW: 1, MEDIUM: 2, HIGH: 3 };
export const sureEnough = (c: Confidence | null | undefined, min?: Confidence) => !min || RANK[c ?? 'NOT_SURE'] >= RANK[min];

/**
 * The mode a tool runs under right now: its own mode, raised to TWO_PEOPLE for big money,
 * held at DRAFT while it is new, and dropped to DRAFT by the circuit breaker (J6) when people
 * have reversed more than 1 in 10 of its recent decisions.
 */
export function modeNow(tool: Tool, o: { amount?: number | null; now: Date; reversed: number; decided: number; overLimit?: boolean }) {
  let mode: Mode = tool.mode;
  const why: string[] = [];
  if (tool.twoPeopleAbove && (o.amount ?? 0) > tool.twoPeopleAbove) {
    mode = 'TWO_PEOPLE';
    why.push(`above Rs ${tool.twoPeopleAbove.toLocaleString('en-IN')}, two people approve`);
  }
  if (mode === 'AUTO' && tool.since && o.now.getTime() - new Date(tool.since).getTime() < NEW_TOOL_DAYS * 86_400_000) {
    mode = 'DRAFT';
    why.push('new tool: a person checks it for its first 2 weeks');
  }
  if (mode === 'AUTO' && breakerOpen(o.reversed, o.decided)) {
    mode = 'DRAFT';
    why.push(`people reversed ${o.reversed} of its last ${o.decided} decisions, so it drafts until that improves`);
  }
  if (mode === 'AUTO' && o.overLimit) {
    mode = 'DRAFT';
    why.push('hourly message limit for this courier group reached');
  }
  return { mode, why };
}

export const breakerOpen = (reversed: number, decided: number) => decided >= BREAKER.minDecisions && reversed / decided > BREAKER.maxReversedShare;
