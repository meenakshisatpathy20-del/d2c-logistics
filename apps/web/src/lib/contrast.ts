/** WCAG relative luminance of a #rrggbb colour (0 black – 1 white). */
function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colours (1–21). */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  if (la == null || lb == null) return 0;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** L14: WCAG contrast of white text on a colour. 4.5:1 is the AA minimum for normal text. */
export const whiteContrast = (hex: string) => contrast(hex, "#ffffff");

export const DARK_TEXT = "#111827";
const AA = 4.5;

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function toHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * U4: the brand's colour made readable with white text, keeping its hue: lightness is lowered step by
 * step until white on it reaches 4.5:1 (WCAG AA). Same hue, same saturation: still the brand's colour.
 */
export function darkenToContrast(hex: string, against = "#ffffff", target = AA): string | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  if (contrast(hex, against) >= target) return hex.toLowerCase();
  const [h, s, l] = toHsl(hex);
  for (let next = l - 0.01; next >= 0; next -= 0.01) {
    const c = toHex(h, s, next);
    if (contrast(c, against) >= target) return c;
  }
  return "#000000";
}

/**
 * U4: how to show a brand colour as a filled button or band. Three outcomes, in order of preference:
 *  1. the colour itself with white text, when that passes AA;
 *  2. the colour with dark text (#111827), when it is a light colour (yellow, mint) that would turn
 *     muddy if darkened a lot;
 *  3. the colour darkened (same hue) until white text passes.
 * Never null for a valid colour, so a brand's colour is never thrown away.
 */
export function brandSwatch(hex: string | null | undefined): { bg: string; fg: string; shifted: boolean } | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  if (whiteContrast(hex) >= AA) return { bg: hex, fg: "#ffffff", shifted: false };
  const darker = darkenToContrast(hex)!;
  const drop = toHsl(hex)[2] - toHsl(darker)[2];
  if (drop > 0.25 && contrast(hex, DARK_TEXT) >= AA) return { bg: hex, fg: DARK_TEXT, shifted: false };
  return { bg: darker, fg: "#ffffff", shifted: true };
}

/** The brand colour as text or a border on white: darkened (same hue) until it reads at 4.5:1. */
export const readableBrand = (hex: string | null | undefined) => (hex ? darkenToContrast(hex) : null);
