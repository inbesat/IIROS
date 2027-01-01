import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "parallel" });
test.use({ launchOptions: { args: ["--disable-3d-apis"] }, reducedMotion: "reduce" });

const fits = async (page: Page, what: string) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(0);

for (const width of [360, 390, 768, 1024, 1280, 1440]) test(`every main view fits at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Use it from your coding agent" })).toBeVisible();
  await fits(page, "home");
  await page.goto("/?sample=mixed");
  await expect(page.locator("#report-title")).toBeVisible();
  await fits(page, "simple report");
  await page.getByRole("radio", { name: "Developer", exact: true }).check();
  await expect(page.locator(".counts dt")).toHaveText(["Known advisory", "Suspicious release", "Incomplete", "Below threshold", "No signals"]);
  // The five counts must add up to the entries listed, whatever the width.
  const counts = (await page.locator(".counts dd").allTextContents()).map(Number);
  expect(counts.reduce((a, b) => a + b)).toBe(await page.locator(".finding-row").count());
  expect(await page.locator(".counts dt").evaluateAll(all => all.every(e => e.scrollWidth <= e.clientWidth))).toBe(true);
  await fits(page, "developer report");
  await page.getByRole("button", { name: /^View evidence for/ }).first().click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  expect(await drawer.evaluate(e => e.scrollWidth - e.clientWidth), "drawer").toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});
