import { createHash } from 'node:crypto';

/** M29: a brand's API key is stored only as this hash; the key itself is shown once. */
export const hashApiKey = (key: string) => createHash('sha256').update(`d2c-api-key:${key}`).digest('base64url');
