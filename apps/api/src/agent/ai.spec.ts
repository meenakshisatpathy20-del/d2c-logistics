import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { aiJson, aiOn, aiText } from './ai.js';

const Shape = z.object({ kind: z.enum(['ASK', 'CLAIM']), when: z.string().nullable() });
const reply = (text: string) => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });

describe('AI door', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('is off without a key, so the rules do the work', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    expect(aiOn()).toBe(false);
    expect(await aiJson(Shape, { system: 's', text: 't' })).toBeNull();
  });

  it('reads with the free Gemini key and keeps only answers in the right shape', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const fetchMock = vi.fn().mockResolvedValueOnce(reply('{"kind":"CLAIM","when":null}')).mockResolvedValueOnce(reply('{"kind":"MAYBE"}')).mockResolvedValueOnce(reply('Theek hai, 4 baje tak.'));
    vi.stubGlobal('fetch', fetchMock);
    expect(await aiJson(Shape, { system: 's', text: 'warehouse band tha' })).toEqual({ kind: 'CLAIM', when: null });
    expect(await aiJson(Shape, { system: 's', text: 'x' })).toBeNull();
    expect(await aiText({ system: 's', text: 'x' })).toBe('Theek hai, 4 baje tak.');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('gemini-2.5-flash:generateContent');
    expect(init.headers['x-goog-api-key']).toBe('test-key');
  });
});
