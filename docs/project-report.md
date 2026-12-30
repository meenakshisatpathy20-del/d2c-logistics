# D2C Logistics: project report for review

**What this is:** a written account of the D2C Logistics platform for review against published research (for example with Consensus) and against the code in this repository. It covers what the platform does, why each design choice was made, the exact rules and numbers in the code, how the platform is tested, and what is not yet proven. Every rule names its source: a paper from the register in the [build plan](build-plan-26-29-dec.md#7-paper-register-all-76-papers), our own operating data (the courier WhatsApp groups), or our own judgement.

Product owner: Meenakshi Satpathy, D2C Ecommerce India. Status as of 30 Dec 2026.

---

## 1. Summary

D2C Logistics is a shipping platform for Indian direct-to-consumer (D2C) brands. It books parcels directly on the brand's own courier contracts instead of through an aggregator (Velocity, Shiprocket). It tracks each parcel from every courier in one place and turns each problem into a case with an owner and a deadline. AI agents chase couriers in their WhatsApp groups, and every rupee owed is matched to the parcel it belongs to.

It targets three losses that Indian D2C brands report most often:

1. **Return to origin (RTO):** parcels that come back undelivered, mostly cash-on-delivery (COD) orders, costing freight both ways plus the lost sale.
2. **COD money held or short-paid by couriers,** with no parcel-level proof.
3. **Staff time spent chasing couriers** for pickups, fake delivery attempts and claims, mostly in WhatsApp groups.

The platform has a business portal (founder, logistics, finance, support), a vendor link, a courier link and a customer order page. Only Delhivery is connected live; the other couriers run in demo mode until their accounts and API keys exist.

## 2. The problem, from our own operations

The design started from the D2C team's WhatsApp groups with Velocity and the couriers (exports dated up to 30 Dec 2026). From 13 Nov to 29 Dec, the Velocity group alone shows:

- Pickups not done for up to 10 days, with a pending-pickups CSV sent by hand almost every morning.
- "Scanned but not picked up" and "picked up but not scanned".
- A paid order still labelled COD after a store update; the courier refused delivery. Later it was marked delivered with no payment, after an RTO had been asked for.
- A COD parcel delivered without collecting cash (credit note asked for ₹614).
- Booking blocked for a day because a payment was not yet accounted for.
- Charges disputed line by line, and credit notes promised but not issued.
- A pincode blocked by the courier with no notice.
- An NDR (failed delivery) caused by missing contact details.
- The account contact changing mid-month, and messages not acknowledged for hours.
- A full aggregator outage on 24 Dec ("unable to log in and book shipments").

Section 4 of the build plan ("Replay of the Velocity group chat") maps each of these cases to what the platform does now, and the end-to-end test that proves it.

## 3. What the platform does

| Area | What it does | Main code |
|---|---|---|
| Order intake | Store webhooks (Shopify, WooCommerce), our own order API with a per-brand API key, CSV upload. Every order gets an address score and an RTO risk score at intake. | `apps/api/src/inbound/` |
| Booking | Picks the courier, books on the brand's contract, prints labels (4×6 or A4), GST invoice, multi-box, insurance above the claim limit. | `apps/api/src/shipments/` |
| Courier choice | Excludes aggregators and couriers with too many disputed attempts. Keeps couriers within 10 points of the best on-time record on that lane, then takes the cheapest. | `apps/api/src/couriers/couriers.service.ts` |
| Tracking | Courier webhooks and polling. Each scan is stored once and never moves the status backwards. A nightly check against the courier's own record. Scans are hash-chained, so a saved scan cannot be edited. | `apps/api/src/tracking/` |
| Cases | Every problem is one case with an owner, a deadline, whose turn it is (us, courier, vendor, customer) and an escalation ladder. | `apps/api/src/issues/` |
| AI agents | Triage (reads group messages and photos), Chaser (asks, reminds, escalates), Proof (checks "warehouse closed" claims), Payment (nothing ships until money is in), Incidents (many stuck parcels become one incident with a ranked cause). | `apps/api/src/agent/`, `apps/api/src/incidents/` |
| Agent safety | Every agent write goes through a named tool with a risk mode (does it, drafts, person only, two people). An attention budget limits approvals per person per hour. A random check of decisions and a circuit breaker apply. Refusals keep a reason, and approvals can be taken back within 10 minutes. | `apps/api/src/agent/guard.ts`, `guard.service.ts` |
| Money | COD matched to payouts by AWB, courier invoices checked line by line, weight disputes, claims with each courier's deadlines, brand wallets with grace credit. | `apps/api/src/cod/`, `billing/`, `payments/` |
| Customer page | No app and no password (order number or phone, plus a one-time code). Shows the shop's own logo and colour, a listen button, and one main action. The customer can pick a delivery time or day, change the address with a map pin (DIGIPIN), report "nobody came", ask for a call back, return or exchange, rate, and answer "would you recommend?". | `apps/api/src/track/`, `apps/web/src/app/track/` |
| Customer messages | SMS (and email when known) at booking, out for delivery, failed attempt, RTO and delivered. An 8 am "will you be home?" message, and a 6 pm message the evening before for risky parcels. Every message links to the exact screen. | `apps/api/src/alerts/customer-updates.ts`, `apps/api/src/jobs/delivery-day.service.ts` |
| Measurement | The "Is it working?" page: objectives and key results with targets and owners, NPS from customers and brands, money lost to returns, first attempt by area type. | `apps/api/src/control/` |

## 4. Design choices, the rule in the code, and the evidence

Each row is a claim the review can check. "Source" says where the rule comes from. Paper numbers refer to the paper register in the build plan.

### 4.1 Return to origin and COD

| # | Rule in the code | Source | Claim to check |
|---|---|---|---|
| R1 | RTO risk score from 5 base points: COD +25, COD with no advance +15, COD ₹1,000–1,999 +7, COD ₹2,000 or more +15, far-off pincode +10, weak address (<60) +15 or fair address (60–79) +5, product return share ≥25% +10, past returns +30, area return share ≥30% +15, new COD customer +5, delivered here before −15. (`src/common/rto-risk.ts`) | Register #1 (Sinha 2026: COD and customer unavailability dominate RTO), #3 (return behaviour and product return rate predict returns), our own data | Do COD, order value, past returns, product return rate and area predict RTO in Indian e-commerce? Are rule weights a reasonable stand-in for a trained model at low volume? |
| R2 | COD refusals rise with the cash asked at the door: about 5% under ₹1,000, 12% up to ₹2,000, 29% above. | Register (D4 row) | Does the COD refusal rate rise with order value? |
| R3 | A risky COD order (risk ≥70, or COD above ₹2,000) is confirmed with the customer before it ships, with an option to pay online. | Register #1, D5 | Does pre-shipment confirmation of COD orders reduce RTO? |
| R4 | A prepaid discount is offered only where many parcels come back: ₹20, or ₹30 when the area return share is 35% or more, and only with at least 10 parcels of history. It stops by itself if 10 offers in 28 days convert none. | Our judgement, D5 | Do small prepaid incentives shift COD to prepaid in India, and at what amount? |
| R5 | The evening-before discount is capped at half the expected return cost (risk × (2 × freight + ₹40)), never above ₹30, and not offered below ₹10. (`cappedDiscount`) | Our judgement, I5 | Is an expected-value cap a sound way to size a retention incentive? |
| R6 | The cost of one RTO is freight both ways plus ₹40 handling, plus the sale lost. (`goals.service.ts`) | Our operating estimate | How is RTO cost usually estimated for Indian D2C? |

### 4.2 Addresses

| # | Rule | Source | Claim to check |
|---|---|---|---|
| A1 | Address score from 100: no house or flat number −25, no street or area −15, no landmark −10, a pincode that does not exist −40, a pincode in the wrong state −30, a placeholder address −40, a map pin or DIGIPIN +15. An address delivered to before scores 100. Bands: good ≥80, fair ≥60, weak below 60. (`src/common/address-score.ts`) | Register #2 (Peelpress 2026: no study yet links address quality to RTO; DIGIPIN benefits unmeasured) | Is there evidence that address completeness or geocoding reduces failed deliveries in India? Is DIGIPIN measured anywhere? |
| A2 | An address scoring under 50 is confirmed with the customer before booking. | Our judgement | Does asking customers to confirm unclear addresses reduce failed first attempts? |
| A3 | Areas are typed as planned or unplanned (village, basti, chawl, gali number). First-attempt targets are 85% for planned and 70% for unplanned, and the promised date adds a day for unplanned areas. (`src/common/zone.ts`) | Our judgement | Do unplanned settlements have lower first-attempt delivery rates? |

### 4.3 Delivery attempts and fake attempts

| # | Rule | Source | Claim to check |
|---|---|---|---|
| F1 | After a failed attempt the customer gets a one-tap "did the courier really come?" link. "No" becomes a fake-attempt case. Each attempt is judged on three signals: what the customer said, whether the courier called first (call log), and where the scan happened compared with the delivery city. A disputed attempt the courier cannot prove does not count toward the three attempts. (`src/tracking/attempt-evidence.ts`) | Our chat data, A1–A4 | Is customer confirmation a reliable signal of falsified delivery attempts? Is there research on fake attempts in last-mile delivery? |
| F2 | Couriers with 5% or more disputed attempts (with at least 20 attempts) are not picked by default. | Our judgement, E2 | Does routing away from carriers with poor attempt integrity improve first-attempt delivery? |
| F3 | Customers are asked at 8 am and at 6 pm the evening before (risky parcels only) to pick a time window, keep the cash ready or add a second address. | Register (I5, I6 rows) | Do pre-delivery notifications and time-window choice reduce failed deliveries? |

### 4.4 Courier choice and promises

| # | Rule | Source | Claim to check |
|---|---|---|---|
| C1 | On each lane, keep couriers within 10 points of the best on-time record, then take the cheapest effective cost. Aggregators are a backup only. | Register (E1 row), our judgement | Is on-time-first, price-second carrier selection better for D2C than lowest cost? |
| C2 | The promised date uses the courier's slow-case (90th percentile) days on that lane, not its own estimate. | Our judgement, D3 | Do conservative delivery promises improve satisfaction compared with optimistic ones? |
| C3 | Each courier has a contract checklist: COD remittance days, late fees, claim cap, deadlines, pickup %, call log, scan location, reason codes, and disputed attempts not counting. (`src/couriers/contract-checklist.ts`) | Our chat data | Which carrier contract terms matter most for D2C brands? |

### 4.5 AI agents and human oversight

| # | Rule | Source | Claim to check |
|---|---|---|---|
| H1 | Agents write only through named tools, each with a mode: does it (low risk, easy to undo), drafts for a person, person only, or two people (claims above ₹5,000). | Register (J1, J2 rows), Kostenko 2025 | Do risk-tiered autonomy levels improve the safety of LLM agents in operations? |
| H2 | No more than 15 approval cards per person per hour; the rest go into one digest. (`APPROVALS_PER_PERSON_HOUR`) | Register (L5, J3 rows) | Does limiting interruptions reduce approval fatigue and rubber-stamping? |
| H3 | An approval card shows the evidence first, then the confidence, the rule and how to undo it. A refusal needs a reason, and an approval can be taken back within 10 minutes. | Kostenko 2025 (drafts with undo accepted 72.5% vs 45.3%, 38% faster), register (L5 row) | Does showing evidence first and offering undo improve trust and accuracy in human review of AI actions? |
| H4 | 5% of decisions are sampled at random, with at least 20 a week per courier group. A tool is paused when more than 10% of its decisions in 14 days are reversed (minimum 10). (`SAMPLE_SHARE`, `BREAKER`) | Register (J5, J7 rows) | Are random audits and reversal-rate circuit breakers effective controls for agent drift? |
| H5 | No more than 20 agent messages per courier group per hour. | Our judgement | none (an operating limit) |
| H6 | Refunds, cancellations and anything that moves money are never automated. | Rule in the plan (§0) | none (a fixed rule) |

### 4.6 Customer experience and accessibility

| # | Rule | Source | Claim to check |
|---|---|---|---|
| U1 | Picture and voice first: an icon and a short label on every action, a listen button (speech synthesis in Hindi or English), Hindi and English on every page. | Medhi 2011, Medhi & Thies 2015, Thies 2017, Islam 2023 | Do icon-first and voice interfaces improve task completion for low-literacy users in India? |
| U2 | Step trackers ("Step 1 of 2") and a reference number at the end of every request. | Thakur & Chanana 2025 | Do progress indicators and confirmations reduce drop-off in self-service flows? |
| U3 | "Call me" gives a promised call-back time: within 2 hours from 9 am to 5 pm, otherwise by 11 am. | Our judgement | Do promised call-back times reduce repeat contacts? |
| U4 | The tracking page uses the shop's own logo and colour. A colour too light for white text (contrast below 4.5:1) falls back to ours. | Nielsen consistency heuristic, WCAG 2.2 | Does a branded tracking page affect repeat purchase or trust? |
| U5 | WCAG 2.2 AA: contrast, keyboard use, 44 px tap targets, and status shown in words as well as colour. An axe-core check of the customer and join pages shows 0 violations. | WCAG 2.2 | none (a standard) |

### 4.7 Measurement

| # | Rule | Source | Claim to check |
|---|---|---|---|
| M1 | Each goal is an objective with key results. Progress = (value − floor) / (target − floor), clamped to 0–1. A score of 0.7 or more is on track. RTO: target 10%, floor 30%. COD on time: 95% / 70%. First attempt: 85% / 60%. NPS: 40 / −20. Case fix time: 24 h / 72 h. | Inbound method (HubSpot course), OKR practice | Is floor-to-target scoring a sound way to grade OKRs? |
| M2 | NPS after delivery (0–10). A detractor (6 or less) opens a case, and a promoter (9 or more) gets a share link. Brand admins answer a monthly survey. | NPS method, inbound course | Does closing the loop with detractors improve retention? |

## 5. How it is tested

- **Automated tests:**
  - 251 end-to-end tests run against a fresh database seeded with demo data. Each runs in India time and in UTC, to catch day-boundary bugs.
  - 198 unit tests.
  - CI runs both on every push (`.github/workflows/ci.yml`).
- **Test files by build day:** `apps/api/test/dec27-*.e2e-spec.ts` to `dec30-build.e2e-spec.ts`. Each `it(...)` name says the behaviour in plain words, so the test list doubles as a specification.
- **Browser demos:** run with Playwright as a new brand, as the founder and as a customer on a phone-sized screen, checking for page errors and failed requests.
- **Accessibility:** axe-core with the WCAG 2.0/2.1/2.2 A and AA rules.
- **Data integrity:** scans are hash-chained and each day is sealed with one hash. A dispute pack can be downloaded for a courier claim.

To run the checks:

```bash
cd apps/api && pnpm lint && pnpm test && pnpm test:e2e && pnpm build
cd apps/web && pnpm lint && pnpm build
```

## 6. What is not proven yet

These limits matter for any review:

- **No live outcome data yet.** The RTO, first-attempt and COD numbers on the "Is it working?" page come from demo data. None of the rules above has been tested in a controlled trial on our own orders.
- **Rule weights are hand-set.** The RTO risk and address scores are rules informed by the papers, not trained models. A model needs a few thousand ended parcels per brand.
- **Only Delhivery is live.** The other couriers run in demo mode, so lane timing, dispute shares and on-time records are thin.
- **SMS is not sending yet.** It is waiting on DLT-approved templates, so customer messages are logged as demo.
- **The address score is unvalidated.** The register's own white paper (#2) says no study links address quality to RTO in India.
- **The prepaid discounts are guesses.** The ₹20–30 amounts and the ₹30 cap are our judgement until conversion data exists.
- **Help video clips (L7) and speed on a low-end phone (L13) are not done.** The written help is in place; speed is to be measured in the 31 Dec publish run.

## 7. Questions to put to Consensus

1. Does cash on delivery increase return-to-origin rates in Indian e-commerce, and by how much compared with prepaid?
2. Does the COD refusal rate rise with order value?
3. Do pre-shipment order confirmation calls or messages reduce RTO for COD orders?
4. Do small discounts for paying online convert COD orders to prepaid, and what amount works?
5. Does address completeness, geocoding or a digital address code (such as DIGIPIN) reduce failed deliveries?
6. Do delivery notifications and customer-chosen time windows reduce failed first attempts in last-mile delivery?
7. How common are falsified delivery attempts in last-mile delivery, and what evidence detects them?
8. Does choosing carriers by on-time performance before price improve delivery outcomes for online retailers?
9. Are conservative delivery-date promises better for customer satisfaction than optimistic ones?
10. Do risk-tiered autonomy levels and human approval improve the safety of AI agents in business operations?
11. Does an attention budget (a limit on approval requests per hour) reduce automation bias or approval fatigue?
12. Does showing evidence first and offering undo improve human review of AI-proposed actions?
13. Do random audits and reversal-rate thresholds work as controls for automated decision systems?
14. Do icon-first, voice-enabled interfaces improve task completion for low-literacy users in India?
15. Do progress indicators in multi-step self-service flows reduce abandonment?
16. Does a branded order-tracking page affect customer trust or repeat purchase?
17. Is NPS with detractor follow-up linked to customer retention in e-commerce?

## 8. Codebase map

| Path | What is there |
|---|---|
| `apps/api/` | NestJS API, Prisma 7 with PostgreSQL. About 20,800 lines of TypeScript, plus about 7,800 lines of tests. |
| `apps/api/prisma/schema.prisma` | 49 tables, with 42 migrations in `prisma/migrations/`. |
| `apps/api/src/common/` | `rto-risk.ts`, `address-score.ts`, `zone.ts`, `api-key.ts`, time zone and brand helpers |
| `apps/api/src/inbound/` | Order intake (store webhooks, API key, CSV), courier scan webhooks |
| `apps/api/src/shipments/` | Booking, labels, risk service, orders list and detail, search |
| `apps/api/src/couriers/` | Courier adapters (Delhivery live), rates, courier choice, scorecards, contract checklist, claim terms |
| `apps/api/src/tracking/` | Scan intake, hash chain, attempt evidence, nightly sync |
| `apps/api/src/issues/`, `incidents/` | Cases, whose turn, escalation, incidents by cause |
| `apps/api/src/agent/` | Triage, Chaser, Proof, the guard (modes, budget, sampling, breaker), the AI model wrapper |
| `apps/api/src/cod/`, `billing/`, `payments/` | COD matching, wallets, invoices, payment check |
| `apps/api/src/track/` | Customer order page API, customer requests, join requests from new brands |
| `apps/api/src/jobs/` | Timed jobs: 2 am courier sync, 8 am and 6 pm customer checks, pickup lists, summaries |
| `apps/api/src/control/` | Control tower, KPIs, objectives and key results, NPS, money lost |
| `apps/api/test/` | End-to-end tests, one file per build day |
| `apps/web/` | Next.js web app, about 16,300 lines: business portal `src/app/(app)/`, customer page `src/app/track/`, vendor `src/app/v/`, courier `src/app/p/`, public `src/app/join/`, `src/app/developers/` |
| `bridge/` | WhatsApp bridge that posts and reads courier group messages (the platform never sends WhatsApp itself) |
| `docs/build-plan-26-29-dec.md` | The plan, each build day's status, the Velocity comparison, the chat replay and the register of all 76 papers |
| `docs/changelog.md` | Day-by-day changes |
