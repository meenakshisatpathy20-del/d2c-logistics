# Logistics research: what goes wrong and what we build (21 Dec)

Sources:
- Our courier WhatsApp group with the aggregator, 13 Nov to 17 Dec, read line by line.
- Seller reviews of Shiprocket, Delhivery and Velocity (Shopify app store, Capterra, Trustpilot).
- Press on D2C founders calling out shipping aggregators (Mint, NewsBytes).
- Industry RTO and COD data (ClickPost, Unicommerce, Shipway as quoted).

d2csale.com was down when checked (502), so it is not included.

## 1. Root causes from our own courier group

| # | What happened in the group | Root cause | Cost to us | Status in D2C Logistics |
|---|---|---|---|---|
| 1 | AWBs "ageing since 6 Nov", pickups pending 2–10 days, a pending-pickups CSV posted by hand every morning | Nobody owns the pickup after booking; the aggregator just forwards to the courier | Stranded orders, urgent customers waiting, business put "on hold" | Built: morning pickup list per vendor, watchdog on missed pickups (18 Dec) |
| 2 | "XB is having an issue from that location, cancel and book another courier" | A courier fails one lane for days; switching is manual and late | 3 days lost on an urgent order | **New: auto-switch courier for a stuck lane (23 Dec)** |
| 3 | "Pickup attempted but warehouse closed", "items not ready" SMS while boxes were ready | Fake pickup attempts; no proof from our side | Another day lost, our word against theirs | **New: vendor "Ready since" stamp; a "not ready" claim after it opens a case automatically (23 Dec)** |
| 4 | Scanned but not picked up; picked up but not scanned | No handover record | Parcels with no owner | Built: handover record and both watchdogs (18 Dec) |
| 5 | Executive asks the seller to drop at a far hub | Courier shortcut | Seller time, missed pickups | Built: far-drop reply in the group (18 Dec) |
| 6 | Customer paid online, label still said COD, the executive refused to deliver and harassed the customer; we asked for an RTO, the courier delivered anyway | Order changes after booking are never sent to the courier (the aggregator called it "expected behaviour") | Customer lost, money refunded, product lost | **Built today: COD-to-prepaid everywhere.** Next: track every RTO we ask for (22 Dec) |
| 7 | Order delivered without collecting COD (₹614) | No check that COD was collected on every delivery | Product and money lost, credit note fight | Built: COD reconciliation per order (1 Dec) |
| 8 | Parcel sent to RTO because contact details were missing | Booking allowed with incomplete details; no way for the customer to fix it | RTO freight both ways | Built: address check (16 Dec). Next: customer can change phone/address and it reaches the courier (22 Dec) |
| 9 | Pincode 560064 (central Bangalore) blocked, "embargo", nobody told us | Couriers switch pincodes off silently | Stuck parcel, RTO | **Next: embargo check before booking and auto fallback to another courier (23 Dec)** |
| 10 | Paid the invoice but booking stayed blocked; "some amounts wrongly charged"; "finance team on leave" | The aggregator holds our money and our booking access | Days with no shipping, overcharges | Removed: we pay couriers directly. **Next: courier invoice check before paying (24 Dec)** |
| 11 | No 5 kg rate card for Blue Dart on the portal | Rate cards hidden or partial | Cannot quote heavy parcels | **Next: rate cards per weight slab (23 Dec)** |
| 12 | RTO came back short; RTO came back damaged | No check when a return reaches the warehouse | Lost stock, no claim | **New: return receipt check with a claim (24 Dec)** |
| 13 | "Courier authentication failed" for BD Air at booking time | Courier API login expired with no warning | Urgent orders could not be booked | **New: daily courier connection check (24 Dec)** |
| 14 | Account manager left, the next one "seldom responds", WhatsApp down for a day, ticket button disappeared | Everything depends on one person and one channel | Hours of chasing by hand | Built: group autopilot, cases with owners and timers (13 Dec). Email fallback planned with the courier check |

## 2. What the market says (web)

- **Weight disputes**: the most cited complaint about aggregators. Disputes arrive 15–25 days after delivery, outside the 7-day window, and money is deducted before the dispute is settled.
- **Fake delivery and pickup attempts**: couriers mark "customer not available" or "shipper not available" without visiting (one seller had CCTV proof). Each one costs about ₹200 or more in RTO.
- **COD**: COD RTO runs at 25–39% against 3–5% for prepaid. Remittance takes 7–15 days, and deductions come without line items. Nearly every failed delivery left for 36 hours ends in RTO.
- **Support**: tickets get closed without a fix, and small brands are ignored in favour of big ones.
- **Changes after booking**: courier cannot be changed after pickup, and order edits are not synced. This matches what happened to us in row 6.

## 3. What even Shiprocket and Velocity do not do, and we build

1. **Order changes reach the courier.** Paid online means prepaid on the label and at the courier (built today). The same goes for phone and address changes (22 Dec).
2. **Every RTO we ask for is tracked.** If the courier delivers instead, or collects no cash, a claim opens with the chat as proof (22 Dec).
3. **Customer-confirmed failed deliveries.** When the courier says "customer not available", the customer is asked on the portal. A "nobody came" answer becomes a fake-attempt claim and a reattempt, and it counts against that courier's score for the pincode. Aggregators only forward the courier's reason. (22 Dec, with the NDR work.)
4. **Stuck lane, auto switch.** Two missed pickups from one location by the same courier: new orders from there go to the next best courier, and the stuck ones are offered for rebooking (23 Dec).
5. **Pickup proof from our side.** The vendor marks "Ready since 11:00". A "not ready" or "closed" claim after that opens a case against the courier automatically (23 Dec).
6. **Embargo fallback.** Before booking, we check the pincode against each courier's current embargo list and book the next courier instead of failing (23 Dec).
7. **Rate cards per weight slab**, visible for every courier, so every parcel size can be quoted (23 Dec).
8. **Courier invoice check.** Every line of a courier invoice is matched against our bookings, weights and rates before we pay. Disputed lines are held, never deducted first (24 Dec).
9. **Return receipt check.** When a return reaches the warehouse, the vendor counts items and notes damage against what was packed. A short or damaged return opens a claim (24 Dec).
10. **Courier connection check.** Each courier's API login is tested every morning, so a "courier authentication failed" error shows up before an urgent order needs that courier (24 Dec).
11. **Never blocked by a middleman.** No wallet and no "invoice overdue" lock: we book directly with each courier.

## 4. Remaining gaps from the research, now in the plan

These came up in the market research and the group, but were not yet on the list:

12. **Weight proof at packing.** The vendor records weight and size (with a photo) when packing. A courier weight charge that comes in later is disputed automatically with that proof, even after the courier's 7-day window. Nothing is deducted until a person settles it.
13. **COD payout tracking.** Every courier's COD remittance is matched line by line against delivered orders. Each deduction must have a reason, and late payouts are chased past the promised cycle (for example 7 days).
14. **Failed delivery acted on within hours.** Every failed delivery gets an action (customer asked, reattempt booked or return decided) well inside 36 hours, with a timer on each one, because nearly all of those left longer end in RTO.
15. **COD confirmation before dispatch.** Risky COD orders (new number, high value, high-RTO pincode) are confirmed by the customer, or offered a pay-online link, before packing.
16. **Email fallback.** When WhatsApp is down or a courier contact goes quiet, the same message and escalation go by email to that courier's contacts.
17. **Courier change after booking.** Before pickup, a stuck or blocked parcel can be moved to another courier in one step: cancel, rebook, new label.
18. **Cases are never closed without a fix.** A case closes only with an outcome and proof, and the person who raised it (team, vendor or customer) can reopen it.
19. **Equal service for small brands.** Every brand on the platform gets the same timers, autopilot and escalations, whatever its volume.

## 5. Build list for the rest of the week

- **22 Dec:** phone and address changes sent to the courier; every RTO we ask for tracked; customer-confirmed failed deliveries; failed-delivery timer (act within hours); COD confirmation before dispatch.
- **23 Dec:** pincode embargo fallback; rate cards per weight slab; stuck-lane auto switch; vendor "Ready since" stamp; one-step courier change before pickup.
- **24 Dec:** courier invoice check; weight proof at packing with auto dispute; COD payout tracking; return receipt check; daily courier connection check with email fallback; cases close only with an outcome and can be reopened.
- **25 Dec:** check every brand gets the same service; full walkthrough of every role, gaps fixed, live site restarted, final demo.
