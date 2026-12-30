"use client";

import { useEffect, useState } from "react";
import { type DemoLogins as Logins, getDemoLogins } from "@/lib/api";

const ROLE: Record<string, string> = { ADMIN: "Founder (admin)", OPS: "Operations", SUPPORT: "Support", FINANCE: "Finance", WAREHOUSE: "Warehouse" };

type Props =
  | { kind: "team"; onPick: (email: string, password: string) => void; tone?: "light" | "dark" }
  | { kind: "customer"; onPick: (orderNumber: string, phone: string) => void; tone?: "light" | "dark" }
  | { kind: "vendor" | "courier"; onPick: (phone: string) => void; tone?: "light" | "dark" };

/**
 * The demo sign-ins, so anyone shown the platform can try every portal without asking for details.
 * Comes from the API, which returns nothing once real SMS codes are on: it never shows on a live site.
 */
export function DemoLogins(props: Props) {
  const [d, setD] = useState<Logins | null>(null);
  useEffect(() => {
    getDemoLogins().then(setD).catch(() => setD(null));
  }, []);
  if (!d || !d.on) return null;
  const dark = props.tone === "dark";
  const box = dark ? "border-white/40 bg-white/10 text-white" : "border-brand-amber bg-brand-amber-soft text-ink";
  const chip = dark ? "bg-white text-navy" : "bg-white text-ink border border-line";

  let rows: { label: string; sub: string; pick: () => void }[] = [];
  if (props.kind === "team" && d.password) {
    const pw = d.password;
    rows = d.team.slice(0, 5).map((u) => ({ label: ROLE[u.role] ?? u.role, sub: u.email, pick: () => props.onPick(u.email, pw) }));
  } else if (props.kind === "customer" && d.customer) {
    const c = d.customer;
    rows = [{ label: `Order ${c.orderNumber}`, sub: `Mobile ${c.phone}`, pick: () => props.onPick(c.orderNumber, c.phone) }];
  } else if (props.kind === "vendor" && d.vendor) {
    const v = d.vendor;
    rows = [{ label: v.name, sub: `Mobile ${v.phone}`, pick: () => props.onPick(v.phone) }];
  } else if (props.kind === "courier" && d.courier) {
    const c = d.courier;
    rows = [{ label: `${c.name} (${c.courier})`, sub: `Mobile ${c.phone}`, pick: () => props.onPick(c.phone) }];
  }
  if (!rows.length) return null;

  return (
    <section aria-label="Demo sign-in" className={`mt-4 rounded-xl border border-dashed px-4 py-3 text-[13px] ${box}`}>
      <p className="font-semibold">Demo sign-in</p>
      <p className="mt-0.5">
        {props.kind === "team" ? <>Password for every demo account: <span className="font-mono font-bold">{d.password}</span>. </> : null}
        Tap one to fill it in; the code then shows on screen.
      </p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {rows.map((r) => (
          <li key={r.sub}>
            <button type="button" onClick={r.pick} className={`min-h-11 rounded-lg px-3 py-1.5 text-left ${chip}`}>
              <span className="block font-semibold">{r.label}</span>
              <span className="block text-[12px]">{r.sub}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
