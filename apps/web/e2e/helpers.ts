import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Zero WCAG 2.1 A/AA violations on what is on screen now (a dialog included when one is open). */
export async function expectNoA11yViolations(page: Page, include?: string) {
  let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (include) b = b.include(include);
  const r = await b.analyze();
  const summary = r.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`);
  expect(summary, summary.join("\n")).toEqual([]);
}

export type Demo = {
  on: boolean;
  password: string | null;
  team: { email: string; role: string }[];
  customer: { orderNumber: string; phone: string } | null;
  vendor: { phone: string } | null;
};

export async function demo(page: Page): Promise<Demo> {
  const r = await page.request.get("/api/auth/demo");
  expect(r.ok()).toBeTruthy();
  return r.json();
}

/** Is the element's box (even partly) inside the first screen, without scrolling? */
export async function aboveTheFold(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  const h = page.viewportSize()!.height;
  return !!box && box.y < h && box.y + box.height > 0;
}
