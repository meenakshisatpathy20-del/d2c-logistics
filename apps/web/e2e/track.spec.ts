import { expect, test } from "@playwright/test";
import { type Page } from "@playwright/test";
import { aboveTheFold, demo, expectNoA11yViolations } from "./helpers";

/** Signs in to the demo order with the code shown on screen, and starts in English. */
async function openDemoOrder(page: Page, orderNumber: string) {
  await page.goto("/track");
  await page.getByRole("button", { name: new RegExp(`Order ${orderNumber}`) }).click();
  await page.getByRole("button", { name: "Find my order" }).click();
  const code = (await page.getByText(/Demo code:/).textContent())!.replace(/\D/g, "");
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: "Show my order" }).click();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
}

test.describe("Customer portal /track", () => {
  test("demo sign-in is shown and fills the order and phone", async ({ page }) => {
    const d = await demo(page);
    test.skip(!d.on || !d.customer, "Demo sign-ins are off on this site");
    await page.goto("/track");
    const panel = page.getByRole("region", { name: "Demo sign-in" });
    await expect(panel).toBeVisible();
    await panel.getByRole("button", { name: new RegExp(`Order ${d.customer!.orderNumber}`) }).click();
    await expect(page.getByLabel("Order number or AWB")).toHaveValue(d.customer!.orderNumber);
    await expect(page.getByLabel("Mobile number")).toHaveValue(d.customer!.phone);
    await expectNoA11yViolations(page);
  });

  test("progressive disclosure: one primary action above the fold, delivery changes in an accessible sheet", async ({ page }) => {
    const d = await demo(page);
    test.skip(!d.on || !d.customer, "Demo sign-ins are off on this site");
    await openDemoOrder(page, d.customer!.orderNumber);
    await expect(page.getByText(new RegExp(`Order ${d.customer!.orderNumber}`)).first()).toBeVisible();

    // Above the fold at 360×640: brand header, Listen, the tracker and the date; nothing else competes.
    expect(await aboveTheFold(page, "section >> nth=0")).toBe(true);
    const change = page.getByRole("button", { name: "Change delivery details" });
    await expect(change).toBeVisible();
    // The delivery-change forms are not on the page until the sheet opens.
    await expect(page.getByRole("button", { name: "Pick another delivery day" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Change the address or drop a map pin" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add another number for the delivery person" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Call me" })).toHaveCount(0);
    await expectNoA11yViolations(page);

    // The sheet is a real modal dialog: named, focus inside, Esc closes it and focus comes back.
    await change.click();
    const sheet = page.getByRole("dialog", { name: "Change delivery details" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute("aria-modal", "true");
    await expect(sheet.getByRole("button", { name: "Pick another delivery day" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Call me" })).toBeVisible();
    expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    for (let i = 0; i < 25; i++) await page.keyboard.press("Tab");
    expect(await sheet.evaluate((el) => el.contains(document.activeElement)), "Tab stays inside the sheet").toBe(true);
    await expectNoA11yViolations(page, '[role="dialog"]');
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(change).toBeFocused();
  });

  test("Listen hides Hindi when the phone has no Hindi voice, and still reads in English", async ({ page }) => {
    // A phone with only an English voice.
    await page.addInitScript(() => {
      const en = { lang: "en-IN", name: "English India", default: true, localService: true, voiceURI: "en" };
      const w = window as unknown as { spoken: string[] };
      w.spoken = [];
      SpeechSynthesis.prototype.getVoices = () => [en as SpeechSynthesisVoice];
      SpeechSynthesis.prototype.speak = (u: SpeechSynthesisUtterance) => void w.spoken.push(u.lang);
    });
    const d = await demo(page);
    test.skip(!d.on || !d.customer, "Demo sign-ins are off on this site");
    await openDemoOrder(page, d.customer!.orderNumber);
    await page.getByRole("button", { name: "हिंदी" }).click();
    await expect(page.getByRole("button", { name: "हिंदी" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "सुनें" }).click();
    await expect(page.getByRole("status").filter({ hasText: "हिंदी आवाज़ नहीं" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { spoken: string[] }).spoken)).toEqual(["en-IN"]);
    // Back to English, so the next run starts the same way.
    await page.getByRole("button", { name: "English" }).click();
  });
});
