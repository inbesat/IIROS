import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--disable-3d-apis"] } });

test("the site has a logo and every icon loads", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator(".ch-brand svg")).toBeVisible();
  const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll(l => l.map(e => (e as HTMLLinkElement).href));
  expect(icons.length).toBeGreaterThanOrEqual(3);
  for (const icon of [...icons, "/favicon.ico"]) {
    const reply = await request.get(icon);
    expect(reply.status(), icon).toBe(200);
    expect(reply.headers()["content-type"], icon).toMatch(/^image\//);
  }
  await page.goto("/?sample=mixed");
  await expect(page.locator(".glass-header .brand svg")).toBeVisible();
});

test("the form never covers the crowd's labels and its button lines up with the address", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByLabel("Repository address").fill("https://github.com/a/b");
  const top = (selector: string) => page.locator(selector).evaluate(e => e.getBoundingClientRect().top);
  expect(Math.abs(await top(".ch-composer .primary") - await top(".ch-composer .field"))).toBeLessThan(2);
  for (const mode of ["Repository", "Preset"]) {
    await page.getByRole("radio", { name: mode, exact: true }).check();
    await expect.poll(() => page.evaluate(() => {
      const form = document.querySelector(".ch-composer")!.getBoundingClientRect().bottom;
      return [...document.querySelectorAll(".ch-tbox")].filter(e => e.textContent && e.getBoundingClientRect().top < form).length;
    }), mode).toBe(0);
  }
});

test("a scan that fails early does not claim to be waiting", async ({ page }) => {
  await page.route("**/api/scan", route => route.abort());
  await page.goto("/");
  await page.getByRole("radio", { name: "Preset", exact: true }).check();
  await page.getByRole("button", { name: "Start replay" }).click();
  await expect(page.getByText("No updates arrived.")).toBeVisible();
  await expect(page.getByText("Waiting for the first update.")).toHaveCount(0);
});
