import { ArrowLeft, Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui/logo";
import { PortalBar } from "@/components/ui/portal-bar";

export const metadata: Metadata = { title: "How to use" };

type Guide = { id: string; who: string; where: string; steps: string[] };

/** One short guide per person, with the daily jobs in the order they happen. */
const GUIDES: Guide[] = [
  {
    id: "team",
    who: "Ops team",
    where: "Business portal → Brand and team login",
    steps: [
      "Orders: new store orders arrive by themselves. Open one, check the payment, pick a courier (the recommended one is first, with its price and pickup score) and book. The label and manifest print from the same screen.",
      "Pickups: shows every slot for the day. A courier that misses a slot or ignores reminders has its parcels moved to another courier automatically.",
      "Courier groups: the WhatsApp group for each courier. The agents ask for pickups, send reminders and read replies. You only step in when a case says it is our turn.",
      "Issues: every problem has an owner and says who it is waiting on. Log a call or a reply from here; promises are held to their time.",
      "Returns: approve a return, book its pickup, check it at the warehouse. Damaged or empty returns become a claim on the courier.",
    ],
  },
  {
    id: "finance",
    who: "Finance",
    where: "Business portal → Brand and team login → Money",
    steps: [
      "COD payouts: what each courier collected and paid, parcel by parcel. Short or late payments are chased as issues.",
      "Payment check: orders paid to a wrong QR or refunded are held before shipping.",
      "Weight overcharges: parcels where the courier billed more weight than we shipped, with what was won back.",
      "Shipping wallet: brands that ship on our contracts top up here; each booking takes its freight from the wallet.",
      "Refunds are never automatic: finance approves each one.",
    ],
  },
  {
    id: "founder",
    who: "Founder",
    where: "Business portal → Home",
    steps: [
      "Home shows what needs you today, the money at risk and what the agents did.",
      "Reports: the 9 pm summary, courier scorecards, money lost to returns (and what the reattempts saved), and what open problems cost per courier.",
      "Is it working?: the targets you set (first-attempt delivery, RTO, COD on time, fix time, NPS), each scored 0 to 1 with an owner; 0.7 or more is on track.",
      "Ask AI: type a question like \"what is pending today?\" and get the answer from live data.",
      "Settings: team, warehouses and vendor contacts, couriers on or off, courier contacts for the groups.",
    ],
  },
  {
    id: "vendor",
    who: "Vendor (warehouse)",
    where: "Business portal → Vendor login (mobile number)",
    steps: [
      "See today's parcels to pack and the pickup time for each courier.",
      "Mark parcels packed, with a photo, so a \"not ready\" excuse can be checked.",
      "When the executive takes the parcels, tap \"Handed to the pickup executive\" and enter how many and who took them. If no pickup scan follows in 3 hours, we chase the courier with this proof.",
      "If the courier's tracking says picked up but the parcel is still with you, tap \"Courier scanned it, but it is still with us\" on that parcel.",
      "Answer questions from our team, like whether the shop was open.",
    ],
  },
  {
    id: "courier",
    who: "Courier partner",
    where: "Business portal → Courier partner login (mobile number)",
    steps: [
      "See the cases waiting on you, oldest first.",
      "Reply in one tap: give a time, it's done, parcels not ready, warehouse closed, or a message.",
      "In the WhatsApp group you can answer a numbered list by number, for example \"1 - Ramesh 4 pm, 2 - delivered\".",
    ],
  },
  {
    id: "customer",
    who: "Customer",
    where: "Customer portal → Track my order (no account)",
    steps: [
      "Enter just the mobile number and the code sent by SMS to see every order on it (or one order number and the mobile number).",
      "See where the parcel is, change the address, pick another delivery day, or say nobody came.",
      "Report a late, missing or damaged parcel, ask to pay online instead of cash, ask for a return, or ask a question. Each request reaches our team as an issue, and the customer sees its status on the order.",
      "Customers never see our side: no courier chats, cases, agents or courier money. Their own help page is /track/help.",
    ],
  },
];

/** The standard shipping-platform features, where each is here, and what we do on top. */
const STANDARD: { feature: string; here: string; better: string }[] = [
  { feature: "Compare courier rates and book", here: "Orders → book; Rate calculator", better: "Booked directly with the courier, no aggregator fee. The recommended courier is picked from our own pickup and delivery record." },
  { feature: "Labels and manifest", here: "Orders → label and manifest", better: "Printed straight from the order; packing proof photo kept with it." },
  { feature: "Pickup requests", here: "Pickups; Courier groups", better: "Agents ask in the courier's WhatsApp group, remind every 2 hours, escalate to the manager, and move parcels to another courier when ignored." },
  { feature: "Tracking page for customers", here: "Customer portal (/track or /t)", better: "Customers see all their orders with one mobile number, fix the address, pick a day, report late, fake attempt, missing or damaged parcels, ask to pay online, and see each answer there." },
  { feature: "NDR handling", here: "Issues → Delivery & NDR; Customer portal", better: "The customer is asked before a parcel goes back (RTO), so fewer returns." },
  { feature: "RTO", here: "Orders → Returning; Returns", better: "Returns checked at the warehouse; damaged, wrong or empty ones become a courier claim." },
  { feature: "COD remittance", here: "Money → COD payouts", better: "Matched parcel by parcel; short and late payments chased automatically." },
  { feature: "Weight disputes", here: "Money → Weight overcharges", better: "Our packed weight is kept as proof; overcharges disputed and tracked to the refund." },
  { feature: "Wallet and invoices", here: "Money → Shipping wallet", better: "No booking block over someone else's invoice: we pay couriers directly." },
  { feature: "Store order sync", here: "Orders (arrive by themselves)", better: "Payment checked before shipping: wrong-QR and refunded orders are held." },
  { feature: "Support tickets", here: "Issues", better: "Every problem has an owner, a clock and a promise; nothing waits on an email reply." },
  { feature: "Reports", here: "Reports; Home", better: "Courier scorecards from real results, the cost of open problems, and a 9 pm summary." },
];

/** N3: who each portal is for: what they need, what they fear, and the job they hire us for. */
const PERSONAS: { who: string; portal: string; job: string; goal: string; worry: string }[] = [
  { who: "Founder", portal: "Business portal", job: "When I look at the business, I want to see the money lost to returns and slow couriers, so I can decide where to cut.", goal: "Lower RTO and shipping cost per delivered order", worry: "Cash stuck with couriers, returns eating the margin" },
  { who: "Logistics lead (ops)", portal: "Business portal", job: "When a parcel is stuck, I want to know whose turn it is and chase once, so nothing waits on me.", goal: "Every problem closed before the customer calls", worry: "Chasing couriers on WhatsApp all day" },
  { who: "Finance", portal: "Business portal", job: "When a courier pays COD, I want every parcel matched, so short and late money is claimed.", goal: "All COD received on time", worry: "Money missing with no proof to claim it" },
  { who: "Vendor (warehouse)", portal: "Vendor link", job: "When the courier comes, I want one list of what to hand over, so pickups are not missed.", goal: "Packed on time, handed over once", worry: "Blamed for a missed pickup" },
  { who: "Courier lead", portal: "Courier link", job: "When the brand asks something, I want one list of what is on my turn, so I answer and move on.", goal: "Fewer cases, fair scorecard", worry: "Disputes without proof" },
  { who: "Customer", portal: "Order page", job: "When I am waiting for a parcel, I want to know when it comes and change it myself, so I do not miss it.", goal: "Get the parcel the first time", worry: "Nobody comes, or cash at the door without warning" },
];

export default function HelpPage() {
  return (
    <div className="min-h-screen bg-page">
      <PortalBar side="business" />
      <header className="mx-auto flex max-w-4xl items-center justify-between px-5 pt-6">
        <Logo compact />
        <Link href="/" className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-blue hover:underline">
          <ArrowLeft size={14} /> Back to the app
        </Link>
      </header>
      <main className="mx-auto max-w-4xl px-5 pb-16 pt-8">
        <h1 className="font-display text-[30px] font-bold leading-tight text-navy">How to use D2C Logistics</h1>
        <p className="mt-1.5 text-[15px] text-muted">
          A shipping platform for every Indian e-commerce brand: book directly with couriers, with every standard feature and the tools aggregators do not have. Find your role below.
        </p>
        <section aria-label="Why we exist" className="mt-5 rounded-3xl bg-navy p-6 text-white">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-white/70">Why we exist</p>
          <p className="mt-1 font-display text-[20px] font-bold leading-snug">
            So Indian brands stop losing money and customers to returns, fake delivery attempts and late COD, without paying an aggregator for it.
          </p>
          <p className="mt-2 text-[13.5px] text-white/80">
            Every feature answers one of three questions: did the parcel reach the customer the first time, did the money come back, and did anyone have to chase?
          </p>
        </section>
        <nav className="mt-5 flex flex-wrap gap-2">
          {GUIDES.map((g) => (
            <a key={g.id} href={`#${g.id}`} className="rounded-full border border-line bg-white px-3 py-1.5 text-[13px] font-semibold text-ink hover:border-brand-blue">
              {g.who}
            </a>
          ))}
          <a href="#who" className="rounded-full border border-line bg-white px-3 py-1.5 text-[13px] font-semibold text-ink hover:border-brand-blue">
            Who it is for
          </a>
          <a href="#features" className="rounded-full bg-navy px-3 py-1.5 text-[13px] font-semibold text-white">
            Every feature
          </a>
        </nav>

        <div className="mt-8 space-y-5">
          {GUIDES.map((g) => (
            <section key={g.id} id={g.id} className="scroll-mt-6 rounded-3xl border border-line bg-white p-6">
              <h2 className="font-display text-[20px] font-bold text-navy">{g.who}</h2>
              <p className="mt-0.5 text-[13px] font-semibold text-brand-blue">{g.where}</p>
              <ol className="mt-4 space-y-2.5">
                {g.steps.map((s, i) => (
                  <li key={i} className="flex gap-3 text-[14.5px] text-ink-2">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-page text-[12px] font-bold text-navy">{i + 1}</span>
                    <span>{s}</span>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>

        <section id="who" className="mt-10 scroll-mt-6">
          <h2 className="font-display text-[24px] font-bold text-navy">Who it is for</h2>
          <p className="mt-1 text-[14px] text-muted">Six people use D2C Logistics. Each has one job they need done, one goal and one worry.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {PERSONAS.map((p) => (
              <div key={p.who} className="rounded-2xl border border-line bg-white p-5">
                <p className="font-display text-[17px] font-bold text-navy">{p.who}</p>
                <p className="text-[12.5px] font-semibold text-brand-blue">{p.portal}</p>
                <p className="mt-2 text-[14px] italic text-ink-2">“{p.job}”</p>
                <p className="mt-2 text-[13px] text-ink-2"><b className="text-ink">Goal:</b> {p.goal}</p>
                <p className="text-[13px] text-ink-2"><b className="text-ink">Worry:</b> {p.worry}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="features" className="mt-10 scroll-mt-6">
          <h2 className="font-display text-[24px] font-bold text-navy">Every shipping feature, and more</h2>
          <p className="mt-1 text-[14.5px] text-muted">The standard features of a shipping platform, where each one is here, and what we do on top.</p>
          <div className="mt-4 overflow-x-auto rounded-3xl border border-line bg-white">
            <table className="w-full min-w-[640px] text-[13.5px]">
              <thead className="bg-page text-left text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-2.5">Feature</th>
                  <th className="px-4 py-2.5">Where it is here</th>
                  <th className="px-4 py-2.5">What we do better</th>
                </tr>
              </thead>
              <tbody>
                {STANDARD.map((r) => (
                  <tr key={r.feature} className="border-t border-line align-top">
                    <td className="px-4 py-3 font-semibold text-ink">
                      <span className="inline-flex items-start gap-1.5">
                        <Check size={15} className="mt-0.5 shrink-0 text-brand-green" /> {r.feature}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink-2">{r.here}</td>
                    <td className="px-4 py-3 text-ink-2">{r.better}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
