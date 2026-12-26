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
| 5 Dec | Real SMS: customer and team messages go out through MSG91 (DLT template), each sent once, retried up to three times, and shown as Sent or Failed with the reason in the message log; sign-in codes go to the phone (`OTP_DELIVERY=sms`) and are never shown on screen; switch-over from Velocity/Shiprocket: paste their booked orders in Settings and those orders are never booked again here, with any order booked on both listed to cancel one side |
| 6 Dec | Live Delhivery (booking, tracking, cancel, pickup request, return pickup) behind its API token; courier recommended by price plus our own delivery success to that pin-code area; address check before shipping (no house number, too short, pin code from another state): the customer confirms or fixes it by SMS link and it books; weight disputes from the courier's weight file, each written with the box size and packing photo; customer returns: asked on the tracking page, approved by a person, return pickup booked, checked at the warehouse, refunded by finance with a reference; load-tested at 5,000 orders a day (indexes added: Money 11 s to 9 ms) |
| 9 Dec | WhatsApp agents checked against a real courier chat: "delivered" is checked against the courier's own scans, damage asks for photos, "not received" asks for the POD, "adjusted" asks for the credit note, COD dates are held and the UTR asked, "kal 11 baje" is 11 am, an unknown or Velocity AWB is called out at once. Runs on any host: one Docker image (or `pnpm start`) that sets up a brand-new database on first start (tables, base data, team), with `docker-compose.yml` for the app plus its own database; return pickups now update the moment the courier pushes a scan; the demo notices on sign-in and Messages show only when messages are really in demo |
| 9 Dec (platform) | A shipping platform for other brands, not only ours: the platform team adds a brand in Settings; each brand books on our courier contracts, its store sends orders with its own token (`X-Brand` + `ORDER_WEBHOOK_TOKEN_<SHORTNAME>`), courier scans reach whichever brand owns the parcel, its customers track on the same page, the job loop runs for every brand, and each brand sees only its own orders, parcels, money and issues; one-click booking takes the courier you choose; the old-platform import is gone (we book straight with couriers) |
| 10 Dec | Billing for other brands: each brand prepays a wallet; every parcel takes courier freight plus our per-parcel fee, a cancelled booking refunds it, weight charges and won disputes adjust it, and booking stops when the balance runs out. COD the couriers pay us is owed to the brand and paid out by a person with a UTR (or added to the wallet). Returned (RTO) parcels are checked in at the warehouse; damaged, wrong or missing ones become a claim on the courier, and one not checked in 2 days becomes an urgent issue. Courier WhatsApp groups and Shopify orders (`?brand=` + `SHOPIFY_WEBHOOK_SECRET_<SHORTNAME>`) work per brand; an AWB that is not ours gets a reply and no open case, and a later message without an AWB is filed on our own parcel, not that number; a paid order still waiting for the customer to confirm its address is not booked by the payment alone. Azure deploy steps; meeting guide in `docs/` |
| 11 Dec | Courier groups run on autopilot: when the platform finds a problem itself (a stuck parcel, a missed pickup) and it is the courier's turn, Chaser asks in that courier's WhatsApp group straight away with the AWB, and the reminders, missed promises and escalations follow there, so nobody chases in WhatsApp by hand. The courier's reply lands on the same case. |
| 13 Dec | Autopilot no longer floods a group: when several problems wait on the same courier, Chaser sends one numbered message listing every AWB (and one reminder for all of them), not one message each. A courier's reply naming an AWB now always lands on that parcel's own case, even when other parcels share its pickup. |
| 18 Dec | Couriers can answer the grouped message by item number ("1 - Ramesh 4 pm, 2 - delivered") without retyping AWBs. Each answer lands on its own parcel's case: a time becomes a promise for that parcel only, and Chaser confirms in the group item by item and names the items still waiting, which keep their reminders. Before, one reply to the list counted for every parcel on it. |
| 13 Dec (money saved) | Reports shows what the platform saved or protected in the last 7, 30 or 90 days, each figure counted from real records: the aggregator fee not paid on parcels booked direct (set the per-parcel fee you paid before), unpaid orders held, COD chased from couriers, weight overcharges caught and damaged-return claims. |
| 18 Dec (pickups) | Separate customer and business portals (`/welcome`), and a how-to guide per role with a map of every Velocity feature (`/help`). Pickups, from the courier group chat: at 9 am and 6 pm each courier's group gets one numbered list of every parcel still waiting at a vendor, with AWBs and days waited, so nobody sends a sheet by hand. The vendor records the handover (how many parcels, the executive's name and phone); if no pickup scan follows in 3 hours, a critical case opens with that proof. A parcel the courier scanned as picked up but left behind is reported by the vendor in one tap. "Too far, drop it at the hub" gets a firm reply: the booking is a pickup from the vendor. |
| 20 Dec | Customer and business portals kept apart. Customers sign in with just their mobile number and a code to see every order on it (`/track`), and on each order can say it is late, not received, nobody came, or arrived damaged, ask to pay online instead of cash, change the day or address, return it or ask us; each becomes a case for our team and its status shows on the order. Customers get their own help page (`/track/help`) and never see our side (courier chats, cases, agents, courier money). The how-to guide and Velocity map (`/help`) now need a business sign-in. A yellow "Customer portal" bar and a black "Business portal" bar sit on every page; they meet only at the front page. |
| 21 Dec | Cash on delivery paid online becomes prepaid everywhere. When a customer pays the full amount online for a COD order (for example after asking "pay online instead of cash" on the customer portal), the order, label and tracking page switch to prepaid, the courier's booking is changed by API where the courier has one, and otherwise the courier is told in its group not to collect cash and asked to confirm. The customer's request closes by itself. If the parcel was already delivered with cash or is coming back, a "paid twice" case goes to finance; nothing is refunded by itself. Research on our courier group, seller complaints and market data, with what even the big aggregators miss and the build list for the week: [docs/research-21-dec.md](docs/research-21-dec.md). |
| 22 Dec | Nothing changed after booking gets lost. A new phone, an extra number or a new address (typed, or a map pin turned into a DIGIPIN) from the customer portal or our team goes to the courier: by API for Delhivery, otherwise in its WhatsApp group until someone confirms "updated", and the label shows it. "Ask courier to return it" on an order is tracked until the return scan; if the courier delivers it anyway, a claim opens on the courier. After a failed delivery the customer gets a one-tap "Did the courier really come?" link; "No" becomes a fake-attempt case, folds the failed-delivery case into it, and counts against that courier and area when we pick couriers. In the group, "customer not available, RTO" on such a parcel is refused with the customer's own answer. Every failed delivery with no action gets a 36-hour clock (raised at 12 h, urgent at 24 h). Risky cash-on-delivery orders from the store wait for the customer to confirm or pay online; "not my order" goes to a person to cancel. Customer messages and the tracking page can be in Hindi. |
| 23 Dec | Courier problems route themselves. A courier that missed two pickups at a warehouse this week is not recommended there until it picks up again. A "non-serviceable" or embargo remark in a courier scan blocks that courier for that pin code for 14 days (our team can add one by hand), and bookings go to the next courier with the reason on the record. "Change courier" on an order moves a parcel before pickup in one step: new booking first, old one cancelled, price difference settled, new label. Quotes and charges follow each courier's rate card by weight slab (Rates page; finance edits it), and a weight the card does not cover is flagged. The Pickups list shows when the vendor marked parcels packed and how long they have waited; a later "maal ready nahi tha" in the group is refused with that stamp. A low wallet never stops a booking: it books on a grace credit and raises a recharge case. Labels show a delivery number and PIN instead of the customer's phone (number masking, demo), and "customer not reachable" with no call through that number is refused. The Issues list shows one row per parcel; "Ship" on a risky COD order the customer has not confirmed needs a reason; a failed delivery waits on the customer for up to 12 hours while they have the one-tap question. Calling service hook: `POST /api/calls/relay` with `X-Call-Token` (`CALL_WEBHOOK_TOKEN`). |
| 24 Dec | Couriers cannot keep money that is ours. Every claim (lost, damaged, short return, weight, invoice) gets the courier's own deadline the moment it opens, turns red two days before it closes, and each quote shows the courier's claim limit (a booking above it says to insure). Money: paste a courier's invoice and each line is checked against our booking, rate card, weight decision and parcel status: overbilled, duplicate, cancelled, not ours, not returned and COD-on-prepaid lines are held and sent back as one case, promised credit notes are matched and closed, and only the right amount is approved. A weight charge reaches the wallet only once a person decides the dispute. Orders of ₹50,000 or more book only with an e-way bill (store orders wait with a case and book once it is added; it prints on the label and goes to Delhivery). Returned boxes are weighed at check-in: far lighter than they left opens a claim, and a customer return like it gets no refund; a return pickup refused as "too heavy" is rebooked with the next courier. Each courier's login is tested at 8 am (Settings, "Check now"): a failure opens a case and orders go to the next courier. Group messages WhatsApp did not deliver in 15 minutes, and cases ignored after 2 reminders, go to the courier contacts by email. The agent calls a courier person by the name on our contact list. A closed case can be reopened by whoever raised it (or a manager) within 7 days. A customer request gets a reference (C-XXXXXX) and an update within 48 hours, or it goes to the manager. The customer help page and return reasons are in Hindi. |
| 25 Dec | Same service for every brand: every brand runs on the same timers, reminders and escalations, and the platform's brand list (Settings) shows each brand's cases closed in 30 days, how fast half of them closed, the share closed on time and what is overdue now, compared with every case on the platform; a brand served much slower is marked in red. Full walkthrough in the real app as founder, ops manager, ops, support, finance, vendor and customer, with a demo order placed from the store and booked on its own: screens a role cannot use (returned-parcel check-in, rate cards, money saved, Money) no longer show empty or endlessly loading boxes, and finance sees the morning connection check. |

## What is here

| Path | What it is |
| --- | --- |
| `apps/web` | Website (Next.js + TypeScript + Tailwind). Login, Today, Shipments (journey board and table), New shipment panel (one order or bulk CSV) |
| `apps/api` | Backend API (NestJS + TypeScript), database layer (Prisma + PostgreSQL) |
| `apps/api/prisma/schema.prisma` | Data model: brands, users, warehouses, couriers, orders, shipments, tracking, pickups, tasks, red flags, messages, audit log |
| `apps/api/src/couriers` | Courier engine. Every courier sits behind one interface; all 8 run in demo mode today |

## Couriers

Delhivery, Ekart, Shadowfax, Blue Dart, Xpressbees, Amazon Shipping, Blitz and Pikndel run in **demo mode**: realistic rates, AWB numbers and tracking, with no outside calls. The recommended courier is the cheapest one with reliable pickups (85%+ on time). Demo rates are illustrative, not real contracted rates. Switching a courier to live replaces its adapter; nothing else changes.

## AI model

The agents use a free Google Gemini key (`GEMINI_API_KEY`, from aistudio.google.com; model `gemini-2.5-flash`, or set `GEMINI_MODEL`), or an Anthropic key (`ANTHROPIC_API_KEY` + `AGENT_MODEL`). Without a key every agent still runs on its rules; only the AI reading of photos and screenshots and the written replies are off.

## Run locally

```bash
pnpm install
pnpm db:up                      # PostgreSQL in Docker
cd apps/api && pnpm exec prisma migrate dev && pnpm exec prisma db seed
pnpm start:dev                  # API on http://localhost:4000
cd ../web && pnpm dev           # Website on http://localhost:3000
```

Copy `apps/api/.env.example` to `apps/api/.env` first.

## Deploy (any host, new database)

One container runs both the website and the API: the website forwards `/api/*` to the API.
It works on any host that runs Docker (a VM, Azure, Railway, Fly.io, DigitalOcean...) or plain Node 22.

1. **Create a new, empty PostgreSQL database** (Neon, Supabase, Railway, AWS RDS, or the one in
   `docker-compose.yml`). Copy its connection address; it becomes `DATABASE_URL`. Never reuse an
   old database address whose password has been shared.
2. **Set the server settings** in the host's environment settings (never in the repository):

   | Setting | Value |
   |---|---|
   | `DATABASE_URL` | the new database address (`?sslmode=require` for hosted databases) |
   | `SESSION_SECRET` | any long random text |
   | `REQUIRE_SESSION_SECRET` / `COOKIE_SECURE` | `true` |
   | `PUBLIC_URL` | the site address, e.g. `https://ship.yourcompany.in` (used in SMS links) |
   | `TZ` | `Asia/Kolkata` |
   | `DEMO_PASSWORD` | a private value (demo team sign-ins) |
   | `SEED_DEMO_HISTORY` | `false` for real use (no sample orders); leave unset for a demo |
   | `AGENT_INBOUND_TOKEN`, `PAYMENT_WEBHOOK_TOKEN`, `ORDER_WEBHOOK_TOKEN` | long random text each |
   | optional | `ANTHROPIC_API_KEY` + `AGENT_MODEL`, `MSG91_*`, `DELHIVERY_API_TOKEN`, `CALL_WEBHOOK_TOKEN` + `CALL_RELAY_NUMBER` (number masking through a calling service), `EWAY_BILL_LIMIT` (default 50000), `RETURN_SHORT_SHARE` (default 0.6) |

3. **Start it.** On the first start the app creates every table in the new database, adds the base
   data (team, couriers, warehouses), then serves the site on `PORT` (default 8080).

```bash
docker build -t d2c-logistics .
docker run -p 8080:8080 --env-file .env d2c-logistics
```

Or the whole thing with its own new database on one machine: `docker compose up -d --build`
(site on http://localhost:8080). Without Docker: `pnpm install --frozen-lockfile && pnpm run build`,
then `pnpm start`. Health check: `/api/health`. Settings → Go-live checklist shows what is still missing.

### Azure (new database), step by step

Run these in Azure Cloud Shell (portal.azure.com → the `>_` icon), which already has `az` and is signed in.
Pick your own names; `d2clogistics` must be unique across Azure. Keep the database password private.

```bash
# Azure for Students allows only some regions: see them with
# az policy assignment list --query "[].parameters.listOfAllowedLocations.value" -o tsv   (eastasia works)
RG=d2c-logistics; LOC=eastasia; APP=d2clogistics; PG=d2clogistics-db
az group create -n $RG -l $LOC
# A new subscription must switch on each service once (takes a few minutes):
for ns in Microsoft.DBforPostgreSQL Microsoft.Web; do az provider register --namespace $ns; done
# 1. A new PostgreSQL database (Flexible Server, smallest size)
az postgres flexible-server create -g $RG -n $PG -l $LOC --tier Burstable --sku-name Standard_B1ms \
  --storage-size 32 --version 16 --admin-user d2cadmin --admin-password '<a new strong password>' \
  --public-access 0.0.0.0 --yes
az postgres flexible-server db create -g $RG -s $PG -n d2c_logistics
# 2. The app image is built by GitHub on every push (.github/workflows/image.yml) and published at
#    ghcr.io/meenakshisatpathy20-del/d2c-logistics:latest (public), so Azure needs no registry of its own.
# 3. A web app that runs the image
az appservice plan create -g $RG -n ${APP}-plan -l $LOC --is-linux --sku B1
az webapp create -g $RG -p ${APP}-plan -n $APP --container-image-name ghcr.io/meenakshisatpathy20-del/d2c-logistics:latest
```

4. In the portal: **App Service → d2clogistics → Settings → Environment variables**, add the table above, with
   `DATABASE_URL = postgresql://d2cadmin:<password>@d2clogistics-db.postgres.database.azure.com:5432/d2c_logistics?sslmode=require`,
   `PORT = 8080`, `WEBSITES_PORT = 8080`, `PUBLIC_URL = https://d2clogistics.azurewebsites.net`. Save (the app restarts).
5. **Configuration → General settings → Always on: On** (the background jobs must keep running).
6. Open `https://d2clogistics.azurewebsites.net/api/health`: `"database":"up"` means it works. The first start
   creates the tables and base data; it can take 3 to 5 minutes (set `WEBSITES_CONTAINER_START_TIME_LIMIT = 600`).
7. For the WhatsApp bridge, set its server address to the same site address and its token to `AGENT_INBOUND_TOKEN`.

To update after new code: push to GitHub, wait for the `image` workflow to finish, then `az webapp restart -g $RG -n $APP`.

### Sign-in

Team members sign in with work email + password, then a 6-digit code. Until email
delivery is connected (`OTP_DELIVERY=demo`, the default) the code is shown on screen.
Demo logins: `founder@d2c.demo`, `ops.manager@d2c.demo`, `ops@d2c.demo`,
`support@d2c.demo`, `finance@d2c.demo`, password `D2C@demo2026` (or `DEMO_PASSWORD`).
On the server set `SESSION_SECRET` (any long random text), `REQUIRE_SESSION_SECRET=true`
and `COOKIE_SECURE=true`, and set `DEMO_PASSWORD` to a private value before the first deploy.
Everyone can change their password in Settings; an admin can reset a forgotten one.

### Alerts, vendors and messages

- Every problem goes to its owner (app bell + WhatsApp). Past its deadline it
  climbs: manager → courier account manager (email) → founder.
- 9 pm daily summary to admins; 9 am pickup list to each vendor.
- Vendor partners sign in at `/v` with their mobile number + one-time code and
  see only their own warehouse (demo vendors: `9800000010`–`9800000014`).
- Until WhatsApp (Meta), SMS (DLT) and email accounts are approved
  (`MESSAGING_MODE=DEMO`, the default), messages are kept in **Messages**
  marked Demo instead of being sent. Links in messages use `PUBLIC_URL`.

### Payment check (no order ships on a "payment done")

- A prepaid order, or the advance on a COD order, books only when the payment
  records show the money in **our own account** and **not refunded**. Otherwise
  it waits in Orders with a payment issue, and the customer is told (SMS, demo
  until approved).
- Money comes in from the gateway webhook (`POST /api/payments/events`, header
  `x-payment-token` = `PAYMENT_WEBHOOK_TOKEN`) or the day's gateway / bank / UPI
  statement (Payments → Import). A held order that is now paid books by itself.
- A refund before pickup cancels the booking; after pickup it raises an urgent
  issue to get the parcel back or the money in.
- Payments → "Customer says I paid": checks a screenshot (read by the AI model
  when `ANTHROPIC_API_KEY` and `AGENT_MODEL` are set) or a UTR against our records. A payment into any
  account not listed under **Our accounts** is a wrong-QR payment.
- `PAYMENT_GUARD=off` turns the check off (emergencies only; the tests use it).

### Chat triage (courier WhatsApp groups)

- Chat triage: paste a courier group's chat or upload its WhatsApp export. Every
  AWB is found, asks become cases waiting on the courier, "aligned for tomorrow"
  or "by 4 pm" becomes a promise the chaser holds them to, "warehouse closed" is
  checked against vendor hours, money and "business on hold" open their own
  cases. AWBs still booked outside D2C Logistics are listed on the courier's case.
- The same chat pasted twice is never filed twice. Every message read is kept in
  the Resolve Hub ledger.
- Live groups: a WhatsApp/Telegram bridge posts each message to
  `POST /api/agent/group-message` (header `x-agent-token` = `AGENT_INBOUND_TOKEN`).

### Going live (instead of the aggregator)

Settings → Go-live checklist shows each item below as ready or not. Every hook is off until its secret is set.

| What | Set | Then |
|---|---|---|
| Orders from Shopify | `SHOPIFY_WEBHOOK_SECRET` | Shopify → Notifications → Webhooks: Order creation → `https://<site>/api/orders/shopify` |
| Orders from another store or OMS | `ORDER_WEBHOOK_TOKEN` | POST our order shape to `/api/orders/inbound` with header `X-Order-Token` |
| Auto-book new orders | `AUTO_BOOK=on` | Otherwise they wait in Orders → New for one click |
| Payments from Razorpay | `RAZORPAY_WEBHOOK_SECRET` | Razorpay → Webhooks → `https://<site>/api/payments/razorpay` (payment.authorized, captured, failed, refund.processed, payment.dispute.lost); put the order number in the order's notes as `order_number` |
| Gateway switch | `GATEWAY_SWITCH_URL`, `GATEWAY_SWITCH_TOKEN` (optional) | Without it, an approved switch is a clear step for the team in the store's payment settings |
| Courier scans pushed live | `COURIER_WEBHOOK_TOKEN_<CODE>` | The courier POSTs `{ scans: [{ awb, status, location, remark, at }] }` to `/api/couriers/<code>/webhook` with header `X-Courier-Token`; unknown status words are reported back, not guessed |
| Links in customer messages | `PUBLIC_URL` | The site address, or tracking links in messages are broken |
| Delhivery live | `DELHIVERY_API_TOKEN` (`DELHIVERY_BASE_URL` for staging) | Each warehouse's name must match its pickup location name in the Delhivery panel; Delhivery then books, tracks, cancels and picks up returns for real |
| Returns and weight disputes | `RETURN_DAYS`, `WEIGHT_DISPUTE_DAYS` (both default 7) | Returns: Returns page; weight file: Money → Weight overcharges |

Before real people sign in: sign-in codes must go to the phone (`OTP_DELIVERY=sms` with `MSG91_AUTH_KEY` and a DLT-approved `MSG91_TEMPLATE_ID`; `MSG91_TEMPLATE_OTP` for a separate OTP template), the demo accounts (…@d2c.demo) must be switched off once your team is added, and the live database must start with `SEED_DEMO_HISTORY=false` so sample orders never mix with real ones.

Not built yet, and shown as not ready in the checklist: sending SMS through a provider (messages are written and kept in the app), and each courier's live booking API (built when the account and API keys are shared).

### Free plan sleep

The free plan sleeps after 15 idle minutes, which pauses the pickup and tracking
rules. They catch up as soon as the service wakes (they run once at start-up).
To keep it awake, point a free uptime monitor (e.g. UptimeRobot) at
`/api/health` every 10 minutes, or move to a paid instance.

## Checks

```bash
cd apps/api && pnpm lint && pnpm test && pnpm test:e2e && pnpm build
cd apps/web && pnpm lint && pnpm build
```

The same checks run automatically on every push (`.github/workflows/ci.yml`).
