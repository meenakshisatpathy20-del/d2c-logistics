/**
 * Courier Trust Score: of the times a courier person gave a time ("by 4 pm",
 * "kal tak"), how often they kept it. Nobody remembers who keeps their word;
 * this turns every promise in the chat and the app into a number.
 */
export type PromiseEvent = { flagId: string; kind: string; at: Date; promiseAt: Date | null; actorName: string; actorParty: string };

export const personOf = (actorName: string) => actorName.replace(/\s*\((?:WhatsApp group|logged by[^)]*|[^)]*)\)\s*$/i, '').trim();

/** Each courier promise: kept, broken, or still pending (its time has not come). */
export function promiseResults(events: PromiseEvent[], resolvedAt: Date | null, now: Date) {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: { person: string; result: 'KEPT' | 'BROKEN' | 'PENDING' }[] = [];
  sorted.forEach((e, i) => {
    if (e.actorParty !== 'COURIER' || !e.promiseAt) return;
    const later = sorted.slice(i + 1);
    const broken = later.find((x) => x.kind === 'PROMISE_BROKEN');
    const nextPromise = later.find((x) => x.actorParty === 'COURIER' && x.promiseAt);
    // A broken-promise mark before their next promise belongs to this one.
    if (broken && (!nextPromise || broken.at <= nextPromise.at)) out.push({ person: personOf(e.actorName), result: 'BROKEN' });
    else if (resolvedAt || nextPromise || e.promiseAt <= now) out.push({ person: personOf(e.actorName), result: 'KEPT' });
    else out.push({ person: personOf(e.actorName), result: 'PENDING' });
  });
  return out;
}

/** 0–100, or null until there are at least 3 promises to judge by. */
export const trustScore = (kept: number, broken: number) => (kept + broken >= 3 ? Math.round((100 * kept) / (kept + broken)) : null);
