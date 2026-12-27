"use client";

import clsx from "clsx";
import { useViewMode } from "@/lib/view-mode";

/** Simple / Full switch in the top bar: new users start simple, the logistics team can see everything. */
export function ViewToggle() {
  const [mode, setMode] = useViewMode();
  return (
    <div role="group" aria-label="How much to show" className="hidden items-center rounded-full border border-line bg-white p-0.5 text-[12.5px] font-semibold lg:flex">
      {(["simple", "full"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => setMode(m)}
          title={m === "simple" ? "Only what needs you, fewer columns" : "Every panel and column"}
          className={clsx("h-9 rounded-full px-3.5 transition-colors", mode === m ? "bg-navy text-white" : "text-ink-2 hover:bg-page")}
        >
          {m === "simple" ? "Simple" : "Full"}
        </button>
      ))}
    </div>
  );
}
