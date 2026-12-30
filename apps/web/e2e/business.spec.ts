import { expect, test } from "@playwright/test";
import { demo, expectNoA11yViolations } from "./helpers";

test.describe("Business portal", () => {
  test("demo logins are listed and fill the sign-in form", async ({ page }) => {
    const d = await demo(page);
    test.skip(!d.on || !d.password, "Demo sign-ins are off on this site");
    await page.goto("/login");
    const panel = page.getByRole("region", { name: "Demo sign-in" });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(d.password!);
    await panel.getByRole("button", { name: /founder@d2c\.demo/ }).click();
    await expect(page.locator('input[type="email"], input[autocomplete="email"], input[name="email"]').first()).toHaveValue("founder@d2c.demo");
    await expect(page.locator('input[type="password"]').first()).toHaveValue(d.password!);
    await expectNoA11yViolations(page);
  });
});
