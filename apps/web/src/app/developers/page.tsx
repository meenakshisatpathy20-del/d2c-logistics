import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui/logo";

export const metadata: Metadata = { title: "API for your store" };

const SEND = `curl -X POST https://<your-d2c-address>/api/orders/inbound \\
  -H "Content-Type: application/json" \\
  -H "X-Api-Key: d2c_live_…" \\
  -d '{
    "orderNumber": "10234",
    "customerName": "Asha Verma",
    "customerPhone": "9876543210",
    "customerEmail": "asha@example.com",
    "addressLine": "Flat 4B, Sunrise Apartments, MG Road, near SBI ATM",
    "city": "Pune", "state": "Maharashtra", "pincode": "411001",
    "paymentMode": "COD",
    "orderValue": 1499,
    "weightGrams": 600,
    "warehouseCode": "WH01",
    "items": [{ "name": "Cotton kurta", "sku": "KRT-M-BLU", "qty": 1, "price": 1499 }]
  }'`;

const READ = `curl https://<your-d2c-address>/api/v1/orders/10234 \\
  -H "X-Api-Key: d2c_live_…"`;

const REPLY = `{
  "orderNumber": "10234",
  "status": "IN_TRANSIT",
  "paymentMode": "COD",
  "shipment": {
    "courier": "Delhivery",
    "awb": "1490…",
    "status": "IN_TRANSIT",
    "expectedDelivery": "2027-01-03T18:30:00.000Z",
    "attempts": 0,
    "events": [{ "status": "PICKED_UP", "at": "…", "place": "Pune hub" }]
  }
}`;

/** M29: how a brand's store or OMS talks to us. Plain steps first, then the exact requests. */
export default function DevelopersPage() {
  const code = "mt-2 overflow-x-auto rounded-xl bg-navy p-4 text-[12.5px] leading-relaxed text-white";
  return (
    <div className="min-h-screen bg-page">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-5 pt-6">
        <Logo compact />
        <Link href="/settings" className="text-[13px] font-semibold text-navy underline underline-offset-2">
          Settings → API key
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-8 px-5 pb-16 pt-8 text-[14.5px] text-ink-2">
        <div>
          <h1 className="font-display text-[30px] font-bold text-navy">API for your store</h1>
          <p className="mt-2">Send each new order to us the moment it is placed, and read its delivery status back into your own system.</p>
        </div>
        <section>
          <h2 className="text-[18px] font-bold text-ink">1. Make a key</h2>
          <p className="mt-1">An admin opens Settings and presses &ldquo;Make a key&rdquo;. Copy it then: it is shown only once. Making a new key stops the old one at once. Keep it on your server, never in a web page or app.</p>
        </section>
        <section>
          <h2 className="text-[18px] font-bold text-ink">2. Send an order</h2>
          <p className="mt-1">One request per order. Sending the same order number again updates it. Send <code>&quot;cancelled&quot;: true</code> to cancel it before it ships.</p>
          <pre className={code}>{SEND}</pre>
          <p className="mt-2 text-[13px]">We check the address and the return risk straight away. A weak address or a risky COD order is confirmed with the customer by SMS before it is booked.</p>
        </section>
        <section>
          <h2 className="text-[18px] font-bold text-ink">3. Read the delivery status</h2>
          <pre className={code}>{READ}</pre>
          <pre className={code}>{REPLY}</pre>
          <p className="mt-2 text-[13px]">
            <b>attempts</b> counts only the delivery attempts that stand: one the customer disputed and we could not prove does not count.
          </p>
        </section>
        <section>
          <h2 className="text-[18px] font-bold text-ink">Answers</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li><b>401</b>: the key is missing, wrong or replaced.</li>
            <li><b>400</b>: a field is wrong; the message names it.</li>
            <li><b>404</b>: no order with that number for your brand.</li>
            <li>Shopify stores can send orders with the Shopify order webhook instead: ask us and we set it up with you.</li>
          </ul>
        </section>
      </main>
    </div>
  );
}
