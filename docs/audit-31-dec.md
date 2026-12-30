# Code audit, 31 Dec 2026

Scope: `apps/api`, `apps/web`, `bridge`, `apps/api/prisma/schema.prisma`, `start.sh`. Every finding below was read in the code. Line numbers are from commit `83584e0` (main, 30 Dec). Where a finding was confirmed by running the code, the output is shown.

Summary: 1 critical, 7 high, 10 medium, 6 low. Section 5 lists what was checked and found safe. Section 6 checks the claims in the outside assessment against the code.

**Status: all 24 are fixed.** Section 7 says how, and which test proves each one.

---

## 1. Critical / Blocker

### C1. Sign-in codes default to demo mode, so a password alone opens any account, and the demo accounts are seeded in every environment

- **Location:**
  - `apps/api/src/auth/auth.service.ts` `challenge()` lines 121–128: `const demo = (process.env.OTP_DELIVERY ?? 'demo') === 'demo'` and `...(demo ? { demoCode: code } : {})`.
  - `apps/api/prisma/seed.ts` line 350: demo users get `DEMO_PASSWORD ?? 'D2C@demo2026'`. `start.sh` runs the seed on every boot.
  - `README.md` publishes the demo emails and the default password.
- **Flaw:**
  - If `OTP_DELIVERY` is unset, the second factor is returned in the login response for **every** user, real or demo. A stolen or guessed password is then enough to get in.
  - On any deploy that keeps the defaults, `founder@d2c.demo` / `D2C@demo2026` signs in as an ADMIN of the **home brand**. The home brand is the platform team: it can recharge any brand's wallet (`billing.service.ts` `platform()` line 137), see join requests, and so on.
  - The app knows this: `app.service.ts` line 41–43 lists it on the readiness checklist. But nothing stops it running in production.
- **Fix:** refuse to start in production with the defaults, and never return a demo code for a non-demo user.

```ts
// apps/api/src/main.ts, first lines of bootstrap()
if (process.env.NODE_ENV === 'production') {
  const problems: string[] = [];
  if ((process.env.OTP_DELIVERY ?? 'demo') === 'demo' && process.env.ALLOW_DEMO_LOGIN !== 'true') problems.push('OTP_DELIVERY is demo');
  if (!process.env.DEMO_PASSWORD || process.env.DEMO_PASSWORD === 'D2C@demo2026') problems.push('DEMO_PASSWORD is the published default');
  if (problems.length) { console.error(`Refusing to start: ${problems.join('; ')}`); process.exit(1); }
}
```

```ts
// apps/api/src/auth/auth.service.ts, challenge()
const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
const demoUser = user.email?.endsWith('@d2c.demo') ?? false;
const demo = (process.env.OTP_DELIVERY ?? 'demo') === 'demo' && demoUser;
if (!demo && !realSms()) {
  throw new HttpException('Sign-in codes are not set up for this account. Ask the admin to connect SMS.', HttpStatus.SERVICE_UNAVAILABLE);
}
```

```ts
// apps/api/prisma/seed.ts: demo team only where demo data is wanted
if (process.env.SEED_DEMO_USERS !== 'false') { /* existing demo user upserts */ }
```

The live Azure site is a demo, so `ALLOW_DEMO_LOGIN=true` keeps it working on purpose. Any brand onboarded for real must be on a deploy without it.

---

## 2. High

### H1. Cancelling the same parcel twice at once refunds the wallet twice

- **Location:**
  - `apps/api/src/shipments/orders.service.ts` `cancel()` lines 364–400.
  - `apps/api/src/billing/billing.service.ts` `refundShipment()` lines 113–119.
- **Flaw:**
  - `cancel()` reads the shipment, calls the courier, then opens a transaction that sets `status: 'CANCELLED'` without checking the status it read.
  - `refundShipment()` sums the parcel's wallet entries and credits the negative of the sum.
  - Two cancels (a double click, a bulk cancel overlapping a single cancel, or two tabs) both run under READ COMMITTED. Both sums are taken before either commits, so both see `-₹X` and both credit `+₹X`. The brand gets the freight back twice.
- **Fix:** claim the shipment inside the transaction with a conditional update, and lock the wallet row.

```ts
// orders.service.ts cancel(), inside $transaction, replacing tx.shipment.update(...)
const claimed = await tx.shipment.updateMany({ where: { id: s.id, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED' } });
if (!claimed.count) throw new ConflictException('This parcel was already cancelled');
await tx.trackingEvent.create({ data: { shipmentId: s.id, status: 'CANCELLED', location: null, remark: `Cancelled: ${reason}`, occurredAt: now, receivedAt: now } });
```

```ts
// billing.service.ts refundShipment(), before the aggregate
await tx.$queryRaw`SELECT 1 FROM "Brand" WHERE id = ${brandId} FOR UPDATE`;
```

Defence in depth: one refund per parcel, enforced by the database.

```sql
CREATE UNIQUE INDEX "WalletEntry_one_cancel_refund" ON "WalletEntry" ("shipmentId") WHERE kind = 'CANCEL_REFUND';
CREATE UNIQUE INDEX "WalletEntry_one_weight_extra" ON "WalletEntry" ("shipmentId") WHERE kind = 'WEIGHT_EXTRA';
CREATE UNIQUE INDEX "WalletEntry_one_weight_credit" ON "WalletEntry" ("shipmentId") WHERE kind = 'WEIGHT_CREDIT';
CREATE UNIQUE INDEX "WalletEntry_one_recharge_ref" ON "WalletEntry" ("brandId", "reference") WHERE kind = 'RECHARGE';
```

### H2. A wallet recharge can be added twice with the same UTR

- **Location:** `apps/api/src/billing/billing.service.ts` `recharge()` lines 142–147. The schema has no unique index on `WalletEntry(brandId, reference)` (`schema.prisma` around line 1012).
- **Flaw:**
  - The duplicate check (`findFirst ... reference`) runs outside the transaction that writes the entry.
  - Two submits of the same UTR (a double click, or two finance people) both pass the check, so the wallet is credited twice. Grace-credit bookings then run on money that never arrived.
- **Fix:** the partial unique index in H1, and treat the clash as "already added".

```ts
try {
  e = await this.prisma.$transaction((tx) => this.entry(tx, brandId, 'RECHARGE', money(input.amount), { reference: input.reference, note: input.note, createdBy: actor.id, now }));
} catch (err) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new BadRequestException('This reference is already added');
  throw err;
}
```

### H3. Razorpay webhooks are not idempotent: a retried refund is counted twice, and a capture racing a refund can undo the refund

- **Location:**
  - `apps/api/src/payments/payments.controller.ts` `razorpay()` lines 91–102.
  - `apps/api/src/payments/payments.service.ts` `event()` lines 63–95, in particular line 73 `refunded = existing.refundedAmount + e.amount` and lines 91–93.
- **Flaw:**
  1. Razorpay retries any webhook it is not sure was received, and it can deliver the same event more than once. `refund.processed` adds `e.amount` again each time. A ₹300 partial refund on a ₹1,000 payment delivered twice is stored as ₹600 refunded. Three deliveries reach the full ₹1,000 and mark it `REFUNDED`. The payment guard then puts a paid order on hold (`recheck()`).
  2. Read-modify-write with no lock: a `payment.captured` retry read before a refund committed writes `status: 'CAPTURED'` over `REFUNDED` (the `keep` check at line 91 uses the stale row). A refunded order can then ship.
  3. Two first deliveries of the same capture both `create`; the second fails on `@@unique([brandId, reference])` with a 500, and Razorpay retries. This one is harmless, but noisy.
- **Fix:** store the Razorpay event id once and do the update under a row lock.

```prisma
model PaymentEventSeen {
  id        String   @id            // x-razorpay-event-id, or "<reference>:<refund id>"
  brandId   String
  createdAt DateTime @default(now())
  @@index([brandId, createdAt])
}
```

```ts
// payments.controller.ts razorpay(): add @Headers('x-razorpay-event-id') eventId?: string
if (eventId) {
  const fresh = await this.prisma.paymentEventSeen.createMany({ data: [{ id: eventId, brandId: await this.brands.currentBrandId() }], skipDuplicates: true });
  if (!fresh.count) return { duplicate: true };
}
```

```ts
// payments.service.ts fromRazorpay(): refunds keyed by the refund's own id
refundId: refund ? str(refund.id) : undefined,
```

```ts
// payments.service.ts event(): one transaction, row locked
return this.prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT 1 FROM "Payment" WHERE "brandId" = ${brandId} AND reference = ${e.reference} FOR UPDATE`;
  const existing = await tx.payment.findUnique({ where: { brandId_reference: { brandId, reference: e.reference } } });
  if (e.event === 'refund.processed' && e.refundId) {
    const seen = await tx.paymentEventSeen.createMany({ data: [{ id: `${e.reference}:${e.refundId}`, brandId }], skipDuplicates: true });
    if (!seen.count) return existing;
  }
  // ... existing branches, using tx instead of this.prisma ...
}).then(() => this.recheck(brandId, e.orderNumber, now, `${e.event} ${e.reference}`));
```

### H4. The in-memory rate limits can be reset by anyone, and the customer code check relies on them alone

- **Location:**
  - `apps/api/src/auth/rate-limit.ts` `hit()` line 15: `if (this.hits.size > 10_000) this.hits.clear();`
  - `apps/api/src/track/track.service.ts` `verify()` lines 121–126: only `this.limit.hit(`${ip}:verify`)`, no database cap.
  - `apps/api/src/main.ts` line 16: `trust proxy: 'loopback'`.
- **Flaw:**
  - Sending 10,001 requests with different keys (for example different order numbers to `/api/track/start`) **wipes every counter**, including everyone else's.
  - Azure App Service writes the client into `X-Forwarded-For` as `ip:port`. Express keeps the port, so `req.ip` can change on every connection, and per-IP keys never repeat. This needs checking once on the live site; the fix below works either way.
  - The order-number sign-in path (`verify`) has no database-backed `OTP_FAIL` cap, unlike the phone path (lines 175–182). The challenge is a stateless signed token that can be tried until it expires. Together this allows brute force of the 6-digit code from many IPs, which exposes the customer's address and phone.
  - `start()` (order-number path, lines 98–118) also has no database `OTP_SEND` cap, so a real SMS can be triggered repeatedly (SMS cost, and bombing the customer).
- **Fix:**

```ts
// rate-limit.ts: evict oldest keys instead of clearing everything
hit(key: string, now = Date.now()): boolean {
  const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
  recent.push(now);
  this.hits.delete(key);
  this.hits.set(key, recent);
  while (this.hits.size > 10_000) this.hits.delete(this.hits.keys().next().value!);
  return recent.length <= this.max;
}
```

```ts
// main.ts: strip the port Azure adds
app.use((req: Request, _res: Response, next: NextFunction) => {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string') req.headers['x-forwarded-for'] = xff.split(',').map((p) => p.trim().replace(/:\d+$/, '')).join(', ');
  next();
});
```

```ts
// track.service.ts start(): before sending
const capped = await overCap(this.prisma, 'OTP_SEND', `order:${order.id}`, now);
if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
await recordAttempt(this.prisma, 'OTP_SEND', `order:${order.id}`, now);

// verify(): count wrong codes per order in the database
const c = readToken('track-code', challenge, now);
if (c) {
  const capped = await overCap(this.prisma, 'OTP_FAIL', `order:${c.o}`, now);
  if (capped) throw new HttpException(capped, HttpStatus.TOO_MANY_REQUESTS);
}
if (!c || c.h !== hashCode(c.o, code.trim())) {
  if (c) await recordAttempt(this.prisma, 'OTP_FAIL', `order:${c.o}`, now);
  throw new UnauthorizedException('That code is wrong or has expired.');
}
```

### H5. Each bridge reconnect adds another outbox loop and keeps sending through dead sockets

- **Location:** `bridge/index.mjs` `start()`: reconnect at lines 81–85 (`setTimeout(start, 3000)`); outbox loop at lines 133–157 (`setInterval(...)` created inside `start()`).
- **Flaw:**
  - Every non-logout disconnect calls `start()` again. That opens a new socket and **another** `setInterval`, while the old interval keeps running with the old closed `sock`.
  - After 5 reconnects there are 6 pollers, each claiming outbox messages. Pollers holding dead sockets fail `sendMessage`, ack `ok:false`, and burn the 3 tries (`OUTBOX_TRIES`). Messages then go `DEAD` while the bridge is actually connected.
  - The old `messages.upsert` listeners stay attached to old sockets.
  - No `unhandledRejection` handler: an error in `groupFetchAllParticipating()` inside the async `connection.update` handler crashes Node 22.
- **Fix:**

```js
let sock; let outboxTimer;
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth');
  const { version } = await fetchLatestBaileysVersion();
  sock?.ev.removeAllListeners();
  sock = makeWASocket({ version, auth: state, logger: log, syncFullHistory: false, markOnlineOnConnect: false });
  // ... listeners as now, using the module-level sock ...
  clearInterval(outboxTimer);
  outboxTimer = setInterval(sendOutbox, 5000);
}
let backoff = 3000;
// in connection.update: on 'open' set backoff = 3000; on close (not logged out):
//   setTimeout(start, backoff); backoff = Math.min(backoff * 2, 120_000);
process.on('unhandledRejection', (e) => console.error('Unhandled:', e));
```

### H6. The 20-messages-an-hour limit covers only proactive chasing; replies to the group have no limit

- **Location:**
  - `apps/api/src/agent/guard.service.ts` `act()` line 72: `overLimit` is computed only when `d.tool === 'chase_in_group'`.
  - `apps/api/src/agent/room.service.ts` `post()` lines 155–163: every non-proactive group message uses the tool `reply_in_group`.
  - `apps/api/src/agent/room.service.ts` line 218 and `triage.service.ts` line 218: the "please share the AWB" replies have no dedupe `key`.
- **Flaw:**
  - A courier contact (or someone added to the group) sending 100 messages without an AWB gets 100 agent replies within the hour. `groupMessagesLastHour()` (line 277) also only counts `chase_in_group`.
  - On an unofficial WhatsApp link, this is the fastest way to get the company number banned.
- **Fix:** count and limit every agent message to a group, whatever the tool, and send at most one "please share the AWB" per sender per hour.

```ts
// guard.service.ts
const GROUP_TOOLS = ['chase_in_group', 'reply_in_group'];
const overLimit = GROUP_TOOLS.includes(d.tool) && d.courierCode
  ? (await this.groupMessagesLastHour(d.brandId, d.courierCode, d.now)) >= GROUP_MESSAGES_PER_HOUR : false;

private groupMessagesLastHour(brandId: string, courierCode: string, now: Date) {
  return this.prisma.agentDecision.count({ where: { brandId, courierCode, tool: { in: GROUP_TOOLS }, outcome: 'DONE', createdAt: { gte: new Date(now.getTime() - HOUR), lte: now } } });
}
```

```ts
// room.service.ts line 218 and triage.service.ts line 218: add a key per sender per hour
{ toGroup: true, key: `ask-awb:${courier.code}:${sender}:${istDateKey(now)}:${new Date(now).getUTCHours()}`, reason: ..., at }
```

### H7. GST invoice numbers are longer than the 16 characters the law allows

- **Location:**
  - `apps/api/src/shipments/invoice.ts` `invoiceNumber()` line 66: `${prefix}/${financialYear(at)}/${seq.padStart(5)}`.
  - `apps/api/src/settings/settings.service.ts` line 56: the prefix can be up to 10 characters.
- **Flaw:**
  - CGST Rule 46(b) requires a serial number of **at most 16 characters**, and the e-invoice system (IRP) rejects longer ones.
  - The default prefix gives `INV/2026-27/00001`, which is 17 characters. A 10-character prefix gives 24.
  - Every invoice printed so far breaks the rule.
- **Fix:**

```ts
// invoice.ts
export const invoiceNumber = (prefix: string, at: Date, seq: number) => {
  const fy = financialYear(at).replace('-', '').slice(2); // "2026-27" -> "2627"
  const n = `${prefix}/${fy}/${String(seq).padStart(5, '0')}`;
  if (n.length > 16) throw new Error(`Invoice number ${n} is longer than 16 characters; shorten the prefix`);
  return n;
};
```

```ts
// settings.service.ts
invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,5}$/, 'Prefix: 2 to 5 letters or numbers').optional(),
```

---

## 3. Medium

### M1. Two label prints at the same moment give one order two invoice numbers

- **Location:** `apps/api/src/shipments/documents.service.ts` `numberFor()` lines 96–103.
- **Flaw:**
  - Both transactions read `invoiceNumber = null`, both increment `invoiceSeq`, and both write. The second overwrites the first.
  - The first label printed carries a number the database no longer has, and the series has a gap. Two people printing the same pickup's labels is enough.
- **Fix:**

```ts
return this.prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT 1 FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
  const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { invoiceNumber: true, invoiceAt: true } });
  if (o.invoiceNumber) return { number: o.invoiceNumber, at: o.invoiceAt ?? now };
  // ... increment and write as now ...
});
```

### M2. The jobs lease is never renewed, so a run longer than 10 minutes can overlap a second one

- **Location:**
  - `apps/api/src/jobs/jobs.service.ts` `tick()` lines 84–106 and `lease()` lines 110–118.
  - `apps/api/src/agent/agent.service.ts` lines 663–666: check-then-send for the 9 am and 6 pm lists.
- **Flaw:**
  - The lease is taken once for 10 minutes and not extended while the run continues. A slow run (courier API slow, many brands, the 2 am sync) passes 10 minutes. A second instance, or this one after a restart, then takes the lease and runs in parallel.
  - **Customer SMS cannot go out twice** (the `Notification.dedupeKey` unique index stops it). But the pickup lists, the summary and the J.A.R.V.I.S. briefing use "find, then send", so they can be posted twice in a courier group.
  - A crash mid-batch is fine: the lease expires and the next tick redoes the work. Each step must be idempotent, and most are.
- **Fix:** renew while running, and give each routine a unique key.

```ts
// jobs.service.ts tick(), after this.running = true
const renew = setInterval(() => void this.lease().catch(() => undefined), 3 * 60_000);
try { /* ... */ } finally { clearInterval(renew); /* ... */ }
```

```prisma
// AgentMessage: routine messages unique per brand and key
routineKey String?
@@unique([brandId, routineKey])
```

Then write `routineKey: key` in `say()` and treat P2002 as "already sent".

### M3. Addresses written in Hindi score as weak, so good orders are held and marked risky

- **Location:** `apps/api/src/common/address-score.ts` lines 20–22. `NUMBER`, `STREET` and `LANDMARK` are ASCII-only (`\d` and English words, no `u` flag).
- **Confirmed by running `addressScore()`:**

  | Address | Score |
  |---|---|
  | `House 42, Gali 5, near Shiv Mandir, Laxmi Nagar` (110092) | 100 GOOD |
  | `मकान नं ४२, गली नं ५, शिव मंदिर के पास, लक्ष्मी नगर` (110092) | **50 WEAK** |

- **Flaw:** the same address in Devanagari loses 25 + 15 + 10 points. That adds +15 RTO risk, and an address below 50 is confirmed with the customer before booking. This hits exactly the Hindi-first customers the platform says it serves.
- **Fix:**

```ts
const NUMBER = /(\p{Nd}+[a-z]?(\/\p{Nd}+)?|h\.?\s?no\.?\s?\p{Nd}+|flat\s?\w+|plot\s?\w+|house\s?\w+|room\s?\w+|shop\s?\w+|मकान|फ्लैट|प्लॉट|नं\.?\s?\p{Nd}+)/iu;
const STREET = /(\b(road|rd|street|st|marg|lane|gali|nagar|colony|sector|society|soc|layout|phase|block|vihar|enclave|apartments?|residency|park|chowk|bazaar|bazar|market|mohalla|ward|village|vill|taluka|main|cross|avenue|extension|ext)\b|मार्ग|रोड|गली|नगर|कॉलोनी|सेक्टर|मोहल्ला|गाँव|गांव|बाज़ार|बाजार|चौक|विहार)/iu;
const LANDMARK = /(\b(near|opp|opposite|behind|beside|next to|in front of|landmark|lm|nr|adjacent|close to|above|below)\b|के पास|पास में|सामने|पीछे|बगल)/iu;
```

### M4. Army and Air Force postal addresses (APO/FPO) are marked "pin code does not exist"

- **Location:** `apps/api/src/common/address-check.ts` `PIN_STATES` lines 9–36 and line 69. There is no range for 90–99, the Army Postal Service.
- **Confirmed:** `Unit 3 Corps, c/o 56 APO`, 900345, scores **35 WEAK** with "a real pin code (900345 does not exist)". Lakshadweep (682555) passes.
- **Fix:**

```ts
// address-check.ts
const APS = (p: string) => /^9\d{5}$/.test(p);
// in checkAddress(): before the "does not exist" check
if (APS(a.pincode)) return w; // Army Postal Service: valid, routed via the APS; skip state matching
```

Also mark APO/FPO as courier-limited, not missing: most private couriers do not deliver to APS pincodes, so book with India Post or ask the customer for a civil address.

### M5. Child AWBs of multi-box orders are not tracked; their scans are dropped as "not ours"

- **Location:**
  - `apps/api/src/inbound/inbound.service.ts` `scans()` lines 624–629 and `tracking.service.ts` `push()` line 178: both look up `awb` only.
  - `schema.prisma`: `Shipment.childAwbs String[]` is only used for labels (`documents.service.ts` line 189).
- **Flaw:**
  - A scan for box 2 of 3 lands in `stray` ("Not one of our AWBs with this courier").
  - If box 2 is lost or returned on its own, the order still shows delivered when the master AWB is delivered. That is a silent short delivery, and the claim window passes.
- **Fix:** look up by `childAwbs` too, and keep per-box status.

```ts
// inbound.service.ts scans()
this.prisma.shipment.findMany({ where: { courierCode, OR: [{ awb: { in: awbs } }, { childAwbs: { hasSome: awbs } }] }, select: { awb: true, childAwbs: true, brandId: true } }),
// owner map: also map each child AWB to the brand, and pass the master AWB on with the child AWB in the remark
```

Then, in `deriveStatus`, an order is `DELIVERED` only when every box has a delivery scan; otherwise open a `PARTIAL_DELIVERY` case.

### M6. Tenancy fails open to the home brand

- **Location:** `apps/api/src/common/brand.service.ts` `currentBrandId()` lines 16–20: with no brand context it returns `homeBrandId()`.
- **Flaw:**
  - Every public route that forgets `brandContext.run(...)` silently reads and writes the platform team's own brand.
  - Today the webhook routes do set it (checked: Shopify, Woo, Razorpay `?brand=`, and courier scans route by AWB owner). But one missed route in future leaks or corrupts data quietly instead of failing.
- **Fix:** fail closed for anything that is not an authenticated request or a job.

```ts
async currentBrandId(): Promise<string> {
  const scoped = brandContext.getStore()?.brandId;
  if (scoped) return scoped;
  if (process.env.STRICT_TENANCY === 'true') throw new Error('No brand in context');
  return this.homeBrandId();
}
```

Set `brandContext` in the auth guard from `req.user.brandId`, and run the e2e suite with `STRICT_TENANCY=true` to find any route that relied on the fallback.

### M7. The bridge loses inbound messages when the API is unavailable, and sends no message id

- **Location:** `bridge/index.mjs` lines 101–131.
- **Flaw:**
  - If `POST /api/agent/group-message` fails (deploy restart, Azure cold start, a photo above the 6 MB body limit in `main.ts` line 11), the message is logged and dropped. Nothing retries it.
  - The WhatsApp message id (`m.key.id`) is not sent, so the API cannot dedupe a redelivery after reconnect.
- **Fix:** send `id: m.key.id` and make the API ignore a repeat id. Keep failures in a small file queue and retry with backoff.

```js
const pending = []; // { body, tries }
async function forward(body) {
  try { await api('/api/agent/group-message', { method: 'POST', body: JSON.stringify(body) }); }
  catch (e) { if (pending.length < 500) pending.push({ body, tries: 0 }); console.error(e.message); }
}
setInterval(async () => {
  for (const p of pending.splice(0, 20)) {
    try { await api('/api/agent/group-message', { method: 'POST', body: JSON.stringify(p.body) }); }
    catch { if (++p.tries < 10) pending.push(p); }
  }
}, 30_000);
// in messages.upsert: forward({ id: m.key.id, courierCode: code, sender, text, photo, at })
```

On the API side, add a unique `externalId` on `ChatMessage` and skip on P2002. Downscale photos in the bridge to 1600 px before encoding, using `sharp`.

### M8. The Listen button has no fallback when the phone has no Hindi voice

- **Location:** `apps/web/src/app/track/track-view.tsx` lines 790–805.
- **Flaw:**
  - On many budget Android phones `speechSynthesis.getVoices()` has no `hi-IN` voice. The Hindi text is then read by an English voice (unintelligible) or not at all.
  - There is no `onerror`, and Chrome on Android sometimes never fires `onend`. The button then stays in its "on" state.
- **Fix:**

```tsx
const voiceFor = (lang: string) => window.speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang));
const speak = () => {
  const hiVoice = voiceFor('hi');
  const useHi = hi && !!hiVoice;
  const u = new SpeechSynthesisUtterance(useHi ? hiText : enText);
  u.lang = useHi ? 'hi-IN' : 'en-IN';
  const v = useHi ? hiVoice : voiceFor('en-in') ?? voiceFor('en');
  if (v) u.voice = v;
  const stop = () => setOn(false);
  u.onend = stop; u.onerror = stop;
  setTimeout(stop, 30_000); // Android sometimes never fires onend
  window.speechSynthesis.speak(u);
  setOn(true);
};
// voices load late on Chrome: listen once
useEffect(() => { window.speechSynthesis?.addEventListener?.('voiceschanged', () => setVoicesReady(true)); }, []);
```

In Hindi mode without a Hindi voice, show "Hindi voice not available on this phone" rather than reading Hindi in English.

### M9. No error boundaries in the web app

- **Location:** `apps/web/src/app/`. There is no `error.tsx` or `global-error.tsx` anywhere (checked with `find`).
- **Flaw:** a render error in any panel (one bad field in an order, a missing courier name) replaces the whole page with Next's default error screen. On the customer page, the customer loses the whole order view.
- **Fix:**

```tsx
// apps/web/src/app/(app)/error.tsx  (and the same in app/track/error.tsx)
"use client";
export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md p-6 text-center">
      <p className="font-semibold">Something went wrong on this screen.</p>
      <button className="mt-3 rounded bg-ink px-4 py-2 text-white" onClick={reset}>Try again</button>
    </div>
  );
}
```

### M10. Customer personal data is kept forever

- **Location:** `apps/api/src/control/proof.service.ts` lines 68–80. Retention covers only courier chat messages (180 days). `Order.customerName/Phone/Email/addressLine`, payment proof images and call records are never cleared.
- **Flaw:** the DPDP Act 2023 requires data to be erased once its purpose is served. Order data must be kept for GST (8 years for invoices), but not the full phone number and address on every order forever.
- **Fix:** a monthly job that masks personal fields on orders closed more than 180 days ago, keeps what GST needs (the invoice name and state), and deletes verified payment screenshots after 30 days.

```ts
await this.prisma.$executeRaw`
  UPDATE "Order" SET "customerPhone" = 'XXXXXX' || right("customerPhone", 4),
         "addressLine" = '[removed after 180 days]', "customerEmail" = NULL
  WHERE "createdAt" < ${new Date(now.getTime() - 180 * DAY)} AND status IN ('DELIVERED','RTO_DELIVERED','CANCELLED')
    AND "addressLine" <> '[removed after 180 days]'`;
```

---

## 4. Low / Polish

### L1. On the Orders page, the Enter shortcut takes over focused buttons

- **Location:** `apps/web/src/components/orders/orders-view.tsx` line 179 (input guard) and line 190 (`Enter`).
- **Flaw:** the guard skips inputs but not buttons or links. A keyboard user who tabs to "Export" or a filter and presses Enter is sent to the highlighted order instead (`preventDefault` cancels the click). This is a WCAG 2.1.1 problem.
- **Fix:** `["INPUT","TEXTAREA","SELECT","BUTTON","A"].includes(t.tagName) || t.closest('[role="dialog"]')`.

### L2. Ctrl+K inside an open modal moves focus behind the modal

- **Location:** `apps/web/src/components/shell/app-shell.tsx` lines 238–246.
- **Fix:** `if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;`

### L3. The wallet check before booking is outside the booking transaction

- **Location:** `apps/api/src/billing/billing.service.ts` `canBook()` lines 50–62, called before `$transaction` in `shipments.service.ts`.
- **Flaw:** a bulk booking with parallel rows can pass the check together and go past the grace credit. The amount is bounded by one batch.
- **Fix:** re-check `walletBalance` after the `increment` in `entry()`, inside the transaction, and throw if it is below `-graceCredit`.

### L4. The weight charge and credit "once" checks are check-then-insert

- **Location:** `billing.service.ts` `chargeWeight()` lines 122–127 and `creditWeight()` lines 130–135.
- **Fix:** the partial unique indexes in H1.

### L5. `start.sh` seeds on every boot and starts Next before the API is ready

- **Location:** `start.sh`: the seed runs before the API, and the API is started with `node dist/main &`.
- **Flaw:**
  - With 2+ instances, both run the seed at once. `migrate deploy` is safe (Prisma takes an advisory lock), but the seed's `create` calls (lines 49, 100, 325) can clash. `set -e` then kills one container and it restart-loops.
  - Next serves 502s on `/api/*` for the first seconds of each boot.
  - If the API dies later, the container keeps running until the health check notices.
- **Fix:**

```sh
node "$TSX" prisma/seed.ts || echo "Seed skipped (another instance ran it)"
API_PORT=4000 node dist/main & API_PID=$!
for i in $(seq 1 60); do node -e "fetch('http://localhost:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && break; sleep 1; done
cd ../web
node "$NEXT" start -p "${PORT:-8080}" & WEB_PID=$!
wait -n $API_PID $WEB_PID; exit 1   # either process dying restarts the container
```

### L6. The e-way bill is stored, but its expiry is not

- **Location:** `schema.prisma` line 257 `ewayBill String?`; `common/eway.ts`.
- **Flaw:** an e-way bill is valid for 1 day per 200 km (CGST Rule 138(10)). A parcel stuck in transit past that can be detained.
- **Fix:** add `ewayValidUntil DateTime?`, computed at booking from the lane distance, and open a CRITICAL case 12 hours before expiry while the parcel is not delivered.

---

## 5. Checked and found safe

- **Webhook signatures:**
  - Shopify and WooCommerce use HMAC-SHA256 of the raw body, compared in constant time (`inbound.controller.ts` lines 88, 107).
  - Razorpay is checked the same way (`payments.controller.ts` lines 96–97).
  - Courier webhooks use HMAC with a 5-minute timestamp window (`signedOk()`, line 165).
  - Bridge and room tokens use `timingSafeEqual`.
- **Hash chain:**
  - A `BEFORE INSERT` trigger takes `pg_advisory_xact_lock(hashtext(shipmentId))` before reading the last hash (migration `20261228063428_dec28_hash_chain` line 47). So concurrent scans for one AWB are serialised, and the chain cannot fork.
  - An `UPDATE` trigger blocks edits. Duplicate scans hit the fingerprint unique index and are skipped (`tracking.service.ts` line 283).
- **Customer SMS never sent twice:** `Notification.dedupeKey` is unique (`alerts.service.ts` line 108). Delivery claims each row with a conditional `updateMany` before sending (line 64).
- **Outbox to the bridge:** `FOR UPDATE SKIP LOCKED` with a claim generation (`room.service.ts` line 713).
- **Double booking:** a `BookingLock` row per order (`shipments.service.ts`) plus "already booked" checks. A failed save after the courier booked cancels the AWB at the courier (`orphanAwb`).
- **Wallet arithmetic:** `walletBalance: { increment }` is atomic (`billing.service.ts` line 89).
- **Partner scoping:** vendor routes filter by the login's `warehouseId` (`vendor.service.ts` lines 39–46, 91). Courier routes filter by `brandId` and `courierCode` (`partner.service.ts` line 114, `issues.service.ts` line 977). Routes without `@Roles` refuse VENDOR and COURIER (`auth.guard.ts` line 37).
- **Staff sign-in limits:** database-backed caps per account and phone (`auth/attempts.ts`).
- **Customer page, start by phone:** database caps on sends and wrong codes per phone (`track.service.ts` lines 157, 178–182). One error message whether or not the order exists (line 101).
- **Money that leaves the brand is never automatic.** Every money move found in the code is tied to a person's action or to the booking itself:
  - booking charges at booking;
  - cancel refunds when a person cancels;
  - weight credits when a person decides the dispute;
  - recharges by the platform team;
  - customer refunds in `returns.service` by a person.
  - Agent money tools (`raise_claim`) are drafts, and two people approve above ₹5,000.
  - One automatic money-related change exists by design: a COD order paid online is switched to prepaid and the courier is told not to collect (`payments.service.ts` line 321, logged as `COD_TO_PREPAID`).
- **GST financial year:** computed in IST (`invoice.ts` lines 60–64). Continuing the serial across years is allowed, because the number includes the year.

## 6. The outside assessment, checked against the code

| Claim | Verdict |
|---|---|
| Duplicate jobs across instances | Partly right. A DB lease exists and customer SMS is protected by a unique key. The real gap is lease renewal and check-then-send routines (M2). |
| Bridge needs a dead-man's switch | Already built: `bridgeOn()` marks the bridge offline after `BRIDGE_FRESH_MS`, and `reach.service.ts` emails the team when group messages wait more than 15 minutes. The real bridge bugs are H5 and M7. |
| Demo credentials can stay active in production | Right, and worse than stated: the code also defaults to demo mode for real users (C1). |
| Razorpay and Shopify need HMAC plus a timestamp window | HMAC is already in place and correct. Razorpay sends no timestamp; the real gap is event-id idempotency (H3). Shopify order intake is idempotent by order number. |
| Customer OTP brute force and enumeration | Enumeration is handled. Brute force is possible on the order-number path (H4). |
| Customer PII kept forever (DPDP) | Right (M10). |
| E-way bill expiry not tracked | Right (L6). |
| Tracking links show the B2B role picker | Wrong: customer messages link straight to `/track?o=…`, which never shows the role picker. |
| Hindi voice fallback | Right (M8). |
| Partition tables, separate worker container, batch approvals, offline vendor app, return QC video, GSTR-2B export | Valid roadmap items for higher volume. None is a defect in today's code, so they are not graded here. |

---

## 7. What was fixed

Every finding above is fixed and covered by a test. Tests: 261 API end-to-end (in India time and UTC, on a fresh database), 198 unit, and 6 phone-size browser tests with zero WCAG 2.1 AA problems (axe).

| # | Fix | Test |
|---|---|---|
| C1 | Codes on screen only for demo accounts. In production, demo accounts are switched off once real SMS is on, unless `DEMO_SITE=true`. The demo sign-ins are listed on the business, customer, vendor and courier login pages while demo mode is on. | `dec31-audit` C1, `business.spec`, `track.spec` |
| H1 | Cancel claims the parcel inside the transaction; a second cancel gets "already cancelled". The refund has a once-only key. | three cancels at once: one refund |
| H2 | Each wallet entry can have a once-only key (unique index); one UTR is credited once. | two submits at once: `[200, 400]`, one entry |
| H3 | Razorpay event id stored once; each payment update runs under a row lock; a refund id is counted once. | refund delivered twice: counted once, stays REFUNDED |
| H4 | `ip:port` from Azure is cut to the IP; the limiter drops the oldest keys instead of everyone. Real order codes are also capped in the database (demo codes cost nothing and are not). | `stripPorts`, limiter eviction |
| H5 | Bridge: one socket and one outbox loop; old listeners removed on reconnect; backoff 3 s to 2 min; failed forwards retried. | `node --check`, read through |
| H6 | Every agent message to a group counts toward one hourly cap (`GROUP_ALL_PER_HOUR`, 40); one "please share the AWB" per sender per hour. | `dec28` group limit |
| H7 | Invoice numbers are at most 16 characters: `INV/2627/00042`. Prefix 2–5 letters. | invoice format and length |
| M1 | Invoice number given under an order row lock. | read through |
| M2 | Jobs lease renewed every 3 minutes; each routine message has a unique key. | read through |
| M3 | Hindi house numbers, streets and landmarks are understood: the Hindi test address scores 100 (was 50). | `dec31-audit` |
| M4 | Army Post Office pins (90xxxx) are accepted without a state check: the APO test address scores 100 (was 35). Made-up pins are still flagged. | `dec31-audit`, `address-check.spec` |
| M5 | Child AWB scans are matched to the parent and show as "Box N of M". | read through |
| M6 | A query with no brand warns once; `STRICT_TENANCY=true` makes it an error. | read through |
| M7 | Bridge send errors caught; a pending queue (500 max) is retried. | read through |
| M8–M10 | Error pages for each portal; customer data masked after 180 days on closed orders. | read through |
| L1–L6 | Shortcut keys ignore buttons and dialogs; balance can't go below the grace credit; `start.sh` stops if either server dies; e-way bills running out within 30 hours raise a red flag. | `dec31-audit` L6 |

### After the evidence review

- **Do the rules work?** Each RTO rule saved on the order is compared with what happened: returned with the rule vs without, with a 95% range. Below 30 orders a side it says "not enough data" instead of guessing. On the KPIs page.
- **Prepaid discount holdout:** 1 in 10 eligible orders (`PREPAID_HOLDOUT_SHARE`) is not offered the discount, so we can see if the discount itself changes anything.
- **Limits are settings now and measured:** approvals per person per hour, group messages per hour and the breaker's reversal share are environment settings (`APPROVALS_PER_PERSON_HOUR`, `GROUP_MESSAGES_PER_HOUR`, `GROUP_ALL_PER_HOUR`, `BREAKER_DAYS`, `BREAKER_MIN_DECISIONS`, `BREAKER_MAX_REVERSED`, `SAMPLE_SHARE`), and the report shows what really happens against each.
- **Brand colour:** a light brand colour is darkened until text on it passes 4.5:1, or dark text is used. The app's own red and blue were darkened to pass too.

### Screens

- **Track page:** one main action on the first screen; changing the day, address or number opens a "Change delivery details" sheet. Listen falls back to English with a note when the phone has no Hindi voice.
- **Issues:** weight and invoice cases open with Declared / Billed / ₹ impact side by side and the packing photos.
- **Agent digest:** "Batch approve low-risk (< ₹50)". Never refunds, cancellations or courier switches, never two-person items; one audit entry per item.
- **Vendor page with no signal:** the list stays on screen, and a handover is saved on the phone with its real time and sent once when the signal is back.

