import { expect, test, type Page } from "@playwright/test";
import { demo, expectNoA11yViolations } from "./helpers";

/**
 * One open pickup for today, served in place of the real list, so the test does not depend on
 * the time of day or what is booked. The handover itself is answered here too, and counted.
 */
async function onePickup(page: Page) {
  const sent: unknown[] = [];
  const now = new Date();
  const pickup = {
    id: "pk_e2e",
    warehouse: { code: "WH1", name: "D2C Main Warehouse", area: "Gurugram" },
    slot: "2 pm – 6 pm",
    slotStart: new Date(now.getTime() + 60 * 60_000).toISOString(),
    courier: "Delhivery",
    status: "SCHEDULED",
    executive: null,
    postponeReason: null,
    canPostpone: false,
    handedOverAt: null,
    handedCount: null,
    handedTo: null,
    canHandOver: true,
    parcelCount: 2,
    packed: 2,
    readySince: null,
    waitingHours: null,
    manifestUrl: "/api/vendor/pickups/pk_e2e/manifest",
    parcels: [1, 2].map((i) => ({
      id: `sh_e2e_${i}`, awb: `E2E00000000${i}`, orderNumber: `E2E-${i}`, product: "Hex dumbbell pair", brand: "D2C Ecommerce",
      city: "Chandigarh", pincode: "160022", payment: "PREPAID", weightKg: 1.2, packed: true, scanned: false, photos: [],
    })),
  };
  await page.route("**/api/vendor/today", async (r) => {
    const real = await r.fetch().then((x) => x.json()).catch(() => null);
    await r.fulfill({ json: { warehouse: real?.warehouse ?? { code: "WH1", name: "D2C Main Warehouse", city: "Gurugram", contactName: "Team" }, days: [{ day: now.toISOString().slice(0, 10), pickups: [pickup] }] } });
  });
  await page.route("**/api/vendor/pickups/pk_e2e/handover", async (r) => {
    sent.push(r.request().postDataJSON());
    await r.fulfill({ json: { ok: true, waiting: 0, handed: 2 } });
  });
  return sent;
}

test.describe("Vendor /v offline", () => {
  test("the pickup list stays on screen with no signal, and a handover made offline is sent when back online", async ({ page, context }) => {
    const d = await demo(page);
    test.skip(!d.on || !d.vendor, "Demo sign-ins are off on this site");
    const sent = await onePickup(page);
    await page.goto("/v/login");
    await page.getByRole("region", { name: "Demo sign-in" }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Send code" }).click();
    const code = (await page.getByText(/your code is \d{6}/i).first().textContent())!.match(/\d{6}/)![0];
    // The code box signs in by itself at the sixth digit.
    await page.getByLabel("6-digit code").fill(code);
    await page.waitForURL(/\/v$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const hand = page.getByRole("button", { name: "Handed to the pickup executive" }).first();
    // Wait for the list to load, so the check below sees the whole screen.
    await expect(hand).toBeVisible({ timeout: 10_000 });
    await expectNoA11yViolations(page);
    // Saved on the phone for later.
    expect(await page.evaluate(() => !!localStorage.getItem("d2c-vendor-today"))).toBe(true);

    await context.setOffline(true);
    await hand.click();
    await page.getByLabel("Executive's name").fill("Sunil Yadav");
    await page.getByRole("button", { name: "Save handover" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved on this phone" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "waiting to be sent" })).toBeVisible();
    const q = await page.evaluate(() => JSON.parse(localStorage.getItem("d2c-vendor-handover-queue") ?? "[]"));
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ name: "Sunil Yadav" });
    expect(sent).toHaveLength(0);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByRole("status").filter({ hasText: "1 handover saved offline sent" })).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("d2c-vendor-handover-queue") ?? "[]"))).toHaveLength(0);
    // Sent once, with the time it really happened (made offline), not the time it was sent.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ name: "Sunil Yadav", count: 2 });
    expect(typeof (sent[0] as { at?: string }).at).toBe("string");
  });
});
