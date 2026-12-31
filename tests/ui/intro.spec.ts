import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "no-preference", launchOptions: { args: ["--disable-3d-apis"] } });

test("the intro can be skipped with the button or Escape and the page works after it", async ({ page }) => {
  for (const skip of [() => page.getByRole("button", { name: "Skip intro" }).click(), () => page.keyboard.press("Escape")]) {
    await page.goto("/");
    await expect(page.locator(".iisor-intro")).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/iisor-intro-open/);
    await skip();
    await expect(page.locator(".iisor-intro")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveClass(/iisor-intro-open/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByLabel("Repository address").fill("https://github.com/a/b");
  }
});

test("a click starts the intro when sound is blocked and it ends by itself", async ({ page }) => {
  await page.goto("/?sample=mixed");
  await page.locator(".iisor-intro").click({ position: { x: 40, y: 40 } });
  await expect(page.locator(".iisor-intro")).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("the landing page does not promise safety and still links to the sample reports", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await page.locator("main").innerText()).not.toMatch(/\bsafe\b/i);
  await page.getByRole("link", { name: "Sample reports" }).click();
  await expect(page).toHaveURL(/sample=mixed/);
});
