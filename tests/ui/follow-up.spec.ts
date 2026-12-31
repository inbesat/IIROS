import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { showDeveloper } from "./view.ts";

test.describe.configure({ mode: "parallel" });
// Browsers starting together all compile the 3D shader, which stalls the page. These tests do not need it.
test.use({ actionTimeout: 5000, launchOptions: { args: ["--disable-3d-apis"] } });

type Body = Record<string, string>;
type Reply = { status?: number; json: unknown };
const message = "PhantomSBOM review · npm sample-threshold 1.0.0 · TEST exact  message";
const investigation = { innocentExplanation: "TEST planned migration", notFound: ["TEST no issue page"],
  webStatus: "leads",
  webReports: [{ publisher: "socket.dev", url: "https://socket.dev/test", text: "No malware found in phantom-demo 1.0.0",
    publishedDate: null, tone: "reassuring", scope: "version_mentioned", verification: "unverified" }],
  evidenceFor: [{ text: "TEST for <b>x</b>", url: "https://github.com/a/b/issues/1" }],
  evidenceAgainst: [{ text: "TEST against", url: "https://github.com/a/b/releases/tag/1" }] };
const call = { type: "mcp_execute", payload: { id: "1", durationMs: 9, purpose: "TEST releases", servicesCalled: ["github"],
  rawPayloadBytes: null, compactPayloadBytes: null, estimatedTokensSaved: null, status: "success", via: "produck" } };

// Every API reply is invented here. Nothing reaches a provider or Discord.
async function finishedScan(page: Page, sample: string, respond: (path: string, body: Body) => Reply | Promise<Reply>, review = "session") {
  const calls: { path: string; body: Body }[] = [];
  const events = JSON.parse(readFileSync(`samples/${sample}events.json`, "utf8")) as unknown[];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/scan") return route.fulfill({ contentType: "text/event-stream", headers: { "X-PhantomSBOM-Review": review },
      body: events.map(e => `data: ${JSON.stringify(e)}\n\n`).join("") });
    const body = route.request().postDataJSON() as Body;
    calls.push({ path, body });
    const { status = 200, json } = await respond(path, body);
    return route.fulfill({ status, json });
  });
  await page.goto("/");
  await page.getByRole("radio", { name: "Upload a file" }).check();
  await page.getByRole("button", { name: "Paste text instead" }).click();
  await page.getByLabel("File contents").fill("{}");
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Finished/);
  await showDeveloper(page);
  return calls;
}
const open = (page: Page, name: RegExp) => page.getByRole("button", { name }).first().click();
const drawer = (page: Page) => page.getByRole("dialog");
const preview = (ms = 120000) => ({ json: { previewId: "p1", message, expiresAt: new Date(Date.now() + ms).toISOString() } });
const none = () => { throw Error("unexpected request"); };

test("a clean result investigates nothing until asked, and keeps its verdict", async ({ page }) => {
  const calls = await finishedScan(page, "", () => ({ json: { investigation, events: [call] } }));
  await open(page, /^View evidence for phantom-demo/);
  const verdict = drawer(page).locator(".verdict");
  await expect(verdict).toHaveText("No signals found");
  await expect(drawer(page).getByRole("heading", { name: "Discord alert" })).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(calls).toEqual([]);
  await drawer(page).getByRole("button", { name: "Investigate further" }).press("Enter");
  await expect(drawer(page).getByRole("status")).toHaveText("Investigation finished.");
  await expect(drawer(page).getByRole("status")).toBeFocused();
  for (const part of ["TEST for <b>x</b>", "TEST against", "TEST planned migration", "TEST no issue page", "TEST releases", "not in the trace download",
    "Unverified web leads", "No malware found in phantom-demo", "Version mentioned", "Date unavailable", "Reassuring language",
    "This does not change the verdict or score."]) await expect(drawer(page)).toContainText(part);
  await expect(verdict).toHaveText("No signals found");
  expect(calls).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".finding-row .verdict")).toHaveText("No signals found");
  await open(page, /^View evidence for phantom-demo/);
  await expect(drawer(page)).toContainText("TEST planned migration");
});

test("an alert shows the exact message and sends one approval", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const calls = await finishedScan(page, "mixed-", async (_, body) => {
    if (body.action === "preview") return preview();
    await held;
    return { json: { status: "accepted", via: "fake" } };
  });
  await open(page, /^View evidence for sample-threshold/);
  await drawer(page).getByRole("button", { name: "Preview Discord message" }).press("Enter");
  expect(await drawer(page).locator("figure p").first().textContent()).toBe(message);
  await expect(drawer(page).locator("figure time")).toHaveText(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
  const alert = drawer(page).getByRole("status").last();
  await expect(alert).toContainText("Nothing has been sent");
  await expect(alert).toBeFocused();
  expect(calls.map(c => c.body.action)).toEqual(["preview"]);
  await drawer(page).getByRole("button", { name: "Approve and send" }).dblclick();
  const sending = drawer(page).getByRole("button", { name: "Sending" });
  await expect(sending).toHaveAttribute("aria-disabled", "true");
  await sending.click({ force: true });
  await sending.press("Enter");
  release();
  await expect(alert).toHaveText("Accepted by a test sender. No real message was sent.");
  await expect(alert).toBeFocused();
  expect(calls.slice(1).map(c => c.body)).toEqual([{ action: "approve", previewId: "p1" }]);
  await expect(drawer(page).getByRole("button", { name: /preview|Approve/i })).toHaveCount(0);
});

test("the second click of a double-click never approves a preview", async ({ page }) => {
  const calls = await finishedScan(page, "mixed-", (_, body) => body.action === "preview" ? preview()
    : { json: { status: "disabled", via: "discord" } });
  await open(page, /^View evidence for sample-threshold/);
  await drawer(page).getByRole("button", { name: "Preview Discord message" }).click();
  const approve = drawer(page).getByRole("button", { name: "Approve and send" });
  await approve.hover();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(300);
  expect(calls.map(c => c.body.action)).toEqual(["preview"]);
  await approve.click();
  await expect(drawer(page)).toContainText("sending is turned off on this server. Nothing was sent.");
  expect(calls.map(c => c.body.action)).toEqual(["preview", "approve"]);
});

test("a preview expires on screen, and an expired scan stops all follow-up", async ({ page }) => {
  let gone = false;
  await finishedScan(page, "mixed-", () => gone ? { status: 410, json: { message: "gone" } } : preview(1500));
  await open(page, /^View evidence for sample-threshold/);
  await drawer(page).getByRole("button", { name: "Preview Discord message" }).click();
  await expect(drawer(page).getByRole("button", { name: "Approve and send" })).toBeVisible();
  await expect(drawer(page)).toContainText("This preview has expired");
  await expect(drawer(page).getByRole("button", { name: "Approve and send" })).toHaveCount(0);
  gone = true;
  await drawer(page).getByRole("button", { name: "Create a new preview" }).click();
  await expect(drawer(page).getByText("This scan has expired. Run a new scan to continue.")).toHaveCount(2);
  await expect(drawer(page).getByRole("button", { name: /preview|Investigate/ })).toHaveCount(0);
});

test("unavailable features and an unclear delivery are explained", async ({ page }) => {
  let status = 503;
  await finishedScan(page, "mixed-", (path, body) => path.endsWith("investigate")
    ? { status: 503, json: { message: "Investigation unavailable." } }
    : body.action === "approve" ? { status: 502, json: { message: "x" } }
    : status === 200 ? preview() : { status, json: { message: "No alert destination configured." } });
  await open(page, /^View evidence for sample-threshold/);
  await drawer(page).getByRole("button", { name: "Investigate further" }).click();
  await expect(drawer(page)).toContainText("Investigation unavailable.");
  await expect(drawer(page).getByRole("button", { name: "Try again" })).toBeEnabled();
  await drawer(page).getByRole("button", { name: "Preview Discord message" }).click();
  await expect(drawer(page)).toContainText("Discord alerts are not enabled on this server.");
  await page.keyboard.press("Escape");
  status = 200;
  await open(page, /^View evidence for sample-known /);
  await drawer(page).getByRole("button", { name: "Preview Discord message" }).click();
  await drawer(page).getByRole("button", { name: "Approve and send" }).click();
  await expect(drawer(page)).toContainText("Delivery unknown. Check Discord");
});

test("incomplete results explain what can still be investigated", async ({ page }) => {
  await finishedScan(page, "mixed-", none);
  await open(page, /^View evidence for sample-range-only/);
  await expect(drawer(page)).toContainText("Not available without an exact version.");
  await page.keyboard.press("Escape");
  await open(page, /^View evidence for sample-partial/);
  await expect(drawer(page).getByRole("button", { name: "Investigate further" })).toBeVisible();
  await expect(drawer(page).getByRole("heading", { name: "Discord alert" })).toHaveCount(0);
});

test("follow-up is off for samples, for replays and when the server disables it", async ({ page }) => {
  await finishedScan(page, "mixed-", none, "disabled");
  const buttons = drawer(page).getByRole("button", { name: /Investigate|Discord/ });
  await open(page, /^View evidence for sample-threshold/);
  await expect(drawer(page).getByText("Not offered by this server.")).toHaveCount(2);
  await expect(buttons).toHaveCount(0);
  await page.unrouteAll();
  const requests: string[] = [];
  page.on("request", r => { if (/\/api\/(investigate|alert)/.test(r.url())) requests.push(r.url()); });
  await page.goto("/?sample=mixed");
  await showDeveloper(page);
  await open(page, /^View evidence for sample-threshold/);
  await expect(drawer(page).getByText("Off for sample reports.")).toHaveCount(2);
  await expect(buttons).toHaveCount(0);
  // The real replay from the real route.
  await page.goto("/");
  await page.getByRole("radio", { name: "Preset", exact: true }).check();
  await page.getByRole("button", { name: "Start replay" }).click();
  await showDeveloper(page);
  await open(page, /^View evidence for axios 1\.14\.1/);
  await expect(drawer(page)).toContainText("REPLAY");
  await expect(drawer(page).getByText("Off for replays, which make no network calls.")).toHaveCount(2);
  await expect(buttons).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("follow-up fits narrow screens", async ({ page }) => {
  await finishedScan(page, "mixed-", path => path.endsWith("investigate") ? { json: { investigation, events: [call] } }
    : { json: { ...preview().json, message: "x".repeat(300) } });
  await open(page, /^View evidence for sample-threshold/);
  await drawer(page).getByRole("button", { name: "Investigate further" }).click();
  await drawer(page).getByRole("button", { name: "Preview Discord message" }).click();
  await expect(drawer(page).getByRole("button", { name: "Approve and send" })).toBeVisible();
  for (const width of [320, 375, 704, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await drawer(page).evaluate(d => ({ overflow: d.scrollWidth - d.clientWidth,
      small: [...d.querySelectorAll("button")].filter(b => b.getBoundingClientRect().height < 43.9).length })), "at " + width)
      .toEqual({ overflow: 0, small: 0 });
  }
});

test("production preview has no delivery control", async ({ page }) => {
  const calls = await finishedScan(page, "mixed-", () => ({ json: { ...preview().json, previewOnly: true } }));
  await open(page, /^View evidence for sample-threshold/);
  await drawer(page).getByRole("button", { name: "Preview Discord message" }).click();
  await expect(drawer(page).locator("figure")).toContainText(message);
  await expect(drawer(page)).toContainText("Preview only");
  await expect(drawer(page).getByRole("button", { name: /approve|send/i })).toHaveCount(0);
  expect(calls.map(c => c.body.action)).toEqual(["preview"]);
});
