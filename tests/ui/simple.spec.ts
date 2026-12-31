import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "parallel" });
test.use({ launchOptions: { args: ["--disable-3d-apis"] } });

const samples = ["mixed", "complete", "incomplete", "empty", "replay", "replay-suspicious"];
const view = (page: Page, name: "Simple" | "Developer") => page.getByRole("radio", { name, exact: true });
const details = (page: Page) => page.getByRole("button", { name: /^See technical details for / });

test("Simple opens first, the keyboard switches views and the choice survives another report", async ({ page }) => {
  await page.goto("/?sample=mixed");
  await expect(view(page, "Simple")).toBeChecked();
  await expect(page.locator("table, .activity")).toHaveCount(0);
  await view(page, "Simple").focus();
  await page.keyboard.press("ArrowRight");
  await expect(view(page, "Developer")).toBeChecked();
  await expect(view(page, "Developer")).toBeFocused();
  await expect(page.getByRole("table")).toBeVisible();
  await page.getByRole("link", { name: "Replay" }).click();
  await expect(page).toHaveURL(/sample=replay$/);
  await expect(view(page, "Developer")).toBeChecked();
  await expect(page.getByRole("table")).toBeVisible();
  await page.keyboard.press("Tab");
  await view(page, "Simple").check();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("switching views asks the server for nothing", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Preset", exact: true }).check();
  await page.getByRole("button", { name: "Start replay" }).click();
  await expect(view(page, "Simple")).toBeChecked();
  const requests: string[] = [];
  page.on("request", r => requests.push(r.url()));
  await view(page, "Developer").check();
  await expect(page.getByRole("button", { name: "View evidence for axios 1.14.1" })).toBeVisible();
  await view(page, "Simple").check();
  await expect(details(page).first()).toBeVisible();
  expect(requests).toEqual([]);
});

test("a card opens the full evidence and gets focus back", async ({ page }) => {
  await page.goto("/?sample=mixed");
  expect(await details(page).count()).toBeGreaterThan(0);
  for (const button of await details(page).all()) {
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toContainText("SAMPLE");
    await expect(page.getByRole("dialog").getByRole("heading", { name: "What changed" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  }
});

test("the simple view fits every width with large touch targets", async ({ page }) => {
  for (const width of [320, 375, 704, 1104, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const sample of samples) {
      await page.goto("/?sample=" + sample);
      for (const summary of await page.locator("main summary").all()) await summary.click();
      expect(await page.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        small: [...document.querySelectorAll("main a, main button, main summary, .segments label")]
          .filter(e => e.getBoundingClientRect().height < 43.9).map(e => e.textContent),
      })), sample + " at " + width).toEqual({ overflow: 0, small: [] });
    }
  }
});
