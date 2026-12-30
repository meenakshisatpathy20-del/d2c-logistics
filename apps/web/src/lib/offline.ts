/**
 * Offline-resilient vendor screens: warehouses often have weak signal.
 *  - The last pickup list is kept on the phone (localStorage) and shown when the network is down.
 *  - A handover made offline is queued on the phone with the time it really happened, and sent in
 *    order as soon as the phone is back online (navigator.onLine / the "online" event).
 * Nothing secret is stored: only the day's pickup list and the handover details the vendor typed.
 */

export type Cached<T> = { data: T; savedAt: string };

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export function cacheSet<T>(key: string, data: T) {
  safe(() => localStorage.setItem(key, JSON.stringify({ data, savedAt: new Date().toISOString() } satisfies Cached<T>)), undefined);
}

export function cacheGet<T>(key: string): Cached<T> | null {
  return safe(() => {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Cached<T>) : null;
  }, null);
}

export type QueuedHandover = { id: string; pickupId: string; count: number; name: string; phone?: string; at: string; tries: number };

export const QUEUE_KEY = "d2c-vendor-handover-queue";
export const LIST_KEY = "d2c-vendor-today";
const QUEUE_EVENT = "d2c-queue-changed";

export function queued(): QueuedHandover[] {
  return safe(() => JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as QueuedHandover[], []);
}

function save(q: QueuedHandover[]) {
  safe(() => localStorage.setItem(QUEUE_KEY, JSON.stringify(q)), undefined);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(QUEUE_EVENT));
}

/** One handover per pickup waits at a time: a second save for the same pickup replaces the first. */
export function enqueueHandover(h: Omit<QueuedHandover, "id" | "tries" | "at"> & { at?: string }) {
  const item: QueuedHandover = { ...h, id: `${h.pickupId}:${Date.now()}`, at: h.at ?? new Date().toISOString(), tries: 0 };
  save([...queued().filter((x) => x.pickupId !== h.pickupId), item]);
  return item;
}

/** A network failure (no answer at all), as opposed to the server saying no. */
export const isNetworkError = (e: unknown) =>
  e instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false) || /\(5\d\d\)$/.test((e as Error)?.message ?? ""); // 502/503 while the server restarts: try again later

type FlushResult = { sent: number; refused: { item: QueuedHandover; reason: string }[]; left: number };
let flushing: Promise<FlushResult> | null = null;

/**
 * Sends what is waiting, oldest first. A network failure keeps the item for next time; an answer from
 * the server (sent, or refused because the pickup is already closed) takes it off the phone. One run at a time: the signal coming back can fire several
 * "online" events at once, and each handover must reach us exactly once. A call made while a run is
 * going on gets nothing new to report, so the "sent" note is shown once.
 */
export function flushHandovers(send: (h: QueuedHandover) => Promise<unknown>): Promise<FlushResult> {
  if (flushing) return flushing.then((r) => ({ sent: 0, refused: [], left: r.left }));
  flushing = runFlush(send).finally(() => {
    flushing = null;
  });
  return flushing;
}

async function runFlush(send: (h: QueuedHandover) => Promise<unknown>): Promise<FlushResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { sent: 0, refused: [], left: queued().length };
  let sent = 0;
  const refused: { item: QueuedHandover; reason: string }[] = [];
  for (const item of queued()) {
    try {
      await send(item);
      sent++;
      save(queued().filter((x) => x.id !== item.id));
    } catch (e) {
      if (isNetworkError(e)) {
        save(queued().map((x) => (x.id === item.id ? { ...x, tries: x.tries + 1 } : x)));
        break;
      }
      refused.push({ item, reason: (e as Error).message });
      save(queued().filter((x) => x.id !== item.id));
    }
  }
  return { sent, refused, left: queued().length };
}

/** Re-render when the queue changes in this tab or another one. */
export function onQueueChange(cb: () => void) {
  window.addEventListener(QUEUE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(QUEUE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}
