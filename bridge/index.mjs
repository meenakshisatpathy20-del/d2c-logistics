/**
 * D2C Logistics WhatsApp bridge.
 *
 * Runs on a laptop or server with a spare company WhatsApp number linked as a
 * device (like WhatsApp Web). Every message in a courier group goes to
 * D2C Logistics; what the agents say comes back into that group.
 *
 * A group belongs to a courier when its name contains the courier's name,
 * e.g. "D2C × Xpressbees". Messages this number sends itself are the
 * agents' and are not sent back.
 *
 *   ECOMNEXT_URL=https://your-d2c-site.example AGENT_INBOUND_TOKEN=... npm start
 *
 * Scan the QR code with the company phone: WhatsApp → Linked devices → Link a device.
 * The login is kept in ./auth (never commit it). Use a spare number only:
 * this links the way WhatsApp Web does, which is not WhatsApp's official API.
 */
import makeWASocket, { DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';

const URL_BASE = (process.env.ECOMNEXT_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const TOKEN = process.env.AGENT_INBOUND_TOKEN;
if (!TOKEN) {
  console.error('Set AGENT_INBOUND_TOKEN (the same value as on the D2C Logistics server).');
  process.exit(1);
}
const COURIERS = [
  ['XPRESSBEES', /xpress ?bees/i],
  ['DELHIVERY', /delhivery/i],
  ['EKART', /ekart/i],
  ['SHADOWFAX', /shadow ?fax/i],
  ['BLUEDART', /blue ?dart/i],
  ['AMAZON', /amazon/i],
  ['BLITZ', /blitz/i],
  ['PIKNDEL', /pikndel/i],
];
const log = pino({ level: 'warn' });
const groups = new Map(); // courierCode -> group jid
const names = new Map(); // group jid -> courierCode

// ONLY_GROUPS_WITH=DEMO: only groups whose name also has this word are used (e.g. "DEMO D2C × Xpressbees"),
// so a personal number's real courier groups are never read or written to.
const ONLY = (process.env.ONLY_GROUPS_WITH ?? '').trim().toLowerCase();
const courierOf = (subject) => {
  if (ONLY && !(subject ?? '').toLowerCase().includes(ONLY)) return null;
  return COURIERS.find(([, re]) => re.test(subject ?? ''))?.[0] ?? null;
};

async function api(path, init = {}) {
  const res = await fetch(`${URL_BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', 'x-agent-token': TOKEN, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => '')}`.slice(0, 300));
  return res.json();
}

function textOf(m) {
  const msg = m.message ?? {};
  return msg.conversation ?? msg.extendedTextMessage?.text ?? msg.imageMessage?.caption ?? '';
}

// Audit M7: a message the server could not take (restart, cold start) is kept and tried again,
// oldest first. The server drops repeats (same group, sender, time and text), so retrying is safe.
const pending = [];
const PENDING_MAX = 500;
async function forward(body) {
  try {
    await api('/api/agent/group-message', { method: 'POST', body: JSON.stringify(body) });
    return true;
  } catch (e) {
    if (pending.length < PENDING_MAX) pending.push({ body, tries: 0 });
    console.error(`Could not send to D2C Logistics (kept to retry, ${pending.length} waiting): ${e.message}`);
    return false;
  }
}
setInterval(async () => {
  for (const p of pending.splice(0, 20)) {
    try {
      await api('/api/agent/group-message', { method: 'POST', body: JSON.stringify(p.body) });
    } catch {
      if (++p.tries < 20) pending.push(p);
      else console.error(`Gave up on a message from ${p.body.sender} after 20 tries`);
    }
  }
}, 30_000);

// Audit H5: one socket and one outbox loop at a time, whatever happens to the connection.
let sock = null;
let outboxTimer = null;
let backoff = 3_000;
const MAX_PHOTO_BYTES = 4_000_000; // the server takes 6 MB of JSON; base64 adds a third

async function sendOutbox() {
  if (!sock) return;
  try {
    const out = await api('/api/room/bridge/outbox');
    const acks = [];
    for (const o of out) {
      const jid = groups.get(o.courierCode);
      if (!jid) {
        acks.push({ id: o.id, gen: o.gen, ok: false, error: `No WhatsApp group found for ${o.courierCode}` });
        continue;
      }
      try {
        await sock.sendMessage(jid, { text: o.text });
        acks.push({ id: o.id, gen: o.gen, ok: true });
        console.log(`← ${o.courierCode}: ${o.text.slice(0, 60)}`);
      } catch (e) {
        acks.push({ id: o.id, gen: o.gen, ok: false, error: e.message });
      }
    }
    // Only what WhatsApp took is marked sent; the rest is tried again, then shown to the team.
    if (acks.length) await api('/api/room/bridge/ack', { method: 'POST', body: JSON.stringify({ items: acks }) });
  } catch (e) {
    console.error(`Outbox: ${e.message}`);
  }
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth');
  const { version } = await fetchLatestBaileysVersion();
  // The old socket's listeners and loop go before a new one starts, so nothing runs twice.
  clearInterval(outboxTimer);
  outboxTimer = null;
  if (sock) {
    sock.ev.removeAllListeners();
    try { sock.end(undefined); } catch { /* already closed */ }
  }
  const s = makeWASocket({ version, auth: state, logger: log, syncFullHistory: false, markOnlineOnConnect: false });
  sock = s;
  s.ev.on('creds.update', saveCreds);

  s.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    try {
      if (qr) {
        console.log('\nScan with the company phone: WhatsApp → Linked devices → Link a device\n');
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'open') {
        backoff = 3_000;
        const all = await s.groupFetchAllParticipating();
        for (const g of Object.values(all)) {
          const code = courierOf(g.subject);
          if (code) {
            groups.set(code, g.id);
            names.set(g.id, code);
          }
        }
        clearInterval(outboxTimer);
        outboxTimer = setInterval(sendOutbox, 5000);
        console.log(`Linked. Courier groups: ${[...groups.keys()].join(', ') || 'none (name a group after its courier, e.g. "D2C × Xpressbees")'}${ONLY ? ` (only groups with "${ONLY}" in the name)` : ''}`);
      }
      if (connection === 'close') {
        clearInterval(outboxTimer);
        outboxTimer = null;
        const loggedOut = lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut;
        if (loggedOut) {
          // The server notices the bridge is gone (no outbox calls) and emails the team after 15 minutes.
          console.log('Logged out. Delete ./auth and start again to relink.');
          return;
        }
        console.log(`Connection closed, reconnecting in ${Math.round(backoff / 1000)} s…`);
        setTimeout(() => void start().catch((e) => console.error(`Reconnect failed: ${e.message}`)), backoff);
        backoff = Math.min(backoff * 2, 120_000);
      }
    } catch (e) {
      console.error(`Connection update: ${e.message}`);
    }
  });

  s.ev.on('groups.update', (updates) => {
    for (const u of updates) {
      const code = courierOf(u.subject);
      if (code && u.id) {
        groups.set(code, u.id);
        names.set(u.id, code);
      }
    }
  });

  // Group messages in → D2C Logistics.
  s.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      try {
        const jid = m.key.remoteJid ?? '';
        if (!jid.endsWith('@g.us') || m.key.fromMe) continue;
        let code = names.get(jid);
        if (!code) {
          const meta = await s.groupMetadata(jid).catch(() => null);
          code = courierOf(meta?.subject);
          if (!code) continue;
          groups.set(code, jid);
          names.set(jid, code);
        }
        const text = textOf(m).trim();
        let photo;
        if (m.message?.imageMessage) {
          const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: log, reuploadRequest: s.updateMediaMessage }).catch(() => null);
          if (buf && buf.length <= MAX_PHOTO_BYTES) photo = `data:${m.message.imageMessage.mimetype ?? 'image/jpeg'};base64,${Buffer.from(buf).toString('base64')}`;
          else if (buf) console.warn(`Photo from ${jid} is ${Math.round(buf.length / 1e6)} MB; sent without it`);
        }
        if (!text && !photo) continue;
        const sender = m.pushName || (m.key.participant ?? '').split('@')[0];
        const at = new Date(Number(m.messageTimestamp ?? Date.now() / 1000) * 1000).toISOString();
        if (await forward({ courierCode: code, sender, text, photo, at })) {
          console.log(`→ ${code} · ${sender}: ${text.slice(0, 60)}${photo ? ' [photo]' : ''}`);
        }
      } catch (e) {
        console.error(`Message in: ${e.message}`);
      }
    }
  });
}

process.on('unhandledRejection', (e) => console.error('Unhandled:', e?.message ?? e));
start().catch((e) => {
  console.error(`Could not start: ${e.message}`);
  process.exit(1);
});
