# D2C Logistics: logistics research and build plan (21 Dec)

**Goal.** D2C Logistics is a shipping platform Indian e-commerce brands can use directly with couriers, without an aggregator such as Velocity or Shiprocket. It must solve two sets of problems:

- our own team's daily problems, as seen in the courier group;
- the problems every Indian D2C brand and its customers face, including the ones the aggregators leave unsolved.

## 1. How this research was done

| Source | What was read | Notes |
|---|---|---|
| Our courier WhatsApp group with the aggregator (13 Nov – 17 Dec 2026) | All 589 lines, message by message | Names of the aggregator's staff are left out |
| Seller reviews | Shopify app store, Trustpilot, Capterra, Amazon seller forum and TechEnclave threads on Shiprocket, Delhivery, Xpressbees, Shadowfax and Blue Dart | Unverified individual posts; used for patterns, not numbers |
| Press | Mint and NewsBytes on D2C founders calling out aggregators; Inc42, YourStory and Hindustan Times on the festive peak; Inc42 and YourStory on the Delhivery–Ecom Express deal | |
| Data and reports | National Consumer Helpline figures (Lok Sabha reply); ClickPost, Unicommerce and Shipway RTO and NDR data; Redseer festive data; YouGov delivery survey | Vendor figures marked as estimates |
| Rules | GST e-way bill rules; DPDP Act 2023 commentary; E-Commerce Rules 2020 (grievance timelines); Shiprocket merchant agreement (liability caps) | Check the official texts before legal use |
| Competitors | Shiprocket product pages and monthly updates; Velocity Shipfast pages, blog and FAQ; NimbusPost, iThink Logistics and ClickPost comparisons | Mostly marketing; claims taken at face value |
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
- Shiprocket estimates that about 15% of failed deliveries are fake. No audited figure exists.
- Seller reviews of Xpressbees, Shadowfax, Blue Dart and Delhivery repeat the same claims: "customer not available", "premises closed" and "shipper not available" without a visit (one seller had CCTV proof). Each costs about ₹200 or more in RTO.
- A failed delivery left unresolved for 36 hours almost always ends in RTO (ClickPost).

**COD and RTO**
- COD RTO is about 25–39%, against 3–5% for prepaid (Shipway, ClickPost, Unicommerce). The festive peak reached 39%.
- Tier 3 pincodes see about 23.7% RTO, against 10.9% in metros.
- COD refusal causes 28–38% of returns.
- Incomplete or landmark-only addresses are the top RTO reason in Tier 2 and 3 (about 45% of RTO by one estimate). DIGIPIN, India Post's 10-character code for a 4 m square, is now available alongside the address.
- COD payouts take 7–15 days, with deductions that come without line items. Aggregators sell faster payouts for a fee: Shiprocket's is 0.99% to 5%, and Velocity claims T+1.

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

| Capability | Shiprocket | Velocity Shipfast | NimbusPost / iThink / ClickPost | D2C Logistics |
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

## 6. What we build next: problems even Shiprocket and Velocity do not solve

Each item lists the problem, the evidence, what we build, and who gains. Letters match the tables above.

**A. Phone and address changes reach the courier**
- **Problem and evidence:** chat row 8; Velocity says edits after booking never sync.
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
- Seller complaints: [Shiprocket reviews on Capterra](https://www.capterra.com/p/159386/Shiprocket/reviews/), [Shiprocket on Shopify](https://apps.shopify.com/shiprocket/reviews?page=9&sort_by=helpful), [Delhivery on Shopify](https://apps.shopify.com/delhivery-2/reviews), [Xpressbees on Trustpilot](https://nz.trustpilot.com/review/xpressbees.com?page=2), [Shadowfax on Trustpilot](https://www.trustpilot.com/review/www.shadowfax.in?page=2), [Blue Dart on Trustpilot](https://ca.trustpilot.com/review/www.bluedart.com?page=6), [Amazon seller forum on Xpressbees](https://sellercentral.amazon.com/seller-forums/discussions/t/ec8fa0fd139d31c984c38b37cc670c5d)
- Founders on aggregators: [NewsBytes](https://www.newsbytesapp.com/news/business/logistics-woes-d2c-brands-call-out-shipping-aggregators/tldr), [Mint via Magzter](https://www.magzter.com/en/stories/newspaper/Mint-New-Delhi/LOGISTICS-HEADACHES-MOUNT-FOR-D2C-BRANDS)
- Returns fraud: [Trackvid empty-box returns](https://trackvid.in/blogs/empty-box-return-scam-ecommerce-india.html), [Shipmozo reverse logistics](https://www.shipmozo.com/blog/ecommerce-returns-and-reverse-logistics)
- Liability and claims: [Shiprocket merchant agreement](https://sr-website.shiprocket.in/wp-content/uploads/2025/02/Shiprocket-Merchant-Agreement-CBT.pdf), [Shiprocket package insurance](https://www.shiprocket.in/blog/basics-of-package-insurance/)
- Addresses: [Amazon Shipping on Tier 2/3](https://shipping.amazon.in/blog/tier-2-3-city-shipping-guide), [Logistics Insider on DIGIPIN](https://www.logisticsinsider.in/india-address-problem-last-mile-delivery-digipin/)
- Privacy: [Law Web on DPDP and phone misuse](https://www.lawweb.in/2026/06/shared-for-service-not-for-personal-use.html), [DPDPA for logistics](https://amlegalsdpdpa.com/dpdpa-impact-decoded/dpdpa-for-logistics)
- E-way bill: [ClearTax e-way bill rules](https://cleartax.in/s/eway-bill-gst-rules-compliance), [Tally e-way bill guide](https://tallysolutions.com/gst/e-way-bill-under-gst)
- Festive and monsoon: [Inc42 festive squeeze](https://inc42.com/features/the-festive-delivery-squeeze/), [ClickPost monsoon statistics](https://www.clickpost.ai/blog/monsoon-ecommerce-statistics-india)
- WhatsApp and expectations: [ClickPost post-purchase statistics](https://www.clickpost.ai/blog/post-purchase-experience-statistics), [YouGov delivery report 2025](https://insights.yougov.com/in-delivery-returns-report-2025/fulfilment-deep-dive)
- Courier market: [Shipway on Delhivery–Ecom Express](https://blog.shipway.com/delhivery-ecom-express-acquisition/), [YourStory on the arbitration](https://yourstory.com/2026/11/delhivery-takes-ecom-express-sellers-to-arbitration-over-rs-5188-cr-claims)
- Competitors: [Velocity shipping](https://www.velocity.in/shipping), [Velocity T+1 COD](https://blog.velocity.in/t1-cod-remittance-the-cashflow-game-changer-d2c-brands-cant-ignore/), [Velocity billing FAQ](https://www.velocity.in/shipping-faq/billing), [Shiprocket product highlights April 2026](https://www.shiprocket.in/blog/product-highlights-from-april-2026/), [ClickPost Shiprocket alternatives](https://www.clickpost.ai/alternatives/shiprocket), [ClickPost NimbusPost alternatives](https://www.clickpost.ai/alternatives/nimbuspost)
