import { ArrowRight, Building2, PackageSearch, Store, Truck, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui/logo";

export const metadata: Metadata = { title: "Welcome" };

const BUSINESS = [
  { href: "/login", icon: Building2, title: "Brand and team login", body: "Book and track shipments, pickups, issues, COD and reports. Work email and password." },
  { href: "/v/login", icon: Store, title: "Vendor login", body: "Get parcels ready, hand them over and answer pickup questions. Mobile number." },
  { href: "/p/login", icon: Truck, title: "Courier partner login", body: "See the cases waiting on you and reply with a name and a time. Mobile number." },
];

/** The front door: customers and businesses go different ways from the first click. */
export default function WelcomePage() {
  return (
    <div className="min-h-screen bg-page">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 pt-6">
        <Logo compact />
        <span className="flex gap-4">
          <Link href="/join" className="text-[13px] font-semibold text-brand-blue hover:underline">
            New brand? Ship with us
          </Link>
          <Link href="/track/help" className="text-[13px] font-semibold text-brand-blue hover:underline">
            Help with an order
          </Link>
        </span>
      </header>
      <main className="mx-auto max-w-5xl px-5 pb-16 pt-10">
        <h1 className="font-display text-[30px] font-bold leading-tight text-navy sm:text-[36px]">Who are you?</h1>
        <p className="mt-1.5 text-[15px] text-muted">Customers and businesses use different portals. Pick yours.</p>
        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1.25fr]">
          <Link href="/track" className="group flex flex-col rounded-[28px] bg-brand-orange p-7 text-white shadow-[0_20px_50px_rgba(31,79,209,0.18)] transition hover:-translate-y-0.5">
            <span className="grid size-12 place-items-center rounded-2xl bg-white/15">
              <UserRound size={24} />
            </span>
            <span className="mt-5 inline-block w-fit rounded-full bg-white/20 px-3 py-1 text-[11.5px] font-bold uppercase tracking-[0.14em]">Customer portal</span>
            <span className="mt-2 font-display text-[26px] font-bold leading-tight">I ordered something</span>
            <span className="mt-2 text-[15px] text-white/85">Track your order, fix your address or phone number, pick a delivery day, return an item or report a problem. No account needed.</span>
            <span className="mt-6 inline-flex h-12 w-fit items-center gap-2 rounded-2xl bg-brand-yellow px-5 text-[15px] font-bold text-navy">
              <PackageSearch size={18} /> Track my order <ArrowRight size={17} className="transition group-hover:translate-x-0.5" />
            </span>
          </Link>
          <section className="rounded-[28px] border border-line bg-white p-7">
            <span className="inline-block rounded-full bg-navy px-3 py-1 text-[11.5px] font-bold uppercase tracking-[0.14em] text-white">Business portal</span>
            <h2 className="mt-2 font-display text-[26px] font-bold leading-tight text-navy">I ship orders</h2>
            <p className="mt-2 text-[15px] text-muted">For brands, our team, vendors and courier partners. Book directly with the couriers, without an aggregator.</p>
            <ul className="mt-5 space-y-3">
              {BUSINESS.map(({ href, icon: Icon, title, body }) => (
                <li key={href}>
                  <Link href={href} className="group flex items-start gap-3.5 rounded-2xl border border-line p-4 transition hover:border-brand-blue hover:bg-page">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-page text-brand-blue">
                      <Icon size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
                        {title} <ArrowRight size={15} className="text-muted transition group-hover:translate-x-0.5" />
                      </span>
                      <span className="mt-0.5 block text-[13.5px] text-muted">{body}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <p className="mt-10 text-center text-[12px] text-faint">D2C Ecommerce India · Logistics</p>
      </main>
    </div>
  );
}
