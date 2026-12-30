# Why brands switch to D2C Logistics

What sellers complain about on the big shipping aggregators, and what we do about each one. The complaints come from public seller reviews (app-store reviews, review sites, consumer-complaint sites, founders in the press) and from our own courier and aggregator chats from 13 Nov to 29 Dec. Reviews are individual posts, so we use them for patterns, not numbers.

## Their weak points, our strong points

| What sellers complain about | What D2C Logistics does | Where it is |
|---|---|---|
| **Weight charges.** The courier bills a higher weight. The notice arrives weeks later, past the dispute window. Disputes are rejected even with photos, and the money is deducted before anyone decides. | The packed weight and packing photo are kept at booking. Every courier invoice is checked against them, with the rupee difference shown. A dispute is raised with the proof and tracked until the refund. Nothing is deducted without a case. | Money → Weight overcharges; Issues → Weight |
| **COD money is slow and unclear.** Payouts take 7–15 days, deductions come without line items, and payouts are held when a wallet goes negative. | COD is matched parcel by parcel, against every payout file. Short and late money opens a case and is chased. Cash vs agent UPI is shown separately, with overdue days. | Money → COD payouts |
| **Wallet deductions nobody can explain**, and refunds that never come when a seller leaves. | Every wallet entry is tied to an AWB and a reason. Refunds and credits are never automatic: a person approves each one, with their name on it. | Money → Shipping wallet |
| **Support tickets closed without a fix**, and bot replies. | Every problem has an owner, a clock and "whose turn it is". It cannot close without an outcome. Agents chase the courier in its WhatsApp group every 2 hours and escalate to the manager. | Issues; Courier groups |
| **Fake "customer not available" attempts.** | The customer says "nobody came" on the tracking page. That counts against the courier's scorecard, and the courier is asked for proof. The customer is asked before any parcel goes back. | Customer portal; Issues → Delivery |
| **Courier delivery failures.** The seller cannot see which courier fails where. | The recommended courier comes from our own delivery record for that pincode. A courier failing right now is not recommended, and a failed booking moves to the next courier. | Booking; Rates; Reports |
| **The platform goes down** and nobody can book (seen in our own chat on 24 Dec). | We book straight with each courier, so one company's outage does not stop shipping. | Booking |
| **Order edits after booking never reach the courier.** | Address and phone changes from the store go to the courier, and the customer can change them too. | Orders; Customer portal |
| **App errors.** | 266 end-to-end tests, 202 unit tests and phone-size browser tests with accessibility checks run on every change. | CI |

## Switching over is easy

1. **Setup** walks a new brand through five steps: brand and GST, pickup warehouse, store connection (Shopify, WooCommerce or the API), couriers, and a test parcel.
2. **Moving from another platform?** On the setup page, paste the orders already booked there. They are never booked twice, and a courier asking about one is told it was booked on the previous platform.
3. **Money saved:** enter what the previous platform charged per parcel (Reports). The money-saved report counts it from then on.

## Where we are not yet level

Be honest about these in a sales conversation:
- **Live couriers:** only Delhivery is live. Every other courier is set up in demo and goes live in about 1–2 days once its contract and API keys arrive.
- **Not built:** early COD (needs money set aside), international, same-day local, B2B cargo, and marketplace connections beyond Shopify, WooCommerce and the API.

## For customers

The tracking page needs no app and no password, just the mobile number and a code. It shows:
- every order on that number
- the expected date
- for COD orders, the cash to keep ready ("to the courier only")
- for prepaid orders, "Paid online: nothing to pay at the door"
- a Listen button, in English or Hindi

From there the customer can:
- pick another day
- fix the address or drop a map pin
- add another number
- pay online instead of cash
- say it is late, nobody came, not received or damaged

The answer to each request shows on the same page.
