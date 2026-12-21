import Link from "next/link";

/**
 * The strip at the top of every customer or business page, so nobody mixes them up:
 * sunny yellow for people who ordered something, black for brands, vendors and couriers.
 * The two portals meet only at the front page.
 */
export function PortalBar({ side }: { side: "customer" | "business" }) {
  const customer = side === "customer";
  return (
    <div className={customer ? "bg-brand-yellow text-navy" : "bg-navy text-white"}>
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2 text-[12.5px]">
        <p className="min-w-0 truncate">
          <b className="font-bold uppercase tracking-[0.12em]">{customer ? "Customer portal" : "Business portal"}</b>
          <span className={customer ? "hidden text-navy/70 sm:inline" : "hidden text-white/80 sm:inline"}> · {customer ? "for people who ordered something" : "for brands, vendors and courier partners"}</span>
        </p>
        <Link href="/welcome" className="shrink-0 font-semibold underline underline-offset-2">
          {customer ? "Not a customer?" : "Ordered something?"}
        </Link>
      </div>
    </div>
  );
}
