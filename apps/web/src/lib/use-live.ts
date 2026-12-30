"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SHIPMENTS_CHANGED } from "./api";

/**
 * Loads data, refreshes it on a timer and whenever a booking changes shipments,
 * so the screen stays current without anyone pressing refresh.
 */
export function useLive<T>(load: () => Promise<T>, everyMs = 30_000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep the latest loader in a ref: a caller may pass a new inline function on every render
  // (useLive(() => get(x))), and that must not restart the timer and fetch again in a loop.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  const refresh = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    // Start loading after the first paint; later refreshes run on a timer and on bookings.
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, everyMs);
    window.addEventListener(SHIPMENTS_CHANGED, refresh);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener(SHIPMENTS_CHANGED, refresh);
    };
  }, [refresh, everyMs]);

  return { data, error, refresh };
}
