"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Simple or full view. Simple (the default for anyone new) shows only what needs a person
 * and the columns needed to act; full shows every panel and column for the logistics team.
 * Kept on this device; every open screen changes at once.
 */
export type ViewMode = "simple" | "full";
const KEY = "d2c-view";
const EVENT = "d2c-view-change";

const read = (): ViewMode => {
  if (typeof window === "undefined") return "simple";
  return window.localStorage.getItem(KEY) === "full" ? "full" : "simple";
};
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};

export function useViewMode(): [ViewMode, (m: ViewMode) => void] {
  const mode = useSyncExternalStore(subscribe, read, () => "simple" as ViewMode);
  const set = useCallback((m: ViewMode) => {
    window.localStorage.setItem(KEY, m);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [mode, set];
}
