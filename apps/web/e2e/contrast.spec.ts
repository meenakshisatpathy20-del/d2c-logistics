import { expect, test } from "@playwright/test";
import { brandSwatch, contrast, readableBrand } from "../src/lib/contrast";

// U4: a brand's colour is never thrown away; it is darkened (same hue) or given dark text, always AA.
const BRANDS = ["#1f4fd1", "#ff9900", "#facc15", "#22c55e", "#ec4899", "#a3e635", "#7dd3fc", "#ffffff", "#f59e0b", "#14b8a6"];

test("every brand colour reaches 4.5:1 without being replaced", () => {
  for (const c of BRANDS) {
    const s = brandSwatch(c)!;
    expect(s, c).not.toBeNull();
    expect(contrast(s.bg, s.fg), `${c} → ${s.bg} on ${s.fg}`).toBeGreaterThanOrEqual(4.5);
    const text = readableBrand(c)!;
    expect(contrast(text, "#ffffff"), `${c} as text → ${text}`).toBeGreaterThanOrEqual(4.5);
  }
  // A light yellow keeps its own shade with dark text (#111827) rather than turning brown.
  expect(brandSwatch("#facc15")).toEqual({ bg: "#facc15", fg: "#111827", shifted: false });
  // A mid orange is darkened, same hue.
  expect(brandSwatch("#ff9900")!.shifted).toBe(true);
});
