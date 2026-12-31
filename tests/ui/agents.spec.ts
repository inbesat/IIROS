import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "parallel" });
test.use({ launchOptions: { args: ["--disable-3d-apis"] } });

const section = (page: Page) => page.getByRole("region", { name: "Use it from your coding agent" });
const command = (base: string) => `claude mcp add --transport http iisor ${base}/api/mcp`;

test("the hero link opens the coding agent section from the keyboard", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Use it from your coding agent" }).press("Enter");
  await expect(page).toHaveURL(/\/#agents$/);
  await expect(section(page).getByRole("heading", { level: 2 })).toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(section(page).getByRole("button", { name: "Copy command" })).toBeFocused();
});

test("copying gives the address of this site", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await expect(section(page)).toContainText(command(baseURL!));
  for (const [name, text] of [["Copy command", command(baseURL!)], ["Copy address", baseURL + "/api/mcp"]]) {
    await section(page).getByRole("button", { name }).click();
    await expect(section(page).getByRole("status").filter({ hasText: "Copied" })).toHaveCount(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  }
});

test("a refused copy selects the text instead", async ({ page, baseURL }) => {
  await page.addInitScript(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("refused")); });
  await page.goto("/");
  await section(page).getByRole("button", { name: "Copy command" }).click();
  await expect(section(page).getByRole("status").filter({ hasText: "Press Ctrl+C" })).toHaveCount(1);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(command(baseURL!));
});

test("the example shows the saved reply and says that it is saved", async ({ page }) => {
  const [found] = JSON.parse(readFileSync("demo/latest-mcp-example.json", "utf8")).structuredContent.packages;
  await page.goto("/");
  const example = section(page).getByRole("figure");
  await expect(example).toContainText("Saved reply, 31 December 2026");
  await expect(example).toContainText(`${found.package} ${found.version}`);
  await expect(example).toContainText("Stop and review");
  for (const { id } of found.advisories) await expect(example).toContainText(id);
  await expect(example).toContainText("Publisher changed");
  await expect(example).toContainText("Repository identity or status");
  await expect(section(page)).toContainText("No alert is not proof");
  await expect(section(page)).not.toContainText("asks for a login");
});

test("the section leaves during a scan and returns with New scan", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Preset", exact: true }).check();
  await page.getByRole("button", { name: "Start replay" }).click();
  await expect(page.getByRole("status").first()).toHaveText(/^Finished/);
  await expect(section(page)).toBeHidden();
  await page.getByRole("button", { name: "New scan" }).click();
  await expect(section(page)).toBeVisible();
});

test("sample reports link to the section, and nothing scrolls sideways on a phone", async ({ page }) => {
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/?sample=mixed");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.getByRole("link", { name: "For agents" }).click();
    await expect(section(page).getByRole("heading", { level: 2 })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});
