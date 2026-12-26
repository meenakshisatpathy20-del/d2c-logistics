# Code audit and architecture for the research build (26 Dec 2026)

The full shipping flow was traced through the code: store order → payment → booking → pickup → courier scans → NDR / RTO → COD money → cases and the agent → customer portal. This includes the unpushed 26 Dec changes.

Part 1 lists what is wrong today, most serious first (rows 19–25 were added after the carrier event evaluation, [carrier-reconciliation-evaluation-26-dec.md](carrier-reconciliation-evaluation-26-dec.md)). Part 2 says how the system has to change to carry the research items in [build-plan-26-29-dec.md](build-plan-26-29-dec.md). Part 3 is the order of work.

## Part 1: audit findings

Priority: **P0** = can lose money or data, or let someone in; fix before anything else. **P1** = wrong results at volume or with more than one brand. **P2** = should fix before publishing.

**Fixed on 26 Dec, with tests:** #1 booking lock; #2 no failover after a courier timeout (a BOOKING_UNKNOWN case instead) and an AWB cancelled at the courier if our save fails; #3 no public login secret in production; #4 a courier scan for an AWB no brand has is kept and reported, never filed under our brand; #5 and #6 WooCommerce and payment hooks take `?brand=` with each brand's own secret; #9 and #11 scan fingerprint with a unique key, courier status code kept; #10 one job runner through a database lease; #19 no money change on a held order; #20 late scans saved; #21 status only moves forward; #22 signed courier webhooks; #23 courier time without a zone read as India time; #24 raw courier messages kept. Still open: #7, #8, #12 (27 Dec) and #13–#18, #25 (28 Dec).

| # | Priority | Area | What is wrong | Where | What happens | Fix |
|---|---|---|---|---|---|---|
| 1 | P0 | Booking | Two Book clicks on the same order (two people, two tabs, or a double click on the booking panel, which makes a new random key each time) both pass the "already booked?" check. Nothing locks the order while the courier is called. | `shipments.service.ts` `book()`; `booking-panel.tsx` key | Two live AWBs with Delhivery for one order, the wallet charged twice, two executives sent | Lock the order row (`SELECT … FOR UPDATE`, or set status `BOOKING` with a compare-and-set) before calling the courier. Add a partial unique index: one non-cancelled shipment per order. Use the key `order:<id>` everywhere. |
| 2 | P0 | Booking | If the courier books but our save fails, the courier AWB is left live and never cancelled | `book()` after `bookWith` | A manifested parcel nobody knows about; the courier may bill it | On a failed save, call `adapter.cancel(awb)` and raise a case if the cancel fails |
| 3 | P0 | Security | Without `SESSION_SECRET`, logins are signed with the development secret, which is in our public GitHub repo. Production does not force it (the Dockerfile sets `NODE_ENV=production` but not `REQUIRE_SESSION_SECRET`). | `auth/session.ts`, `Dockerfile` | One missing setting on Azure lets anyone forge an admin login | Refuse to start in production without a 32+ character secret |
| 4 | P1 | Multi-brand | The courier scan webhook has no brand, so it only looks in our own brand | `tracking.service.ts` `push()` via `currentBrandId()` | Every other brand's scans are dropped as "not our AWB": no NDR, no delivery, no COD tracking for them | Find the shipment by `courierCode + awb` (already unique) and act in that shipment's brand |
| 5 | P1 | Multi-brand | Payment webhooks (`/payments/events`, `/payments/razorpay`) only use our own brand | `payments.service.ts` `event()` | Another brand's payments raise "money received with no order" on our account, and their prepaid orders never verify, so they can't book | Brand from the store or gateway account (`?brand=` + per-brand secret, as Shopify already does); find the order across brands by reference |
| 6 | P1 | Multi-brand | The new WooCommerce hook (26 Dec) has no `?brand=` | `inbound.controller.ts` | Other brands' Woo stores can't connect | Same pattern as Shopify: `?brand=` + `WOOCOMMERCE_WEBHOOK_SECRET_<BRAND>` |
| 7 | P1 | Agent | The bridge outbox marks messages SENT when fetched, not when WhatsApp confirms. Two fetches at once can both take the same rows. Messages older than 2 h are dropped without notice. | `room.service.ts` `outbox()` | Lost or duplicated courier messages | Claim rows atomically (`UPDATE … RETURNING` with `FOR UPDATE SKIP LOCKED`), status `CLAIMED` → `SENT` on the bridge's acknowledgement, retry after 5 min, and a case if a message isn't sent within 30 min |
| 8 | P1 | Agent / multi-brand | The outbox doesn't say which brand a message is for, so the bridge only knows the courier | `outbox()` return | With two brands on Delhivery, messages could go to the wrong brand's group | Return `brandId` and the target group id; the bridge maps (brand, courier) → group |
| 9 | P1 | Scans | Saving scans is not atomic and has no database duplicate key. Courier retries, or the webhook and the sync arriving together, can save the same scan twice and open two cases. | `push()`, `apply()`, `raise()` | Duplicate events, double customer messages, duplicate NDR cases | Unique index on `TrackingEvent(shipmentId, status, occurredAt)` with `createMany skipDuplicates`; partial unique index for one open case per (type, shipment) and (type, pickup); one transaction per AWB |
| 10 | P1 | Jobs | The job loop guards itself only with an in-memory flag | `jobs.service.ts` `tick()` | Two app copies on Azure, or a restart overlapping a run, run every job twice: duplicate chasers to courier groups | Postgres advisory lock (`pg_try_advisory_lock`) around each tick |
| 11 | P1 | Data | Delhivery's failure code (`StatusCode`, EOD-xx) and scan location are dropped; `TrackingScan` has no field for them | `delhivery.adapter.ts`, `courier.types.ts` | We lose the NDR reason the courier already gives (research item D1) | Carry `code`, `location`, `lat/lng` (if sent) and the raw remark through to the event |
| 12 | P1 | Scale | Tracking asks Delhivery for one AWB per call. Sync loads every active shipment with all its events, every run. | `delhivery.adapter.ts` `track()`, `tracking.service.ts` `sync()` | At 300 orders a day (~1,500 active parcels), 1,500 calls per run; slow, and risks Delhivery's rate limit | Batch tracking (Delhivery takes up to 50 waybills per call); load only the last event per shipment; rely on push, and sync only parcels with no scan in 6 h |
| 13 | P2 | Customer portal | Phone sign-in shows orders from every brand on the platform for that phone, and a language change applies across brands | `track.service.ts` (`customerPhone endsWith`, `updateMany` language) | A brand's customer portal shows another brand's orders | Scope to the brand of the portal (`?brand=` or domain); keep a platform-wide view only if we decide to |
| 14 | P2 | Security | Login and one-time code limits are in memory, per IP + email/phone | `auth/rate-limit.ts`, `track.service.ts` | Rotating IPs gets around them (password guessing; SMS cost from code spam); limits reset on restart | Store attempt counts in Postgres; add a per-phone and per-account daily cap regardless of IP |
| 15 | P2 | Security | No security headers | `main.ts` | Missing basic browser protections | Add `helmet` (or set headers in Next) |
| 16 | P2 | Money | COD payout import finds the shipment by AWB without the courier. COD due is read from the order now, so an order switched to prepaid after the cash was collected reads as "no COD due". | `cod.service.ts` `importPayout()` | Wrong match or wrong "paid in full" in edge cases | Match on courier + AWB; store the COD amount the courier was told at booking (`Shipment.codDue`) and compare with that |
| 17 | P2 | Data | Order status and shipment status are updated in separate statements | `push()` | A crash between them leaves them out of step | Same transaction as #9 |
| 18 | P2 | Ops | Courier API calls have no retry or backoff | `delhivery.adapter.ts` `call()` | One timeout fails a booking or skips a sync | Retry with backoff for reads; for bookings, retry only with the same idempotency key |
| 19 | P0 | Money | When scans contradict each other, the order is held, but `settleAdvance(status)` still marks the COD advance ADJUSTED or FORFEITED from the last scan | `tracking.service.ts` `apply()` | Customer money is settled on doubtful facts | Money changes only at the highest confidence or with a person (evaluation §6 A4, §8 D4) |
| 20 | P0 | Scans | Scans older than the last stored scan are dropped and never saved | `push()` and `sync()` (`occurredAt > last`) | A late failed-attempt scan is lost: wrong attempt count, weak fake-attempt evidence | Keep every scan; fold history by event time (evaluation §6 A1) |
| 21 | P1 | Scans | The shipment status is set from the last scan even when the scans conflict, so it can move backwards | `apply()` `shipment.update({ status })` | Screens and reports show a wrong status | Forward-only state with a transitions table (evaluation §6 A1) |
| 22 | P1 | Security | Courier webhooks carry a fixed token only: no body signature, no time window, no event id | `inbound.controller.ts` | A captured request can be replayed | HMAC with timestamp and an event inbox (evaluation §7 C2) |
| 23 | P1 | Data | Courier times without a zone (Delhivery `ScanDateTime`, webhook `at`) are read in the server's zone; correct only because the Dockerfile sets `TZ=Asia/Kolkata` | `delhivery.adapter.ts`, `PushScanSchema` | Any host without that setting shifts every scan by 5½ hours | Parse as +05:30 explicitly; test with `TZ=UTC` (evaluation §8 D1) |
| 24 | P1 | Data | No raw courier message, source or courier code is stored with a scan | `TrackingEvent` model | Disputes have no original to show | Raw store and provenance fields (evaluation §7 B1, B2) |
| 25 | P2 | Agent | The Proof agent postpones pickups and edits cases directly, not through a tool with limits | `room.service.ts` → `pickups.postpone` | A wrong photo reading changes a pickup with no person seeing it | Agent tools with an allow-list (plan J1) |

What is already sound:
- Order numbers are unique per brand.
- Shipments carry an idempotency key.
- Payments are unique per brand and reference.
- Webhook tokens and the Razorpay and Shopify signatures are checked in constant time.
- One-time codes are limited to a few tries.
- Wallet charges happen inside the booking transaction.
- The customer attempt check and the masked-number call log exist.
- Customer messages have a duplicate key.

## Part 2: architecture for the research build

### 2.1 Database changes (one migration per day)

| Table | Change | For |
|---|---|---|
| `TrackingEvent` | add `code` (courier's raw code, e.g. EOD-11), `reason` (our code, below), `attempt` (int), `lat`/`lng` (if the courier sends them), `source` (PUSH, SYNC, MANUAL); unique `(shipmentId, status, occurredAt)` | D1, A1, audit #9, #11 |
| new enum `FailReason` | `CUSTOMER_NOT_AVAILABLE`, `REFUSED`, `ADDRESS_NOT_FOUND`, `ADDRESS_INCOMPLETE`, `COD_NOT_READY`, `RESCHEDULE_ASKED`, `COURIER_OPERATIONAL`, `ENTRY_RESTRICTED`, `DAMAGED`, `OTHER` | D1 |
| `Shipment` | add `attempts` (int), `firstAttemptAt`, `disputedAttempts` (int), `codDue` (decimal, set at booking), `rtoReason` (`FailReason`), `promisedBy` (date), `slot` (MORNING, DAY, EVENING) | A2, A5, D1, D2, E2, audit #16 |
| new `AttemptEvidence` | `shipmentId`, `attempt`, `at`, `courierReason`, `callFound` (bool), `callConnected`, `distanceM` (from the address pin), `customerSaid` (HOME, AWAY, NO_ANSWER), `verdict` (OK, DISPUTED, UNKNOWN), `why` | A1–A3 |
| `Order` | add `addressScore` (0–100), `addressFlags` (text[]), `altAddress` (json: line, city, pincode), `slot`, `valueBand` (generated: <500, 500–2000, 2000+), `exchangeOf` (order id) | D6, A5, D4, C1 |
| new `KnownAddress` | `brandId`, `hash` (normalised phone + address), `pincode`, `deliveredCount`, `failedCount`, `lastLat`/`lastLng` | D7 |
| new `LaneStat` | `courierCode`, `originPin3`, `destPin3`, `window` (30 days), `n`, `p50Days`, `p90Days`, `firstAttemptP50`, `onTimePct`, `disputePct` (refreshed hourly) | E1, A3 |
| new `Playbook` | `caseType` (pk), `class` (PREDICTABLE_PREVENTABLE, …), `ownerRole`, `respondMins`, `escalateMins`, `escalateTo`, `closeWhen` (text), `autoAllowed` (bool) | F1 |
| `RedFlag` | partial unique index: one open case per (brand, type, shipment) and per (brand, type, pickup); add `firstResponseAt` | audit #9, F1, F3 |
| `ChatMessage` | `outbox` adds CLAIMED, FAILED; add `claimedAt`, `sentConfirmedAt`, `tries`, `groupId` | audit #7, #8 |
| new `AgentLimit` | (`brandId`, `courierCode`, hour) → count of messages and case changes | F2 |
| new `AgentReview` | weekly sample: `actionId`, `reviewer`, `ok`, `note` | F2 |
| `ReturnRequest` | `kind` (RETURN, EXCHANGE), `newSku`, `refundStatus` (REQUESTED, APPROVED, PAID, REJECTED), `refundRef` (UTR), `approvedById` | C1, C2 |
| new `DeliveryRating` | `shipmentId`, `stars`, `courierCalled` (bool), `comment` | C4, A1 |
| `Order` / `Shipment` | `deliveryCode` (hashed OTP), `codeRequired` | C5 |
| new `Kpi` (materialised view, refreshed every 15 min) | per brand and month: RTO% (COD and prepaid by the fixed formula), first-attempt %, dispute %, pickup SLA %, cost per delivered order, ₹ lost to RTO | D2, D3, G |
| `Payment` webhook | per-brand secrets (`RAZORPAY_WEBHOOK_SECRET_<BRAND>`) | audit #5 |
| `Shipment` | partial unique index `(orderId) WHERE status <> 'CANCELLED'` | audit #1 |

### 2.2 Courier connection (adapter) changes

Add to `CourierAdapter` in `courier.types.ts`. Demo adapters get matching behaviour so tests cover it:

- `TrackingScan` gains `code?`, `reason?: FailReason`, `lat?`, `lng?`, `attempt?`.
- `trackMany(awbs: string[])`: batched tracking (Delhivery, 50 per call).
- `ndrAction(awb, action: 'REATTEMPT' | 'RESCHEDULE' | 'CHANGE_ADDRESS' | 'RTO', data?)`: Delhivery has a package update API for reattempt and deferred delivery. Bulk NDR actions (B2) and disputed-attempt reattempts (A2) use it. Couriers without an API fall back to the agent asking in the group.
- `attemptEvidence?(awb)`: where a courier offers its call log or attempt location. Needed in the contract checklist (E3).
- `cancelMany(awbs)` for bulk cancel (B2); `bookMps` for multi-box (B4).
- **Reason mapping:** each adapter maps its own codes to `FailReason`. A single table `reason-map.ts` covers Delhivery EOD codes, other couriers' NSL codes and our text reader (`scanStatusFromText`, 26 Dec) for free text.

### 2.3 Services, by research item

| Item | Service (file) | How it works |
|---|---|---|
| D1 reason codes | `tracking/reasons.ts` (new) + `apply()` | Every NDR, RTO and failed scan gets a `FailReason` from the courier code, else from the text. Unknown → `OTHER` and counted, so the map grows. |
| A1 attempt evidence | `tracking/evidence.service.ts` (new) | On each NDR scan: look up `CallLog` in the 2 h before the scan, the distance from the scan's lat/lng to `Order.addressLat/Lng` when both exist, and the customer's one-tap answer when it arrives. Verdict DISPUTED if (no call AND reason is customer-not-available) OR the customer says HOME OR the distance is over 2 km. The rule stays server-side and is never shown to couriers. |
| A2 disputed doesn't count | same + `ndrAction` | DISPUTED → `ndrAction(REATTEMPT)` the same day, the evidence sent to the courier in its group, `attempts` not incremented for the three-attempt rule |
| A3 / E1 courier score | `couriers/lanes.service.ts` (new; refreshes `LaneStat`) + `quote()` in `couriers.service.ts` | Rank = chance of arriving by the promised date (from p50/p90 days and first-attempt time on that lane), then dispute rate, then price. A lane with n < 20 falls back to the courier's zone average. |
| A4 pre-delivery message | `jobs` 08:00 run → notifications (SMS/WhatsApp to the customer through the bridge's customer channel) | For parcels out for delivery today: I'm home / share pin / another day. The answer updates the order (pin) or calls `ndrAction(RESCHEDULE)`. Low address scores and high-RTO pincodes first. |
| A5 slot and second address | customer portal + `booking` | The slot goes to the courier in the booking remarks and label; second address in `altAddress` |
| A6 zone targets | `KnownAddress` / pincode class + `Kpi` | Pincode class (planned/unplanned) from our own first-attempt history; targets 85% / 70% |
| B1 GST invoice | `shipments/documents.service.ts` | Invoice from order items with HSN and GST split (CGST/SGST or IGST by state), one PDF with the labels; brand GSTIN from Settings |
| B2 bulk actions | `orders.service.ts` + `ndrAction` / `cancelMany` | Background job per batch with a progress row; a person confirms cancels |
| B3 / B4 | `documents.service.ts`; adapter `bookMps` | A4 four-up layout; master AWB + children |
| C1–C6 customer | `track.service.ts`, `returns`, new `ratings` | Exchange = return + new order linked by `exchangeOf`, approved by a person. Refund status shown from `ReturnRequest`. Two auto replies, then the person queue. Rating writes `DeliveryRating` and feeds evidence. Delivery code checked on the delivered scan when the courier supports OTP delivery, else on the customer's confirm. |
| D2 / D3 / G | `reports/kpi.sql` (materialised view) + Reports page | Fixed formula, window ending 14 days ago, in-transit excluded, by pin3 and value band with counts; ₹ RTO cost = freight both ways + ₹40 handling (setting) |
| D4 RTO risk | `inbound/risk.ts` | Adds value band, product return rate (from our RTOs and returns per SKU), customer's past returns, address score and pincode RTO; every factor shown with its points so the score is explainable |
| D5 high-value COD | `inbound` + payments | Above ₹2,000 COD: ask to confirm + pay-online link; prepaid discount only in pincodes where our RTO% is above the brand average, tracked weekly, switched off where it doesn't move RTO |
| D6 / D7 address score | `inbound/address-score.ts` (new) + `KnownAddress` | Rules: house or flat number, landmark, length, PIN vs city/state, pin or DIGIPIN present, known address (delivered before) +30, first-time −10. Below 50 → confirm-address message before booking. Delivered parcels update `KnownAddress`. |
| E2 promise date | `quote()` → order page and tracking | p90 days of the chosen lane |
| E3 contract checklist | Settings → Couriers | Per courier: each clause yes/no with date and document; missing clauses shown on the courier card |
| F1 playbooks | `issues/issue-rules.ts` → `Playbook` table + `watchdog` | Every case type gets a playbook row; the watchdog escalates by `escalateMins` and records `firstResponseAt` |
| F2 agent limits | `agent/room.service.ts` `post()` | Checks `AgentLimit` before sending; over the cap → held for a person. Weekly sample of 20 actions into `AgentReview`. |
| F3 agent KPIs | `Kpi` | First response, share answered without a person, resolution time: three separate numbers |
| audit #4, #5, #7–#10 | as in Part 1 | Done first, because the research items sit on top of them |

### 2.4 Screens

**Business portal:**
- Orders list: bulk bar, reason and dispute columns, address score badge.
- NDR page: grouped by reason, bulk reattempt / reschedule / change address / RTO.
- Shipment page: attempt evidence card (call found, distance, customer said, verdict).
- Courier page: lane table (on-time, p50/p90, dispute %) and contract checklist.
- Reports: KPI page with the definitions written next to each number.
- Settings: playbooks, agent caps, GSTIN, prepaid-discount pincodes.

**Customer portal** (no backend detail):
- slot and second address;
- the 08:00 "are you home" page;
- exchange;
- refund status;
- rating;
- delivery code.

### 2.5 Scale design for 100s of orders a day

- Push first, batched pull second: courier webhooks, then sync every 30 min only for parcels with no scan in 6 h, 50 AWBs per call.
- Indexes behind every list filter. The KPI view is refreshed, never computed on page load.
- Bulk actions run as background jobs with progress, not in one request.
- One job runner at a time (advisory lock). Every outgoing message has a duplicate key.

## Part 3: order of work

Merged into the day plan:

- **26 Dec (tonight):**
  1. Land today's fixes.
  2. Audit P0 #1–#3.
  3. P1 #4, #5, #6, #9, #10.
  4. #11 (keep the courier's code and location) with D1 reason codes and D2 RTO counting.
  5. Tests for each, then a full run.
- **27 Dec:**
  1. P1 #7, #8 (outbox) and #12 (batched tracking).
  2. Parity B1–B5.
  3. Customer C1–C6.
- **28 Dec:**
  1. A1–A6.
  2. D3–D8.
  3. E1–E4.
  4. F1–F3.
  5. G, on the new tables.
  6. P2 #13–#18.
- **29 Dec:** publish run (unchanged).

**Test added for every audit fix:**
- two parallel books of one order give one shipment;
- the same scan pushed twice gives one event and one case;
- another brand's scan, payment and Woo order are handled in its own brand;
- two outbox fetches don't share a message;
- production refuses to start without a secret.
