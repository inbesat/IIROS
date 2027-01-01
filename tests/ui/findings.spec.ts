import { readFileSync } from "node:fs";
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

for (const width of [320, 375, 600, 704, 895, 896, 1104, 1920]) {
  test(`findings layout and touch targets at ${width}px`, async ({ page }) => {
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
  });

  test(`every evidence dialog fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "mixed");
    await expect(evidence(page)).toHaveCount(10);
    for (const button of await evidence(page).all()) {
      await button.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate(d => d.scrollWidth - d.clientWidth)).toBe(0);
      await page.keyboard.press("Escape");
      // The next one opens only after this one has closed and given the focus back.
      await expect(dialog).toBeHidden();
      await expect(button).toBeFocused();
    }
  });
}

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

test("the largest block tower fits inside its drawing", async ({ page }) => {
  // Keeps the last drawing, so the test can read its edges.
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: object) {
      return real.call(this, type, { ...options, preserveDrawingBuffer: true });
    } as typeof real;
  });
  const events = JSON.parse(readFileSync("samples/mixed-events.json", "utf8"));
  const report = events.find((e: { type: string }) => e.type === "final_report").payload;
  const quiet = report.packages.find((p: { verdict: string }) => p.verdict === "GREEN_NO_SIGNALS");
  while (report.packages.length < 27) {
    report.packages.push({ ...quiet, name: "sample-extra-" + report.packages.length });
    report.summary.noSignalPackages++;
  }
  await page.route("**/api/scan", route => route.fulfill({ contentType: "text/event-stream",
    body: events.map((e: object) => `data: ${JSON.stringify(e)}\n\n`).join("") }));
  await page.route("**/api/about", route => route.fulfill({ status: 503, json: {} }));
  await page.goto("/");
  await page.getByLabel("Repository address").fill("https://github.com/a/b");
  await page.getByRole("button", { name: "Start scan" }).click();
  const canvas = page.locator(".blocks canvas");
  await canvas.scrollIntoViewIfNeeded();
  await expect(canvas).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  const painted = await canvas.evaluate((c: HTMLCanvasElement) => {
    const gl = c.getContext("webgl2")!, { width: w, height: h } = c;
    const count = (x: number, y: number, a: number, b: number) => {
      const pixels = new Uint8Array(a * b * 4);
      gl.readPixels(x, y, a, b, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels.filter((v, i) => i % 4 === 3 && v > 0).length;
    };
    return { edges: count(0, 0, w, 1) + count(0, h - 1, w, 1) + count(0, 0, 1, h) + count(w - 1, 0, 1, h), all: count(0, 0, w, h) };
  });
  expect(painted.all).toBeGreaterThan(1000);
  expect(painted.edges).toBe(0);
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
