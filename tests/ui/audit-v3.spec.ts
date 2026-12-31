import { test, expect } from "@playwright/test";
import { showDeveloper } from "./view.ts";

test.use({ launchOptions: { args: ["--disable-3d-apis"] } });

test("a long conditional range survives upload and an empty lock has no safety verdict", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Upload a file" }).check();
  const file = page.getByLabel("File", { exact: true });
  const start = page.getByRole("button", { name: "Start scan" });
  const name = "synthetic" + "long".repeat(26);
  await file.setInputFiles({ name: "requirements.txt", mimeType: "text/plain",
    buffer: Buffer.from(name + '>=2; os_name=="posix"') });
  await start.click();
  await showDeveloper(page);
  const view = page.getByRole("button", { name: /View evidence for synthetic/ });
  await expect(view).toBeVisible();
  await view.click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText("requirements.txt");
  await expect(drawer).toContainText("posix");
  await expect(drawer).toContainText("No exact version");
  for (const [width, height] of [[375,812],[390,844],[768,1024],[1366,768],[1440,900],[1920,1080]]) {
    await page.setViewportSize({ width, height });
    expect(await drawer.evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();
  await page.getByRole("button", { name: "New scan" }).click();
  await file.setInputFiles({ name: "package-lock.json", mimeType: "application/json",
    buffer: Buffer.from('{"lockfileVersion":3,"packages":{}}') });
  await start.click();
  await expect(page.getByRole("button", { name: "Download trace" })).toBeEnabled();
  await expect(page.getByRole("button", { name: /View evidence for/ })).toHaveCount(0);
  await expect(page.locator("main")).toContainText(/No (supported )?dependencies found|The manifest has no entries to review/);
});
