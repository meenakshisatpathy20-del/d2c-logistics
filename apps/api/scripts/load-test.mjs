// Load test: a busy day's orders against a running API, then the screens people open.
// Usage: API=http://localhost:4000 ORDER_WEBHOOK_TOKEN=... ORDERS=5000 BOOK=1000 node scripts/load-test.mjs
const API = (process.env.API ?? 'http://localhost:4000').replace(/\/$/, '') + '/api';
const ORDERS = Number(process.env.ORDERS ?? 5000);
const BOOK = Number(process.env.BOOK ?? 1000);
const CONC = Number(process.env.CONCURRENCY ?? 20);
const TOKEN = process.env.ORDER_WEBHOOK_TOKEN;
if (!TOKEN) throw new Error('Set ORDER_WEBHOOK_TOKEN (the same as the API)');
const run = Date.now().toString(36).toUpperCase();
const pins = ['400069', '110017', '560001', '600028', '700019', '411014', '302017', '226010', '380015', '500032'];
const states = ['Maharashtra', 'Delhi', 'Karnataka', 'Tamil Nadu', 'West Bengal', 'Maharashtra', 'Rajasthan', 'Uttar Pradesh', 'Gujarat', 'Telangana'];

const pct = (xs, p) => xs.sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];
async function pool(n, fn) {
  const times = [];
  let errors = 0;
  let next = 0;
  const firstErrors = [];
  await Promise.all(
    Array.from({ length: CONC }, async () => {
      while (next < n) {
        const i = next++;
        const t = performance.now();
        try {
          await fn(i);
        } catch (e) {
          errors++;
          if (firstErrors.length < 3) firstErrors.push(e.message);
        }
        times.push(performance.now() - t);
      }
    }),
  );
  return { n, errors, firstErrors, p50: Math.round(pct(times, 50)), p95: Math.round(pct(times, 95)), max: Math.round(Math.max(...times)) };
}

let cookie = '';
async function call(method, path, body, headers = {}) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const text = await r.text();
  if (r.status >= 400) throw new Error(`${method} ${path} ${r.status}: ${text.slice(0, 120)}`);
  return text ? JSON.parse(text) : null;
}

const t0 = performance.now();
const ids = [];
const inbound = await pool(ORDERS, async (i) => {
  const k = i % 10;
  const r = await call('POST', '/orders/inbound', {
    orderNumber: `LT-${run}-${i}`, customerName: `Load ${i}`, customerPhone: `9${String(800000000 + i).slice(-9)}`,
    addressLine: `Flat ${i % 400 + 1}, Tower ${k}, Green Park Society, Main Road`, city: 'City', state: states[k], pincode: pins[k],
    paymentMode: 'COD', orderValue: 500 + (i % 900), items: [{ name: 'Earrings', sku: `SKU${i % 50}`, qty: 1, price: 500 }],
  }, { 'x-order-token': TOKEN });
  if (r.orderId) ids.push(r.orderId);
});
console.log(`Store orders in:   ${JSON.stringify(inbound)}  (${Math.round(ORDERS / ((performance.now() - t0) / 1000))} orders/s)`);

let login = await call('POST', '/auth/login', { email: process.env.EMAIL ?? 'founder@d2c.demo', password: process.env.PASSWORD ?? 'D2C@demo2026' });
await call('POST', '/auth/verify', { challengeId: login.challengeId, code: login.demoCode });
const t1 = performance.now();
const book = await pool(Math.min(BOOK, ids.length), (i) => call('POST', `/orders/${ids[i]}/book`));
console.log(`One-click booking: ${JSON.stringify(book)}  (${Math.round(Math.min(BOOK, ids.length) / ((performance.now() - t1) / 1000))} bookings/s)`);

const screens = ['/orders', '/orders?status=NEW', '/orders?search=LT-', '/issues', '/today', '/pickups', '/jarvis/briefing', '/payments/summary', '/cod', '/returns', '/scorecards'];
for (const s of screens) {
  const r = await pool(20, () => call('GET', s));
  console.log(`GET ${s.padEnd(22)} p50 ${r.p50} ms · p95 ${r.p95} ms${r.errors ? ` · ${r.errors} errors ${r.firstErrors[0]}` : ''}`);
}
