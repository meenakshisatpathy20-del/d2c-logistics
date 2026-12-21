import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui/logo";
import { PortalBar } from "@/components/ui/portal-bar";

export const metadata: Metadata = { title: "Help with your order" };

/** Plain answers for customers: what to tap, and what happens next. Nothing about how things run behind the scenes. */
const PROBLEMS = [
  { q: "Where is my order?", a: "Sign in with your mobile number to see all your orders and where each one is. Every courier update shows on the order." },
  { q: "My order is late", a: "Open the order and tap \"My order is late\". We ask the courier for the reason and a delivery date, and update you on the order." },
  { q: "I will not be home that day", a: "Tap \"Pick another delivery day\" before the parcel is out for delivery." },
  { q: "My address or landmark is wrong", a: "Tap \"Change the delivery address\" before the parcel is out for delivery. Add a landmark so the courier finds you." },
  { q: "The courier says they came, but nobody came", a: "Tap \"Nobody came to deliver\". We check it with the courier and arrange another attempt." },
  { q: "The delivery failed and I still want it", a: "Tap \"I still want it: deliver again\" and pick a day, so the parcel is not sent back." },
  { q: "It shows delivered, but I did not get it", a: "Tap \"Shows delivered, I did not get it\". We ask the courier for proof of delivery and sort it out with you." },
  { q: "It arrived damaged, opened or with items missing", a: "Tap \"Arrived damaged, opened or items missing\" and tell us what was wrong. Our team will ask for photos and arrange a replacement or refund." },
  { q: "I want to pay online instead of cash", a: "Tap \"Pay online instead of cash\". We send a payment link to your mobile number; once paid, the courier will not ask for cash." },
  { q: "I want to return it", a: `Tap "Return this order" within the return window and pick a reason. Once approved, the courier picks it up and your refund follows.` },
  { q: "Something else", a: "Tap \"Ask us something\". Our team replies on the order, so you do not need to call." },
];

export default function CustomerHelpPage() {
  return (
    <div className="min-h-screen bg-page pb-16">
      <PortalBar side="customer" />
      <header className="mx-auto flex max-w-xl items-center justify-between px-5 pb-2 pt-5">
        <Logo compact />
      </header>
      <main className="mx-auto max-w-xl px-5">
        <h1 className="mt-4 font-display text-[26px] font-bold leading-tight text-navy">Help with your order</h1>
        <p className="mt-1 text-[14.5px] text-muted">Everything is on your order page. No call or app needed: every request goes to our team, and you see the answer on the order.</p>
        <Link href="/track" className="mt-5 inline-flex h-12 items-center gap-2 rounded-2xl bg-brand-orange px-5 text-[15px] font-bold text-white">
          See my orders <ArrowRight size={17} />
        </Link>
        <ul className="mt-6 space-y-2.5">
          {PROBLEMS.map((p) => (
            <li key={p.q} className="rounded-2xl border border-line bg-white px-4 py-3.5">
              <p className="text-[15px] font-bold text-ink">{p.q}</p>
              <p className="mt-1 text-[14px] text-ink-2">{p.a}</p>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-center text-[12px] text-faint">Pay cash only to the courier, only on delivery. We never ask for an OTP or card details on a call.</p>
      </main>
    </div>
  );
}
