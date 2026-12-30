# Go-live audit, 31 Dec 2026

Scope: `apps/api` (controllers, services, jobs, Prisma schema and migrations), `apps/web`, `bridge/index.mjs`, `Dockerfile`, `start.sh`, `.github/workflows`. Each finding below was found in the code, and fixed in the same change unless marked **Patch only**. Line numbers are from after the fix.

Result: no critical findings. 2 high, 7 medium and 6 low, all fixed except two marked **Patch only**. Tests after the fixes: 266 API end-to-end (India time and UTC, fresh database), 202 unit, 6 phone-size browser tests with zero WCAG 2.1 AA problems.

---

## 1. Findings by severity

### HIGH

#### H1. A payment message cancels a booked parcel with no person deciding
- **File & line:** `apps/api/src/payments/payments.service.ts`, `event()` → the `PRE_PICKUP.includes(s.status)` branch (line 273). It called `orders.cancel(..., undefined /* no actor */)`.
- **Failure scenario:** a prepaid order is booked. Razorpay sends `refund.processed` (or a mismatch of ₹1, or a test event). The code cancelled the courier booking and refunded the wallet charge with no human and no approval record. That breaks the rule "refunds and cancellations are never automated; a person decides". A wrong or partial gateway event cancels a real order.
- **Fix (applied):** no cancel. The order gets a **CRITICAL** payment case, due in 2 hours, that says "Cancel the booking on the order before the courier picks it up, or mark the money as received". The team is told at once, and a person cancels with the existing cancel button, which is recorded with their name.
  ```ts
  if (PRE_PICKUP.includes(s.status)) {
    const id = await this.ledger.hold(brandId, o, r, now, { stop: true });   // CRITICAL, due in 2 h
    await this.ledger.tellTeam(brandId, `Urgent: #${o.orderNumber} is booked with ${s.courier.name} (${s.awb}) but ${r.reason} Cancel the booking before pickup, or confirm the money is in.`, …);
    return { …, did: `Booking ${s.awb} held for a person to cancel before pickup` };
  }
  ```
- **Test:** `test/day26-27.e2e-spec.ts` "a refund before pickup raises an urgent case; a person cancels the booking, never the code".
- **Now confirmed for the whole codebase:** no agent tool or job issues a refund, credits a wallet or cancels a paid order. The agent tools (`agent/guard.ts` `TOOLS`) list `refund_customer` and `cancel_order` as `PERSON` only, and nothing registers an executor for them. Wallet credits run only from a person's action (recharge, COD to wallet) or from a courier's own credit note (`WEIGHT_CREDIT`).

#### H2. Demo couriers can take real orders in production
- **File & line:** `apps/api/src/couriers/couriers.service.ts` line 53. Every courier except Delhivery (with its token) is a `DemoCourierAdapter`, and nothing stopped booking with one.
- **Failure scenario:** a real brand books an order and the cheapest quote is a demo courier. The order gets a made-up AWB, the label prints, and no courier ever comes. The customer is told it shipped.
- **Fix (applied):** a single switch, `GO_LIVE=true`. With it, `isActive()` (line 192) is false for any courier still in demo mode, so it is never quoted and booking refuses it (`shipments.service.ts` line 127: "switched off"). The demo site keeps working until you set it.
  ```ts
  isActive(code: string) {
    if (goLive() && this.adapters.get(code)?.mode === 'DEMO') return false;
    return !this.off.has(code);
  }
  ```
- **Test:** `dec31-audit` "GO_LIVE: couriers still in demo mode are never offered or booked".

### MEDIUM

#### M1. No production fail-safe for demo settings
- **File & line:** `start.sh`, `apps/api/src/main.ts`. The app booted happily in production with `OTP_DELIVERY=demo`, the public `DEMO_PASSWORD`, and demo history seeding on.
- **Why it is not a hard rule on every production boot:** the live Azure site is a production build that runs as a demo on purpose, for testing. Refusing all demo settings in production would take that demo down.
- **Fix (applied):** new `apps/api/src/common/go-live.ts`. With `GO_LIVE=true`, the app refuses to start (exit 1, with the list of settings to fix) if any of these is true:
  - `OTP_DELIVERY` is not `sms`
  - `DEMO_SITE` is `true`
  - `SEED_DEMO_HISTORY` is not `false`
  - `DEMO_PASSWORD` is unset or still `D2C@demo2026`
  - `SESSION_SECRET` is shorter than 32 characters
  - `PUBLIC_URL` is not https
  - there is no `DELHIVERY_API_TOKEN`

  It runs twice: in `start.sh` line 13 (`node dist/go-live-check.js`), before migrations and seeding, and again in `main.ts` line 11.
- **Test:** `src/common/go-live.spec.ts`.

#### M2. One failing job step stops every step and brand after it
- **File & line:** `apps/api/src/jobs/jobs.service.ts`, `tick()` and `runOnce()` (line 148). The 21 steps and the brand loop ran inside one `try`.
- **Failure scenario:** say the Delhivery tracking call throws at 7:59 am. Then the watchdog, issues, COD cases, alerts, the 8 am "will you be home?" messages, the 9 am lists and courier health don't run for that brand, or for any brand after it. This repeats every minute while the error lasts.
- **Fix (applied):** each step runs through `step(name, fn)` (line 127). A failure is logged and listed in `/api/health` `jobs.lastError`, and the next step still runs. Each brand also has its own `catch`.
- **Test:** `dec31-audit` "jobs: one step failing does not stop the steps after it".

#### M3. The jobs lease could be lost and the old run would keep going
- **File & line:** `jobs.service.ts` line 91. The renewal's result was ignored.
- **Failure scenario:** the database is unreachable from one copy for more than 10 minutes. Its renewals fail, a second copy takes the lease, and when the first copy comes back both are running the same jobs.
- **Fix (applied):** a failed renewal sets `lost`, and the run stops before the next brand. Duplicate sends were already blocked by unique keys: `Notification.dedupeKey` for the 8 am messages, and `AgentMessage(brandId, routineKey)` for the 9 am and 6 pm lists. Prisma's own lock makes migrations from two copies safe.
- **Not done, on purpose:** wrapping jobs in `pg_try_advisory_xact_lock`. A transaction-level lock would hold one database transaction open for a multi-minute run. A session-level lock is unreliable through Prisma's connection pool. The lease, renewal, stop-on-loss and unique keys cover the same risk.

#### M4. Azure's stop signal was ignored
- **File & line:** `start.sh` (PID 1 is `sh`); `main.ts` had no `enableShutdownHooks()`.
- **Failure scenario:** on restart, Azure sends SIGTERM. `sh` as PID 1 ignores it, so after the grace period both servers are killed mid-request and mid-job.
- **Fix (applied):**
  - `start.sh` line 16: `trap … TERM INT` passes the signal to both servers.
  - The watch loop uses `sleep 5 & wait $!` so the trap runs at once.
  - `main.ts` line 30: `app.enableShutdownHooks()`.

#### M5. Session cookie is sent over plain http unless `COOKIE_SECURE=true`
- **File & line:** `apps/api/src/auth/session.ts` line 63.
- **Failure scenario:** someone opens `http://…azurewebsites.net` (HTTPS-only is off by default on Azure). The sign-in cookie travels unencrypted.
- **Fix (applied):** `Secure` by default when `NODE_ENV=production`. `COOKIE_SECURE=false` is the only way out, for a plain-http test box. Browsers treat `localhost` as secure, so the local tests still sign in; the vendor browser test proves it.

#### M6. Audit log and AWB lookups have no index
- **File & line:** `apps/api/prisma/schema.prisma`, `AuditLog` and `Shipment`.
- **Queries that scan whole tables:**
  - `nightlyRecon()` queries `auditLog` by `action` and `createdAt` every minute for every brand. The only index was `(brandId, entityType, entityId)`.
  - Chat and payout lookups search parcels by `brandId + awb`. The unique index starts with `courierCode`, so it doesn't help.
  - Every courier scan batch searches `childAwbs hasSome` with no index.
- **Fix (applied):** migration `20261231100000_audit_indexes`:
  ```sql
  CREATE INDEX IF NOT EXISTS "AuditLog_brandId_action_createdAt_idx" ON "AuditLog"("brandId", "action", "createdAt");
  CREATE INDEX IF NOT EXISTS "Shipment_brandId_awb_idx" ON "Shipment"("brandId", "awb");
  CREATE INDEX IF NOT EXISTS "Shipment_childAwbs_idx" ON "Shipment" USING GIN ("childAwbs");
  ```

#### M7. A silent WhatsApp bridge was noticed only by chance
- **File & line:** `apps/api/src/control/control.service.ts`, `measure()` (line 112).
- **Failure scenario:** the bridge needs its QR scanned again. Agent messages pile up in the room panel and nobody is told.
- **Fix (applied):** a new `BRIDGE` health check. If a courier-group message has waited more than 5 minutes, then after two checks in a row (15 minutes apart) Ops gets a case and an alert: "Restart the WhatsApp bridge; scan the QR if it asks". Until then the messages stay in the panel to send by hand. The check is active only where `AGENT_INBOUND_TOKEN` is set.
- **Test:** `dec31-audit` "the WhatsApp bridge counts as down when a group message waits over 5 minutes".

### LOW

| # | File & line | Issue | Fix |
|---|---|---|---|
| L1 | `apps/api/src/inbound/inbound.controller.ts`, `payments.controller.ts`, `agent/*.controller.ts`, `calls/calls.ts` | Compared string lengths, then `timingSafeEqual` on bytes: a same-length non-ASCII header throws, giving a 500 instead of a 401. | Applied: one `common/safe-equal.ts` that compares bytes, used everywhere. Unit tested. |
| L2 | `apps/api/src/track/join.controller.ts` line 46 | Only a global 50-an-hour cap: one bot with random numbers could block real brands from the join form for an hour. | Applied: 5 an hour per IP in front of the global cap. |
| L3 | `apps/api/src/jobs/jobs.service.ts` line 200 | The nightly courier check ran only if the app was up during the 2 am hour. | Applied: from 2 am, once a day; it catches up if missed. |
| L4 | `apps/api/src/auth/attempts.ts` line 19 | Real SMS codes: 5 per 15 min (20 an hour possible); 10 wrong codes allowed. | Applied: 3 an hour, 10 a day per number; locked after 5 wrong codes. Demo codes are not counted. |
| L5 | `Dockerfile` | Runs as root; devDependencies kept in the image (`--prod=false`, needed for the seed's `tsx`). | **Patch only** (needs a Docker build to verify; apply after go-live): `RUN chown -R node:node /app` then `USER node` before `CMD`. |
| L6 | `apps/api/src/couriers/demo/zones.ts` line 26 | Demo zones miss Lakshadweep (682555) and Army post (90xxxx) as special. They apply to demo couriers only; Delhivery quotes its own rates. | **Patch only:** add `'6825', '90'` to `SPECIAL_PREFIXES`. |

---

## 2. Checked and found safe

- **Scan hash chain:** the per-parcel `pg_advisory_xact_lock(hashtext(shipmentId))` is taken inside the insert trigger (`prisma/migrations/20261228063428_dec28_hash_chain`, line 47). The trigger is VOLATILE, so it reads the latest committed scan after the lock. Two scans at once chain one after the other, never both onto the same previous scan.
- **Money:** every rupee field is `Decimal(12,2)`; the only `Float` fields are map points and KPI numbers. Wallet entries, refunds, the UTR, Razorpay events and refunds are once-only and row-locked (31 Dec audit H1–H3).
- **Access control:** the guard denies vendor and courier logins unless a route names them (`auth/auth.guard.ts` line 37). Vendor queries are pinned to the vendor's warehouse (`vendor.service.ts` lines 78, 91). Courier queries are pinned to the courier code. Every brand query uses `currentBrandId()`.
- **Webhooks:** Shopify and Razorpay check an HMAC over the raw body. Couriers use a signed header with a 5-minute window, or a token. Every hook is off until its secret is set. Replays do nothing: Razorpay event ids are stored once, Shopify order numbers are unique per brand, and scans are hashed.
- **Bridge input:** photo types are whitelisted (`agent/room.service.ts` line 198: png, jpeg, webp, gif), so a planted `text/html` can't be served back. Text is limited to 2,000 characters. A repeated message is stored once.
- **Customer page:** no personal data before the code is checked; the phone number is masked in the reply.
- **E-way bills:** the expiry date is saved at booking, and a red flag is raised 30 hours before it runs out.
- **Invoices:** at most 16 characters, numbered per financial year under a row lock.
- **Child AWBs:** tracked as "Box N of M" (31 Dec audit H7, M1, M5, L6).

## 3. Mobile and accessibility

- **`/track` page weight:** JavaScript went from 716 KB to **564 KB** (uncompressed) by replacing the animation library with plain CSS on the customer page. Animations are switched off for "reduce motion" users.
- **Progressive disclosure, Hindi voice fallback, offline vendor handover, brand contrast and per-portal error pages:** done on 31 Dec and covered by the 6 Playwright and axe tests. The suite runs at 360×640 with zero WCAG 2.1 AA violations.
- **Not done:** recorded Hindi MP3s for phones without a Hindi voice need a real recorded voice. The fallback now reads in English with a Hindi note.

## 4. Test gaps closed

| Gap | Test added |
|---|---|
| Courier times out during booking: stop, no second AWB, a case to check the panel | `dec31-audit` "a courier that does not answer stops the booking" |
| Demo couriers under GO_LIVE | `dec31-audit` GO_LIVE |
| Job step failure isolation | `dec31-audit` jobs |
| Bridge dead-man's switch | `dec31-audit` bridge |
| OTP limits | `dec31-audit` codes |
| Go-live settings, byte-safe compare | `src/common/go-live.spec.ts` |
| COD cash vs agent UPI | `src/cod/cod.spec.ts` |

Already covered before this audit: out-of-order scans (`tracking/events.spec.ts`, `foldStatus`), and India time vs UTC midnight (the whole suite runs in both).

---

## 5. Pre-launch plan

Do these in order. Each step is safe on its own, and none of them break the demo.

1. **Deploy this change.** It is already merged to main and passes CI; restart Azure. The demo keeps working because `GO_LIVE` is not set.
2. **Before real customers, set these on Azure:**
   - `OTP_DELIVERY=sms`
   - `SEED_DEMO_HISTORY=false`
   - a private `DEMO_PASSWORD`
   - a 32+ character `SESSION_SECRET`
   - `PUBLIC_URL=https://…`
   - `DELHIVERY_API_TOKEN`
   - Azure → Configuration → General → **HTTPS Only = On**
   - Azure → Configuration → General → **Always On = On**
3. **Set `GO_LIVE=true` and restart.** If anything is missing, the container stops and the log lists what to fix. Nothing is served half-configured.
4. **Check the live site:**
   - `/api/health` shows `jobs.lastError` empty.
   - Only Delhivery is offered when booking.
   - The demo sign-ins are gone from the login pages.
5. **After go-live:**
   - Apply the Dockerfile `USER node` patch (L5) and the zone patch (L6).
   - Move packing photos to Blob storage before adding video proof for damaged returns.
