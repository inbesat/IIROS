import { expect, test } from "@playwright/test";
import { locked } from "../../playwright.config.ts";
import { showDeveloper } from "./view.ts";

test.use({ baseURL: locked.url, launchOptions: { args: ["--disable-3d-apis"] } });
const login = { username: "demo", password: locked.password };

test("nothing is served without the password", async ({ request }) => {
  for (const path of ["/", "/?sample=mixed", "/_next/static/x.js", "/api/scan", "/missing"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(401);
    expect(await response.text()).toBe("Login required.");
  }
  for (const path of ["/api/scan", "/api/investigate", "/api/alert/discord", "/api/about", "/api/mcp"])
    expect((await request.post(path, { data: {} })).status(), path).toBe(401);
});

test.describe("with the password", () => {
  test.use({ httpCredentials: login });
  test("the coding agent section mentions the login but never the password", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Use it from your coding agent" })).toContainText("This site asks for a login.");
    expect(await page.content()).not.toContain(locked.password);
  });
  test("the page loads and a replay streams to the end", async ({ page }) => {
    const refused: string[] = [];
    page.on("requestfailed", r => refused.push(r.url()));
    await page.goto("/");
    await page.getByRole("radio", { name: "Preset", exact: true }).check();
    await page.getByRole("radio", { name: /^Axios replay/ }).check();
    await page.getByRole("button", { name: "Start replay" }).click();
    await expect(page.getByRole("status").first()).toHaveText(/^Finished/);
    await showDeveloper(page);
    await expect(page.getByRole("button", { name: /^View evidence for axios 1\.14\.1/ })).toBeVisible();
    expect(refused).toEqual([]);
  });
  test("reviews and alerts still reach their own checks", async ({ page }) => {
    await page.goto("/");
    // 406 is the MCP server's own answer to a client that does not speak MCP.
    for (const [path, expected] of [["/api/investigate", 400], ["/api/alert/discord", 400], ["/api/about", 400], ["/api/mcp", 406]] as const) {
      const status = await page.evaluate(async p => (await fetch(p, { method: "POST",
        headers: { "Content-Type": "application/json" }, body: "{}" })).status, path);
      expect(status, path).toBe(expected);
    }
  });
});
