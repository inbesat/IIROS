import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "parallel" });
test.use({ launchOptions: { args: ["--disable-3d-apis"] } });

const section = (page: Page) => page.getByRole("region", { name: "Use it from your coding agent" });
const command = (base: string) => `claude mcp add --transport http iiros ${base}/api/mcp`;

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

const said = (page: Page, text: string) => section(page).getByRole("status").filter({ hasText: text });
for (const width of [390, 1280]) test(`only the last copied control says so, and the message leaves, at ${width} px`, async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width, height: 844 });
  await page.goto("/");
  const [one, two] = ["Copy command", "Copy address"].map(name => section(page).getByRole("button", { name }));
  // A key press does not wait for a disabled button, and this one is disabled until the page is ready.
  await expect(one).toBeEnabled();
  await one.press("Enter");
  await expect(said(page, "Copied")).toHaveCount(1);
  await two.click();
  await expect(section(page).getByRole("status")).toHaveText(["", "Copied"]);
  await one.click();
  await one.click();
  await expect(section(page).getByRole("status")).toHaveText(["Copied", ""]);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command(baseURL!));
  await expect(said(page, "Copied")).toHaveCount(0, { timeout: 4000 });
  await expect(one).toBeEnabled();
});
test("a new click restarts the time that the message stays", async ({ page }) => {
  await page.addInitScript(() => { navigator.clipboard.writeText = () => Promise.resolve(); });
  await page.clock.install();
  await page.goto("/");
  const button = section(page).getByRole("button", { name: "Copy command" });
  await button.click();
  await expect(said(page, "Copied")).toHaveCount(1);
  await page.clock.runFor(1500);
  await button.click();
  await expect(said(page, "Copied")).toHaveCount(1);
  await page.clock.runFor(1500);
  await expect(said(page, "Copied")).toHaveCount(1);
  await page.clock.runFor(600);
  await expect(said(page, "Copied")).toHaveCount(0);
});
test("a slow older copy cannot replace the newer result", async ({ page }) => {
  await page.addInitScript(() => {
    const open: { ok: () => void; no: (e: Error) => void }[] = [];
    Object.assign(window, { open$: open });
    navigator.clipboard.writeText = () => new Promise((ok, no) => { open.push({ ok, no }); });
  });
  await page.goto("/");
  const end = (i: number, how: "ok" | "no") => page.evaluate(([n, h]) =>
    (window as never as { open$: Record<string, (e: Error) => void>[] }).open$[n as number][h](new Error("late")), [i, how] as const);
  const status = section(page).getByRole("status");
  await section(page).getByRole("button", { name: "Copy command" }).click();
  await section(page).getByRole("button", { name: "Copy address" }).click();
  await end(1, "ok");
  await expect(status).toHaveText(["", "Copied"]);
  await end(0, "no");
  await expect(status).toHaveText(["", "Copied"]);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("");
});
test("a refusal stays until the next copy, and a success then replaces it", async ({ page }) => {
  await page.addInitScript(() => {
    let calls = 0;
    navigator.clipboard.writeText = () => calls++ ? Promise.resolve() : Promise.reject(new Error("refused"));
  });
  await page.goto("/");
  await section(page).getByRole("button", { name: "Copy command" }).click();
  await expect(said(page, "Press Ctrl+C")).toHaveCount(1);
  await section(page).getByRole("button", { name: "Copy address" }).click();
  await expect(section(page).getByRole("status")).toHaveText(["", "Copied"]);
});
test("the copied texts hold no login details", async ({ page }) => {
  await page.goto("/");
  const plain = /^(?:claude mcp add --transport http iiros )?http:\/\/[\w.:-]+\/api\/mcp$/;
  await expect(section(page).locator(".copy code")).toHaveText([plain, plain]);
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
