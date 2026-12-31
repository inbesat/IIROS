import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { showDeveloper } from "./view.ts";

test.describe.configure({ mode: "parallel" });
// The 3D shader stalls the page on a busy computer. These tests do not need it, and findings.spec.ts runs with it.
test.use({ actionTimeout: 5000, launchOptions: { args: ["--disable-3d-apis"] } });

type Event = { type: string; payload: Record<string, unknown> };
const sample = (name: string): Event[] => JSON.parse(readFileSync(`samples/${name}events.json`, "utf8"));
const phase = (detail: string): Event => ({ type: "phase_update", payload: {
  stage: 1, label: "Discovery", status: "running", detail, timestamp: "2026-04-01T00:00:00Z" } });
declare global { interface Window { streams: ReadableStreamDefaultController<Uint8Array>[]; signals: AbortSignal[] } }

// Replaces fetch with streams that the test feeds. No request leaves the page.
async function fakeScans(page: Page) {
  await page.addInitScript(() => {
    window.streams = [];
    window.signals = [];
    const real = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/scan") return real(input, init);
      window.signals.push(init!.signal!);
      return new Response(new ReadableStream({ start(c) { window.streams.push(c); } }), { headers: { "Content-Type": "text/event-stream" } });
    };
  });
  await page.goto("/");
}
const push = (page: Page, events: Event[], close = false, run = 0) => page.evaluate(([events, close, run]) => {
  for (const e of events) window.streams[run].enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
  if (close) window.streams[run].close();
}, [events, close, run] as const);
async function paste(page: Page, content = "{}") {
  await page.getByRole("radio", { name: "Upload a file" }).check();
  await page.getByRole("button", { name: "Paste text instead" }).click();
  await page.getByLabel("File contents").fill(content);
  await page.getByRole("button", { name: "Start scan" }).click();
}
const status = (page: Page) => page.getByRole("status");
const title = (page: Page) => page.getByRole("heading", { name: /^(Scan|Scanning|Replay):/ });

test("a repository scan also says what the project is, and a pasted file does not", async ({ page }) => {
  let asked = 0;
  await page.route("**/api/about", route => {
    asked++;
    return route.fulfill({ json: { summary: "TEST <b>summary</b> of a project", writtenBy: "model", url: "https://github.com/a/b",
      facts: { language: "TypeScript", stars: 1200, archived: false, topics: ["cli"] },
      links: [{ text: "TEST page", url: "https://example.com/b" }], notFound: ["No README could be read."], events: [] } });
  });
  await fakeScans(page);
  const about = page.getByRole("region", { name: "About this project" });
  await page.getByLabel("Repository address").fill("https://github.com/a/b");
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(about).toContainText("TEST <b>summary</b> of a project");
  await expect(about).toContainText("Written by AI");
  await expect(about).toContainText("TypeScript, 1,200 stars, cli");
  await expect(about.getByRole("link")).toHaveAttribute("href", "https://example.com/b");
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("button", { name: "New scan" }).click();
  await paste(page);
  await expect(about).toHaveCount(0);
  expect(asked).toBe(1);
});
test("the result comes first, then the project summary, then the findings", async ({ page }) => {
  let asked = 0;
  await page.route("**/api/about", route => {
    asked++;
    return route.fulfill({ json: { summary: "TEST summary", writtenBy: "model", url: "https://github.com/a/b", facts: null, links: [], notFound: [], events: [] } });
  });
  await fakeScans(page);
  await page.getByLabel("Repository address").fill("https://github.com/a/b");
  await page.getByRole("button", { name: "Start scan" }).click();
  const about = page.getByRole("region", { name: "About this project" });
  await expect(about).toContainText("TEST summary");
  await push(page, sample("mixed-"), true);
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
  for (const view of ["Simple", "Developer"]) {
    await page.getByRole("radio", { name: view }).check();
    await expect(about).toContainText("TEST summary");
    const order = [await top("#report-title"), await top(".receipt"), await top("#about-title"), await top("#findings")];
    expect(order[0]).toBeLessThan(order[2]);
    expect(order[1]).toBeLessThan(order[2]);
    expect(order[2]).toBeLessThan(order[3]);
  }
  await expect(page.getByRole("region", { name: "Scan status" })).toContainText("The repository was not uploaded, cloned or run.");
  expect(asked).toBe(1);
});
test("a failed project summary leaves the scan running", async ({ page }) => {
  await page.route("**/api/about", route => route.fulfill({ status: 503, json: { message: "x" } }));
  await fakeScans(page);
  await page.getByLabel("Repository address").fill("https://github.com/a/b");
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(page.getByRole("region", { name: "About this project" })).toContainText("The scan is not affected.");
  await expect(title(page)).toHaveText(/^Scanning/);
});
test("invalid input is explained beside the field and nothing is sent", async ({ page }) => {
  await fakeScans(page);
  await page.getByRole("button", { name: "Start scan" }).click();
  const url = page.getByLabel("Repository address");
  await expect(url).toBeFocused();
  await expect(url).toHaveAttribute("aria-invalid", "true");
  await expect(url).toHaveAccessibleDescription(/https:\/\/github\.com\/owner\/repo/);
  await url.fill("https://github.com/a/b?x=1");
  await page.keyboard.press("Enter");
  await expect(page.locator("form [role=alert]")).toContainText("Enter a repository address");
  await paste(page, "  ");
  await expect(page.getByLabel("File contents")).toBeFocused();
  expect(await page.evaluate(() => window.signals.length)).toBe(0);
});

test("a scan shows activity, then the report, then the trace", async ({ page }) => {
  await fakeScans(page);
  await paste(page);
  await expect(title(page)).toBeFocused();
  await expect(status(page)).toHaveText("Starting");
  await push(page, [phase("Looking for sources"), { type: "mcp_search", payload: { id: "1", durationMs: 9, goal: "advisories",
    discoveredServices: ["TEST service"], routesFound: 2, quirksSurfaced: [], selectedService: null, status: "success" } }]);
  await expect(status(page)).toHaveText("Discovery: Looking for sources");
  await expect(page.getByText("No suitable service")).toBeVisible();
  await push(page, [{ type: "package_flagged", payload: { packageName: "<b>x</b>", ecosystem: "npm", version: "1.0.0",
    verdict: "ORANGE_SUSPICIOUS_RELEASE", headline: "TEST headline" } }]);
  await expect(page.getByText("these are not final")).toBeVisible();
  await expect(page.getByText("<b>x</b>")).toBeVisible();
  const events = sample("");
  await push(page, events.slice(0, -1));
  await expect(page.getByText("these are not final")).toBeHidden();
  await showDeveloper(page);
  await expect(page.getByRole("button", { name: "Preparing trace" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^View evidence/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Stop" }).focus();
  const trace = structuredClone(events.at(-1)!);
  await push(page, [trace]);
  const button = page.getByRole("button", { name: "Download trace" });
  await expect(button).toBeEnabled();
  const [file] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(file.suggestedFilename()).toBe(`phantomsbom-trace-${trace.payload.scanId}.json`);
  expect(JSON.parse(readFileSync((await file.path())!, "utf8"))).toEqual(trace.payload);
});

const file = (name: string, text: string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(text) });
const body = { inputType: "manifest_text", manifestFilename: "requirements.txt", manifestContent: "flask==3.0.0" };
async function sentBy(page: Page) {
  const [request] = await Promise.all([page.waitForRequest("**/api/scan"), page.getByRole("button", { name: "Start scan" }).click()]);
  return request.postDataJSON();
}

test("an uploaded file is recognised by its name and sent", async ({ page }) => {
  await page.route("**/api/scan", route => route.fulfill({ status: 400, json: { message: "TEST refused" } }));
  await page.goto("/");
  await page.getByRole("radio", { name: "Upload a file" }).check();
  const input = page.getByLabel("File", { exact: true });
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(page.locator("form [role=alert]")).toHaveText("Choose a file, or paste its text.");
  await expect(input).toBeFocused();
  await input.setInputFiles(file("photo.png", "x"));
  await expect(input).toHaveAccessibleDescription(/^Choose a package\.json, .* or Pipfile\.lock file\./);
  await input.setInputFiles(file("requirements (1).txt", "flask==3.0.0"));
  await expect(page.locator(".upload")).toContainText("requirements (1).txt");
  await expect(input).toHaveAccessibleDescription(/^Will be read as requirements\.txt\./);
  await expect(page.locator("form [role=alert]")).toBeEmpty();
  expect(await sentBy(page)).toEqual(body);
  await expect(input).toBeFocused();
});

test("a file can be dropped on the box", async ({ page }) => {
  await page.route("**/api/scan", route => route.fulfill({ status: 400, json: { message: "TEST refused" } }));
  await page.goto("/");
  await page.getByRole("radio", { name: "Upload a file" }).check();
  const box = (await page.locator(".upload").boundingBox())!;
  // A real drop from the system, so the browser's own file input has to accept it.
  const session = await page.context().newCDPSession(page);
  const path = test.info().outputPath("yarn.lock");
  writeFileSync(path, "# yarn lockfile v1\n");
  for (const type of ["dragEnter", "dragOver", "drop"] as const)
    await session.send("Input.dispatchDragEvent", { type, x: box.x + box.width / 2, y: box.y + box.height / 2,
      data: { items: [], files: [path], dragOperationsMask: 1 } });
  await expect(page.locator(".upload")).toContainText("Will be read as yarn.lock");
  expect(await sentBy(page)).toEqual({ ...body, manifestFilename: "yarn.lock", manifestContent: "# yarn lockfile v1\n" });
});

test("text left in the paste box is never sent from the upload box", async ({ page }) => {
  await fakeScans(page);
  await page.getByRole("radio", { name: "Upload a file" }).check();
  await page.getByLabel("File", { exact: true }).setInputFiles(file("package.json", '{"name":"file"}'));
  await page.getByRole("button", { name: "Paste text instead" }).click();
  await expect(page.getByLabel("File contents")).toHaveValue('{"name":"file"}');
  await expect(page.getByLabel("File type")).toHaveValue("package.json");
  await page.getByLabel("File contents").fill('{"name":"edited"}');
  await page.getByRole("button", { name: "Upload a file instead" }).click();
  await expect(page.locator(".upload")).toContainText("Choose a file or drop it here");
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(page.locator("form [role=alert]")).toHaveText("Choose a file, or paste its text.");
  expect(await page.evaluate(() => window.signals.length)).toBe(0);
  await page.getByRole("button", { name: "Paste text instead" }).click();
  await expect(page.getByLabel("File contents")).toHaveValue('{"name":"edited"}');
});

test("a finished scan returns to the form with the input kept", async ({ page }) => {
  await fakeScans(page);
  await paste(page, '{"name":"kept"}');
  await push(page, sample("mixed-"), true);
  await expect(status(page)).toHaveText(/Finished with gaps/);
  await page.getByRole("button", { name: "New scan" }).click();
  await expect(page.getByLabel("File contents")).toHaveValue('{"name":"kept"}');
  await expect(page.getByRole("radio", { name: "Upload a file" })).toBeFocused();
  await expect(page.getByRole("button", { name: /^View evidence/ })).toHaveCount(0);
});

test("stop aborts, keeps the activity and shows no verdicts", async ({ page }) => {
  await fakeScans(page);
  await paste(page);
  await push(page, [phase("Looking for sources")]);
  await page.getByRole("button", { name: "Stop" }).press("Enter");
  await expect(status(page)).toHaveText("Stopped. No report was produced.");
  await expect(title(page)).toBeFocused();
  await expect(page.locator(".activity")).toContainText("Looking for sources");
  expect(await page.evaluate(() => window.signals[0].aborted)).toBe(true);
  await expect(page.getByRole("button", { name: /trace/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(status(page)).toHaveText("Starting");
  await push(page, [phase("Second run")], false, 1);
  await expect(page.locator(".activity")).toContainText("Second run");
  await expect(page.locator(".activity")).not.toContainText("Looking for sources");
});

test("a fatal error shows the server message and no report", async ({ page }) => {
  await fakeScans(page);
  await paste(page);
  await push(page, [phase("a"), { type: "error", payload: { message: "TEST fatal message.", recoverable: false } }], true);
  await expect(status(page)).toHaveText("TEST fatal message. No report was produced.");
});

test("a refused request returns to the form, and a busy server does not retry", async ({ page }) => {
  const reply = { status: 400, message: "TEST refused" };
  let calls = 0;
  await page.route("**/api/scan", route => { calls++; return route.fulfill({ status: reply.status, json: { message: reply.message } }); });
  await page.goto("/");
  await paste(page);
  await expect(page.locator("form [role=alert]")).toHaveText("TEST refused");
  await expect(page.getByLabel("File contents")).toBeFocused();
  reply.status = 429;
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(status(page)).toContainText("Wait a minute");
  await page.waitForTimeout(500);
  expect(calls).toBe(2);
});

test("the real replay keeps its label from selection to report", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByRole("note", { name: "Data source" });
  await expect(banner).toHaveCount(0);
  await page.getByRole("radio", { name: "Preset", exact: true }).check();
  await expect(banner).toContainText("REPLAY");
  await expect(banner).not.toContainText("SAMPLE");
  await page.getByRole("button", { name: "Start replay" }).click();
  await expect(status(page)).toHaveText(/^Finished/);
  await expect(banner).toContainText("cutoff 2026-03-31 01:01 UTC");
  await showDeveloper(page);
  await expect(page.locator(".context-list").filter({ hasText: "Produck calls" })).toContainText("Produck calls0");
  await page.getByRole("button", { name: "View evidence for axios 1.14.1" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText("REPLAY");
  await expect(drawer).toContainText("Disabled for this replay");
  await expect(drawer.getByRole("heading", { name: "Replay sources" })).toBeVisible();
  await expect(drawer).toContainText("Publisher");
  expect(await page.locator("main").innerText()).not.toMatch(/\S@\S+\.\w/);
  await page.keyboard.press("Escape");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download trace" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^phantomsbom-replay-trace-/);
});

test("the header never covers the page title", async ({ page }) => {
  await fakeScans(page);
  const gap = () => page.evaluate(() => {
    const top = [...document.querySelectorAll("main h1, .scan-title")].find(e => e.checkVisibility())!.getBoundingClientRect().top;
    // The landing has no header bar; then the replay banner, if any, is what could cover the title.
    const cover = document.querySelector(".glass-header") ?? document.querySelector(".mode-banner");
    return top - (cover?.getBoundingClientRect().bottom ?? 0);
  });
  for (const width of [375, 900, 1104, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await gap(), "form at " + width).toBeGreaterThan(8);
  }
  await page.getByRole("radio", { name: "Preset", exact: true }).check();
  expect(await gap(), "with the replay banner").toBeGreaterThan(8);
  await paste(page);
  expect(await gap(), "running").toBeGreaterThan(8);
});

test("the form and a running scan fit every width", async ({ page }) => {
  await fakeScans(page);
  const measure = () => page.evaluate(() => ({
    overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    small: [...document.querySelectorAll("header a, main button, .field, .upload, .segments label, .preset, summary")]
      .filter(e => e.checkVisibility() && e.getBoundingClientRect().height < 43.9).map(e => e.textContent),
  }));
  for (const width of [320, 375, 704, 896, 1104, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const mode of ["Repository", "Upload a file", "Preset"]) {
      await page.getByRole("radio", { name: mode, exact: true }).check();
      expect(await measure(), `${mode} at ${width}`).toEqual({ overflow: 0, small: [] });
    }
  }
  await paste(page);
  const long = "x".repeat(300);
  await push(page, [phase(long), { type: "error", payload: { message: long, recoverable: true } }]);
  await expect(page.locator(".activity")).toContainText(long);
  for (const width of [320, 704, 1104]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await measure(), "running at " + width).toEqual({ overflow: 0, small: [] });
  }
});
