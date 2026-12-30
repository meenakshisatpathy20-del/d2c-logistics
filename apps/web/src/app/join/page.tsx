import type { Metadata } from "next";
import Link from "next/link";
import { BadgeIndianRupee, CalendarClock, PackageX, ShieldCheck, Smartphone, Truck } from "lucide-react";
import { Logo } from "@/components/ui/logo";
import { JoinForm } from "./join-form";

export const metadata: Metadata = { title: "Ship with us" };

/** N4: for a founder who has never heard of us. What it fixes, in their words, and one form. */
const FIXES = [
  { icon: PackageX, title: "Fewer parcels coming back", body: "Every order gets an address score and a return-risk score before it ships. Risky COD orders are confirmed with the customer first, and couriers are picked by their on-time record here, not just price." },
  { icon: BadgeIndianRupee, title: "Your COD money, on time", body: "Each COD parcel is matched to the courier's payout by AWB. A late or short payout opens a case on the courier with the parcels listed, and it is chased until the bank reference is in." },
  { icon: CalendarClock, title: "Customers who are home", body: "The evening before and on the morning of delivery, customers pick a time, keep the cash ready or pay online. A failed attempt they dispute does not count." },
  { icon: Truck, title: "Direct with couriers", body: "You book on your own courier contracts. No middleman's margin on every parcel, and you see each courier's real record on your lanes." },
  { icon: Smartphone, title: "Your brand, not ours", body: "Your customers track on a page with your logo and colour, in English or Hindi, with no app and no password." },
  { icon: ShieldCheck, title: "A person decides money", body: "Agents chase couriers and draft the next step. Refunds, cancellations and anything that moves money wait for one of your team to approve." },
];

export default function JoinPage() {
  return (
    <div className="min-h-screen bg-page">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 pt-6">
        <Logo compact />
        <Link href="/login" className="text-[13px] font-semibold text-navy underline underline-offset-2">
          Already shipping with us? Log in
        </Link>
      </header>
      <main className="mx-auto max-w-5xl px-5 pb-16 pt-10">
        <h1 className="max-w-3xl font-display text-[30px] font-bold leading-tight text-navy sm:text-[38px]">Ship direct with couriers. Get fewer returns and your COD money on time.</h1>
        <p className="mt-3 max-w-2xl text-[16px] text-muted">
          For Indian D2C brands sending 300 to 30,000 parcels a month who lose money on returns, late COD payouts and courier follow-ups on WhatsApp.
        </p>
        <div className="mt-8 grid gap-8 lg:grid-cols-[1.4fr_1fr]">
          <ul className="grid gap-4 sm:grid-cols-2">
            {FIXES.map((f) => {
              const Icon = f.icon;
              return (
                <li key={f.title} className="rounded-2xl border border-line bg-white p-5">
                  <Icon size={22} className="text-brand-orange" aria-hidden />
                  <h2 className="mt-2 text-[15.5px] font-bold text-ink">{f.title}</h2>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">{f.body}</p>
                </li>
              );
            })}
          </ul>
          <div>
            <JoinForm />
            <p className="mt-3 text-[12.5px] text-muted">We call you within one working day, look at last month&apos;s returns and COD with you, and set up your first warehouse and courier together.</p>
          </div>
        </div>
      </main>
    </div>
  );
}
