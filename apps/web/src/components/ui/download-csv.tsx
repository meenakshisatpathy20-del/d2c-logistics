"use client";

import { Download } from "lucide-react";

/** Rows to CSV in the browser: quotes escaped, and cells that start like a formula are made safe for Excel. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    let t = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+\-@]/.test(t)) t = `'${t}`;
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

/** M31: "Download CSV" on a list, from the rows on screen or from a server link (all pages). */
export function DownloadCsv({ name, rows, href }: { name: string; rows?: Record<string, unknown>[]; href?: string }) {
  const cls = "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-[12.5px] font-semibold text-ink-2 hover:border-brand-orange";
  if (href) {
    return (
      <a href={href} download className={cls}>
        <Download size={14} /> Download CSV
      </a>
    );
  }
  const save = () => {
    const blob = new Blob(["\ufeff" + toCsv(rows ?? [])], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <button type="button" onClick={save} disabled={!rows?.length} className={`${cls} disabled:opacity-50`}>
      <Download size={14} /> Download CSV
    </button>
  );
}
