# D2C Logistics: build plan, 26–29 Dec 2026

**Goal:** a version we can publish by 29 Dec. It must cover every basic job the big aggregators do, solve every problem in our courier WhatsApp chat, and go further by building in what the research shows.

**Starts:** tonight, 26 Dec. Each day the worklog text comes first, then the work.

**Carrier event evaluation:** [carrier-reconciliation-evaluation-26-dec.md](carrier-reconciliation-evaluation-26-dec.md) checks our courier event handling against 20 papers, with code evidence. Its roadmap is §4 K.

**Code audit and architecture:** [audit-and-architecture-26-dec.md](audit-and-architecture-26-dec.md) lists 25 problems found in the code (5 that can lose money or data, or let someone in) and the database, courier connection, service and screen changes each research item needs. Its order of work is merged into §6.

## 0. Rules that stay fixed

- We book directly with couriers (Delhivery live; Blue Dart, Ekart, Xpressbees, Shadowfax, DTDC, Ecom Express, Amazon Shipping in demo until contracts and keys arrive). No aggregator in the shipping path.
- The platform never sends WhatsApp itself. Only the bridge does, and only to the demo group until we switch it.
- Refunds and cancellations are never automatic. A person decides; the platform raises a case.
- The customer portal never shows how the backend works: no courier chats, cases, agents, courier money, vendors or the feature map.
- No secrets in the repo or chat. Deploy only on Azure.
- Everything is tested end to end on a fresh database before each push.

## 1. Everything this plan includes

| Source | What it asks for | Where in this plan |
|---|---|---|
| 26 Dec request | Check as an Amazon, Myntra and Flipkart customer | §4 C, 27 Dec |
| 26 Dec request | Check as our booking team, at 100s of orders a day | §3, 26 and 29 Dec |
| 26 Dec request | Compare with the big aggregators: same foundation (orders, book, ready to ship, pickups, tracking, NDR, RTO, COD), then better | §4 B, 27 Dec |
| 26 Dec request | Recheck against the courier chat (aggregator group export, 13 Nov–26 Dec) | §5, 26 Dec |
| 26 Dec request | AI agent working end to end | §4 F, 26 and 29 Dec |
| 26 Dec request | Overview PDF for users, with the GitHub link, as an alternative to the aggregators | 29 Dec |
| Consensus answers (2) | Evidence on RTO, NDR, COD, fake attempts, courier choice, addresses, exceptions, AI limits; design scorecard | §4 |
| Consensus exports (2 CSVs, 39 papers) | Read each paper and fix the product with the findings | §4 and §7 (one row per paper) |
| Earlier days | Separate customer and business portals; how-to guide for mam; Hindi; role walkthrough; Azure; Delhivery live | §6, 29 Dec |
| 26 Dec prompts for Semantic Scholar and Consensus | How we should build the frontend, backend, UI and UX for this problem | §4 H–K |
| Consensus PDF 1: direct-courier platform design | Exception-first operations portal, customer portal that cuts failed deliveries, low-literacy design, human-in-the-loop AI | §4 H, I, J |
| Consensus PDF 2: AI agents and ML | Where AI helps and where it must stop; RTO and failure models; oversight | §4 J, D4 |
| Consensus PDF 3: event → risk → approval loop | One pipeline from courier event to risk to person; route by risk and reversibility | §4 J, K |
| Consensus PDF 4: duplicate carrier events | Deterministic dedupe, idempotent ingest, ordering | §4 K |
| Consensus answer 5 (pasted): carrier event reconciliation in India | Idempotent ingest, provenance-weighted confidence, escalation by consequence, India sources | §4 K, evaluation doc |
| Consensus export CSV 2 (20 papers, 17 new) | Control tower, alert grouping, failed-delivery prediction, low-literacy UI, AI oversight | §4 H, I, J and §7 rows 40–56 |
| Consensus export CSV 3 (20 papers) | Idempotency, outbox, provenance, ordering, India logistics | §4 K and §7 rows 57–76 |
| 26 Dec senior-architect prompt | Research-based evaluation of our carrier event reconciliation, with code evidence | [carrier-reconciliation-evaluation-26-dec.md](carrier-reconciliation-evaluation-26-dec.md) |
| 27 Dec: mam wants the standard aggregator features as well as ours | Every standard feature listed, marked built or not, with a day | §4 M |
| 26 Dec request: UI/UX and frontend | A plan from the research to make both portals easy for our team and for any company to use | §4 L |

## 2. Where we are going wrong

Found in the 26 Dec checks:

1. **Courier text dropped.** "Undelivered - Customer not available" did not change the status: 16 of 160 failed deliveries showed as "Out for delivery". *Fixed, tested.*
2. **Store changes ignored.** An order resent after it was paid online, given a new phone or address, or cancelled was skipped. That is the 18908-1 failure from the chat. *Fixed, tested.*
3. **No WooCommerce intake.** *Added, tested.*
4. **The agent misread the chat.**
   - Month-first dates (13 Nov became 11 Jan).
   - "16-Nov-26" taken for an AWB.
   - "Pickups are done" read as a question.
   - A past pickup attempt logged as a promise.

   *Fixed, tested.*
5. **Pickup cases never closed** when the scan came in, so the agent would chase couriers who had already collected. *Fixed, tested.*

Found when the research is set against our build:

6. **Fake attempts are judged on the customer's answer alone.**
   - **Singh (Delhivery, 25,000 parcels):** 42% of "customer not available" complaints say the customer was at home. 34% of "address not found" cases say no call came.
   - **Arora:** firms catch fake remarks from the rider's location when the remark is entered plus the call log, and the three-attempt allowance invites it.
   - We record neither the call nor the location.
7. **No reason code on NDR and RTO.**
   - **Sinha:** customer-caused reasons are 84% of COD RTOs but address problems are 20% of prepaid RTOs. COD orders are 11 times as likely to come back for a customer reason.
   - Without reason codes we cannot fix the right thing.
8. **RTO% is not counted one fixed way.**
   - **TopEdge audit:** published Indian RTO runs from 10% to 58% because of definitions.
   - Our number mixes COD, prepaid and parcels still in transit.
9. **The courier choice ignores speed and spread.**
   - **Shipway via the audit:** COD RTO is 22% when the first attempt is within 1–2 days and 35% after 5+ days.
   - **Ye:** choosing on the spread of delivery days beats picking the cheapest.
   - We pick on price and success only.
10. **Everything is sent at one time of day, with no slot.**
    - **Singh:** 46% of deliveries go out 11:00–15:00, when 62% succeed, against 88.5% in the morning and 89.7% in the evening.
    - **Singh:** in unplanned areas, 92% of successful deliveries needed a call first.
11. **The address check is a yes/no, not a score.**
    - **GeoIndia, Govind, Flipkart:** Indian addresses lean on landmarks and have PIN errors. New addresses with no history are the hard ones.
    - We don't learn from our own delivered addresses.
12. **High-value COD is treated like low-value COD.**
    - **Singh:** COD refusal is 5.2% under ₹500, 12.4% at ₹500–2,000 and 28.6% above ₹2,000. Reattempts succeed only 41% at the top band.
13. **Case timers have no class, response time, escalation or closure rule.**
    - **Patil:** with playbooks, resolution fell from 26.4 to 17.2 minutes, SLA compliance rose from 81.6% to 91.3% and manual escalations fell from 42 to 31 per 100.
14. **The agent has no limit or review sample.**
    - **Uchechi:** obligations now need machine-readable proof per transaction.
    - **Setyowibowo:** a bot improves first response (+26%), not resolution (−1%).
    - **Tirlotkar:** chatbot loops push customers away.
15. **Basic features still missing against the big aggregators:**
    - a GST tax invoice with the label;
    - bulk cancel and bulk NDR actions;
    - an A4 sheet of four labels;
    - multi-box shipments.
16. **Customer features still missing against Amazon, Flipkart and Myntra:**
    - size exchange;
    - refund status on the order;
    - an "are you home?" message before delivery;
    - a delivery rating;
    - a delivery code for high-value orders.

Found when the 26 Dec papers on control towers, oversight and carrier events are set against our code (file and line checked on 26 Dec):

17. **Late courier scans are thrown away.** `tracking.service.ts` push() and sync() keep only scans newer than the last one stored. A scan the courier uploads late (hub offline, rider uploads at day end) is never saved, so an NDR attempt can go missing and the attempt count is wrong.
    - **Ramaki:** windows built on arrival time give different answers when records arrive late; order by the time the event happened.
    - **Odenike:** never drop or overwrite the source record; mark it and route it.
18. **Duplicates are caught only in memory.** The check is `status@time` in a JavaScript Set. There is no unique key on TrackingEvent, so a webhook and the sync running together can save the same scan twice. Two scans with the same status and time but different places count as one.
    - **Das:** a naive webhook handler left 54% of orders in a wrong final state and booked 452 extra captures per run; a unique key plus a guarded inbox gave zero.
    - **Juluri:** a content hash key with a long enough retention window catches over 99% of duplicates (simulated).
19. **The shipment status is simply the last scan that came in.** A late "in transit" after "delivered" moves the shipment back to IN_TRANSIT. The truth check flags the order, but the shipment row still goes backwards (`tracking.service.ts` apply(): `shipment.update({ status })` runs whether or not there is a conflict).
    - **Money moves on a held order.** In the same step, `settleAdvance(status)` marks the customer's COD advance ADJUSTED (last scan delivered) or FORFEITED (last scan returned) even when the scans contradict each other and the order is on hold. A money change should need the highest confidence or a person.
    - **Das:** state that only moves forward, through an explicit state machine, turns stale and reordered events into no-ops.
20. **We keep no raw courier message and no source.** We cannot show what the courier actually sent, through which channel (webhook, pull, chat, manual) or when we received each copy. That evidence is what a COD or delivered-after-RTO dispute needs.
    - **Pasquier, Srivastava, Odenike:** capture provenance as it happens, keep the original, and hash the payload.
21. **Courier time is read in the server's zone.** Delhivery's `ScanDateTime` has no zone and is parsed with `new Date()`. It is right only because the Docker image sets `TZ=Asia/Kolkata`. Without that setting every scan would shift by 5½ hours.
22. **Only 3 contradictions are checked** (delivered and returned; delivered after RTO started; moving after delivery) and none carries a confidence.
    - **Odenike:** named defect classes are duplicates, implausible values, timing errors and cross-system disagreement, each with a severity.
23. **Alerts are one per problem, not one per cause.** Incidents group only pickups (courier and warehouse) and payment gateways. A destination hub stalling 40 parcels gives 40 cases.
    - **Pappula:** grouping by root cause cut duplicate alerts ~65% in production and 1,031 alerts to 299 in the reference run.
24. **Severity has 2 levels and no impact score.** WARNING and CRITICAL only; money at risk, promise date and parcels blocked don't set the order of work.
    - **Pappula, Malik, Patil:** route by severity and business impact.
25. **The courier webhook is checked with a fixed token only.** There is no signature over the body and no time window, so a captured request can be replayed. The brand is taken from the home brand (audit #4).
26. **The AI photo reading can accept a "warehouse closed" claim on its own,** and the pickup is then postponed (`room.service.ts` proofVerdict → pickups.postpone). The step can be undone, but no person sees it.
    - **Kao, Zhu, Zerilli:** route by risk and reversibility, and show confidence. Errors hurt trust more than successes repair it.
27. **No measure of each courier's data quality.** We score couriers on delivery, but not on late scans, duplicates, contradictions or unreadable text.
28. **The bridge outbox has no acceptance record.** Rows are marked SENT when fetched, not when WhatsApp accepted them (audit #7).
    - **Andreakis:** recovery from our side alone cannot tell sent from lost; it needs the receiver's record.
29. **Customer screens are text-first.** Return, exchange and address change are multi-step forms in English or Hindi text. There is no step indicator, no listen button and no call-me option on every screen.
    - **Medhi, Thies, Islam, Thakur:** text-free design, voice, step cues, and a live person.
30. **No attention limit on approvals.** Any number of approvals can pile up for one person.
    - **Kao, George:** too many approvals reduce real control.

What we already do right (kept as is):
- The AI only names the intent; code does the work with the same checks as a button (`agent/llm.ts`). That is Odenike's two-layer rule.
- Incident causes are scored by plain rules with the evidence and a confidence shown (`incidents/rank.ts`), as Pappula and Puppala advise.
- An approval is claimed with `updateMany(status PENDING → RUNNING)` before it runs, so two people can't run it twice (Andreakis's claim fence).
- One AWB per courier is unique in the database, and booking has an idempotency key.
- Notifications carry a dedupe key, and the wallet charge is inside the booking transaction.
- Conflicting scans hold the order and stop the customer message until a person has proof.
- Refunds and cancellations are never automatic.

## 3. Acceptance tests that run every day

- Fresh database, then the full end-to-end suite, unit tests, lint, type check, and the API and web builds.
- **Busy day:** 160 orders through store intake, payment, booking, labels, pickups, manifests and scans.
  - Target: no request errors, and every failed delivery shows as NDR.
  - The list pages respond in under 100 ms.
- **Chat recheck (§5):** every row passes.
- **Agent run:** ask, promise, excuse, done, scan closes the case, delivered after RTO, all messages to the bridge outbox only.
- **Courier event run (K):** the same scan sent by webhook and by pull at the same moment gives one row; a scan uploaded 6 hours late is saved and counted; a late "in transit" after "delivered" does not move the status back; contradictory scans hold the order and leave the COD advance unchanged; a replayed webhook is rejected; the whole suite passes with `TZ=UTC`.
- **Agent oversight run (J):** each action type lands in its mode (auto, draft, person, two people); over 15 approvals an hour gives a digest, not auto-approval; the random sample is drawn; every action has a decision log row.
- **Customer run (I) on a phone:** return, exchange and reschedule finished with the step tracker and the listen button, in Hindi and English; no backend words on any screen.

## 4. What we build from the research

Each item lists the papers it comes from (numbers refer to §7), what we build, and how we measure it.

### A. Delivery attempts and fake attempts

| # | Build | From | Measured by |
|---|---|---|---|
| A1 | **Attempt evidence on three signals.** (1) The customer's one-tap answer "I was home / I was not" (built). (2) A call log: the courier calls through our masked number, so we know if a call happened in the attempt window. (3) The attempt location from the courier scan or API, set against the address pin. An attempt with no call, a location far from the pin, or a customer "I was home" is marked **disputed**. | 7, 9, 8 (Singh: 42% / 34%), Wang | Disputed share of "customer not available" per courier, hub and pincode (Singh's fake-attempt rate) |
| A2 | **A disputed attempt does not count** toward the three attempts. The reattempt is requested the same day and the courier gets the evidence. | 7 (3-attempt allowance invites fakes) | Reattempts on disputed parcels delivered within 24 h |
| A3 | **Courier score uses disputed attempts.** Courier choice and the monthly scorecard drop couriers and hubs with high dispute rates. The detection rule is not shown to couriers. | 7 (logic not disclosed, to avoid gaming) | Dispute rate by courier, month on month |
| A4 | **Pre-delivery message at 08:00** to customers out for delivery that day: confirm you are home, share a location pin, or pick another day. Low address scores and urban villages first. | 8 (Singh: −20–25% address failures, 10:1 payoff), Seghezzi | First-attempt success, baseline 77% (Singh) |
| A5 | **Delivery slot and second address.** On the order page: morning, daytime or evening, and an optional office address. Both go to the courier. Residential defaults to morning/evening. | 8 (62% vs 88.5% / 89.7%), 12 (Escudero), Seghezzi | Success by slot |
| A6 | **Zone targets.** First-attempt target of 85% for planned areas and 70% for unplanned areas; promise 24 h vs 48 h by zone, so promises are kept. | 8 | First-attempt success by zone type |

### B. Foundation parity with the big aggregators (booking team)

| # | Build | Measured by |
|---|---|---|
| B1 | GST tax invoice PDF printed with the label (GSTIN, HSN, tax split), one PDF for a bulk batch | 160 invoices + labels in one file |
| B2 | Bulk cancel, bulk reattempt, bulk change address, bulk return from the Orders and NDR lists. Cancel goes to the courier API, and a person confirms. | Bulk action on 50 orders |
| B3 | A4 sheet of four labels, alongside 4x6 | Prints on A4 |
| B4 | Multi-box (MPS) booking where the courier supports it; one master AWB with child AWBs | 3-box order booked |
| B5 | Side-by-side walkthrough of the booking day (New → Ready to ship → Pickups/Manifests → In transit → NDR → RTO → COD) against the big aggregators' screens; fix any missing column, filter or action | Checklist all ticked |

### C. Customer view (as on Amazon, Flipkart, Myntra)

| # | Build | From | Measured by |
|---|---|---|---|
| C1 | Size exchange: the customer picks the new size, a reverse pickup and a forward shipment are booked together, and a person approves | Customer check | Exchange end to end |
| C2 | Refund status and reference on the order (requested → approved by a person → paid, with UTR) | Tirlotkar (delayed refunds) | Customer sees status without asking |
| C3 | Requests: at most two automatic replies, then "talk to a person" with a reference and a promised time (48 h, built) | Tirlotkar (bot loops), Setyowibowo | Share of requests reaching a person within the promised time |
| C4 | Delivery rating after delivery (1–5 plus "did the courier call?"), which feeds A1 | Singh (feedback exposed fakes) | Rating per courier |
| C5 | Delivery code (OTP) for prepaid orders above a value set per brand | Sawant (OTP confirm) | No "delivered, not received" on coded orders |
| C6 | Missed reverse pickup opens a case with the courier at once | Tirlotkar | Reverse pickup in 48 h |

### D. RTO, COD and addresses

| # | Build | From | Measured by |
|---|---|---|---|
| D1 | **One reason code for every NDR and RTO**, mapped to the failed-delivery categories: customer not available, refused, address not found, address incomplete, courier operational, delivered elsewhere, damaged, other. Each code has its fix. | 1, 10 (8 categories), 8 (Delhivery codes) | Every NDR and RTO coded |
| D2 | **RTO% counted one fixed way.** COD RTO rate = COD orders returned ÷ COD orders with a final outcome. Prepaid counted the same way. The window ends 14 days before today and excludes parcels in transit. Shown by 3-digit pin prefix and value band with the count in each. Festive months separate. | 6 (TopEdge) | Same number every time it's run |
| D3 | **The rupee cost of RTO on Reports:** freight both ways, repack and holding (₹180–240 logistics-only per RTO), plus cost per delivered order | 5 (Sawant), 6 | ₹ lost to RTO per month |
| D4 | **RTO-risk score adds:** order value band (Singh: refusal 5% / 12% / 29%), the product's return rate, the customer's past returns, address score and pincode history | 3 (Vidya), 8, 1 | RTO% of flagged vs unflagged |
| D5 | **High-value COD:** above ₹2,000, ask for confirmation and offer pay-online. In high-RTO pincodes, offer a ₹20–30 prepaid discount, tracked weekly; stop it where it has no effect. Never force prepay. | 8, 5 (pays back up to ₹35), Okofu (customers resist new COD rules) | COD→prepaid conversions; RTO in those pincodes |
| D6 | **Address score at intake:** house or flat number, landmark, street, PIN matches city and state, map pin or DIGIPIN, delivered here before. New addresses score as higher risk; low scores get the confirm-address message before booking. | GeoIndia, Govind, Flipkart geocoding, Peelpress | Failed deliveries by score band |
| D7 | **Learn from our own deliveries:** an address delivered successfully before is trusted, and its delivered location is stored for next time | Govind, Flipkart geocoding (they learn from delivered locations) | Repeat-address success rate |
| D8 | **Fast reattempt after a failed COD** (36-hour clock, built); report how many problem parcels the reattempt saved | Safira (−30%), 1 (each extra attempt cuts customer-RTO odds 60%) | Reattempt success |

### E. Courier choice and courier contracts

| # | Build | From | Measured by |
|---|---|---|---|
| E1 | **Courier choice adds** days to first attempt and the spread of delivery days per courier and lane, not just the average. Pick the courier most likely to meet the promised date, then the cheapest among those. | Ye, Shipway (22% vs 35%) | On-time % per courier and lane |
| E2 | Promise date shown to the customer from the chosen courier's own record | Ye (44% abandon over late delivery) | Promise kept % |
| E3 | **Courier contract checklist:** COD remittance cycle and late fee; liability for COD not collected and for delivered-after-RTO; damage and loss claim limits and deadlines; pickup SLA; attempt evidence (call log, location) through the API; NDR reason codes | Ferynando, Dhianty, Putri, Aqil (courier acts for the courier company; proof decides) | Money recovered from couriers per month |
| E4 | Keep an aggregator as a backup courier, not the main path | Hua & Wu, Rong (control is worth more when reliability risk is high) | Bookings on backup only when direct fails |

### F. Cases, timers and the AI agent

| # | Build | From | Measured by |
|---|---|---|---|
| F1 | **Every case type gets a playbook:** class (predictable/random × preventable/not), owner, response time, escalation to whom after how long, closure rule, audit trail | Patil | Median minutes to close; % within SLA; manual escalations per 100 |
| F2 | **Agent limits:** at most N messages and case changes per courier per hour; every action shows its reason and can be undone (built); a weekly sample of 20 agent actions checked by a person | Uchechi | Share of agent actions a person reverses |
| F3 | **Agent KPIs:** first response time to courier messages, share answered without a person, and time to resolution kept separate | Setyowibowo, SkyBridge (74%) | Shown on the KPI page |
| F4 | Agent end to end on the real chat: every pattern in §5 replayed through the agent with the expected action | 26 Dec request | All rows pass |

### G. KPI page (what no paper measures for us)

All per brand, monthly, with the definition next to each number:
- pickup SLA hit rate;
- booking success;
- embargo-blocked bookings;
- COD remittance match;
- refusals after order changes;
- RTO-request compliance;
- first-attempt success by zone;
- disputed attempts;
- RTO by reason;
- cost per delivered order.

### H. Control tower for the operations team

The business portal opens on what needs action, grouped by cause, not a long list of parcels.

| # | Build | From | Measured by |
|---|---|---|---|
| H1 | **One incident per cause.** Open scan cases are grouped by courier, destination hub (or 3-digit PIN prefix), courier status code and a 6-hour window. A case whose cause is already an open incident is attached to it, not raised again. Closing the incident closes its cases. This extends today's pickup and gateway incidents (`incidents/rank.ts`) to scan cases. | Pappula (roots are failures with no failing source upstream; 1,031 alerts → 299 incidents) | Cases per incident; duplicate alerts per day |
| H2 | **Impact score and four levels.** Score = ₹ at risk (COD + order value) + hours past the promised date + 3 × parcels blocked + a weight for the type (high-value COD, customer escalated, money already moved). Levels: P1 money or customer harmed now, P2 today, P3 this week, P4 for information. The list is sorted by score. | Pappula (weights by criticality, + 3 × blocked), Malik (route by severity), Patil | Median time to act on P1 |
| H3 | **Health checks against each courier's own normal.** Alert when a courier's scan lag is above its own 14-day p95, its webhook is silent for twice its usual gap, a sync run is missed, or unreadable scans rise. Alert only after two checks in a row, and not inside a declared holiday or courier downtime window. | Pappula (rules against own baseline, repeat breach, maintenance windows) | False alarms per week |
| H4 | **Every courier status in plain words with the next step**, in English and Hindi (e.g. "EOD-74: customer asked for another day → confirm the new date"). | Puppula (semantic layer and action hint) | Statuses without a plain label = 0 |
| H5 | **Grouped actions and tiered recovery.** One button chases every parcel in an incident with one message per courier group (the autopilot, built). A courier API timeout is retried 3 times, 5 minutes apart. A data or rule failure goes straight to a person. | Pappula (3 retries 5 min apart; schema and rule failures to a person), Desai (retry stages, then dead letter) | Incidents closed without a person; retries that succeeded |
| H6 | **Drill-through.** Incident → parcels → each scan with the courier's original message, where it came from (webhook, pull, chat, manual) and when it arrived (K1). Only the scans that explain the current status are shown first. | Odenike (lineage), Liu (prune the graph to what explains it) | Disputes answered from the screen alone |
| H7 | **Case life cycle:** New → Triaged → Under review → Resolved or Accepted → Closed. A wrong value is marked and routed, never quietly corrected. Shows precision (cases a person agreed with), time to acknowledge, time to resolve, repeats and backlog. | Odenike | Shown on the KPI page (G) |
| H8 | *After 29 Dec, needs labelled data:* a model suggests the recovery route for a case. Rules stay the default until it beats them on our own data. | Puppala (0.883 vs 0.742, synthetic data only) | Route accuracy vs rules |

### I. Customer side: fewer failed deliveries, easy for every reader

| # | Build | From | Measured by |
|---|---|---|---|
| I1 | **Picture first.** Every customer action has an icon, a short label in Hindi or English and a 🔊 listen button that reads it aloud. Big tap areas, one action per screen. | Medhi 2011, Medhi & Thies 2015, Islam 2023, Thies 2017 (voice first) | Tasks finished without help |
| I2 | **Step tracker** on every task with more than one step (return, exchange, change address, reschedule): "Step 2 of 3", numbered buttons, and a clear confirmation after each tap. | Thakur & Chanana 2025 (recognition is fine, multi-step tasks cause drop-off) | Drop-off by step |
| I3 | **"Call me" on every screen**, which opens a request with a reference number and a promised call-back time | Thies 2017, Tirlotkar, C3 | Call-backs on time |
| I4 | **WhatsApp messages carry a one-tap link** to the exact screen. They never rely on ticks, group labels or a menu of numbers. | Thakur & Chanana 2025 (grey ticks and admin labels misread) | Link opens per message |
| I5 | **Predict, offer, then a capped incentive.** A parcel with high failure risk (D4 score plus COD, weekend, value) gets a message the evening before: three delivery windows to choose from. The choice goes to the courier. For high-value COD in high-RTO pincodes, offer prepay with a small discount capped at half the saving we expect, at most ₹30, and stop where it doesn't pay back. Never override the customer. | KK 2026 (predict, negotiate, incentivise; ½ of expected saving), Pratama 2026 (COD is the biggest failure factor), Lim 2023, Sawant | First-attempt success, offered vs not offered |
| I6 | **COD amount reminder** the day before and on the morning of delivery: "Keep ₹1,249 ready, or pay online here". | Pratama 2026 (cash payment weight 0.196, the top factor) | COD refusals |
| I7 | **Customer replies are drafts and fixed texts.** Anything that changes the order (cancel, refund, address after pickup) goes to a person, and the customer sees the reference and the time. | Kostenko 2025 (drafts and undo built trust), Zerilli 2022, rule in §0 | Changes made without a person = 0 |

The customer side still shows nothing of the backend (§0).

### J. AI agent: two layers and real oversight

| # | Build | From | Measured by |
|---|---|---|---|
| J1 | **The AI reads and drafts; code does the writing.** This is already true for intents (`agent/llm.ts`). Close the gap where the Proof agent postpones pickups and edits cases directly: every agent write goes through a named tool with an allow-list per agent and the same checks as a button. | Odenike (least privilege; writes need authority), Zhu 2026 | Agent writes outside a tool = 0 |
| J2 | **Each action type has a mode by risk and undo-ability.** Auto: reminders, chasing, a pickup postponed by verified proof. Draft for a person: courier switch, customer message on a conflict. Person only: refund, cancel, courier claim, COD write-off. Two people: write-off or liability above ₹5,000. | George 2026 (modes A, H, R, D, X), Kao 2026 (risk, reversibility, authority, attention) | Actions by mode per week |
| J3 | **Attention budget.** At most 15 approvals per person per hour. Over the budget, low-risk items are batched into one digest. High-risk items are escalated to the next person, never auto-approved. | Kao 2026 (frequent approvals reduce real control), George 2026 (overload raises escalation) | Approvals per person per hour; time per approval |
| J4 | **Approval card:** the draft, the evidence, a confidence (High, Medium or Not sure), the rule it follows and an undo button. On high-risk cards the person sees the evidence before the agent's suggestion. | Kostenko 2025 (72.5% vs 45.3% drafts accepted, 38% faster), George 2026 (look first, then see the model), Zhu 2026 (rationale, confidence, appeal) | Drafts accepted as is; overrides |
| J5 | **The agent may abstain.** If the reading is unsure, or the AI and the rules disagree, the agent says so and hands the case to a person. | Puppala (confidence-based escalation), George 2026 | Abstain rate; errors after abstain |
| J6 | **Random check and circuit breaker.** 5% of automatic actions, at least 20 a week, go to a person to grade. If more than 10% of one action type is reversed over two weeks, that type drops from Auto to Draft by itself. | George 2026 (random audit of cases not escalated), Uchechi, Zhu 2026 (circuit breakers) | Reversal rate per action type |
| J7 | **Decision log** for every agent action: model and version, input, output, confidence, rule, what the person did and how long it took. | George 2026 | Every action has a log row |
| J8 | **Track record on the card:** "the agent was right 46 of the last 50 times on this type". | Zerilli 2022 (continuous performance feedback and confidence beat explanations; errors hurt trust more than successes repair it) | Overrides after an agent error |
| J9 | **New action types start as Draft** for two weeks and move to Auto only after a clean random check. | Odenike (phased rollout), Kao 2026 | Types promoted and demoted |

### K. Courier events: store everything, trust by evidence, act by consequence

Full design, code evidence and alternatives: [carrier-reconciliation-evaluation-26-dec.md](carrier-reconciliation-evaluation-26-dec.md).

| # | Build | From | Measured by |
|---|---|---|---|
| K1 | **Keep every courier message as it came:** webhook, API pull, chat or manual entry, with the channel, the time received, the payload, its hash and the signature result. One row per unique payload. | Das 2026 (inbox), Odenike (keep the source), Pasquier 2017 (record provenance as it happens) | Scans with no source message = 0 |
| K2 | **A fingerprint on each scan:** a hash of courier, AWB, status code, event time and place. Unique in the database, saved with insert-or-skip in the same transaction as the status change. The courier's StatusCode and location are kept. | Juluri 2023 (content-hash key, stored with the effect), Das 2026, Pandey 2026 | Duplicate scans = 0 under a webhook and a pull at the same time |
| K3 | **Late scans are saved, not dropped.** History is ordered by event time, with ties broken by lifecycle step. The shipment status only moves forward. A late scan updates the history and the attempt count. It moves the status only if it is newer, and a terminal status (delivered, returned) changes only through a conflict rule and a person. | Ramaki 2026 (order by event time), Das 2026 (forward-only state), Lamport 1978 | Late scans kept; status reversals = 0 |
| K4 | **Courier lag per courier:** received time minus event time, p50 and p95 per day. Two scans closer than that courier's p95 lag are ordered by lifecycle step, not by clock. | Haseeb 2025 and 2026 (order only what the clocks can tell apart), simplified | Lag per courier on the KPI page |
| K5 | **Confidence for each status change,** from the source (signed webhook, API pull, chat reading, manual entry), whether two sources agree, any contradiction and unusual lag. At high confidence it is applied. At medium it is applied, but there is no customer message and a case opens. At low it is held. **Anything that moves money** (COD advance, RTO charge, refund case) needs the highest level or a person. | Consensus answer 5 (confidence weighted by source, escalation by consequence), Odenike, George 2026 | Money changes made on a held order = 0 |
| K6 | **More contradiction rules:** duplicates; impossible orders (delivered before picked up); a jump between far-apart cities within minutes; event time in the future or over 30 days old; courier says delivered but the customer says no; COD remitted ≠ COD collected. Each rule has a level (H2). | Odenike (R1–R5), statusConflict (built) | Contradictions found per courier |
| K7 | **Signed courier webhooks:** an HMAC over the raw body with a timestamp, a 5-minute window and a constant-time compare, plus an event-id inbox. The brand comes from the AWB, never the home brand. The fixed token stays for couriers that can't sign, at lower confidence. | Das 2026 (webhook guards), audit #4 | Replayed request rejected |
| K8 | **Customer messages only on a real change.** A message is sent only if the status, the expected date or the attempt count changed. Several scans within 2 minutes give one message. | Pandey 2026 (−88% events after delta check) | Messages per delivered order |
| K9 | **Tamper-evident history.** Each shipment's events are hash-chained (each hash includes the previous one), and a daily summary hash is stored per brand. A dispute export shows the chain. No blockchain. | Srivastava 2026, Ramaki 2026 (canonical JSON) | Chain verifies on export |
| K10 | **Outbox the bridge can't double-send or lose:** claimed with `FOR UPDATE SKIP LOCKED` and a generation number; marked SENT only on the bridge's acknowledgement; retried 3 times with growing gaps; then dead-lettered with the reason, with a replay button. | Andreakis 2026 (receiver's record, fence), Das 2026, Desai 2026 | Outbox rows stuck > 1 h = 0 |
| K11 | **A timed-out booking asks the courier before booking again** (look up by our order reference), so no second AWB is created. | Andreakis 2026 (a timeout can mean done, not done or unknown), audit #2 | Orphan AWBs = 0 |
| K12 | **Nightly reconciliation:** for every active shipment, pull the courier's status and compare. Each difference becomes an event with source "recon", processed by the same code path. | Das 2026 (`recon:` events), Desai 2026 | Differences found and closed per night |
| K13 | **Courier times read as India time explicitly** (+05:30) when the courier sends no zone, not through the server's TZ setting | Code check (gap 21) | Test passes with TZ=UTC |
| K14 | **Courier data quality score** per week: % late, % duplicate, % contradictory, % unreadable. Feeds the courier scorecard (E) and the K5 source weights. | Pappula (rule health), Odenike | Shown per courier |
| K15 | **Keep the evidence long enough:** raw messages 180 days; fingerprints for the life of the shipment plus 90 days, well past any courier's resend window. | Andreakis 2026 (once dedupe evidence expires, a replay looks new), Juluri 2023 (window ≥ several × the resend gap) | No duplicate after a late resend |

**India sources (K):**
- **Delhivery:** its API is documented (pull by AWB, and push on contract) and is live with us.
- **Blue Dart, DTDC, Xpressbees, Ekart, Shadowfax, Ecom Express, Amazon Shipping:** demo adapters until we have contracts and keys.
- **India Post and regional transporters:** usually no push. Their scans come from tracking pages, chat or manual entry, and count as lower-confidence sources in K5.
- **E-way bill:** built 24 Dec for parcels over ₹50,000.
- **ULIP and FASTag** vehicle data need a government registration. They suit B2B truck lanes, not parcels, so they are not in scope by 29 Dec.

**Checked and not used:**
- blockchain anchoring (Ramaki, Srivastava);
- Bloom clocks (Ramabaja) and vector clocks (Lamport), because our database already puts events in one order;
- Chronolattice (Zhou), because it has no experiment;
- kernel-level provenance (CamFlow), whose vocabulary only is used;
- Kafka or stream engines (Desai), because a Postgres outbox is enough at our volume;
- poisoning detection (LineageSentinel), until we train models.

### L. Frontend and UI/UX: easy for our team and for any company

The aim is that a new brand signs up, connects its store and books its first parcel on its own in under 15 minutes, and that Sakshi's team runs a 160-order day from one screen. The research points the same way throughout: show what needs action first, use plain words with the next step, ask for one decision at a time, and put the evidence before the suggestion.

**Business portal (our team and any brand)**

| # | Build | From | Measured by |
|---|---|---|---|
| L1 | **Exception-first home.** The first screen shows only what needs a person today, as incidents sorted by impact (H1, H2): "3 pickups late at Ekart, ₹4,200 COD at risk → Chase all". Parcels that are fine are summed up in one line ("142 on track"). Zero open items shows "All clear" plus the next pickup time. | Pappula (1,031 alerts → 299 incidents), Odenike (alert fatigue), Kao 2026 (attention is limited) | Time from login to the first action; items on screen per action taken |
| L2 | **Plain status with the next step on every row.** No courier codes on the main screens: "Customer asked for another day → confirm the new date" (H4). The courier's code and original message open one tap below (H6). English and Hindi. | Puppala (semantic layer), Medhi 2011 (labels people understand) | Rows that still show a raw code = 0 |
| L3 | **Guided setup for a new company** in 5 steps with a "Step 2 of 5" bar: (1) brand name and GST, (2) pickup warehouse, (3) connect the store: Shopify, WooCommerce or CSV, with a test order that shows up live, (4) choose couriers (Delhivery live, others demo until keys are added), (5) book a test parcel. Each step can be skipped and resumed. A checklist stays on the home screen until all 5 are done. | Thakur & Chanana 2025 (multi-step tasks cause drop-off; steps and confirmation fix it) | Brands that finish setup alone; minutes to the first booking |
| L4 | **Booking in one screen and in bulk.** Select orders → the recommended courier, price and reason ("cheapest with a good record to 560001") are already filled in → Book. Bulk book 160 orders with one click and one summary of what failed and why. The keyboard works throughout (j/k to move, x to select, b to book). | Booking-team parity (B1–B5); load test at 160 orders | Clicks per booking; bulk booking time |
| L5 | **Approval cards** for the agent (J4): the draft, the evidence first, the confidence, the rule, Approve / Edit / Reject, and undo for 10 minutes. No more than 15 cards per person per hour; the rest go into one digest (J3). | Kostenko 2025 (drafts with undo: 72.5% accepted vs 45.3%, 38% faster), George 2026, Kao 2026, Zerilli 2022 | Drafts accepted as is; time per approval |
| L6 | **Role-based menus.** Each person sees only their own work: ops (pickups, cases), finance (COD, wallet, invoices), founder (KPIs, money saved), vendor (pack and hand over), courier partner (their pickups and cases). Fewer menu items means less to learn. | Odenike (least privilege), Hick's law (choice time grows with options) | Menu items per role; help requests per role |
| L7 | **Help in the place it is needed.** A "?" next to each section opens a 3-line answer with a 20-second clip, in English and Hindi, from the existing how-to guide. Empty screens explain what will appear and how to make it appear. | Medhi & Thies 2015 (short video beats text for new users), Islam 2023 | Help opened then task finished |
| L8 | **Search everything from one box** (Ctrl+K): an order number, AWB, phone or customer name finds the order, its parcel, its cases and its money in one result. | Ops chat: most questions start with "status of AWB …" | Time to answer "where is this parcel?" |
| L9 | **Safe by design.** Money, cancel and refund buttons always ask for a reason and show what will happen ("₹1,249 will be refunded to UPI"). Nothing that moves money is one click. Every change shows who made it and when. | Rule in §0; Kostenko 2025 (undo builds trust) | Wrong actions reversed per week |

**Customer side (as on Amazon, Flipkart and Myntra)**

| # | Build | From | Measured by |
|---|---|---|---|
| L10 | **Picture and voice first** (I1): icon, short label and a 🔊 listen button on every action; big tap areas; one action per screen; Hindi and English switch on every page. | Medhi 2011, Medhi & Thies 2015, Thies 2017, Islam 2023 | Tasks finished without help |
| L11 | **Step trackers** for return, exchange, address change and reschedule (I2): "Step 2 of 3", a clear confirmation after each tap, and a reference number at the end. | Thakur & Chanana 2025 | Drop-off by step |
| L12 | **A parcel timeline like the big marketplaces:** ordered → packed → shipped → out for delivery → delivered, the promised date, the courier's last place in plain words, and one main button for what the customer can do now (pay online, choose a time, call me). No courier chats, cases, agents, courier money, vendors or the feature map, ever (§0). | Customer runs (§3); rule in §0 | "Where is my order" calls |

**Quality bar for every screen**

| # | Build | From | Measured by |
|---|---|---|---|
| L13 | **Fast on a cheap phone and slow 4G:** first screen in under 2.5 s, interactions under 200 ms, pages under 300 KB of JavaScript, lists paged at 50 rows, and a skeleton while loading. | Web Vitals (LCP ≤ 2.5 s, INP ≤ 200 ms); load test | LCP and INP on a mid-range Android phone |
| L14 | **Accessible:** WCAG 2.2 AA contrast, every action works by keyboard and screen reader, tap targets at least 44 px, text that can be zoomed to 200%, and status shown by words and icons, never colour alone. | WCAG 2.2 AA; Islam 2023 (low-literacy users) | Automated accessibility check with 0 serious issues |
| L15 | **One design system** for both portals: the same buttons, colours, spacing and words everywhere, so a person who learns one screen knows them all. The customer side uses the brand's own logo and colour, so each company's customers see their brand, not ours. | Consistency heuristic (Nielsen); same-service-per-brand rule (25 Dec) | Screens using shared components |
| L16 | **Usability check with real people before 29 Dec:** 5 tasks (book an order, chase a late pickup, approve an agent draft, set up a new brand, a customer reschedules) done by Sakshi's team and 3 customers, timed, with every point where someone got stuck fixed. | 5-user usability testing (Nielsen) | Task success rate; time per task |

### M. Standard aggregator features (asked for by mam on 27 Dec)

Mam wants every standard feature a brand gets on the big aggregators, as well as everything we designed ourselves (group autopilot, Jarvis, the Proof agent, money protection, courier-event checks, the customer portal). These are added; nothing of ours is replaced. ✅ = built and tested, 🔶 = partly built, ⬜ = not built.

| # | Standard feature | Here today | Status | When |
|---|---|---|---|---|
| M1 | Compare courier rates; recommended courier | Rate calculator; booking panel picks by price and our own delivery record | ✅ | Done |
| M2 | Pincode serviceability check | Before booking, with embargoes | ✅ | Done |
| M3 | Store connections | Shopify, WooCommerce, order API, CSV upload | 🔶 Amazon, Flipkart and Magento not connected | CSV covers them now; direct connectors after 29 Dec |
| M4 | Bulk order upload (CSV) | Orders → upload | ✅ | Done |
| M5 | Bulk booking | Select orders → Book | ✅ | Done |
| M6 | Bulk cancel and bulk NDR actions (reattempt, new address, return) | One at a time | ✅ bulk deliver again, return and cancel, each with a reason | Done 27 Dec |
| M7 | Shipping labels, 4×6 thermal | Printed from the order | ✅ | Done |
| M8 | A4 sheet, 4 labels a page | — | ✅ A4 sheet, 4 labels a page | Done 27 Dec |
| M9 | Pickup manifest | Per pickup, PDF | ✅ | Done |
| M10 | GST tax invoice with the label | — | ✅ GST invoice printed with the labels, one number per order | Done 27 Dec |
| M11 | Multi-box shipments (one order, several boxes) | — | ✅ up to 10 boxes per order | Done 27 Dec |
| M12 | Several pickup addresses and warehouses | Settings → warehouses | ✅ | Done |
| M13 | Pickup scheduling | Pickups, with the courier asked automatically | ✅ | Done |
| M14 | Branded tracking page | Customer portal per brand | ✅ the brand's logo and colour on its customers' order page (Settings); a colour too light for white text falls back to ours | 28 Dec (L15) |
| M15 | Customer updates by SMS and email | SMS (MSG91); email for staff | ✅ every customer update also goes by email when the store gave one | 28 Dec |
| M16 | NDR panel | Issues → Delivery & NDR; customer answers on the portal | ✅ | Done |
| M17 | RTO management | Returns, warehouse check-in, damage claims | ✅ | Done |
| M18 | RTO risk score before shipping | One risk score per order with reasons (value band, product returns, address score, past returns, area), the same at intake, booking and the order page | ✅ built 29 Dec (D4) | done |
| M19 | Address verification | Address check holds the booking | ✅ | Done |
| M20 | COD order confirmation | Risky COD confirmed by the customer | ✅ | Done |
| M21 | COD remittance tracking | Matched parcel by parcel; short and late chased | ✅ | Done |
| M22 | Early COD (paid in 1–2 days) | — | ⬜ needs a finance partner (it is a loan) | After 29 Dec |
| M23 | Wallet, recharge and billing | Shipping wallet with grace credit | ✅ | Done |
| M24 | Weight discrepancy disputes with photos | Packing photo and size kept as proof | ✅ | Done |
| M25 | Customer returns (reverse pickup) with check | Returns with weight check | ✅ | Done |
| M26 | Exchange (another size) | — | ✅ exchange for another size or colour, approved by a person | Done 27 Dec |
| M27 | Delivery code (OTP) for high-value parcels | — | ✅ delivery code for high-value prepaid parcels | Done 27 Dec |
| M28 | Shipment insurance | Warning when the value is above the courier's claim limit | ✅ an "insure" tick at booking above the claim limit, fee 1% (at least ₹20) shown first; value and fee kept for the claim | 28 Dec: "insure" tick with the cost shown, value kept for the claim |
| M29 | Developer API with keys, and webhooks | Order and courier webhooks with per-brand secrets | ✅ API key per brand in Settings (shown once, stored as a hash), order intake and order status with the key, docs page /developers | 28 Dec: API key per brand in Settings, docs page |
| M30 | Team members with roles | Founder, ops, finance, support, vendor, courier partner | ✅ | Done |
| M31 | Reports and downloads | Reports, scorecards, money saved | ✅ Download CSV on orders, issues, returns, courier invoices and COD payouts (Excel-safe) | 28 Dec: "Download CSV" on every list |
| M32 | Support tickets | Issues, with owner, clock and promise | ✅ | Done |
| M33 | Heavy and B2B (cargo) shipping | — | ⬜ | After 29 Dec |
| M34 | International shipping | — | ⬜ | After 29 Dec |
| M35 | Same-day and hyperlocal delivery | — | ⬜ | After 29 Dec |

**Count:** 20 built, 7 partly built, 8 not built. The 6 not built that matter every day (M6, M8, M10, M11, M26, M27) are on 27 Dec; the 7 partial ones are finished on 28 Dec; early COD, cargo, international and hyperlocal need partners or real volume and come after 29 Dec. The help page's "Standard features" table is updated on 29 Dec to show all 35.

### Done on 29 Dec

- **D3, D8:** Reports shows the money lost to returns (freight both ways plus ₹40 handling), sales that came back, cost per delivered order, and the parcels the fast reattempt saved.
- **D4, D6, D7:** one risk service scores every order the same way at intake, booking and on the order page. It weighs the value band, the product's own return rate, past returns, the area and a 0–100 address score. An address we delivered to before is trusted, and a weak address is confirmed with the customer before booking.
- **D5:** any COD above ₹2,000 is confirmed or paid online. In areas where 25% or more come back, a ₹20–30 prepaid discount is offered, and it stops by itself where 10 offers in 4 weeks converted none.
- **A1–A3:** failed attempts are counted, and a disputed one does not count toward the three. The courier gets three signals as evidence (customer, call log, scan place). Couriers with 5% or more disputed attempts are not recommended, and the scorecard has a "Nobody came" column.
- **A4:** at 8 am, every customer due that day is asked "will you be home?", with the COD amount to keep ready, weakest addresses first.
- **A5:** customers pick morning, afternoon or evening and can add an office address. If the parcel is already with the courier, its group is told once.
- **A6:** first-attempt delivery by area type (planned 85%, unplanned 70%), and unplanned areas are promised one day more.
- **E1, E2:** courier choice first keeps the couriers that meet the promised date here (on-time %, typical and slow days), then takes the cheapest. The customer's date comes from that courier's slow-case record.
- **E3, E4:** a contract checklist for each courier on the Rate calculator page. Aggregator couriers are a backup only.
- **N1:** the customer is asked "would you recommend?" after delivery. A low score opens a case, and a happy customer gets a WhatsApp share button. Brand admins are asked monthly. NPS is on the KPI page.
- **N2:** objectives and key results on the KPI page, money first. Each scores 0 at the worst acceptable value and 1 at the target, and admins set the targets and owners.
- **N3:** purpose, job stories and six personas on the help page and in the README.
- **Checks:** 12 new end-to-end tests. Fresh database: 242/242 in IST and 242/242 in UTC, unit 198/198, lint clean, web build clean.

### Done on 30 Dec

- **I1, I2, I3, I4, I7 (customer page):** a 🔊 Listen button reads the order out in Hindi or English. Requests show "Step 1 of 2" and then "Step 2 of 2 · Done" with the reference. "Call me" opens a case for a person with a promised call-back time (within 2 hours from 9 am to 5 pm, otherwise 11 am). Every message link opens the exact screen (?do=time, day, reattempt, rate). Every request shows its reference and its reply-by time.
- **I5, I6:** at 6 pm, parcels due tomorrow with a risk of 60 or more, or COD of ₹1,000 or more, get one message. It asks the customer to pick a time and keep the cash ready. High-risk, high-value COD also gets a discount for paying online, capped at half the expected return cost and never above ₹30. The 8 am message reminds them of the cash again.
- **L5, L9:** refusing an agent request needs a reason, which stays in its record. Approvals from the last 10 minutes can be marked "I changed my mind", with the steps to undo them. The refund and wallet forms say what the click will do first.
- **L7:** a "?" beside Orders, Issues, Returns, COD payouts, money lost and the targets, in English and Hindi, linking to the guide. Empty screens say what will appear.
- **L8:** Ctrl+K from anywhere. Typing an order number, AWB, phone or name shows the order with its parcel, its open cases and its money; anything else goes to the AI.
- **L10–L12, L15:** the customer page uses the shop's logo and colour, puts one main action first (pay online, deliver again or confirm address), and has 44 px tap targets.
- **L14:** an axe-core check (WCAG 2.2 AA) of the customer page and the join page: 0 violations after fixing 13 contrast issues.
- **M14, M15, M28, M29, M31:** see the table above.
- **N4:** a public page at /join that explains, in a founder's words, what the platform fixes, with a sign-up request form. Bots are ignored and repeats limited. The platform team sees the requests in Settings and marks each call.
- **Demo:** run in a browser as a new brand (join, developer docs), as the founder (look, API key, Ctrl+K, help, approvals, CSVs) and as a customer on a phone screen (brand colour, Listen, the time screen from a message link, Call me, references). There were no page errors and no failed requests. It found the main button in our colour and "Done" said twice; both are fixed.
- **Checks:** 9 new end-to-end tests. Fresh database: 251/251 in IST and 251/251 in UTC, unit 198/198, lint clean, web build clean.
- **Not built:** the 20-second help clips (L7) need recorded video. L13 (speed on a cheap phone) is not measured yet; it is planned for the 31 Dec publish run.

### Replay of the aggregator group chat (13 Nov to 29 Dec)

Each real case from the aggregator WhatsApp group, and what the platform does with it now.

| Case in the chat | What happens now | Proof |
|---|---|---|
| Pickups not done, AWBs ageing for days; a pending-pickups CSV sent every morning by hand | The 9 am pickup list goes to each vendor and courier by itself. A missed slot opens a case on the courier, and a courier that keeps missing pickups is no longer recommended. | Tests: ageing list, missed pickups not recommended |
| "Picked up but not scanned", "scanned but not picked up" | The vendor records the handover with a code. No pickup scan 3 hours later opens a case with the proof. | Test: handover, 3-hour watchdog |
| "Warehouse was closed" on a Saturday; "items not ready" from Xpressbees | The claim is checked against the warehouse's declared hours, and the vendor answers with a photo. | Tests: warehouse-closed claim |
| "DA asks the seller to come to a far-off location" | A firm reply: the executive collects from the vendor. | Test: "too far, drop at the hub" |
| Invoice paid but booking blocked; payment not adjusted for days | A short wallet never stops a packed order: it ships on grace credit. We book on our own courier contracts. | Test: grace credit |
| Wrong charges, partial payment, asking for a credit note | Each invoice line is checked: only the right amount is approved, wrong lines are held in one case, and a promised credit note is matched. | Test: courier invoice check |
| COD order paid online later; the label still said COD and the courier refused delivery (AWB 80200394713) | The store update turns the order prepaid once the money is in, and the courier is told in its group not to collect. | Tests: paid later in the store |
| RTO asked, but marked delivered; refund given | A delivery after the return started becomes a claim on the courier and never settles the money. | Tests: delivered instead of returned |
| COD delivered without collecting payment (CN of ₹614) | Each COD parcel is matched to the payout by AWB. A parcel not paid in time opens a case on the courier. | Test: COD not paid in time |
| NDR because the contact details were missing | An order with no phone or a bad pincode opens an issue at intake, before booking. | Test: no phone or bad pincode |
| Pincode 560064 blocked by the courier (embargo) | A "non-serviceable" scan is learned, and that pincode books the next courier. | Test: non-serviceable is learned |
| Short shipments, reimbursement | A box far lighter than when it left opens a claim at check-in. | Test: returned box lighter |
| "Courier authentication failed" for BD Air | A connection check per courier in Settings, before booking fails. | Settings → Couriers |
| Contact person left; messages not acknowledged | Every case has a named owner on both sides. An overdue case climbs to the manager, the courier's account manager and the founder. | Test: escalation ladder |
| Aggregator outage on 24 Dec: "unable to log in and book" | No aggregator in the middle: we book straight with each courier, so one company's outage does not stop shipping. | Direct booking |

### N. Inbound gaps (HubSpot Inbound course, 28 Dec)

The platform serves three groups the inbound way: the brand team, the end customer and the courier. Checked against the course on 28 Dec; these close the gaps.

| # | Build | From | Measured by |
|---|---|---|---|
| N1 | **Referral loop (flywheel).** After delivery the customer is asked "How likely are you to recommend this shop?" (0–10) next to the star rating; brand admins answer the same about D2C Logistics once a month. Promoters (9–10), passives, detractors (0–6) and NPS on the KPI page; a detractor opens a case for support; a promoter brand is asked for a referral. | Inbound: flywheel, delight, NPS | NPS per month; detractor cases closed |
| N2 | **Targets as objectives and key results.** The KPI page shows each objective with its key results, the target, today's value and a 0–1 score (0.7 is healthy): first-attempt delivery, RTO %, case fix time, COD paid on time, NPS. Admins set the targets. | Inbound: OKRs, MSPOT | Every key result has a target and an owner |
| N3 | **Purpose, job stories and personas** written where the team sees them (help page, README): one-line purpose, the job each group hires us for, six personas (founder, ops lead, finance, vendor, courier lead, customer) with problem, goal and worry. | Inbound: company purpose, personas, buyer's journey | Mam can say who each portal is for |
| N4 | **Attract page for new brands:** a public page that helps first (how to cut RTO, what a fake attempt looks like, COD reconciliation), then shows how the platform does it, with a sign-up request. No backend workings shown. | Inbound: attract | Visits to sign-up requests |

## 5. Chat recheck: every problem in the courier chat

Each row has a test, marked pass or fail on 26 Dec and again on 29 Dec. Run on 26 Dec on a fresh database, in India time and in UTC: unit 150/150, e2e 192/192.

| Chat problem | Platform answer | Test | 26 Dec |
|---|---|---|---|
| Pickups pending since 6 Nov; "will pick today" repeated | Pickup case with promise time, the agent chases, escalation by playbook (F1) | `day11-partner`, `day26-27`: promise missed → escalated | ✅ Pass |
| Scanned but not picked / picked but not scanned | PICKED_NOT_SCANNED case; vendor handover code | `dec18-pickups` | ✅ Pass |
| "Warehouse closed" excuse | The Proof agent replies with the warehouse hours and asks for a shutter photo | `day11-partner`, `day9-issues` | ✅ Pass |
| Payment not accounted, bookings blocked | Wallet and billing check, case to finance | `dec10`: grace credit, recharge case, exact amount | ✅ Pass |
| BD Air "authentication failed" | Connection check, fallback courier | `day10-watchdog`: failover + BOOKING_FAILED case | ✅ Pass |
| DA asks the seller to drop far away | PICKUP_FAR_DROP case | `dec18-pickups` | ✅ Pass |
| XB not picking from a location | Pickup moved to another courier when it is not confirmed | `day3-4`: parcels moved, red flag | ✅ Pass |
| RTO in transit for damaged packaging | Damage claim with packing photos | `dec10`, `dec24-money` | ✅ Pass |
| COD shown on a paid order (18908-1) and refused | Store update → payment recheck → courier told | `dec26-store-sync` | ✅ Pass |
| RTO asked, but delivered (80200394713) | DELIVERED_AFTER_RTO critical case; courier liable (E3); no money moves while the scans disagree | `dec22-courier-sync`, `dec26-events` | ✅ Pass |
| Delivered without collecting COD ₹614 | COD reconciliation mismatch → claim | `dec24-money`, `day26-27` | ✅ Pass |
| Customer address missing → RTO | Address check holds booking until the customer confirms | `dec7` | ✅ Pass |
| Pincode 560064 embargo | Embargo list blocks booking and picks another courier | `dec23-routing` | ✅ Pass |
| Short shipments | The executive takes fewer parcels than booked → a case on the pickup with how many were left (27 Dec); weight check at return check-in | `dec27`, `dec24-money` | ✅ Pass (27 Dec) |
| Pickup executive harassing a customer | Critical case sent straight to the courier's regional manager (27 Dec) | `dec27` | ✅ Pass (27 Dec) |
| BD 5 kg rate card missing | Rate card check before booking | `dec23-routing` | ✅ Pass |
| GST input and invoices | B1 tax invoice; courier invoice check | `dec24-money` | ✅ Pass |
| Aggregator offline on 24 Dec | Direct couriers keep booking; bookings from the previous platform never repeated | `dec5` | ✅ Pass |
| Failed delivery text from couriers | Status read by meaning (26 Dec fix) | `dec26-store-sync` | ✅ Pass |
| The same scan sent by webhook and pull, or twice | Saved once by fingerprint; the original message kept and counted | `dec26-events` | ✅ Pass |
| A failed attempt uploaded hours late | Saved and counted as late, status not moved back | `dec26-events` | ✅ Pass |
| "In transit" after "delivered" | Status stays delivered; a case for a person | `dec26-events` | ✅ Pass |
| Courier time without a zone | Read as India time on any server | `dec26-events`, `events.spec` | ✅ Pass |

**Result:** 21 pass, 2 partial, 0 fail on 26 Dec; the 2 partial rows passed on 27 Dec, so 23 of 23 pass.

**Busy day (26 Dec):** 160 store orders in with 0 errors (p95 193 ms); 160 one-click bookings with 0 errors (p95 435 ms); every screen p95 under 0.25 s. Then 480 courier messages for the 160 parcels, with duplicates sent at the same moment: 0 failed, in 3 seconds, exactly one "in transit" row per parcel, 0 duplicate rows, and all 480 messages kept with repeats counted.

## 6. Day by day (locked)

The order is fixed: first what can lose money or data, then what customers and the booking team see, then the research features, then the publish run. Each day ends with the full §3 run on a fresh database, a commit, a push and a green CI.

### 26 Dec (Sat, tonight): data you can trust

0. **Audit fixes that can lose money or let someone in** (audit Part 1):
   - booking lock (#1);
   - ask the courier before rebooking after a timeout, and cancel orphan AWBs (#2, K11);
   - require the login secret in production (#3);
   - courier scans, payments and Woo orders take the brand from the record, never the home brand (#4–#6);
   - one job runner (#10).
1. **Courier events, foundation (K1, K2, K3, K7, K13):**
   - raw message store;
   - scan fingerprint with a unique key, and StatusCode and location kept (#9, #11);
   - late scans saved, and status that only moves forward;
   - no money change on a held order (gap 19);
   - signed webhooks;
   - explicit India time.
2. **Land today's fixes:**
   - store changes and WooCommerce;
   - courier text read by meaning, with unreadable scans opening a case;
   - the agent's chat reading fixes;
   - pickup cases closed by the scan.
3. **Full §3 run** on a fresh database, including the new courier event run.
4. **Chat recheck (§5)** written up with a test per row, each marked pass or fail.
5. **Busy day** at 160 orders.
6. Commit, push, CI.

### 27 Dec (Sun): reliable pipeline, booking team, customer basics

00. **The two partial chat rows from 26 Dec (§5):** parcel count check at the forward handover (short shipments) and the escalation test for a conduct case.
0. **Courier events, second half:**
   - K4 lag per courier;
   - K5 confidence and escalation by consequence;
   - K6 more contradiction rules;
   - K8 message only on real change;
   - K10 outbox with acknowledgement and dead letter (audit #7, #8);
   - K12 nightly reconciliation;
   - batched tracking (#12).
1. **Booking team (B1–B5):** GST invoice, bulk actions, A4 labels, multi-box, the side-by-side walkthrough.
2. **D1 reason codes and D2 fixed RTO counting**, because the later items are measured through them.
3. **Customer (C1–C6):** exchange, refund status, the two-reply limit, rating, delivery code, missed reverse pickup.
4. **Standard aggregator features due today (M6, M8, M10, M11, M26, M27)** come with B1–B4 and C1, C5 above.
5. **UI/UX, first half (L1–L4, L6):** exception-first home, plain status with the next step, guided 5-step setup for a new company, one-screen and bulk booking, role-based menus.
6. Tests for each. Commit, push, CI.

**Status at the end of 27 Dec** (all tested on a fresh database, 209 end-to-end and 175 unit tests passing in India time and UTC):

| Item | State | Where |
|---|---|---|
| Short handover, conduct case to the regional manager (§5 rows) | ✅ Done | `vendor.service.ts`, `issue-rules.ts` |
| B1 GST invoice, B2 bulk actions, B3 A4 labels, B4 multi-box | ✅ Done (live Delhivery refuses multi-box until tested on staging) | `invoice.ts`, `documents.service.ts`, `shipments.controller.ts` |
| B5 booking-day walkthrough | ✅ Done as a desk check against the big aggregators' published flows (table below); no live accounts used | this section |
| C1 exchange, C2 refund status with bank reference, C3 third ask goes to a person, C4 rating, C5 delivery code, C6 missed return pickup | ✅ Done | `returns.service.ts`, `track.service.ts`, `track-view.tsx` |
| D1 one reason code per failed delivery and return (8 codes, Delhivery codes first) | ✅ Done | `common/reason-code.ts` |
| D2 RTO% one fixed way (window ends 14 days ago, in-transit left out, Oct–Nov apart, by pin prefix and value band) | ✅ Done | `couriers/rto-rate.ts`, `GET /scorecards/rto-rate` |
| K4 courier lag p50 and p95 per day | ✅ Done | `GET /scorecards/lag` |
| K5 confidence on every status change (HIGH / MEDIUM / LOW) | ✅ Done: medium = applied, no customer message, no money, case on the courier | `truth.ts`, `ShipmentTransition.confidence` |
| K6 more contradiction rules | ✅ Delivered before pickup, future time, over 30 days old, and a jump between far-apart cities (over 300 km faster than 500 km/h, from a table of about 100 Indian cities and courier hub towns) | `truth.ts`, `places.ts` |
| K8 message only on a real change | ✅ One message per step per parcel, a new failed attempt asks again, and a new delivery date from the courier (pull or webhook) tells the customer once per new day | `customer-updates.ts`, `tracking.service.ts` dateMoved() |
| K10 outbox with lock, confirmation, 3 tries, dead letter and replay | ✅ Done; the bridge now confirms each send | `room.service.ts`, `bridge/index.mjs` |
| K12 nightly reconciliation at 2 am | ✅ Done (live couriers only) | `tracking.service.ts` reconcile() |
| #12 batched tracking (50 AWBs per Delhivery call) | ✅ Done | `delhivery.adapter.ts` trackMany() |
| L1 exception-first home, L2 plain status with next step, L3 5-step setup, L4 one-screen and bulk booking with reasons and keys, L6 role menus, Simple / Full view (new users see only what needs them and fewer columns) | ✅ Done | `needs-you.tsx`, `plain-status.ts`, `/setup`, `orders-view.tsx`, `app-shell.tsx` |

**B5 booking-day walkthrough, side by side:**

| Step | Big aggregators | Ours |
|---|---|---|
| New orders | Orders list, filters, bulk select | Same, plus RTO risk and payment check on each row, and the next step in words |
| Ready to ship | Pick courier per order from a rate list | Recommended courier filled in with the reason; bulk ship with one preview and one summary; keys j/k/x/b |
| Labels and manifest | 4×6 or A4 labels, manifest PDF | 4×6 or A4 (4 per page), GST invoice in the same print, one label per box |
| Pickups | Pickup request per warehouse | Pickup slots from warehouse hours, vendor handover code, short-handover case on the courier |
| In transit | Tracking timeline | Same, plus lag per courier, nightly check against the courier and confidence on each change |
| NDR | NDR list with reattempt or RTO | Reason code with its fix, customer one-tap "did anyone come?", bulk reattempt / return with a reason |
| RTO | RTO list | RTO% counted one fixed way with reasons; delivered-after-return held as a conflict |
| COD | Remittance report | Order-by-order COD match, short remittance cases, money moves only at high confidence |

### 28 Dec (Mon): control tower, agent oversight, research features

> **Split on 28 Dec:** 28 Dec does items 1, 2, 5, 6 and 7 (control tower, agent oversight with F1–F3, K9/K14/K15, KPI page, audit P2). Items 3, 4 (except F1–F3), 8 and 8a (customer side, attempts, RTO/COD/address, courier choice, standard-feature partials, UI second half) move to 29 Dec, before the publish run.

1. **Control tower (H1–H7):**
   - one incident per cause;
   - impact score and four levels;
   - health checks against each courier's normal;
   - plain-language status with the next step;
   - grouped actions and tiered retry;
   - drill-through to the courier's message;
   - the case life cycle.
2. **Agent oversight (J1–J9):** writes only through tools, mode by risk, attention budget, approval card, abstain, random check and circuit breaker, decision log, track record, new types start as drafts.
3. **Customer side (I1–I7):** picture and listen first, step tracker, "call me", one-tap links, risky-delivery offer with a capped incentive, COD reminder, drafts only.
4. **Attempts (A1–A6), RTO, COD and addresses (D3–D8), courier choice (E1–E4), case playbooks and agent KPIs (F1–F3).**
5. **K9 hash-chained history, K14 courier data quality score, K15 retention.**
6. **KPI page (G)**, adding courier data quality, incidents by cause, agent reversal rate and approvals per hour.
7. Audit P2 #13–#18.
8. **Standard aggregator features, partial ones finished (M14, M15, M18, M28, M29, M31)**, with M3 noted as CSV until direct connectors.
8a. **UI/UX, second half (L5, L7–L15):** approval cards, help in place, search everything, safe money buttons, customer picture-and-voice screens, step trackers, marketplace-style timeline, speed on a cheap phone, accessibility, one design system with each brand's own logo.
9. Tests for each. Commit, push, CI.

**Status at the end of 28 Dec:** items 1, 2, 5, 6 and 7 are done ✅, with F1–F3.
- Control tower and agent safety limits: `test/dec28.e2e-spec.ts` (10 tests).
- Tamper-proof history (each scan hashed with the one before; a saved scan cannot be edited, even in the database; each day sealed with one hash; dispute pack download), courier data quality score, retention (courier messages cleared after 180 days, the hash kept), KPI page ("Is it working?"), audit #13–#18: `test/dec28-proof.e2e-spec.ts` (8 tests) and `src/couriers/retry.spec.ts`.
- Fresh database, India time and UTC: e2e 229/229, unit 194/194. Lint clean, web build clean.
- Items 3, 4 (except F1–F3), 8 and 8a are on 29 Dec.

> **Deadline: 1 Jan, when the video and everything with it go to mam.** Each day is merged to main when its tests pass.
> - **29 Dec (Tue), build day 1:** RTO, COD and addresses (D3–D8); attempts (A1–A6); courier choice (E1–E4); inbound gaps N1–N3 (NPS and referral loop, targets as objectives and key results, purpose / job story / personas).
> - **30 Dec (Wed), build day 2:** customer side (I1–I7); standard-feature partials (M14, M15, M18, M28, M29, M31); UI second half (L5, L7–L15); N4 attract page for new brands.
> - **31 Dec (Thu), publish day:** the publish run below, the "Standard features" table with all 35, live deploy on Azure, a check of every role on the live site. Only fixes, nothing new.
> - **1 Jan (Fri), send day:** final demo video of the live site (every feature, as a real user), the email to mam drafted with the video and the demo link, one last live check before it is sent.

### 31 Dec (Thu): publish run (moved from 29 Dec)

1. **Demo order through every step:**
   - store order;
   - payment check;
   - booking;
   - label and invoice;
   - pickup;
   - tracking with a duplicate and a late scan;
   - delivery, NDR or RTO;
   - COD and courier money;
   - return and exchange.
2. **Chat recheck (§5)** again: all pass.
3. **Agent run (F4)** through every chat pattern, with the oversight checks (J).
4. **Busy day** at 100s of orders, including a burst of repeated webhooks.
5. **Walk every role** (founder, ops, ops manager, finance, vendor, courier), then the customer portal on a phone in Hindi and English. Customers see no backend detail.
5b. **Help page "Standard features"** updated to all 35 features in §4 M.
5a. **Usability check (L16):** the 5 timed tasks with Sakshi's team and 3 customers, including a new company setting itself up alone; fix every point where someone got stuck.
6. **Fix and repeat** until a full run is clean.
7. **Update the docs:**
   - README;
   - how-to guide;
   - the overview PDF with the new features and the GitHub link.
8. Push, restart Azure, run the final demo there.

### After 1 Jan: needs real data first

These items need weeks of our own data, so building them now would only be guesswork:
- route model for cases (H8);
- RTO and failure risk model trained on our deliveries (Pratama, Vidya), in place of rules;
- confidence weights and alert thresholds tuned from 4 weeks of K4 and K14;
- voice calls (IVR) in Hindi;
- ULIP and FASTag for truck lanes;
- data checks on model inputs (LineageSentinel).

## 7. Paper register: all 76 papers

"Read" says how much was read: the full text, key parts, or only the abstract and summary (paywalled or the site blocks downloads). Rows 1–39 are from the first two exports: 24 full, 15 abstract. Rows 40–76 are from today's two exports: 19 full or key parts, 15 abstract or summary (8 of them now with the complete published abstract, fetched through Semantic Scholar when the publisher blocked the PDF), 1 known classic, 2 title only. A paper read only in abstract is used only for what its abstract says.

| # | Paper | Read | What it shows (key numbers) | Goes into |
|---|---|---|---|---|
| 1 | Sinha et al. 2026, RTO in D2C e-commerce (Indian D2C firm, Apr–Jun 2026) | Full | RTO 15.7% → 11.8%. Customer rejection or unavailability = 83.9% of COD RTOs vs 62.2% prepaid. Address problems = 20.4% of prepaid RTOs vs 2.3% COD. COD odds of customer-caused RTO ×10.98. Each extra attempt cuts those odds ~60%. Address RTOs had the most attempts (2.49). Courier partner not significant. Advice: confirm COD, confirm address, work with couriers. | D1, D4, D5, D8 |
| 2 | Peelpress 2026, Why Indian parcels come back (white paper) | Full | Desk review of 7 sources. No study links address quality to RTO; DIGIPIN benefits unmeasured. DIGIPIN = 10-character code, ~4 m squares, offline, no personal data; limits are device, accuracy and awareness. | D6: measure address effect ourselves; keep DIGIPIN optional |
| 3 | R. Vidya et al. 2026, return prediction (I-SMAC) | Abstract | Score from customer's return behaviour, product return rate and feedback; 92.3% accuracy on own data. | D4 |
| 4 | Prototype for predicting product returns, 2023 (Zenodo) | Abstract | Early prototype; no usable figures. | none |
| 5 | Sawant & Tatariya 2026, last-mile cost in rupees | Full | ₹75 shipment = middle mile ₹21 + sort ₹10 + hub ₹12 + rider ₹32. RTO 12% → 27% raises cost per delivered order ₹96 → ₹131 (+37%). COD RTO averaged 27% in 2025, metros 12%. Actions: ₹20–30 prepaid discount in high-RTO pincodes (pays back up to ₹35), confirm COD by OTP and landmark (address failures < 3%), track RTO per pincode weekly, kirana pickup points. | D3, D5, C5 |
| 6 | TopEdge AI 2026, source audit of COD/RTO figures | Full | Figures disagree because of definition, window, unit and channel. Prepaid RTO < 2% vs COD ~26% (Shipway). COD RTO 22% with first attempt in 1–2 days vs 35% after 5+ days. ₹180–240 logistics cost per RTO. Gives a fixed formula. Vendor report. | D2, D3, E1 |
| 7 | Arora, Choudhary, Kireyev 2024, Management Science | Full | Indian last-mile firm: riders enter "customer unavailable" without visiting. Each fake remark cuts next-day deliveries 1.60% and first-time-right 1.86%; past three days' fakes ≈ 4.5% fewer deliveries a day. Detected from rider location at remark entry plus call records; audits random, rule kept secret. The 3-attempt allowance invites it. Familiar areas and COD make it worse. Cannot be eliminated, so measure it. Advice: open discussion, rotate riders, steady workload, predictive flags. | A1, A2, A3 |
| 8 | Singh 2026, Delhivery Noida hub thesis (25,000 parcels, 3,235 feedback logs) | Full | First-attempt failure 23%, RTO 14%. COD 55%: success 66.8% vs prepaid 89.4%; RTO 20.4% vs 6.2%. Urban villages 67.1% vs 84.2%. Failures: not available 55%, address 18%, refused 15%, operational 12%. 42% of "not available" disputed; 34% of address failures had no call. COD refusal by value 5.2% / 12.4% / 28.6%. Midday 62% vs 88.5% / 89.7%. 92% of unplanned-area deliveries needed a pre-call. Proposals: 08:00 WhatsApp pin request, slots, IVR pre-call in Hindi/English, success-based pay, zone targets 85% / 70%, 24 h / 48 h promises. | A1, A4, A5, A6, C4, D1, D4, D5 |
| 9 | Wang et al. 2025, fraudulent delivery detection (CIKM, JD Logistics) | Abstract (site blocks download) | GPS inaccuracy makes behaviour data alone insufficient; combining courier physical and digital behaviour with customer feedback detects fake deliveries better (+9.6% precision, +15.3% accuracy). | A1 |
| 10 | Faramarzi-Oghani et al. 2025, failed deliveries taxonomy (IEEE TEM) | Abstract (paywalled) | Eight categories of failed delivery; three lines of work: root causes, prevention, correction. | D1 |
| 11 | Mangiaracina et al. 2019, last-mile innovations review (IJPDLM) | Full | 75 papers. Cost drivers include failed-delivery probability and customer density. Solutions: lockers, pickup points, crowdsourcing, knowing when customers are home, dynamic pricing. | A5; later: pickup points |
| 12 | Escudero-Santana et al. 2022, multiple delivery places and times (JTAER) | Abstract (site needs extra host) | Letting customers give several places and times cuts cost and suits customers. | A5 |
| 13 | Seghezzi & Mangiaracina 2023, presence-based delivery (IMDS) | Abstract (site blocks download) | Scheduling by the chance the customer is home cuts failed deliveries (Milan model). | A4, A5 |
| 14 | Singhal et al. 2024, GeoIndia (EMNLP, Meesho) | Full | Indian addresses lack standard form, lean on landmarks and have PIN errors. Address text → H3 grid cell, trained per state; much lower error than Google Maps in tested states. | D6 |
| 15 | Govind & Sohoney 2022, cold-start addresses (EMNLP, Amazon) | Full | New addresses with no history resolved to an approximate area via nearest delivered neighbours. 22% fewer delivery defects in India. | D6, D7 |
| 16 | Singh et al. 2025, geo-spatial geocoding (COLING) | Full | A wrong location sends the parcel to the wrong hub. Learns from delivered coordinates (addresses with many deliveries are reliable); 20% better than earlier methods. | D7 |
| 17 | Ye et al. 2025, multi-courier fulfilment (MSOM, US retailer) | Full | Cheapest-option rules ignore courier reliability. Forecasting the spread of delivery-time deviation per option and choosing on it meets promised dates far more often at a controlled cost. 44% of shoppers abandon over late arrival. | E1, E2 |
| 18 | Rong 2026, self-built vs third-party logistics | Full | Own logistics wins when customers care about service and when reliability losses are feared, because of control. | E4 (backs going direct) |
| 19 | Ponce et al. 2020, shipping through a third party (TRE) | Abstract (portal page only) | Third party cuts sorting cost, raises delivery cost and time. | E1 (measure our days) |
| 20 | Hua & Wu 2024, vertical integration (TRE) | Abstract (paywalled) | Integration can raise service but isn't always best. | E4 (keep a backup) |
| 21 | Li & Li 2023, integrate logistics or not (TRE) | Abstract (paywalled) | Own logistics suits sellers of their own products. | E4 |
| 22 | Yu et al. 2024, self-operated vs third-party vs agency (RAIRO) | Abstract (site blocks download) | Self-operated delivery is a win-win with sellers at a moderate commission. | Pricing for other brands |
| 23 | Chen et al. 2023, marketplace channel and logistics (MDE) | Abstract (paywalled) | Self-run logistics preferred when logistics cost is low. | D3 (keep cost visible) |
| 24 | Kam et al. 2026, digital platforms review (TRE) | Abstract (paywalled) | Four mutually reinforcing platform roles. | Background |
| 25 | Yusra et al. 2026, digital logistics quality (Indonesia) | Full | Digital integration lifts satisfaction directly; courier reliability and technology lift it through service quality. | E1, G |
| 26 | Zhu et al. 2026, crowdsourced parcel auctions (TKDE) | Abstract (paywalled) | Cross-platform crowdsourced assignment. | Not relevant now |
| 27 | Patil 2025, exception intelligence | Full | Four classes. Each playbook = trigger, actor, response SLA, escalation, closure, audit. E-commerce missed scan: dispatch agent responds, route QA escalates at 10 min. Resolution 26.4 → 17.2 min, SLA 81.6% → 91.3%, manual escalations 42 → 31 per 100. | F1 |
| 28 | Uchechi et al. 2026, automated governance | Abstract (site error) | Duties now need continuous, machine-readable proof per transaction; automation cuts routine loss but not systemic risk; reviewability and human oversight of exceptions matter. | F2 |
| 29 | Setyowibowo et al. 2025, chatbot under ITIL v4 | Full | SLA response target 95%, actual 64%. Chatbot for triage: response +26%, resolution −1%. Priority response 15 min. | F3, C3 |
| 30 | Iranatti et al. 2026, SkyBridge | Full | Student platform: GST invoice in < 800 ms at booking, ETA 87%, chatbot answers 74%, reporting effort −68%. | B1, F3 |
| 31 | Brzozowska et al. 2023, AI customer service in logistics | Abstract | Customers rate AI service well for speed and competence. | C3 |
| 32 | Tirlotkar 2026, Amazon complaint handling, Mumbai | Full | Repetitive chatbot loops, missed or rescheduled return pickups and slow refunds drive escalation to social media; customers want a person quickly and clear refund timelines. | C2, C3, C6 |
| 33 | Okofu et al. 2025, CMRR model for COD risk | Summary (not found online) | 70% of merchants accepted the COD rule, 30% of customers. | D5 (soft nudges) |
| 34 | Safira et al. 2026, COD courier risk with reattempts | Full | More COD volume → more problem parcels; reattempts cut them ~30% (9,570 → 6,699; 20,440 → 14,308). | D8 |
| 35 | Ferynando et al. 2024, courier rights in COD | Full | Buyers refuse after inspecting; couriers act only within the authority of the courier company; refusal costs should not fall on the delivery person. | E3 |
| 36 | Dhianty 2022, courier liability in COD | Full | Courier is the agent of the courier company, acting for the seller as principal. | E3 |
| 37 | Putri & Dalimunthe 2021, legal protection for COD couriers | Full | Courier is a deposit holder and representative, not liable for damage they didn't cause. | E3 (photos decide) |
| 38 | Aqil et al. 2022, COD legal certainty | Abstract (site error) | Buyers refuse and threaten couriers; propose clearer protection and simpler return rules. | E3 |
| 39 | Dhir 2026, Bangladesh last-mile review | Full | Eight linked challenges: infrastructure, congestion, COD dependency, trust gaps, gig labour, returns burden, slow tech, rural–urban divide. | Background, D5 |
| **CSV 2** | **Control tower, failed deliveries, low-literacy design, AI oversight** | | | |
| 40 | Pappula 2026, monitoring large data pipelines and recovering from failures | Full | Six layers: metadata, standard form, rule health against own baseline (repeat breach, maintenance windows), grouping by dependency graph (roots = failures with no failing upstream), impact = criticality weight (100 / 60 / 20 / 5) + 3 × blocked, four levels, one notice until the status changes, 3 retries 5 min apart for passing faults and a person for data or rule faults. One deployment: detection ~30 → < 3 min, recovery time −55%, manual effort −70%, duplicate alerts −65%, SLA 92% → 98%. Reference run: 1,031 alerts → 299 incidents. Before/after only. | H1, H2, H3, H5, K14 |
| 41 | Malik 2026, reducing alert fatigue in cloud operations | Full abstract (TechRxiv blocks the PDF) | Seven years of SRE practice on 40–50 microservices across clouds. Four steps: classify alerts, add health checks, automate the routine fixes, improve observability. Critical alerts 8–10 a day → about 1 a week (over 90% fewer), recovery time −80%, 99.98% uptime. One team's experience, no control group. | H2, H3, H5 |
| 42 | Puppala 2026, enterprise process control tower | Full | Semantic layer turns system status into business words with an action hint. Five-route recovery classifier on 84,000 synthetic records: gradient boosting macro-F1 0.883 vs rules 0.742 vs random forest 0.846, with SHAP reasons. A person stays on the manual route; confidence-based escalation is future work. Synthetic data only. | H4, H8, J5 |
| 43 | Odenike 2026, data quality and exception management (reference architecture) | Full | Seven layers; keep the source; rules R1 range, R2 duplicate (flag, don't delete), R3 completeness, R4 cross-system match, R5 timeliness; severity by business impact; exception life cycle New → Triaged → Under review → Resolved/Accepted → Closed; flag and route, never auto-correct quietly; AI tools least-privilege and evidence first; metrics precision, time to acknowledge, time to resolve, repeats, backlog, lineage %; phased rollout. Conceptual, no results. | H6, H7, J1, J9, K1, K6 |
| 44 | Lim et al. 2023, vehicle routing with home-attempt predictors | Abstract | Up to 20% of B2C deliveries fail first time. Putting the chance of finding the customer home into routing cut failed attempts ~10%, ~$13 per route. | I5, A4 |
| 45 | KK 2026, predict, negotiate and incentivise agent | Full | Random forest on 5,000 synthetic rows scores 7 time windows and offers the best 3; negotiates, never overrides; incentive = ½ of the expected saved cost (₹150 illustrative); learns by area and hour. 21 of 25 risky parcels moved; ₹300 spent vs ₹600 saved. Synthetic only. | I5 |
| 46 | Pratama 2026, last-mile failure prediction (national operator, Indonesia) | Full abstract | Review of 22 studies (from 261), and a test on 100,000 real shipments with 16.7 successes per failure (5.6% failed). XGBoost, random forest and a neural net compared; class-weighted random forest best: AUC-ROC 0.842, failure AUC-PR 0.499 (about 9× the 5.6% base rate), balanced accuracy 0.756. Friction factors: cash payment 0.196, stamp or regulated goods 0.124–0.086, weekend 0.048, weight 0.041. Ends in SOP changes for couriers. | D4, I5, I6, after 29 Dec |
| 47 | Medhi et al. 2011, mobile interfaces for novice and low-literacy users | Abstract (Microsoft link dead) | Text-free designs with voice and pictures beat text menus for low-literate users in India and elsewhere; live operator most accurate. | I1, I3 |
| 48 | Thies 2017, SIGCHI social impact talk: designing for low-literate users | Abstract | Low-literacy users avoid complex functions and use phones mainly for voice. | I1, I3 |
| 49 | Islam et al. 2023, UI for illiterate and semi-literate users: systematic review | Full abstract (SAGE blocks the PDF) | 45 studies kept from 527. 16 design guidelines in five groups: use of text, interaction pattern, pictures, audio and video, and how information is arranged. Asks for field testing in context. | I1, I2 |
| 50 | Thakur & Chanana 2025, visual affordances for less-literate artisans | Full | Cue framework from 20 studies; field study of 10 Maharashtra artisans on WhatsApp. Recognising icons works; multi-step tasks bring hesitation and drop-off; grey ticks and admin labels misread. Rules: strong emphasis, numbered steps and instant feedback for level 2; persistent step trackers and overlays for level 3. | I2, I4 |
| 51 | Medhi & Thies 2015, UI design for low-literate and novice users (Foundations and Trends) | Abstract | Review of text-free, voice and video designs; voice phones are the reliable channel. | I1 |
| 52 | Kao 2026, attention-constrained oversight for agentic AI | Full abstract (SSRN blocks the PDF) | Design autonomy around risk, reversibility, authority and human attention. Approval requests that use up attention faster than people can judge reduce real control. An oversight demand per action, an explicit attention budget, a check on the total exposure of a chain of actions, oversight by exception and approval quality over count; four modes (boundaries, monitoring, escalation, audit) tied to delegation contracts; safeguards that tighten when review conditions get worse. Conceptual. | J2, J3, J9 |
| 53 | George & Roshini 2026, human-in-the-loop intelligent automation | Full | Router with modes A, H, R, D, X on 10,000 synthetic decisions. Automation alone 83.6% accurate with 21.5% high-impact errors; reviewing everything gives little gain; adaptive review of 37.1% gives 85.0% and 15.1%; two-person control 87.0% and 5.2%. Look at the case before the model's answer; log model version, input, output, uncertainty, human action and time; random audit of cases not escalated; overload raises escalation, not lower quality. | J2–J7 |
| 54 | Kostenko 2025, trust-by-design in proactive e-commerce | Abstract (SSRN blocks download) | 12-month trial, n = 1,200: drafts, clear reasons and undo gave +1.3 points of trust, 72.5% drafts accepted vs 45.3%, approvals 38% faster, 12% overrides. | J4, I7 |
| 55 | Zerilli, Bhatt & Weller 2022, how transparency modulates trust in AI (Patterns) | Full (via Europe PMC) | Ideal is vigilance between aversion and loafing. Errors cut trust more than successes rebuild it; after a failure, cross-checking stays high. Continuous performance feedback, confidence and dynamic task allocation can do more than explanations; feature-importance explanations can breed complacency. Keep people in the loop while they catch more AI errors than they add. | J4, J8 |
| 56 | Zhu, Lu, Ding, Lee & Wang 2026, designing meaningful human oversight in AI | Full abstract (Springer blocks the PDF) | AI does the task; people verify, steer or take over. Explanations should match outside criteria people already use, not the model's internals. Use the fact that checking is easier than solving: shape outputs so a person can check and contest them without redoing the task. Catalogue of mechanisms: structured reasons, confidence, which rule applied, circuit breakers, appeal bundles. | J1, J4, J6 |
| **CSV 3** | **Carrier events: idempotency, provenance, ordering, India** | | | |
| 57 | Juluri & Nune 2023, semantic idempotency for exactly-once business effects | Full | Dedupe at the receiver; the key and the effect stored in one transaction; the key store must be unique, durable and bounded, with retention a few times the longest resend gap. Duplicate chance after n resends = 1 − (1 − q)ⁿ (over 50% after 4 at 15% ack loss). Its tables (content hash 99.8%, client id 99.4%, ~1 ms vs ~5 ms for two-phase commit) are approximations put together from other papers, not measured. | K2, K15 |
| 58 | Das 2026, order systems that do not lose money (TypeScript + PostgreSQL) | Full | Six failure types with invariants. State machine with a transitions audit table; idempotency key with `INSERT … ON CONFLICT DO NOTHING RETURNING` in the same transaction and a request-hash check; webhook HMAC with constant-time compare and an inbox by event id; monotone state; outbox claimed with `FOR UPDATE SKIP LOCKED`; double-entry ledger unique by reference; reconciliation feeds `recon:` events through the same handler. Fault injection: naive design 54% wrong final states, 452 duplicate captures, 9.5% events lost; reference design 0 violations at 2.7× latency (9.9 vs 3.7 ms). | K1, K2, K3, K7, K10, K12 |
| 59 | Andreakis 2026, machine-checked dual-write recovery from a commit log | Full | The sender alone cannot recover safely; it needs the receiver's acceptance record. Use a generation fence for requests in flight and a claim fence for competing recoverers. Keep evidence for the whole recovery window, because once dedupe state expires a replay looks new. Sequence numbers must rise in commit order (auto-increment can commit out of order). A timeout has three outcomes. | K10, K11, K15 |
| 60 | Pandey 2026, webhook amplification in multi-tenant SaaS | Full | Microsoft Graph sent 6.7–53 notices per change with no dedupe token. Four steps: drop stale (latest per id in a batch), collapse by tenant + client + event, check against the real state, then hash only the fields the business cares about. 78 days: volume −88%, cost −68%. | K2, K8 |
| 61 | Desai 2026, reliable event-driven processing | Full | Conceptual synthesis, no measurements of its own. Retry stages (usually 3, gap ×2 or more) kept off the main path; dead-letter store with source, position, time, reason and retry count; replay must be idempotent; checkpoints so only unfinished steps rerun; periodic reconciliation; exactly-once needs all layers together. | K10, K12, H5 |
| 62 | Pasquier et al. 2017, practical whole-system provenance (CamFlow, SoCC) | Full | Kernel-level capture in W3C PROV terms (entity, activity, agent), with tailored capture to limit overhead. We use only the vocabulary: courier message = entity, our parse = activity, courier or person = agent. | K1, K9 |
| 63 | Lakshmikantha et al. 2026, LineageSentinel (IEEE) | Full abstract | Five signals (timing anomalies, graph structure, source trust passed along the lineage, drift in values, speed of spread) combined into one poisoning risk score on Kafka and Spark. F1 94.4% and 92.7% on two public datasets, with four levels of automatic response. Lab attacks only. | After 29 Dec (model inputs); idea of source trust used in K5 |
| 64 | Srivastava 2026, verifiable global event timeline for autonomous commerce | Key parts | Event hash = H(transaction, type, participant, time, payload hash); fixed batches; Merkle tree with 0x00/0x01 prefixes; 50,000 events hashed in 47 ms; 14.4× faster checks than a scan; proofs 320–512 bytes. We keep the hash chain and daily root, not the blockchain anchor. | K9 |
| 65 | Haseeb et al. 2026, probabilistic fair ordering of events (arXiv 2602.09148) | Abstract and method | The "Tommy" sequencer compares noisy timestamps using each clock's learned error; the comparison is not transitive, so it ranks with social-choice methods and outputs batches it cannot order confidently. Fairer than a TrueTime-style baseline. Built for microsecond trading. | K4 (simplified) |
| 66 | Lamport 1978, time, clocks and the ordering of events (CACM) | Known classic (ACM blocks download) | Happened-before; logical clocks give a total order; physical clocks need a bound. For us: the courier's time is a claim, and our database is the one sequencer. | K3, K4 |
| 67 | Ramabaja 2019, the Bloom clock | Abstract and introduction | Probabilistic partial order with no false negatives, for many nodes. | Not used: we have one sequencer |
| 68 | Zhou & Zhou 2025, Chronolattice E | Full | Theory only. The 62% and 15% in the export summary have no experiment behind them in the text. | Not used |
| 69 | Ramaki et al. 2026, MultiChain provenance for Kafka Streams | Key parts | Windows by arrival time give different answers on replay; use event time, canonical JSON, a root per window and anchored offsets. | K3, K9 (no blockchain) |
| 70 | Liu et al. 2026, tracing provenance in Windows EDR telemetry (NDSS PRISM workshop) | Full abstract | Rebuilds provenance from low-detail commercial telemetry, then four heuristics (two by process, two by data) cut false links; graph up to 98% smaller on the MITRE Carbanak simulation. | H6 (show the scans that explain the status first) |
| 71 | Haseeb et al. 2025, beyond Lamport: probabilistic fair ordering (HotNets) | Full | Learn clock-offset distributions; "likely happened before" with probability p. The authors note that when the time detail needed is far coarser than clock error, simple ordering is enough. | K4 |
| 72 | Singh 2025, challenges of last-mile delivery in e-commerce (IJSREM) | Full abstract (download link broken) | Indian survey of 356 people and 44 interviews: use of technology correlates strongly with delivery reliability; poor infrastructure goes with lower satisfaction. Proposes AI routing, local hubs, public-private partnerships. | Background, I5 |
| 73 | Optimizing efficiency in last-mile delivery for Indian e-commerce (IJPREMS 2025) | Title only (no abstract in export, site not reached) | n/a | Background only |
| 74 | Jain 2026, GST's impact on supply chain visibility in India (book chapter) | Title only (no abstract) | GST and the e-way bill as visibility tools. | E-way bill (built), B1 |
| 75 | Chouhan et al. 2026, AI's role in logistics management in India (TRIP) | Abstract (ScienceDirect blocks download) | National Logistics Policy with AI linked to 30.5% lower average transit time. | Background; E1 (measure our own days) |
| 76 | Sahu et al. 2022, freight traffic impacts and logistics inefficiencies in India (TiDEE) | Full text fetched; abstract and conclusions read | Road share too high; carriers and receivers fragmented; B2C growth adds urban freight; fixes in infrastructure, technology and operations, and policy; consolidation and on-demand logistics. | India section; regional transporters as lower-confidence sources |

## 8. Done means

- §3 checks pass on a fresh database and in CI.
- Every §5 row passes.
- Every A–M item planned up to 29 Dec is built, tested and visible to the right role, and hidden from customers where it is backend. Items under "After 29 Dec" are listed in the README as next.
- Courier events: zero duplicate scans, zero dropped late scans, zero status reversals and zero money changes on held orders in the busy-day and burst tests.
- Agent: every write goes through a tool, every action has a mode and a log row, and the random check is running.
- UI/UX: a new company sets up and books its first parcel alone in under 15 minutes; every screen loads in under 2.5 s on a mid-range phone and passes the accessibility check with 0 serious issues.
- README, how-to guide and PDF are updated.
- Azure runs the pushed version, and the final demo works there.
