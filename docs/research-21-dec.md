# D2C Logistics: logistics research and build plan (21 Dec)

**Goal.** D2C Logistics is a shipping platform Indian e-commerce brands can use directly with couriers, without an aggregator. It must solve two sets of problems:

- our own team's daily problems, as seen in the courier group;
- the problems every Indian D2C brand and its customers face, including the ones the aggregators leave unsolved.

## 1. How this research was done

| Source | What was read | Notes |
|---|---|---|
| Our courier WhatsApp group with the aggregator (13 Nov – 17 Dec 2026) | All 589 lines, message by message | Names of the aggregator's staff are left out |
| Seller reviews | Shopify app store, Trustpilot, Capterra, Amazon seller forum and TechEnclave threads on aggregators, Delhivery, Xpressbees, Shadowfax and Blue Dart | Unverified individual posts; used for patterns, not numbers |
| Press | Mint and NewsBytes on D2C founders calling out aggregators; Inc42, YourStory and Hindustan Times on the festive peak; Inc42 and YourStory on the Delhivery–Ecom Express deal | |
| Data and reports | National Consumer Helpline figures (Lok Sabha reply); ClickPost, Unicommerce and Shipway RTO and NDR data; Redseer festive data; YouGov delivery survey | Vendor figures marked as estimates |
| Rules | GST e-way bill rules; DPDP Act 2023 commentary; E-Commerce Rules 2020 (grievance timelines); an aggregator's merchant agreement (liability caps) | Check the official texts before legal use |
| Competitors | Aggregator A product pages and monthly updates; Aggregator B pages, blog and FAQ; NimbusPost, iThink Logistics and ClickPost comparisons | Mostly marketing; claims taken at face value |
| Brand sites | theoriginalknit.com (offers same-day delivery in Delhi, Gurgaon and Bangalore, ships abroad, sells personalised and gift items) | d2csale.com was down (502) on 20 and 21 Dec; d2cecommerce.in returned an empty page |

## 2. What D2C Logistics already does (so nothing is built twice)

- **Booking:**
  - direct courier booking (live Delhivery; others in demo);
  - courier chosen by price and our own delivery success per pincode;
  - address check with a customer fix link;
  - orders arrive in real time from Shopify and other stores;
  - an order ships only once its payment has been captured.
- **Pickups:**
  - morning pickup list per vendor;
  - handover record;
  - watchdogs for "picked but not scanned" and "scanned but not picked";
  - a reply in the group when an executive asks us to drop at a far hub.
- **Courier groups:**
  - agents in each courier's WhatsApp group (Triage, Chaser, Proof);
  - autopilot asks, reminders and escalations;
  - one numbered message per courier instead of a flood;
  - Courier Trust Score.
- **Money:**
  - COD reconciliation per parcel (7-day payout rule, short or late payouts open cases);
  - payment guard;
  - weight disputes with box size and packing photo;
  - Money saved report;
  - wallet billing for other brands;
  - COD-to-prepaid when the customer pays online (built today).
- **Returns:**
  - customer returns: requested, approved by a person, picked up, checked, refunded with a reference;
  - RTO parcels checked in at the warehouse, with claims for damaged, wrong or missing items.
- **Customers:**
  - portal with all orders on the mobile number;
  - self-service: late, not received, nobody came, damaged, pay online, another day, change address, return, ask us;
  - SMS updates at every step.
- **Team:**
  - 9 am briefing ranked by money at stake;
  - cases with owners, timers and proof;
  - truth check on contradicting scans.

## 3. Our own team's problems (root-cause analysis of the courier group)

| # | What happened | Root cause | Damage | Covered? |
|---|---|---|---|---|
| 1 | AWBs "ageing since 6 Nov"; a pending-pickups CSV posted by hand almost every morning for a month | Nobody owns the pickup after booking; the aggregator only forwards | Orders stranded 2–10 days; business put "on hold" twice | Yes (18 Dec) |
| 2 | "XB has an issue from that location, cancel and book another courier", 3 days after it was due | A courier fails one lane for days and switching is manual | An urgent order lost 3 days | **No → G** |
| 3 | "Warehouse was closed" on a Saturday; "items not ready" SMS while boxes were ready | Fake pickup attempts; we have no proof of our own | One more day lost per attempt | **No → H** |
| 4 | Scanned and not taken; taken and not scanned; executive "hideously takes photos" in the warehouse | No handover record | Parcels with no owner | Yes (18 Dec) |
| 5 | Executive asks the seller to come to a far location | Courier shortcut | Missed pickups for days | Yes (18 Dec) |
| 6 | Paid online, label still COD; the Blue Dart executive refused to deliver and harassed our customer; we asked for RTO, the courier delivered anyway; we had already refunded | Changes after booking never reach the courier (the aggregator called this "expected behaviour"); RTO instructions are not tracked; the executive has the customer's personal number | Customer harmed, money refunded, product lost | COD part: yes (today). **RTO tracking → B. Phone masking → F** |
| 7 | COD order delivered without collecting ₹614 | Collection not checked per parcel | Product and money lost | Yes (1 Dec) |
| 8 | RTO because "contact details are missing" | Booking allowed with incomplete details; the customer could not fix them | RTO both ways | Partly (6 Dec address check). **Phone/address change to courier → A** |
| 9 | Pincode 560064 (central Bangalore) blocked as "embargo" without notice | Couriers switch pincodes off silently | Parcel stuck, RTO | **No → I** |
| 10 | Invoice paid but booking still blocked; "some amounts are wrongly charged"; "finance team on leave" | The middleman holds our money and our booking access | Days without shipping; overcharges | We no longer use an aggregator. **But our own brand wallet (10 Dec) also stops booking at zero, the same flaw → S. Invoice check → N** |
| 11 | No 5 kg rate card for Blue Dart Standard or Air | Rate cards partial or hidden | Heavy parcels cannot be priced | **No → J** |
| 12 | RTO arrived short; RTO arrived damaged | No check on return | Lost stock | Yes (10 Dec check-in and claim). **Weight-based empty-box check → Q** |
| 13 | "Courier authentication failed" for BD Air while booking urgent orders | Courier login expired without warning | Urgent orders not booked | **No → P** |
| 14 | Account manager left; the next one "seldom responds"; WhatsApp down for a day; the "raise ticket" button disappeared | Everything depends on one person and one channel | Hours of chasing by hand | Partly (autopilot, cases). **Email fallback → P** |
| 15 | Order value ₹1,788 paid; "kindly adjust in the next cycle or issue a CN" | Credit notes are promised in chat and forgotten | Money never recovered | Partly (9 Dec "adjusted" asks for the credit note). **Claim deadline and recovery tracking → L** |

## 4. What Indian e-commerce faces (market research)

**Failed and fake deliveries**
- Non-delivery was the largest e-commerce complaint category at the National Consumer Helpline: 79,818 complaints in 2025, up from 47,525 in 2024. E-commerce made up about 29% of all NCH grievances.
- One big aggregator estimates that about 15% of failed deliveries are fake. No audited figure exists.
- Seller reviews of Xpressbees, Shadowfax, Blue Dart and Delhivery repeat the same claims: "customer not available", "premises closed" and "shipper not available" without a visit (one seller had CCTV proof). Each costs about ₹200 or more in RTO.
- A failed delivery left unresolved for 36 hours almost always ends in RTO (ClickPost).

**COD and RTO**
- COD RTO is about 25–39%, against 3–5% for prepaid (Shipway, ClickPost, Unicommerce). The festive peak reached 39%.
- Tier 3 pincodes see about 23.7% RTO, against 10.9% in metros.
- COD refusal causes 28–38% of returns.
- Incomplete or landmark-only addresses are the top RTO reason in Tier 2 and 3 (about 45% of RTO by one estimate). DIGIPIN, India Post's 10-character code for a 4 m square, is now available alongside the address.
- COD payouts take 7–15 days, with deductions that come without line items. Aggregators sell faster payouts for a fee: Aggregator A's is 0.99% to 5%, and Aggregator B claims T+1.

**Money taken first**
- Weight disputes are the top complaint about aggregators. Charges arrive 15–25 days after delivery, outside the 7-day window, and are deducted before the dispute is decided. Examples: a 200 g packet billed at 1 kg, a 500 g parcel billed at 2 kg.
- Founders call this a "dark pattern": "They deduct the money first, and then you're left to dispute."
- Liability for a lost parcel is capped low (₹1,000–5,000, or 50% of invoice, depending on the agreement version). A claim usually needs a Certificate of Fact within 7 days and negative remarks on the POD. Most sellers miss these deadlines.

**Returns**
- Empty-box and swapped-item returns are common. Sellers lose because they cannot prove what was packed and what came back.
- Return pickups get refused for heavy items because the executive comes on a two-wheeler.

**India-specific rules and seasons**
- An e-way bill is needed above ₹50,000 inter-state (intra-state limits vary by state). Parcels without one are detained.
- Under the DPDP Act, a phone number given for delivery may be used only for delivery. Platforms are moving to number masking; the executive in our chat had the customer's real number.
- Diwali 2025 brought about 3.5 times normal volumes, and riders quit mid-season. Monsoon red alerts cut capacity to about 60% (Mumbai).
- 68–77% of Indian buyers want order updates on WhatsApp. Tier 2 and 3 buyers rely on COD and need updates in their own language.
- Delhivery absorbed Ecom Express in 2025. Sellers on Ecom Express had to migrate, so courier networks and contracts can change under a brand at short notice.

**Support**
- Tickets get closed without a fix, and small brands are deprioritised.
- E-commerce rules require a grievance acknowledgement within 48 hours and resolution within a month.

## 5. Competitors: what they have and what they miss

| Capability | Aggregator A | Aggregator B | NimbusPost / iThink / ClickPost | D2C Logistics |
|---|---|---|---|---|
| Book many couriers, recommended courier | Yes | Yes | Yes | Yes (price + our own success per pincode) |
| RTO risk score, address check | RTO predictor, address score | Address check, RTO score | ClickPost and iThink AI NDR | Address check (6 Dec). Risk-based COD confirmation → E |
| Weight disputes | Weight freeze, claim form | Sorter-image audit | Basic | Packing photo + size per parcel (6 Dec). Never deducted first → O |
| Fast COD payout | Paid (0.99–5%) | Claims T+1 | T+3 (Nimbus), next day (iThink) | Courier pays the brand directly; every parcel matched (1 Dec) |
| NDR handling | Panel and app; up to 3 attempts | NDR module | AI calls (ClickPost) | Customer answers on the portal (30 Nov). 36-hour timer and fake-attempt claim → C, D |
| Order changes after booking reach the courier | **No** | **No** ("expected behaviour", our chat) | No | **COD-to-prepaid (today). Phone/address → A** |
| RTO we asked for is tracked to the end | No | **No** (our chat: delivered anyway) | No | **→ B** |
| Pickup proof for the seller | No | No (our chat) | No | **Handover record (18 Dec), "ready since" → H** |
| Courier chased in WhatsApp automatically | No | No (people chase by hand) | No | **Yes (11–18 Dec)** |
| Stuck lane switched automatically | No (manual rebook) | No (our chat: "book another courier") | No | **→ G** |
| Embargo known before booking | Partly | No (our chat) | Partly | **→ I** |
| Courier invoice checked before paying | No (aggregator bills you) | No | No | **→ N** |
| Claim deadlines tracked (COF, POD remarks, liability cap) | No | No | No | **→ L** |
| Customer's number hidden from the executive | No | No | No | **→ F** |
| Booking never blocked by a wallet | No | **No** (our chat) | No | **Not yet: our wallet blocks too → S** |
| Updates in Hindi and regional languages | Partly | Unknown | Partly | **→ T** |

## 6. What we build next: problems even the big aggregators do not solve

Each item lists the problem, the evidence, what we build, and who gains. Letters match the tables above.

**A. Phone and address changes reach the courier**
- **Problem and evidence:** chat row 8; aggregators say edits after booking never sync.
- **What we build:** a change from the customer portal or the team is pushed to the courier by API (Delhivery edit), or by a group message with the autopilot. It is confirmed before the next attempt.
- **Gains:** customers, our team.

**B. Every RTO we ask for is tracked**
- **Problem and evidence:** chat row 6, where the courier delivered after we asked for RTO and refunded the customer.
- **What we build:** an "RTO requested" case with a deadline. If the next scan is "delivered", or no COD is collected, a claim opens with the chat as proof.
- **Gains:** brand money.

**C. Fake attempt proven, not argued**
- **Problem and evidence:** NCH figures, about 15% of failures fake, all courier reviews.
- **What we build:**
  - within minutes of a failed delivery, the customer gets an SMS or WhatsApp question: "Did the courier come?"
  - "No" opens a fake-attempt claim and books a reattempt;
  - each courier gets a fake-attempt rate per pincode, which lowers its rank in courier choice.
- **Gains:** customers, brands.

**D. 36-hour rule on failed deliveries**
- **Problem and evidence:** nearly all failures left for 36 hours become RTO.
- **What we build:** every failed delivery gets a timer. Within hours it must have an action (customer answer, reattempt, address fix or a return decision), or it escalates.
- **Gains:** lower RTO.

**E. COD confirmation for risky orders**
- **Problem and evidence:** 25–39% COD RTO; Tier 3 is double the metros.
- **What we build:** risky COD orders are confirmed before packing, with a pay-online link and an optional small prepaid discount. Risky means a new number, high value, a high-RTO pincode, or past refusals on that number.
- **Gains:** lower RTO, more prepaid.

**F. Customer's number hidden from the executive**
- **Problem and evidence:** chat row 6 (harassment); DPDP purpose limits.
- **What we build:** the label and the courier booking carry a masked relay number. Calls go through it and are logged, which also proves whether a call was made. Demo mode until a calling provider is connected.
- **Gains:** customer safety, proof for fake attempts.

**G. Stuck lane switched automatically**
- **Problem and evidence:** chat row 2.
- **What we build:** after two missed pickups by one courier at one location, new orders from there go to the next best courier. The stuck ones are offered for rebooking in one tap.
- **Gains:** our team, customers.

**H. Vendor "ready since" stamp**
- **Problem and evidence:** chat row 3; Shadowfax and Delhivery reviews.
- **What we build:** the vendor taps "Ready" with a time and a photo. A later "not ready" or "closed" from the courier opens a case automatically with that proof.
- **Gains:** vendors, our team.

**I. Embargo fallback**
- **Problem and evidence:** chat row 9.
- **What we build:** the pincode is checked against each courier's current embargo or serviceability list before booking, and the next courier is booked instead. Embargoes found in scans are learned for everyone.
- **Gains:** no stuck parcels.

**J. Rate cards per weight slab**
- **Problem and evidence:** chat row 11.
- **What we build:** every courier's slab rates (0.5 kg up to 10 kg and more) are visible and used in quotes. A missing slab is flagged.
- **Gains:** pricing.

**K. One-step courier change before pickup**
- **Problem and evidence:** chat rows 2 and 9; pickup is the last point where the courier can still be changed.
- **What we build:** cancel, rebook and print the new label in one action, keeping the order history.
- **Gains:** our team.

**L. Claim deadlines and recovery**
- **Problem and evidence:** liability caps, the 7-day COF window, credit notes promised and forgotten (chat row 15).
- **What we build:**
  - every lost, damaged, short or overcharged case gets the courier's claim deadline and asks for the COF and POD remarks in time;
  - every promised credit note is tracked until it appears on an invoice;
  - at booking, a parcel worth more than the courier's liability cap gets a warning and an insurance suggestion.
- **Gains:** brand money.

**M. E-way bill guard**
- **Problem and evidence:** GST rule above ₹50,000; parcels are detained without one.
- **What we build:** orders above the threshold (inter-state, or the state's own limit) are held until an e-way bill number is attached. The number is printed on the label and sent to the courier.
- **Gains:** no detained parcels.

**N. Courier invoice check**
- **Problem and evidence:** chat row 10; "deduct first, dispute later".
- **What we build:** every invoice line is matched against our booking, weight, slab rate and status (cancelled, RTO). Wrong lines are held and disputed, and only the right amount is approved for payment.
- **Gains:** brand money.

**O. Nothing deducted before a dispute is decided**
- **Problem and evidence:** weight charges arrive 15–25 days late and are taken first.
- **What we build:** late weight charges are disputed automatically with the packing photo and size, even after the courier's window. The wallet is not charged until a person decides.
- **Gains:** brands.

**P. Courier connection check and email fallback**
- **Problem and evidence:** chat rows 13 and 14.
- **What we build:** each courier's API login is tested every morning. When WhatsApp is down, or a contact is silent past the timer, the same message goes by email to that courier's contacts.
- **Gains:** urgent orders always bookable.

**Q. Empty-box and swap check on returns**
- **Problem and evidence:** return-fraud reports; chat row 12.
- **What we build:**
  - at return check-in, the parcel is weighed and compared with the packed weight, and the photo is compared with the packing photo; a big difference opens a claim at once, inside the window;
  - a return pickup refused as "too heavy" is rebooked on another courier or a bigger vehicle.
- **Gains:** brands.

**S. Booking never blocked by our own wallet**
- **Problem and evidence:** chat row 10 is the exact pain we copied on 10 Dec.
- **What we build:**
  - low-balance warnings a few days ahead;
  - a small grace credit so packed and urgent orders still ship;
  - the exact reason shown;
  - a payment counts the minute its UTR is verified, with no waiting for anyone's finance team.
- **Gains:** brands on our platform.

**T. Updates in the customer's language and better addresses**
- **Problem and evidence:** Tier 2 and 3 COD; WhatsApp preference; landmark addresses.
- **What we build:** customer messages and the portal in Hindi (more languages after). The address-fix page accepts a map pin or DIGIPIN and a landmark, which are sent to the courier.
- **Gains:** customers, lower RTO.

**W. A case closes only with an outcome**
- **Problem and evidence:** tickets closed without a fix; chat row 14.
- **What we build:** a case needs an outcome and proof to close. The person who raised it (team, vendor or customer) can reopen it. The customer side follows the 48-hour acknowledgement rule.
- **Gains:** trust.

**X. Same service for every brand**
- **Problem and evidence:** small brands are deprioritised.
- **What we build:** the same timers, autopilot and escalations for every brand. A check shows no brand's cases wait longer.
- **Gains:** brands on our platform.

**Next phase, after this week**
- **R. Festive and monsoon mode:**
  - courier capacity and pickup cut-off alerts;
  - pickups booked earlier;
  - a delay notice to customers before they ask;
  - red-alert pincode lists.
- **U. Same-day delivery in the city** (Porter, Borzo, Shadowfax hyperlocal) as a courier option. Brands like The Original Knit already offer it in Delhi, Gurgaon and Bangalore.
- **V. Gift orders:** gift message, no price on the label or invoice, a different receiver from the payer.
- **Cross-border shipping** for brands that sell abroad.

## 7. Build plan for this week

| Day | Build |
|---|---|
| 22 Dec | A phone/address to courier · B RTO tracked · C fake-attempt proof · D 36-hour timer · E COD confirmation · T Hindi customer messages, map pin and DIGIPIN |
| 23 Dec | F number masking (demo) · G stuck-lane switch · H "ready since" · I embargo fallback · J slab rate cards · K one-step courier change · S wallet never blocks |
| 24 Dec (done) | L claim deadlines and credit notes · M e-way bill guard · N invoice check · O no deduction before a decision · P connection check and email fallback · Q return weight check, heavy pickup rebooked · W cases close only with an outcome |
| 25 Dec (done) | X same service per brand · full walkthrough of every role in the real app · fixes · Azure restart · final demo |
| 26 Dec onwards | Tight end-to-end fixing until a version we can publish: fix the remaining gaps; place a demo order and ship it through every step (store order → payment check → booking → label → pickup → tracking → delivery / NDR / RTO → COD and courier money → returns); check each step against the courier WhatsApp chat we shared, so every problem in it is caught by the platform; fix what fails and repeat until a full run is clean |
| 26–29 Dec: the publish plan | **Master plan: [build-plan-26-29-dec.md](build-plan-26-29-dec.md)** (research findings from 24 full texts and 15 abstracts, chat recheck, day-by-day tasks and tests).  Everything sent on 26 Dec goes in: the request to check as an Amazon, Myntra and Flipkart customer and as our own booking team; the the big aggregators comparison (the foundation must match them, then do better); the courier WhatsApp chat (aggregator group export) rechecked line by line; gaps at 100s of orders a day; the AI agent working end to end; the overview PDF for users with the GitHub link; both Consensus answers and all 39 papers in the two exports (review below). Goal: implement and improve by 29 Dec, then publish. |
| Where we are going wrong (found 26 Dec) | 1) Courier status text such as "Undelivered - Customer not available" was dropped, so failed deliveries stayed "Out for delivery" (16 of 160 in the busy-day run). 2) An order the store sent again with changes (paid online, new phone or address, cancelled) was ignored: the 18908-1 failure again. 3) No WooCommerce intake, though our store is WooCommerce. 4) The agent read month-first chat dates wrongly (13 Nov became 11 Jan), took "16-Nov-26" for an AWB, read "Pickups are done" as a question and a past pickup attempt as a promise. 5) A pickup scan never closed pickup cases, so couriers would be chased after collecting. Fixes for all five are written and tested (6 end-to-end tests, agent and status unit tests) and go in first on 26 Dec. Still missing against the big aggregators: GST tax invoice with the label, bulk cancel and bulk NDR actions, A4 label sheet, multi-box shipments. Against Amazon/Flipkart/Myntra as a customer: exchange (size swap), refund status on the order, a pre-delivery "are you home" message, delivery rating, delivery code for high-value orders. Against the research: attempt checks on one signal, no address score, no fixed RTO% or reason codes, courier choice ignores on-time record, no agent action cap, no KPI page. Only Delhivery is live. |
| 26 Dec (Sat) | Land and prove today's fixes: store changes reach the courier, WooCommerce intake, courier status read by meaning with unreadable scans opening a case, agent date/AWB/done/claim fixes, pickup cases closed by the last scan. Full test run on a fresh database, then commit and push. Chat recheck document: every problem in the D2C_aggregator chat (pickups ageing since 6 Nov; scanned-not-picked; "warehouse closed"; payment not accounted and bookings blocked; BD Air authentication failed; DA asking the seller to come far; XB not picking from a location, switch courier; RTO in transit for damaged packaging; COD shown on a paid order 18908-1 and refused; RTO asked but delivered 80200394713; delivered without collecting COD ₹614; customer address missing so RTO; pincode 560064 embargo; short shipments; pickup executive harassing a customer; BD 5 kg rate card missing; GST input and invoices; aggregator offline 24 Dec) mapped to the platform feature that handles it, with a test, marked pass or fail. Repeat the 160-order busy day after the fixes. |
| 27 Dec (Sun) | Foundation parity and the customer view. Booking team: GST tax invoice printed with the labels; bulk cancel and bulk NDR actions (reattempt, new address, return) from the Orders list; A4 four-labels-a-page option; multi-box (MPS) booking where the courier supports it. Walk the booking day as our team (New, Ready to ship, pickups and manifests, in transit, NDR, RTO, COD) side by side with how the big aggregators lay it out. Customer as on Amazon, Flipkart and Myntra: exchange for another size; refund status and reference on the order; pre-delivery message on the out-for-delivery scan (I am home / share pin / another day) with an optional second address and time window; rate the delivery; delivery code for high-value prepaid orders. |
| 28 Dec (Mon) | Research into the build (paper numbers from the review below): attempt check on three signals together (7, 9); one reason code for every NDR and RTO mapped to the failed-delivery taxonomy (1, 10); address score at intake with first-time addresses as higher risk (14–16, 2); RTO-risk score adds product return rate and customer's past returns (3); RTO% counted one fixed way with its rupee cost on Reports (5, 6); courier choice adds on-time rate and delivery-day spread (17); each case type tagged predictable/preventable with its own timer (27); agent safeguards: hourly cap per courier, weekly person-checked sample, reversal rate (28); agent first-response and self-answer KPIs (29, 30); courier contract checklist (35, 36); KPI page for what no paper measures (pickup SLA, booking success, embargo blocks, COD remittance match, refusals after order changes, RTO-request compliance). |
| 29 Dec (Tue) | Publish run. Place a demo order and take it through every step (store order → payment check → booking → label and invoice → pickup → tracking → delivery / NDR / RTO → COD and courier money → returns and exchange), check each against the chat recheck list, run the AI agent through the chat scenarios (ask, promise, excuse, done, scan closes), repeat the busy day at 100s of orders, walk every role and the customer portal on a phone; fix and repeat until a full run is clean. Then README, the overview PDF updated with the new features and the GitHub link, push, restart Azure and run the final demo. |
| 26 Dec onwards: from the research review (Consensus, 15 papers) | What the papers back, and what we add because of it. Each item ends with the number we measure it by. |
| Research: fake attempts | Strongest evidence. Delivery agents enter "customer unavailable" without visiting, and pick the parcels least likely to be checked (Arora 2024, Indian last-mile firm); Delhivery records show 23% of first attempts fail, from unclear addresses, COD and fake attempts (Singh 2026); a GPS distance check alone misjudges dense areas, so combine signals (Wang 2025, JD Logistics). Add: the attempt check uses three signals together (customer's one-tap answer, whether a call went through our masked number, and the courier's attempt location against the address pin), never distance alone. Measure: share of attempts confirmed real, per courier and pin code. |
| Research: address quality | Strong evidence that a better address location cuts failed deliveries and RTO (Singhal 2024, Indian addresses; Govind 2022, new addresses with no history). DIGIPIN's effect is still unproven (Peelpress 2026). Add: an address score at intake (house number, landmark, pin code against city and state, map pin or DIGIPIN), with low scores asked to confirm before booking. Measure: first-attempt delivery rate against the 23% failure baseline. |
| Research: RTO risk and COD | RTO from 12% to 27% raises the cost per delivered order from about ₹96 to ₹131 (Sawant 2026); published Indian RTO figures run from 10% to 58% depending on how they are counted (vendor desk review, not peer reviewed). Add: order-level RTO risk from our own data (COD or prepaid, pin code, attempts before RTO, the customer's past orders), which decides COD confirmation or pay-online prompts; report RTO% one fixed way (parcels returned ÷ parcels shipped, 30 days). Measure: RTO% and cost per delivered order, every month. |
| Research: courier choice | Choosing by price alone is the weak baseline; choose on the chance of on-time delivery as well (Ye 2025). Going direct pays once service matters enough and reliability losses hurt (Rong 2026), but is not always better (Hua 2024, Li 2023). Add: the recommendation weighs each courier's on-time rate and spread of delivery days to the pin code, not only price and success. Measure: on-time delivery %, by courier and lane. |
| Research: exception handling | Sorting problems by how predictable and preventable they are, each with a timed protocol, gave up to 36% faster resolution and 12% better SLA compliance across 600+ incidents (2025 field study); chatbot triage improved SLA response by 26% (Setyowibowo 2025). Add: tag every case type as predictable or not and preventable or not, with its own timer (most timers exist already). Measure: median hours to close and % closed on time, which the 25 Dec brand check already shows. |
| Research: AI agent limits | Automation cuts routine losses but not rare big ones when control sits in one place and people stop checking (Uchechi 2026). Keep: people approve refunds and cancellations. Add: every agent action shows its reason and can be undone; a cap on how many messages and case changes the agent makes per courier per hour, so one wrong reading cannot spread; a weekly sample of agent decisions checked by a person. Measure: share of agent actions reversed by a person. |
| Research: contracts with couriers | Put refusal and COD-collection losses on the courier company in the contract, not on the delivery person (Ferynando 2024). Add to the courier contract checklist: COD remittance cycle and late fee, liability for delivered-after-RTO and COD-not-collected, claim limits and deadlines (already tracked), and a pickup SLA. Measure: money recovered from couriers per month. |
| Research: gaps no paper covers | No paper measures Indian pickup failure rates, pincode embargoes, COD remittance matching or aggregator downtime. We measure these ourselves from day one and publish our own figures: pickup SLA hit rate, booking success rate, embargo-blocked bookings, COD remittance match rate, refusals on orders changed after booking, and RTO-request compliance. Add one KPI page in Reports with all of these. |

### Research review, paper by paper (Consensus, 26 Dec)

Each paper from the two Consensus searches (exports of 26 Dec), read from its title, journal, authors and findings as Consensus summarises them, not the full text. "Build" says what we add because of it, or why nothing changes. Strength: top journals and field data count most; preprints, student work and vendor reports count least.

#### A. RTO, COD and returns

| # | Paper | Authors, year, journal | What it finds | How strong for us | What we build |
|---|---|---|---|---|---|
| 1 | [Return-To-Origin in D2C E-Commerce: An Empirical Analysis of Payment Mode, Delivery Attempts and Customer-Related Factors](https://consensus.app/papers/sinha-chhaterjee-returntoorigin-in-d2c-ecommerce-an-empirical/w:77efbead-8f7f-49a9-88f3-55ccc1fa09b5/) | Sinha, Chhaterjee, Gujarati, Tharun V S, Bothichandar, 2026, *Enterprise Development and Microfinance* | Uses one Indian D2C firm's order data to test whether RTO reasons differ between prepaid and COD, how many attempts come before an RTO, and which customer reasons dominate (chi-square, ANOVA, logistic regression). | Direct fit: Indian D2C, order-level data. One firm only. | Record the RTO reason, payment mode and attempt count on every RTO (we have status and attempts; add a reason code at check-in). Report RTO% split by COD and prepaid, and by reason, monthly. |
| 2 | [Why Indian Parcels Come Back: Address Quality, PIN Codes and What DIGIPIN Could Change for Small Sellers](https://consensus.app/papers/peelpress-why-indian-parcels-come-back-address-quality-pin/w:88a4777f-d01f-4ae8-b3e5-afb8026be190/) | Peelpress, 2026, *Zenodo (preprint)* | Argues bad addresses and wrong PIN codes drive RTO for small Indian sellers; DIGIPIN's benefit is a hypothesis, not measured. | Preprint, not peer reviewed. Useful framing. | Keep DIGIPIN optional (built 22 Dec) and measure whether orders with a DIGIPIN or map pin fail less, before claiming it helps. |
| 3 | [A Hybrid Multi-Factor Framework for Proactive Product Return Prediction in E-Commerce Systems](https://consensus.app/papers/rvidya-vinayaka-a-hybrid-multifactor-framework-for-proactive/w:2ebfaadb-3ba4-452d-b589-3781ac3a857c/) | R. Vidya, Vinayaka, Andal, Safiya Begam, Ponraj Sankar, Arul, 2026, *I-SMAC conference* | Predicts returns before shipping from a score of the customer's return history, the product's return rate and feedback; reports 92.3% accuracy, F1 90.7%. | Conference prototype; accuracy on its own data only. | Add the product's own return rate and the customer's past returns to our RTO-risk score (today: pin code, COD, address, history). |
| 4 | E-Commerce Based Prototype for Predicting the Product Returns | (not listed), 2023, *Zenodo (preprint)* | An early prototype for predicting product returns; no figures in the export. | Weak: no authors or results shown. | No change beyond the row above. |
| 5 | [Last-Mile Delivery under India's E-Commerce Growth: Cost Structure, Return Losses and the Delivery Workforce Measured in Rupees](https://consensus.app/papers/sawant-tatariya-lastmile-delivery-under-indias-ecommerce-growth/w:9430fb9c-49e9-48f6-9bb3-7b4540cc882e/) | Sawant, Tatariya, 2026, *Zenodo (preprint)* | Costs per delivered order in rupees: RTO from 12% to 27% raises cost from about ₹96 to ₹131 (+37%); rider productivity from 20 to 35 drops a day cuts about ₹25 per order. | Preprint, but India-specific and in rupees. | Show the rupee cost of RTO on the Reports page (RTO parcels × freight both ways), so every point of RTO has a price. |
| 6 | [Where Indian COD and RTO Figures Come From: A Source Audit of Published 2025-2026 Benchmarks for D2C Ecommerce](https://consensus.app/papers/ai-where-indian-cod-and-rto-figures-come-from-a/w:07ffdcbc-3a33-400f-bb40-4b80872da8c8/) | TopEdge AI, 2026, *Zenodo (vendor report)* | Published Indian RTO figures run from 10% to 58% and COD share from under 40% to over 60%; most of the spread comes from how each source counts. | Vendor desk review that sells COD software. Use only for the warning. | Count RTO% one fixed way (parcels returned ÷ parcels shipped, by ship date, 30 days) and write the definition next to the number. |

#### B. Fake attempts and failed deliveries

| # | Paper | Authors, year, journal | What it finds | How strong for us | What we build |
|---|---|---|---|---|---|
| 7 | [Don't Fake It If You Can't Make It: Driver Misconduct in Last-Mile Delivery](https://consensus.app/papers/arora-choudhary-don%E2%80%99t-fake-it-if-you-can%E2%80%99t-make-it-driver/w:67f22b75-abfa-4351-b660-3274bf138a6b/) | Arora, Choudhary, Kireyev, 2024, *Management Science* | With a leading Indian last-mile firm: agents enter false remarks like "customer unavailable" without visiting; this cut next-day successful deliveries by 1.60% and first-time-right deliveries by 1.86%. Agents pick parcels least likely to be checked; the three-attempt allowance encourages it; GPS errors and loose addresses weaken checks. | Strongest paper here: top journal, Indian field data. | Keep the customer's one-tap check (built 22 Dec) and add two more signals: whether a call went through our masked number, and the courier's attempt location against the address pin. Count confirmed fake attempts per courier and area, and use them when choosing couriers (built) and in contract talks. |
| 8 | [Last-Mile Delivery Optimization in Indian E-commerce Logistics: A Case Study Analysis of Delhivery's Urban Distribution Network](https://consensus.app/papers/singh-lastmile-delivery-optimization-in-indian-e/w:4985aba0-7b1b-4c56-a5a6-97b8151370e0/) | Samarthjeet Singh, 2026, *University of Vaasa (thesis)* | 25,000 Delhivery records: 23% of first attempts fail, from unclear addresses in urban villages, COD, and fake attempts driven by incentives. Proposes WhatsApp GPS pre-check, time slots, success-based incentives and a call before the attempt. | Thesis, single courier, but Delhivery is our live courier. | Add a pre-delivery message to the customer on the out-for-delivery scan: confirm you are home, share a location pin, or pick another day (most of the screens exist; tie them to the scan). Measure first-attempt delivery against the 23% failure baseline. |
| 9 | [Fraudulent Delivery Detection with Multimodal Courier Behavior Data in Last-Mile Delivery](https://consensus.app/papers/wang-duan-fraudulent-delivery-detection-with-multimodal/w:bb415b40-d545-408c-83da-3f01ac4eea79/) | Wang, Duan, Zhong, Hong, Zhou, Lin, Zuo, Zhang, Ding, 2025, *CIKM (ACM conference)* | At JD Logistics, combining the courier's movement, app actions and customer feedback detects fake deliveries better: +9.6% precision, +15.3% accuracy; distance checks alone fail in dense areas. | Strong venue, real production data (China). | Never judge an attempt on distance alone; combine signals (row above). We do not get courier app data, so use what we have: scans, call log, customer answer, location. |
| 10 | [Failed Deliveries in Last-Mile Logistics: A Taxonomy and Research Roadmap](https://consensus.app/papers/faramarzioghani-neghabadi-failed-deliveries-in-lastmile-logistics-a-taxonomy/w:13cc08db-8587-4480-a208-edc3fdd217ed/) | Faramarzi-Oghani, Dolati Neghabadi, Zanjirani Farahani, 2025, *IEEE Transactions on Engineering Management* | Sorts failed deliveries into categories and sets out ways to prevent and fix them, with technology at the centre. | Good journal; a framework, not measurements. | Map our failed-delivery reasons to its categories so every NDR has one reason code and each code has its fix (reattempt, new address, new day, return). |
| 11 | Innovative solutions to increase last-mile delivery efficiency in B2C e-commerce: a literature review | Mangiaracina, Perego, Seghezzi, Tumino, 2019, *Int. Journal of Physical Distribution & Logistics Management* | Parcel lockers, crowdsourced delivery, knowing when the customer is home, and dynamic pricing improve last-mile efficiency. | Well-cited review; Europe-focused. | Later: offer a pickup point or locker as a delivery option where the courier has one; ask the customer's usual home hours on the tracking page. |
| 12 | Improving E-Commerce Distribution through Last-Mile Logistics with Multiple Possibilities of Deliveries Based on Time and Location | Escudero-Santana, Muñuzuri, Lorenzo-Espejo, Muñoz-Díaz, 2022, *J. of Theoretical and Applied E-commerce Research* | Letting the customer give several delivery places and times (home, office) cuts delivery cost and suits customers. | Model study (Spain). | Let the customer add a second address (e.g. office) and a time window on the order page; the courier gets both. |
| 13 | Smart home devices and B2C e-commerce: a way to reduce failed deliveries | Seghezzi, Mangiaracina, 2023, *Industrial Management & Data Systems* | Delivering when presence data says the customer is home cuts failed deliveries and cost. | Model study; smart homes are rare in our market. | Same idea, simple form: the customer's chosen time window and the pre-delivery confirmation (rows above). |

#### C. Addresses

| # | Paper | Authors, year, journal | What it finds | How strong for us | What we build |
|---|---|---|---|---|---|
| 14 | [GeoIndia: A Seq2Seq Geocoding Approach for Indian Addresses](https://consensus.app/papers/singhal-aditya-geoindia-a-seq2seq-geocoding-approach-for-indian/w:eac4eb00-ed47-4a30-a3aa-1badd3a9e135/) | Singhal, Aditya, Todwal, Jain, Mukherjee, 2024, *EMNLP* | Indian address-to-location model: over 50% lower mean distance error and over 85% lower 99th-percentile error than Google Maps in several states. | Strong venue, Indian addresses. | Add an address score at intake (house number, landmark, PIN against city and state, map pin or DIGIPIN); low scores ask the customer to confirm before booking (the check exists; make it a score we track). |
| 15 | [Learning Geolocations for Cold-Start and Hard-to-Resolve Addresses via Deep Metric Learning](https://consensus.app/papers/govind-sohoney-learning-geolocations-for-coldstart-and/w:b618772b-d275-4ed8-b491-43a72fed3068/) | Govind, Sohoney, 2022, *EMNLP* | For new addresses with no delivery history: 22% fewer delivery defects in India and 43% lower median distance error. | Strong venue, Indian data. | Treat first-time addresses as higher risk in the address score. |
| 16 | [Geo-Spatially Informed Models for Geocoding Unstructured Addresses](https://consensus.app/papers/geospatially-informed-models-for-geocoding/w:08818a54-617e-4eda-a30d-859aed498117/) | (not listed), 2025, *COLING* | For India: 20% better location accuracy than earlier methods and 54% better than commercial systems; could cut wrong delivery-hub assignments by 8%. | Strong venue. | Supports the address score; no extra build. |

#### D. Courier choice: direct or aggregator

| # | Paper | Authors, year, journal | What it finds | How strong for us | What we build |
|---|---|---|---|---|---|
| 17 | [Contextual Stochastic Optimization for Omnichannel Multicourier Order Fulfillment Under Delivery Time Uncertainty](https://consensus.app/papers/ye-cheng-contextual-stochastic-optimization-for-omnichannel/w:80fe9095-3218-4fe0-a01c-d31be53e46b2/) | Ye, Cheng, Hijazi, Van Hentenryck, 2025, *Manufacturing & Service Operations Management* | Choosing warehouse and courier together, using the spread of likely delivery times, beats picking the cheapest; on-time delivery improves significantly (US retailer). | Top journal; US data. | Courier recommendation adds each courier's on-time rate and spread of delivery days to the pin code, next to price and success (today: price + success). Measure on-time % by courier and lane. |
| 18 | [Reliability risk-averse decisions in collaborative e-commerce logistics: a game-theoretic analysis of platform heterogeneity](https://consensus.app/papers/rong-reliability-riskaverse-decisions-in-collaborative/w:41799056-7b70-4837-8423-4a80829d4505/) | Xiaorui Rong, 2026, *J. of Applied Economics and Policy Studies* | Own logistics pays once service matters enough; the more a seller fears reliability failures, the more control is worth. | Theory model. | Backs going direct for a brand that suffered pickup and delivery failures. No build. |
| 19 | [E-commerce shipping through a third-party supply chain](https://consensus.app/papers/ponce-contreras-ecommerce-shipping-through-a-thirdparty-supply/w:a24523bc-ecf1-4f6f-90cb-9823ec7f8253/) | Ponce, Contreras, Laporte, 2020, *Transportation Research Part E* | Shipping through a third party cuts sorting cost but raises delivery cost and time. | Good journal; model. | Supports measuring our own delivery days and cost per courier. No build. |
| 20 | [Strategic analysis of vertical integration in cross-border e-commerce logistics service supply chains](https://consensus.app/papers/hua-wu-strategic-analysis-of-vertical-integration-in/w:6db74dca-d7f9-4900-9876-07aad9431d2a/) | Hua, Wu, 2024, *Transportation Research Part E* | Integration can lift service and reduce conflict, but is not always best. | Good journal; cross-border model. | A caution: keep the option of an aggregator as a backup courier. No build. |
| 21 | [Integrating logistics service or not? The role of platform entry strategy in an online marketplace](https://consensus.app/papers/li-li-integrating-logistics-service-or-not-the-role-of/w:d4b149c0-3db2-4815-bc1b-751a07647bc2/) | Lin Li, Guo Li, 2023, *Transportation Research Part E* | Own logistics suits manufacturers; third-party suits resellers, depending on product substitution and commission. | Good journal; model. | As a brand selling its own products, going direct fits. No build. |
| 22 | [Strategic logistics service choices for online platforms: self-operated, third-party or agency logistics?](https://consensus.app/papers/yu-zhou-strategic-logistics-service-choices-for-online/w:e99ca5ca-8029-4bfd-b9fc-75e066dc78ef/) | Yu, Zhou, Leng, 2024, *RAIRO Operations Research* | Self-operated delivery is a win-win when commissions are moderate. | Model. | Relevant to pricing our platform fee for other brands. No build now. |
| 23 | Impact of the introduction of marketplace channel on e-tailer's logistics service strategy | Chen, Dong, Nan, Xiao, Xu, Ming, 2023, *Managerial and Decision Economics* | Self-run logistics is preferred when logistics cost is low; third-party helps at middling commissions. | Model. | Keep cost per delivered order visible so the direct choice stays justified. No build. |
| 24 | [Digital platforms in supply chain and logistics management: A systematic literature review](https://consensus.app/papers/kam-ahsan-digital-platforms-in-supply-chain-and-logistics/w:2f6f1465-f775-46c8-a2c9-3fac6ea74a57/) | Kam, Ahsan, Deng, Duan, 2026, *Transportation Research Part E* | Digital platforms play four roles in logistics that reinforce each other. | Good review; general. | Background only. |
| 25 | [Factors Determining the Quality of Digital Logistics Services: The Role of Aggregators, 3PLs, and Technology in Customer Satisfaction at Bos Ampuh and Pos Indonesia](https://consensus.app/papers/yusra-purnomo-factors-determining-the-quality-of-digital/w:073dca18-4ba0-4b0b-be44-14c72529cde4/) | Yusra, Purnomo, Mulyati, 2026, *Cakrawala Repositori IMWI* | Digital integration, reliability and technology raise customer satisfaction; service quality is the link. | Survey (Indonesia); weak venue. | Background: reliability is what customers notice. No build. |
| 26 | Auction-Aware Crowdsourced Parcel Assignment for Cooperative Urban Logistics | Zhu, Zhang, Song, He, Li, Xu, Xu, 2026, *IEEE TKDE* | An auction model for sharing parcels between crowdsourced delivery platforms. | Strong venue; not our model. | Not relevant now (we use contracted couriers). |

#### E. Cases, timers and the AI agent

| # | Paper | Authors, year, journal | What it finds | How strong for us | What we build |
|---|---|---|---|---|---|
| 27 | [Exception Intelligence in High-Risk and High-Velocity Supply Chains: Typology, Playbooks, and Real-Time Resolution Systems](https://consensus.app/papers/exception-intelligence-in-highrisk-and/w:a070a790-a8cd-4004-9486-c0b90536fc25/) | Ashish Patil, 2025, *J. of Advances in Developmental Research ([PDF](https://www.ijaidr.com/papers/2025/2/1475.pdf))* | Sorting problems by how predictable and preventable they are, each with a timed playbook, gave up to 36% faster resolution and 12% better SLA compliance across 600+ incidents. | Field-validated, modest journal. | Tag each case type predictable/unpredictable and preventable/not, with its own timer and playbook (most timers exist). Measure median hours to close and % on time (the 25 Dec brand check shows both). |
| 28 | [Advances in automated governance: Mitigating operational and systemic risks in multi-country delivery networks](https://consensus.app/papers/uchechi-ominyi-advances-in-automated-governance-mitigating/w:94093001-5445-435d-a2d2-d31d89d290b1/) | Uchechi, Ominyi, Anichukwueze, Jones, 2026, *Gulf J. of Advance Business Research* | Automation cuts routine loss but not rare big failures; what matters is being able to review decisions, limiting how far a mistake can spread, and people checking exceptions. | Simulation; modest journal. The idea is sound. | Agent safeguards: every agent action shows its reason and can be undone (largely built); add a cap on agent messages and case changes per courier per hour, and a weekly person-checked sample. Measure the share of agent actions a person reverses. |
| 29 | [Project Management Strategy for Chatbot Implementation Based on ITIL v4: A Logistics Company Case](https://consensus.app/papers/setyowibowo-raharjo-project-management-strategy-for-chatbot/w:3680bffa-5f95-43b3-9334-ed639da9dee1/) | Setyowibowo, Raharjo, Fitriani, 2025, *CommIT Journal* | A chatbot in a logistics company improved SLA response by 26%; resolution stayed about on target (−1% gap). | Single case study. | Measure the agent's first-response time to courier messages and customer requests, against a target. |
| 30 | [SkyBridge Logistics: A Unified AI-Powered Platform for Intelligent Courier Management](https://consensus.app/papers/iranatti-sonekhan-skybridge-logistics-a-unified-aipowered-platform/w:b5927bc8-d849-4319-90db-80fbeea13fa8/) | Iranatti, Sonekhan, Desai, Dalavi, 2026, *Zenodo (student project)* | Four AI modules: 87% ETA accuracy, 68% less reporting work, 74% of support questions answered without a person; GST invoices at booking. | Student project, self-reported. | Confirms the GST tax invoice with the label is a baseline feature (already on the build list). Measure the share of courier questions the agent answers without a person. |
| 31 | [Artificial-intelligence-powered customer service management in the logistics industry](https://consensus.app/papers/brzozowska-kolasi%C5%84skamorawska-artificialintelligencepowered-customer-service/w:3c9a04e5-43f5-4799-8871-939d8751e93f/) | Brzozowska, Kolasińska-Morawska, Sułkowski, Morawski, 2023, *Entrepreneurial Business and Economics Review* | Customers rate AI service in logistics well for speed, competence and quality. | Mixed methods (Poland). | Supports AI answers on the customer portal, with a person behind them. No build. |
| 32 | [Consumer Complaint Handling by Mumbai Ecommerce Companies – Amazon](https://consensus.app/papers/tirlotkar-consumer-complaint-handling-by-mumbai-ecommerce/w:518c70b4-d0fe-4ec3-9c46-87a921060e81/) | Yash Tirlotkar, 2026, *Zenodo (student paper)* | How Amazon handles consumer complaints in Mumbai; no figures in the export. | Weak. | Background for the customer request flow (reference and 48-hour answer, built 24 Dec). |

#### F. COD money and courier liability

| # | Paper | Authors, year, journal | What it finds | How strong for us | What we build |
|---|---|---|---|---|---|
| 33 | [Cash on Delivery Risk Mitigation: CMRR Model](https://consensus.app/papers/okofu-bisina-cash-on-delivery-risk-mitigation-cmrr-model/w:0e3f40a7-b793-4e52-a9cb-0207be6b1c79/) | Okofu, Bisina, Okumoku-Evroro, Akazue, 2025, *Journal of the Management Sciences* | A registration and post-debit model for COD risk: 70% of merchants accepted it, only 30% of customers. | Modest journal (Nigeria). | Customers resist new COD rules, so keep nudges soft: pay-online offers and COD confirmation (built), not forced prepay. |
| 34 | [Model Simulasi Risiko Kurir Dalam Pengiriman Cash On Delivery Dengan Mempertimbangkan Re-attempt Delivery Pada Last Mile Delivery (COD courier risk with re-attempts)](https://consensus.app/papers/safira-puspitorini-model-simulasi-risiko-kurir-dalam-pengiriman-cash/w:33a4c9f4-c6c8-4675-801d-0896d10a79a1/) | Safira, Puspitorini, Wahyudi, 2026, *JUST-ME (Indonesia)* | Simulation: more COD means more problem parcels; re-attempts cut them by about 30% (9,570 to 6,699 early; 20,440 to 14,308 late). | Simulation (Indonesia). | Supports a quick reattempt after a failed COD delivery (the 36-hour NDR clock, built 22 Dec). |
| 35 | [Affirmation of the rights and obligations of couriers in cash on delivery marketplace transactions](https://consensus.app/papers/ferynando-suryandari-affirmation-of-the-rights-and-obligations-of/w:827353fb-0634-4dff-bc52-b20655b3d23d/) | Ferynando, Suryandari, Tohari, 2024, *Indonesian J. of Multidisciplinary Science* | COD couriers lack clear legal protection; refusal costs should sit with the shipping company, not the delivery person; technology should make it transparent. | Legal analysis (Indonesia). | Courier contract checklist: COD remittance cycle and late fee; liability for COD not collected and for delivered-after-RTO; claim limits and deadlines; pickup SLA. |
| 36 | [Tanggung Jawab Kurir dalam Transaksi Perdagangan Elektronik dengan Metode Pembayaran COD dalam Perspektif Hubungan Keagenan (courier liability in COD)](https://consensus.app/papers/dhianty-tanggungjawab-kurir-dalam-transaksi-perdagangan/w:70f5ceb6-3050-4bc2-95d6-38db13773410/) | Rama Dhianty, 2022, *SALAM Journal* | COD couriers act as agents of the courier company, responsible only as instructed. | Legal analysis (Indonesia). | Same as the contract checklist: our claim is on the courier company. |
| 37 | [Perlindungan Hukum Bagi Kurir dalam Sistem Cash on Delivery Belanja Online (legal protection for COD couriers)](https://consensus.app/papers/putri-dalimunthe-perlindungan-hukum-bagi-kurir-dalam-sistem-cash-on/w:dd11489f-e9c0-41cb-b3b8-c67624800451/) | Putri, Dalimunthe, 2021, *Volksgeist Journal* | The courier is a deposit holder and representative, not liable for damage they did not cause. | Legal analysis (Indonesia). | Damage claims need packing photos and condition at check-in (built). No new build. |
| 38 | [Evaluation of Cash on Delivery System for Improving Legal Certainty in the Development of Electronic Transactions in Indonesia](https://consensus.app/papers/aqil-putri-evaluation-of-cash-on-deivery-system-for-improving/w:ef4fa30d-6a7c-499d-b9be-9b21170369a0/) | Aqil, Putri, Yunisa, 2022, *IPMHI Law Journal* | Proposes clearer courier protection, a reversed burden of proof and simpler return rules for COD. | Legal analysis (Indonesia). | Keep proof on our side: handover records, scans, photos (built). |
| 39 | [Last-Mile Delivery Challenges in Bangladesh's E-Commerce Industry: A Systematic Literature Review](https://consensus.app/papers/dhir-lastmile-delivery-challenges-in-bangladeshs/w:80fb11a2-c2b3-4187-8989-35b940274b76/) | Md. Gulam Mokta Dhir, 2026, *Social Lens* | Eight linked challenges, including COD dependence, reverse logistics and the rural–urban gap. | Systematic review (Bangladesh). | Background; confirms COD and returns are linked problems in South Asia. |

#### What changes in the build plan because of this review

| Build item | From papers | Measured by |
|---|---|---|
| Attempt check on three signals together: customer's one-tap answer, call through our masked number, attempt location against the address pin | 7, 9 | Share of attempts confirmed real, per courier and area |
| Pre-delivery message on the out-for-delivery scan: confirm you are home, share a pin, or pick another day; optional second address and time window | 8, 11, 12, 13 | First-attempt delivery rate (baseline: 23% fail) |
| One reason code for every NDR and RTO, mapped to the failed-delivery taxonomy, each with its fix | 1, 10 | RTO% by reason, COD vs prepaid |
| Address score at intake, first-time addresses scored higher risk | 14, 15, 16, 2 | Failed deliveries by address score band |
| RTO-risk score adds the product's return rate and the customer's past returns | 3, 1 | RTO% of orders flagged high-risk vs others |
| RTO% counted one fixed way, with its rupee cost on Reports | 5, 6 | Monthly RTO% and cost per delivered order |
| Courier choice adds on-time rate and spread of delivery days to the pin code | 17 | On-time delivery % by courier and lane |
| Each case type tagged predictable/preventable with its own timer and playbook | 27 | Median hours to close, % closed on time |
| Agent safeguards: per-courier hourly cap on agent actions, weekly person-checked sample, undo on every action | 28 | Share of agent actions a person reverses |
| Agent response-time and self-answer KPIs | 29, 30 | First-response time; share of courier questions answered without a person |
| Courier contract checklist: COD cycle and late fee, liability for COD not collected and delivered-after-RTO, claims, pickup SLA | 35, 36 | Money recovered from couriers per month |
| Later: pickup points or lockers where a courier offers them | 11 | Share of orders delivered to a pickup point |
| Our own KPI page for what no paper measures: pickup SLA hit rate, booking success, embargo-blocked bookings, COD remittance match, refusals after order changes, RTO-request compliance | none | Published monthly |


Each day is tested end to end, pushed, and written up in the README.

### Found in the 22 Dec walkthrough (customer, Sakshi as logistics, founder, courier group)

Fixed the same day:

- Customer adds a number, then changes the address: the second change closed the first, so the courier could miss the number. Now the newer ask carries both.
- The courier's message went to the parcel's oldest open case. Now it goes to the case it is about: "customer not available, RTO" to the customer's "nobody came" (and is refused with the customer's answer), "updated" to the change request (which closes with thanks).
- "Pickup kal hoga" with no AWB was filed on a parcel already picked up. Now the agent asks which pickup.
- Each case showed twice on the order page; the plain "delivery failed" and "nobody came" were two rows for one parcel. Now one row each, and the failed delivery folds into the customer's case.
- The customer portal in Hindi was half English; "Nobody came" stayed on offer after the customer had said it; a page refresh asked for the code again; request names showed our case wording. All fixed.

Added to the plan:

| Day | Gap | Fix |
|---|---|---|
| 23 Dec (done) | Issues list still shows a parcel's different cases (new address, nobody came) as separate rows | One row per AWB with its open cases inside (goes with K) |
| 23 Dec (done) | A risky COD order can be shipped from the order page while the customer is still being asked | "Ship" warns: the customer has not confirmed yet; ship anyway needs a reason |
| 23 Dec (done) | A failed delivery shows "waiting on us" while the customer has the one-tap question | Shows "waiting on customer" until they answer or 12 h pass (goes with H) |
| 24 Dec (done) | The agent addresses the WhatsApp name as written ("@Ekart" for "Ekart Ravi") | Match the sender to the courier's contact list and use the person's name (goes with P) |
| 24 Dec (done) | Customer help page and return reasons are English only | Hindi for both |
| 25 Dec | 18–22 Dec work is not on the live site yet | Azure restart, then the demo on the live link |

## Sources

- National Consumer Helpline non-delivery figures, fake attempts: [ClickPost NDR statistics](https://www.clickpost.ai/blog/ndr-failed-delivery-statistics-india), [Cybiqon on fake attempts](https://cybiqon.in/blog/fake-delivery-attempt-ndr-india), [GoCredit on 5.1 lakh complaints](https://gocredit.money/news/51l-ecommerce-complaints-is-your-refund-safe-20260812)
- RTO and COD data: [ClickPost last-mile statistics](https://www.clickpost.ai/blog/last-mile-delivery-statistics-india), [Hillteck RTO trends 2026](https://www.hillteck.com/blog/rto-trends-2026-indian-d2c.html), [The Growth Agency COD RTO](https://www.thegrowthagency.in/blogs/cod-rto-cost-india), [Shipmozo COD remittance problems](https://www.shipmozo.com/blog/top-cod-remittance-problems), [Metaport COD cycle](https://metaport.in/cod-remittance-cycle-explained/)
- Seller complaints: [Aggregator A reviews on Capterra](https://www.capterra.com/p/159386/Shiprocket/reviews/), [Aggregator A on Shopify](https://apps.shopify.com/shiprocket/reviews?page=9&sort_by=helpful), [Delhivery on Shopify](https://apps.shopify.com/delhivery-2/reviews), [Xpressbees on Trustpilot](https://nz.trustpilot.com/review/xpressbees.com?page=2), [Shadowfax on Trustpilot](https://www.trustpilot.com/review/www.shadowfax.in?page=2), [Blue Dart on Trustpilot](https://ca.trustpilot.com/review/www.bluedart.com?page=6), [Amazon seller forum on Xpressbees](https://sellercentral.amazon.com/seller-forums/discussions/t/ec8fa0fd139d31c984c38b37cc670c5d)
- Founders on aggregators: [NewsBytes](https://www.newsbytesapp.com/news/business/logistics-woes-d2c-brands-call-out-shipping-aggregators/tldr), [Mint via Magzter](https://www.magzter.com/en/stories/newspaper/Mint-New-Delhi/LOGISTICS-HEADACHES-MOUNT-FOR-D2C-BRANDS)
- Returns fraud: [Trackvid empty-box returns](https://trackvid.in/blogs/empty-box-return-scam-ecommerce-india.html), [Shipmozo reverse logistics](https://www.shipmozo.com/blog/ecommerce-returns-and-reverse-logistics)
- Liability and claims: [Aggregator A merchant agreement](https://sr-website.shiprocket.in/wp-content/uploads/2025/02/Shiprocket-Merchant-Agreement-CBT.pdf), [Aggregator A package insurance](https://www.shiprocket.in/blog/basics-of-package-insurance/)
- Addresses: [Amazon Shipping on Tier 2/3](https://shipping.amazon.in/blog/tier-2-3-city-shipping-guide), [Logistics Insider on DIGIPIN](https://www.logisticsinsider.in/india-address-problem-last-mile-delivery-digipin/)
- Privacy: [Law Web on DPDP and phone misuse](https://www.lawweb.in/2026/06/shared-for-service-not-for-personal-use.html), [DPDPA for logistics](https://amlegalsdpdpa.com/dpdpa-impact-decoded/dpdpa-for-logistics)
- E-way bill: [ClearTax e-way bill rules](https://cleartax.in/s/eway-bill-gst-rules-compliance), [Tally e-way bill guide](https://tallysolutions.com/gst/e-way-bill-under-gst)
- Festive and monsoon: [Inc42 festive squeeze](https://inc42.com/features/the-festive-delivery-squeeze/), [ClickPost monsoon statistics](https://www.clickpost.ai/blog/monsoon-ecommerce-statistics-india)
- WhatsApp and expectations: [ClickPost post-purchase statistics](https://www.clickpost.ai/blog/post-purchase-experience-statistics), [YouGov delivery report 2025](https://insights.yougov.com/in-delivery-returns-report-2025/fulfilment-deep-dive)
- Courier market: [Shipway on Delhivery–Ecom Express](https://blog.shipway.com/delhivery-ecom-express-acquisition/), [YourStory on the arbitration](https://yourstory.com/2026/11/delhivery-takes-ecom-express-sellers-to-arbitration-over-rs-5188-cr-claims)
- Competitors: [Aggregator B shipping](https://www.velocity.in/shipping), [Aggregator B T+1 COD](https://blog.velocity.in/t1-cod-remittance-the-cashflow-game-changer-d2c-brands-cant-ignore/), [Aggregator B billing FAQ](https://www.velocity.in/shipping-faq/billing), [Aggregator A product highlights April 2026](https://www.shiprocket.in/blog/product-highlights-from-april-2026/), [ClickPost Aggregator A alternatives](https://www.clickpost.ai/alternatives/shiprocket), [ClickPost NimbusPost alternatives](https://www.clickpost.ai/alternatives/nimbuspost)
