# D2C Logistics

**Book, ship and track every order, with AI agents that do the follow-up: they chase couriers in WhatsApp, check excuses and payments, find the one cause behind many stuck parcels, and close a case only when the data proves it.**

Built and used by the D2C Ecommerce India team. Product owner: Meenakshi Satpathy.

## The problem

Indian D2C brands coordinate couriers in WhatsApp groups: AWB lists typed by hand, “gentle reminder” for days, “aligned for tomorrow” that nobody holds anyone to, “warehouse closed” excuses nobody checks, and “payment done” screenshots nobody verifies. Our own parcels sat 6 to 10 days unpicked; one order paid to a wrong QR, refunded the same day, still shipped.

## What the AI agents do

| Agent | Job | Where you see it |
| --- | --- | --- |
| **Triage** | Reads every group message and photo (Hindi or English), finds the AWBs, files the ask, promise or excuse on its case | Resolve Hub, Chat import |
| **Chaser** | Replies in the group, asks the named person for a time, holds them to it; “checking” does not stop the chase; two broken promises go to their manager | Resolve Hub |
| **Proof** | Checks a “warehouse closed” claim: the photo’s own time, the vendor’s hours, and what the photo shows. Closes cases only on a scan | Resolve Hub, the issue |
| **Payment** | Nothing ships until the money is in our own account and not refunded; catches wrong-QR “I paid” screenshots | Payments, Orders |
| **Incidents** | Many stuck parcels become one incident with a ranked cause and its evidence; a person approves one fix; the pickup scans decide Resolved or Escalated | Incidents |

**AI reads, code decides.** The AI reads messages, photos and screenshots and words the replies; plain rules decide deadlines, whose turn it is and every action, and show confidence as High, Medium or Not sure. No agent refunds money or cancels a paid order.

## Try it in 2 minutes

1. Sign in (see *Sign-in* below), open **Resolve Hub** → Xpressbees.
2. Post as *Sakshi Shaw D2c*: `kindly update on pickup <an AWB from Orders>`.
3. Post as the courier: `pickup attempted, warehouse band tha` with a photo. Triage files it, Proof checks it, Chaser answers in the group.
4. Open **Incidents** → *Load the demo scenario* → *Approve and run the fix* → *Demo courier: send the pickup scans*. It turns Resolved only when every parcel is scanned.
5. Open **Payments** → *Customer says I paid*, order `18910`: a wrong-QR payment is called out.

Live WhatsApp: run the bridge in `bridge/` with a spare company number (see `bridge/README.md`); without it the room shows **Simulated group** and messages are posted from the in-app panel.

## How it was built

The commit history shows what was built when.

| When | What |
| --- | --- |
| 14–27 Nov 2026 | The shipping platform: booking across 8 couriers, labels, pickups, tracking, issues with owners and promises, reminders and escalation, courier and vendor apps, courier scorecards |
| 26–27 Nov | Triage agent (reads courier WhatsApp chats) and Payment check (nothing ships unpaid) |
| 28 Nov | Walkthrough fixes; loopholes closed (no stalling the chase, no partial payment passing as full) |
| 29 Nov | Resolve Hub with the agents in the courier group; Chaser replies; Proof agent with photo checks; incidents with a ranked cause and a checked fix; WhatsApp bridge; AI team page; free Gemini AI option; Azure deploy; stable end-to-end tests |
| 30 Nov | New agent-first look (Mission control, AI spaces, Records); truth check: contradicting courier scans (e.g. return started, then delivered) hold the order with an owner instead of closing quietly; Customer Delivery Hub at `/track` (order number + mobile + one-time code: live status, pick another day, change address, report a fake attempt or not-received, ask us); automatic customer updates at booking, out for delivery, failed delivery, return and delivery |
| 1 Dec | COD reconciliation parcel by parcel: every delivered COD parcel must come back in the courier's payout within 7 days (`COD_REMIT_DAYS`); the payout file is matched by AWB, and late or short payouts open a money case on that courier that the agents chase; the WhatsApp agent answers courier questions (address, COD, weight, slot, vendor; the customer number only once the parcel is at the door) from our data |
| 2 Dec | J.A.R.V.I.S.: a 9 am briefing of what needs a person, ranked by the money at stake, in the app and as an SMS link, and on Mission control, or by asking "Jarvis, aaj kya atka hai?"; Courier Trust Score from promised times kept and broken; customers can ask to stop a return and have the parcel delivered again |
| 3 Dec | Payments: an order ships only on captured money (an authorised or pending payment never counts); one payment gateway failing becomes one incident with its cause, confidence and a working backup (or "checkout broken" when every gateway fails), the founder approves the switch, new payments prove it fixed or it is escalated, and the switch can be undone; Razorpay's signed webhook; money that reached us with no order opens a case for finance (create the order or refund, never automatic); the morning briefing in Hinglish |
| 4 Dec | Real time: orders arrive from the store the moment they are placed (Shopify signed webhook, or any store with a token), are never made twice, and open an issue at once if the phone, pin code or address is unusable; couriers push scans to their own webhook and they are applied at once with the same truth check, customer updates and flags as pulled scans; one-click booking of a received order; a go-live checklist in Settings showing what is live and what is still demo |
