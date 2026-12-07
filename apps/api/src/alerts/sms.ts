import { Logger } from '@nestjs/common';

/**
 * SMS through MSG91 (India; DLT registered). Off until MSG91_AUTH_KEY is set,
 * then messages really go out. Each kind of message can have its own
 * DLT-approved template (MSG91_TEMPLATE_<KIND>), else MSG91_TEMPLATE_ID; the
 * text goes in the template's one variable, ##text##.
 */
const log = new Logger('Sms');

export const smsLive = () => !!process.env.MSG91_AUTH_KEY;

export const tenDigits = (to: string) => to.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '').slice(-10);

export async function sendSms(to: string, text: string, kind = 'GENERAL'): Promise<{ ok: boolean; error?: string }> {
  const phone = tenDigits(to);
  if (!/^[6-9]\d{9}$/.test(phone)) return { ok: false, error: 'Not a valid Indian mobile number' };
  const template = process.env[`MSG91_TEMPLATE_${kind}`] ?? process.env.MSG91_TEMPLATE_ID;
  if (!smsLive() || !template) return { ok: false, error: 'SMS is not set up (MSG91_AUTH_KEY and a template id)' };
  try {
    const res = await fetch('https://control.msg91.com/api/v5/flow', {
      method: 'POST',
      headers: { authkey: process.env.MSG91_AUTH_KEY!, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ template_id: template, short_url: '0', recipients: [{ mobiles: `91${phone}`, text: text.slice(0, 300) }] }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
    if (!res.ok || body.type === 'error') return { ok: false, error: (body.message ?? `HTTP ${res.status}`).slice(0, 200) };
    return { ok: true };
  } catch (e) {
    log.warn(`SMS to ${phone.slice(0, 2)}…${phone.slice(-2)} failed: ${(e as Error).message}`);
    return { ok: false, error: (e as Error).message.slice(0, 200) };
  }
}
