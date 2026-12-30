# D2C Logistics

**Our own shipping platform for Indian D2C brands: book straight with couriers, track every parcel, protect every rupee, and let AI agents do the chasing in the courier WhatsApp groups.**

Built by the D2C Ecommerce India team. Product owner: Meenakshi Satpathy.

Live demo: [d2clogisticsms01.azurewebsites.net](https://d2clogisticsms01.azurewebsites.net) · Day-by-day changelog: [docs/changelog.md](docs/changelog.md) · Build plan: [docs/build-plan-26-29-dec.md](docs/build-plan-26-29-dec.md) · Project report: [docs/project-report.md](docs/project-report.md) · New brands: `/join` · API: `/developers`

---

## Why we exist

So Indian brands stop losing money and customers to returns, fake delivery attempts and late COD, without paying an aggregator for it. Every feature answers one of three questions: did the parcel reach the customer the first time, did the money come back, and did anyone have to chase?

## Who it is for

| Person | Portal | The job they hire us for | Goal | Worry |
|---|---|---|---|---|
| Founder | Business | See the money lost to returns and slow couriers, and decide where to cut | Lower RTO and cost per delivered order | Cash stuck with couriers |
| Logistics lead | Business | Know whose turn a stuck parcel is and chase once | Every problem closed before the customer calls | Chasing couriers on WhatsApp all day |
| Finance | Business | Match every COD payout parcel by parcel and claim what is short | All COD received on time | Money missing without proof |
| Vendor | Vendor link | One list of what to hand over | Packed on time, handed over once | Blamed for a missed pickup |
| Courier lead | Courier link | One list of what is on their turn | Fewer cases, a fair scorecard | Disputes without proof |
| Customer | Order page | Know when it comes and change it themselves | Get the parcel the first time | Nobody comes, or cash asked at the door without warning |

## How we know it works

The "Is it working?" page sets each goal as an objective with key results, a target and an owner, scored from 0 to 1 (0.7 or more is on track): first-attempt delivery, RTO %, case fix time, COD paid on time, and NPS. Customers are asked after delivery whether they would recommend the shop, and brand admins are asked monthly about us. Unhappy answers open a case, and happy customers get one tap to tell a friend.

---

## The story so far

### Where it started: a WhatsApp group and a lot of "gentle reminders"

Like most Indian D2C brands, we shipped through an aggregator and ran the courier side in WhatsApp groups. AWB lists were typed by hand. "Gentle reminder" went out for days. "Aligned for tomorrow" was promised and nobody held anyone to it. "Warehouse closed" was an excuse nobody checked, and "payment done" screenshots were never verified. Some of our parcels sat 6 to 10 days without a pickup. One order was paid to a wrong QR code, refunded the same day, and still shipped.

We didn't need another dashboard to look at. We needed something that does the follow-up for us. So in mid-November we started building our own platform, booking directly with couriers and not through an aggregator. It solved our own problems first, and it is built for every Indian e-commerce brand: everything the big aggregators offer, plus the follow-up, money checks and proof they do not.

### November: the shipping platform and the first agents

The first two weeks built the base: booking across 8 couriers, labels, pickups, tracking, and an issue for every problem with an owner, a deadline and reminders that climb up to the manager. Couriers and vendors got their own simple apps, and every courier got a scorecard.

Then came the agents. **Triage** reads every courier message and photo, in Hindi or English, finds the AWBs and files each ask, promise or excuse on the right case. **Payment** makes sure nothing ships until the money is really in our account and not refunded, and it catches wrong-QR screenshots. By the end of November, **Chaser** was answering in the courier group and holding people to the times they gave. **Proof** was checking "warehouse closed" against the photo's own time and the vendor's hours. And many stuck parcels now became **one incident** with one cause, one fix a person approves, and pickup scans that decide whether it really worked.

One rule has stayed from day one: **AI reads, code decides.** The AI reads messages and photos and words the replies. Plain rules decide deadlines, whose turn it is and every action. No agent ever refunds money or cancels a paid order; a person does.

### Early December: money and real time

December started with money. **COD is matched parcel by parcel**: every delivered COD parcel must come back in the courier's payout within 7 days, and a short or late payout opens a case that the agents chase. **J.A.R.V.I.S.** sends a 9 am briefing of what needs a person, ranked by the money at stake, and answers "Jarvis, aaj kya atka hai?". The **Courier Trust Score** counts promises kept and broken.

Payments got stricter: an order ships only on captured money, a failing payment gateway becomes one incident with a backup the founder approves, and money that arrives with no order goes to finance and is never refunded automatically. Orders started arriving the moment they are placed (Shopify and other stores), and couriers could push scans to us in real time. Real SMS went out through MSG91, sign-in codes went to the phone, and **Delhivery went live**: booking, tracking, cancel, pickups and return pickups.

### Mid-December: a platform for other brands, and courier groups on autopilot

The platform opened up to **other brands**. Each brand books on our courier contracts, has its own store connection, prepays a wallet, and sees only its own orders, parcels, money and issues. COD collected for a brand is paid out by a person with a UTR.

The courier groups went on **autopilot**. When the platform finds a problem itself, such as a stuck parcel or a missed pickup, Chaser asks in that courier's group straight away, with the AWB. Several problems for one courier go out as one numbered message, not a flood. The courier can answer by item number ("1 - Ramesh 4 pm, 2 - delivered"), and each answer lands on its own parcel's case. At 9 am and 6 pm each group gets one list of every parcel still waiting at a vendor. Nobody sends a sheet by hand any more.

A **Money saved** report counts, from real records, what the platform saved or protected: aggregator fees not paid, unpaid orders held, COD chased, weight overcharges caught.

### The customer gets their own portal

Our team was confused about which screen was for whom, so the **customer portal and the business portal were split**. Customers sign in with just their mobile number and a code. They see every order on that number and can say it is late, not received, nobody came, or damaged. They can also pay online instead of cash, change the day or address, return it, or ask us. Each request becomes a case for our team, with a reference number and an update within 48 hours. Customers never see our side: courier chats, cases, agents or courier money. Messages and help pages are in Hindi too.

### Late December: closing the loopholes the couriers use

This stretch was about the tricks we kept seeing in the courier chat:

- **Fake delivery attempts.** After a failed delivery the customer gets a one-tap "Did the courier really come?" link. "No" becomes a fake-attempt case that counts against that courier. "Customer not available, RTO" is refused in the group with the customer's own answer.
- **Changes that get lost.** A new phone number or address goes to the courier by API, or in its group until someone confirms it.
- **Problem couriers.** A courier that keeps missing pickups, or scans "non-serviceable", is skipped for that warehouse or pin code. "Change courier" moves a parcel before pickup in one step.
- **Money the courier keeps.** Every claim gets the courier's own deadline. Courier invoices are checked line by line against our bookings and rate cards. A weight charge reaches the wallet only after a person decides the dispute. Orders of ₹50,000 or more need an e-way bill.
- **The same service for every brand,** with each brand's case times compared and slow ones marked in red.

### 26–27 December: data you can trust, and screens anyone can use

The last two days made the courier data trustworthy:

- Each scan is saved once, a late scan never moves the status backwards, and money never moves while the scans contradict each other.
- Every night at 2 am the platform checks each parcel against the live courier's own record.
- Every failed delivery and return gets one of 8 reason codes with its fix, and RTO% is counted one fixed way.
- Every status change carries a confidence level. A scan with an impossible time, or one that "jumps" between far-apart cities faster than any plane could, still updates the status, but sends no customer message and moves no money.
- When the courier moves the delivery date, the customer is told once.
- WhatsApp bridge messages are confirmed, retried and listed if they fail.

The booking team got what they use every day: a GST invoice with the labels, an A4 label sheet, multi-box orders, and bulk reattempt, return or cancel. Bulk booking shows why each courier was picked, and the order list has keyboard shortcuts. Customers got size exchange, refund status with the bank reference, a delivery rating, and a delivery code for high-value prepaid parcels.

And the screens got simpler. The home page now opens with **"Needs you today"**: problems grouped by cause, the costliest first. Every order says what to do next in plain words. A new company sets itself up in 5 steps. Each role sees only its own menu. A **Simple / Full** switch gives new users only what needs them, and gives the logistics team every panel.

### 28–30 December: a control tower, fewer failed deliveries, and the customer's own brand

The last three build days went after the biggest losses, using 76 research papers and the chat itself:

- **A control tower for the operations team.** Many stuck parcels become one incident with an impact score. Each courier is compared with its own normal, and every status says the next step in plain words. Scan history is tamper-proof: each scan is chained to the one before, and each day is sealed with one hash.
- **AI agents with real oversight.** Every agent action goes through a named tool with a risk mode: it does it, drafts it, or a person (or two people, above ₹5,000) approves it. No person gets more than 15 approval cards an hour; the rest wait in a digest. A refusal keeps its reason, and an approval can be taken back within 10 minutes. A tool whose decisions keep being reversed pauses itself.
- **Fewer returns.** Every order gets an address score (0–100) and a return-risk score with the reasons, the same at intake, booking and on the order page. A weak address or a risky COD order is confirmed with the customer first. Couriers are picked by their on-time record on that lane first, then by price, and the delivery promise uses the courier's slow days, not its best.
- **Fewer failed attempts.** At 8 am, and at 6 pm the evening before for risky parcels, customers pick a time, keep the cash ready or pay online, sometimes with a small capped discount. An attempt the customer disputes, and the courier cannot prove, does not count toward the three. Couriers with many disputes are picked less often.
- **The customer page, in the shop's own brand.** It shows the shop's logo and colour, a 🔊 Listen button in Hindi or English, and one main action first. "Call me" gives a promised call-back time, every request shows its reference and reply-by time, and every message link opens the exact screen. It passes the WCAG 2.2 AA accessibility check.
- **What the big aggregators offer, and more.** An "insure" tick above the courier's claim limit, an API key per brand with a docs page, customer updates by email, Download CSV on every main list, and Ctrl+K search by order, AWB, phone or name.
- **Proof that it works.** The "Is it working?" page sets each goal (RTO, first attempt, COD on time, case fix time, NPS) with a target and an owner. Reports shows the money lost to returns. Customers and brands are asked "would you recommend us?".
- **For new brands.** A public page at `/join` explains what the platform fixes and takes call-back requests.

Every case in our courier and aggregator chats from 13 Nov to 29 Dec was replayed against the platform; the table is in the [build plan](docs/build-plan-26-29-dec.md).

---

## What a day looks like now

| Time | What happens, without anyone chasing |
|---|---|
| 2 am | Every live parcel is checked against the courier's own record; differences are fixed and logged |
| 8 am | Every customer whose parcel is due today is asked "will you be home?", with the COD amount to keep ready; each courier login is tested |
| 9 am | The founder's briefing; each courier group gets its pickup list; each vendor gets theirs |
| All day | Orders arrive and are checked; courier scans arrive and are checked; problems open as cases on whoever's turn it is; Chaser asks, reminds and escalates in the groups; customers are told at each step |
| 6 pm | The second pickup list in each courier group; customers whose risky parcel arrives tomorrow pick a time and see the cash to keep ready |
| 9 pm | The daily summary to admins |

## The AI team

| Agent | Job |
| --- | --- |
| **Triage** | Reads every group message and photo (Hindi or English), finds the AWBs, files the ask, promise or excuse on its case |
| **Chaser** | Asks in the group, gets a name and a time, holds them to it; two broken promises go to their manager |
| **Proof** | Checks "warehouse closed" against the photo's time, vendor hours and the scan; closes cases only on a scan |
| **Payment** | Nothing ships until the money is in our own account and not refunded |
| **Incidents** | Many stuck parcels become one incident with a ranked cause; a person approves one fix; scans decide if it worked |

## Where it stands

- **Live:** the platform on Azure, Delhivery bookings and tracking, the customer and business portals, and the courier groups through the WhatsApp bridge.
- **Waiting on accounts:** the other couriers (each needs its account and API keys), and SMS templates approved under DLT.
- **Built and tested (30 Dec):** everything in the build plan up to 30 Dec, and the standard aggregator features except the ones that need a partner (early COD, cargo, international, same-day).
- **Next:** the 31 Dec publish run on the live site (every role, speed on a low-end phone), then a full run with real orders once more couriers are live. What is still unproven is listed in the [project report](docs/project-report.md#6-what-is-not-proven-yet).

## Try it in 2 minutes

1. Sign in (see *Sign-in* below). Home shows **Needs you today**. Switch **Simple / Full** in the top bar.
2. Open **Courier groups** → Xpressbees. Post as *Sakshi Shaw D2c*: `kindly update on pickup <an AWB from Orders>`.
3. Post as the courier: `pickup attempted, warehouse band tha` with a photo. Triage files it, Proof checks it, Chaser answers in the group.
4. Open **Incidents** → *Load the demo scenario* → *Approve and run the fix* → *Demo courier: send the pickup scans*. It turns Resolved only when every parcel is scanned.
5. Open **Payments** → *Customer says I paid*, order `18910`: a wrong-QR payment is called out.
6. Open `/track` as a customer: sign in with the order's mobile number and see every order on it.

Live WhatsApp: run the bridge in `bridge/` with a spare company number (see `bridge/README.md`). Without it, the room shows **Simulated group** and messages are posted from the in-app panel.

---

# For developers

## What is here

| Path | What it is |
| --- | --- |
| `apps/web` | Website (Next.js + TypeScript + Tailwind): business portal, customer portal (`/track`), vendor app (`/v`) |
| `apps/api` | Backend API (NestJS + TypeScript), database layer (Prisma + PostgreSQL) |
| `apps/api/prisma/schema.prisma` | Data model: brands, users, warehouses, couriers, orders, shipments, tracking, pickups, tasks, red flags, messages, audit log |
| `apps/api/src/couriers` | Courier engine. Every courier sits behind one interface; Delhivery is live, the others run in demo mode until their accounts are connected |

## Couriers

**Delhivery is live** (booking, tracking 50 parcels per call, cancel, pickup request, return pickup) once `DELHIVERY_API_TOKEN` is set. Ekart, Shadowfax, Blue Dart, Xpressbees, Amazon Shipping, Blitz and Pikndel run in **demo mode**: realistic rates, AWB numbers and tracking, with no outside calls; demo rates are illustrative, not contracted rates. Each one goes live when its account and API keys are shared: only its adapter changes, nothing else.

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

To update after new code: merge to `main` and wait for the `image` workflow to finish. Only `main` publishes the `latest` image (the work branch gets its own tag, so unmerged work never goes live). With continuous deployment on (`az webapp deployment container config -g $RG -n $APP --enable-cd true`) Azure picks it up by itself; otherwise run `az webapp config container set -g $RG -n $APP --container-image-name ghcr.io/meenakshisatpathy20-del/d2c-logistics:latest` and then `az webapp stop` and `az webapp start` (a plain restart may keep the old image).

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

Still waiting on accounts, and shown as not ready in the checklist: SMS through MSG91 needs DLT-approved templates, and each courier other than Delhivery needs its account and API keys.

## Checks

```bash
cd apps/api && pnpm lint && pnpm test && pnpm test:e2e && pnpm build
cd apps/web && pnpm lint && pnpm build
```

The same checks run automatically on every push (`.github/workflows/ci.yml`): today 251 end-to-end and 198 unit tests, in India time and in UTC.
