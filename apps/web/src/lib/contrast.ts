/** L14: WCAG contrast of white text on a colour. 4.5:1 is the AA minimum for normal text. */
export function whiteContrast(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05);
}

/** The brand colour only when white text on it stays readable; otherwise our own colour is used. */
export const readableBrand = (hex: string | null | undefined) => (hex && whiteContrast(hex) >= 4.5 ? hex : null);
