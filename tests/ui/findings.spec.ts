import { expect, test, type Page } from "@playwright/test";
import { showDeveloper } from "./view.ts";

test.describe.configure({ mode: "parallel" });

const samples = ["mixed", "complete", "incomplete", "empty", "replay", "replay-suspicious"];
const evidence = (page: Page) => page.getByRole("button", { name: /^View evidence for / });
async function open(page: Page, sample: string) {
  await page.goto("/?sample=" + sample);
  await showDeveloper(page);
}
const insideDialog = (page: Page) => page.evaluate(() =>
  !!document.activeElement?.closest("dialog") || document.activeElement === document.body);

test("each sample keeps its mode visible and reports no page errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  for (const sample of samples) {
    await page.goto("/?sample=" + sample);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const banner = page.getByRole("note", { name: "Data source" });
    await expect(banner).toBeInViewport();
    await expect(banner).toContainText("SAMPLE");
    if (sample.startsWith("replay")) await expect(banner).toContainText("REPLAY");
    else await expect(banner).not.toContainText("REPLAY");
    await expect(page.locator('[aria-current="page"]')).toHaveCount(1);
  }
  expect(errors).toEqual([]);
});

test("the skip link moves focus to the findings", async ({ page }) => {
  await page.goto("/?sample=mixed");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to findings" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#findings")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: /^See technical details/ }).first()).toBeFocused();
});

for (const width of [375, 1440]) {
  test(`every finding opens, traps focus and returns it at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "mixed");
    const buttons = evidence(page);
    await expect(buttons).toHaveCount(10);
    for (const button of await buttons.all()) {
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toContainText("SAMPLE");
      await expect(page.getByRole("button", { name: "Close evidence" })).toBeFocused();
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Tab");
        expect(await insideDialog(page)).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(button).toBeFocused();
    }
  });
}

test("focused controls stay clear of the sticky header", async ({ page }) => {
  for (const width of [375, 800, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "mixed");
    const count = await page.locator("main a, main button").count();
    await page.locator("main a, main button").last().focus();
    for (let i = 1; i < count; i++) {
      await page.keyboard.press("Shift+Tab");
      expect(await page.evaluate(() => {
        const e = document.activeElement!;
        const r = e.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + 4);
        return e.contains(top) || e.textContent;
      })).toBe(true);
    }
  }
});

test("no width causes sideways scroll or small touch targets", async ({ page }) => {
  test.setTimeout(90000);
  for (const width of [320, 375, 600, 704, 895, 896, 1104, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const sample of samples) {
      await open(page, sample);
      expect(await page.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        clipped: [...document.querySelectorAll(".switcher a")].filter(a => a.scrollWidth > a.clientWidth).length,
        small: [...document.querySelectorAll("header a, main a, main button")]
          .filter(e => e.getBoundingClientRect().height < 43.9).map(e => e.textContent),
      })), sample + " at " + width).toEqual({ overflow: 0, clipped: 0, small: [] });
    }
    await open(page, "mixed");
    for (const button of await evidence(page).all()) {
      await button.click();
      expect(await page.getByRole("dialog").evaluate(d => d.scrollWidth - d.clientWidth)).toBe(0);
      await page.keyboard.press("Escape");
    }
  }
});

test("untrusted report text never becomes markup", async ({ page }) => {
  let dialogs = 0;
  page.on("dialog", dialog => { dialogs++; void dialog.dismiss(); });
  await open(page, "mixed");
  let markup = 0;
  for (const button of await evidence(page).all()) {
    await button.click();
    const drawer = page.getByRole("dialog");
    if (/<(img|script)/i.test(await drawer.innerText())) markup++;
    expect(await page.locator("main img, main script, main [onerror]").count()).toBe(0);
    for (const link of await drawer.locator("a").all()) {
      expect(await link.getAttribute("href")).toMatch(/^https?:\/\//);
      expect(await link.getAttribute("rel")).toBe("noopener noreferrer");
    }
    await page.keyboard.press("Escape");
  }
  expect(markup).toBeGreaterThan(0);
  expect(dialogs).toBe(0);
});

test("reduced motion removes every animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "mixed");
  await evidence(page).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("the report is complete without WebGL or JavaScript", async ({ page, browser }) => {
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await open(page, "mixed");
  await expect(page.locator(".blocks")).toBeHidden();
  await expect(evidence(page)).toHaveCount(10);
  const plain = await browser.newPage({ javaScriptEnabled: false });
  await plain.goto(new URL("/?sample=replay-suspicious", page.url()).href);
  await expect(plain.getByRole("note")).toContainText("REPLAY");
  await expect(plain.getByRole("heading", { level: 1 })).toHaveText("1 package needs a closer look");
  await plain.close();
});

test("closing the drawer never pulls focus back from where the user went next", async ({ page }) => {
  await open(page, "mixed");
  await evidence(page).first().press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  // The close event arrives after focus has already moved on.
  await page.evaluate(() => {
    document.querySelector("dialog")!.close();
    document.querySelectorAll<HTMLElement>(".finding-row button")[2].focus();
  });
  await page.waitForTimeout(300);
  await expect(evidence(page).nth(2)).toBeFocused();
});
