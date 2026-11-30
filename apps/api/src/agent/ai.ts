import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';

/**
 * One door to the AI model for every agent. Two providers:
 *  - Google Gemini (free key from aistudio.google.com): set GEMINI_API_KEY;
 *    the model is GEMINI_MODEL, else gemini-2.5-flash.
 *  - Anthropic: set ANTHROPIC_API_KEY and AGENT_MODEL.
 * With neither, every AI call returns null and the plain rules do the work.
 * The AI only reads and words things; the code decides.
 */
export type Prompt = { system: string; text: string; image?: { mime: string; data: string } };

export const aiProvider = (): 'gemini' | 'anthropic' | null =>
  process.env.GEMINI_API_KEY ? 'gemini' : process.env.ANTHROPIC_API_KEY && process.env.AGENT_MODEL ? 'anthropic' : null;
export const aiOn = () => aiProvider() !== null;

/** A data: URL of a photo, split for the model. */
export function imageOf(dataUrl: string): Prompt['image'] | null {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(dataUrl);
  return m ? { mime: m[1], data: m[2] } : null;
}

let anthropic: Anthropic | null = null;
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';

async function gemini(p: Prompt, maxTokens: number, json: boolean): Promise<string | null> {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const parts: object[] = [];
  if (p.image) parts.push({ inline_data: { mime_type: p.image.mime, data: p.image.data } });
  parts.push({ text: p.text });
  const res = await fetch(`${GEMINI}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: p.system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        maxOutputTokens: maxTokens,
        ...(json ? { responseMimeType: 'application/json' } : {}),
        // Flash answers fast without thinking; these are short reads.
        ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = body.candidates?.[0]?.content?.parts?.map((x) => x.text ?? '').join('') ?? '';
  return text.trim() || null;
}

/** Asks for an answer in the given shape; null when the AI is off or the answer does not fit the shape. */
export async function aiJson<T>(schema: z.ZodType<T>, p: Prompt, maxTokens = 1024): Promise<T | null> {
  const provider = aiProvider();
  if (provider === 'gemini') {
    const shape = JSON.stringify(z.toJSONSchema(schema));
    const raw = await gemini({ ...p, system: `${p.system}\nAnswer with one JSON object only, matching this JSON Schema:\n${shape}` }, maxTokens, true);
    if (!raw) return null;
    try {
      const parsed = schema.safeParse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
  if (provider === 'anthropic') {
    anthropic ??= new Anthropic();
    const content = p.image
      ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: p.image.mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif', data: p.image.data } }, { type: 'text' as const, text: p.text }]
      : p.text;
    const res = await anthropic.messages.parse({
      model: process.env.AGENT_MODEL!,
      max_tokens: maxTokens,
      system: p.system,
      messages: [{ role: 'user', content }],
      output_config: { format: zodOutputFormat(schema as z.ZodType<T> & z.ZodObject) },
    });
    return (res.parsed_output as T | null) ?? null;
  }
  return null;
}

/** Plain text from the AI; null when it is off. */
export async function aiText(p: Prompt, maxTokens = 200): Promise<string | null> {
  const provider = aiProvider();
  if (provider === 'gemini') return gemini(p, maxTokens, false);
  if (provider === 'anthropic') {
    anthropic ??= new Anthropic();
    const res = await anthropic.messages.create({ model: process.env.AGENT_MODEL!, max_tokens: maxTokens, system: p.system, messages: [{ role: 'user', content: p.text }] });
    const block = res.content.find((b) => b.type === 'text');
    return block && block.type === 'text' ? block.text.trim() : null;
  }
  return null;
}
