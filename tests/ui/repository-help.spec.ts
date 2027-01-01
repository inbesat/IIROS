import { expect, test, type Page } from "@playwright/test";
import { repositoryProblems } from "../../src/lib/report/repository-problem.ts";

test.describe.configure({ mode: "parallel" });
test.use({ actionTimeout: 5000, launchOptions: { args: ["--disable-3d-apis"] } });

const address = "https://github.com/a/b";
const files = ["package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "requirements.txt", "poetry.lock", "uv.lock", "Pipfile.lock"];
const help = (page: Page) => page.locator(".repository-help");
const url = (page: Page) => page.getByLabel("Repository address");

/** What the server sends when a scan ends without a report. */
const ended = (message: string) => ({ contentType: "text/event-stream", body: [
  { type: "phase_update", payload: { stage: 0, label: "Manifest", status: "running", detail: "Stage update", timestamp: "2026-04-01T00:00:00Z" } },
  { type: "error", payload: { message, recoverable: false } },
].map(e => `data: ${JSON.stringify(e)}\n\n`).join("") });

/** Scans a repository. Each scan ends with the next message, and the last one repeats. */
async function fail(page: Page, messages: string[] = [repositoryProblems.none]) {
  const sent: unknown[] = [];
  await page.route("**/api/about", route => route.fulfill({ status: 503, json: { message: "x" } }));
  await page.route("**/api/scan", route => {
    sent.push(route.request().postDataJSON());
    const message = messages[Math.min(sent.length, messages.length) - 1];
    return route.fulfill(ended(message));
  });
  await page.goto("/");
  await url(page).fill(address);
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(help(page)).toBeVisible();
  return sent;
}

test("the form names the supported tools, and lists the files on request", async ({ page }) => {
  await page.goto("/");
  await expect(url(page)).toHaveAccessibleDescription(
    "Supports JavaScript, TypeScript and Python projects using npm, Yarn, pnpm, pip, Poetry, uv or Pipenv.");
  const list = page.locator("form .supported li");
  await expect(list.first()).toBeHidden();
  const summary = page.locator("form .supported summary");
  await expect(summary).toHaveText("Supported files");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(list.first()).toBeVisible();
  expect((await list.allTextContents()).sort()).toEqual([...files].sort());
  await expect(page).toHaveURL("/");
});

test("an unsupported repository gets an explanation and no result", async ({ page }) => {
  await fail(page);
  await expect(help(page).getByRole("heading", { name: "We couldn't find a supported dependency file." })).toBeVisible();
  await expect(help(page)).toContainText("IIROS checks npm and Python dependency files in the repository root. " +
    "This project may use another ecosystem, keep its files in a subfolder, or restrict access.");
  await expect(page.getByRole("region", { name: "Scan status" }).getByRole("status")).toHaveText(repositoryProblems.none + " No report was produced.");
  await expect(page.locator("#report-title, .receipt")).toHaveCount(0);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "About this project" })).toContainText("The project summary is unavailable.");
  await help(page).getByText("View supported files").click();
  for (const file of files) await expect(help(page).getByText(file, { exact: true })).toBeVisible();
});

test("an outage is never described as an unsupported project", async ({ page }) => {
  await fail(page, [repositoryProblems.unavailable]);
  await expect(help(page).getByRole("heading")).toHaveText("GitHub did not return the files.");
  await expect(help(page)).toContainText("says nothing about the project itself");
  await expect(help(page)).not.toContainText("another ecosystem");
});

test("trying another repository returns to the address that was typed", async ({ page }) => {
  const sent = await fail(page);
  await help(page).getByRole("button", { name: "Try another repository" }).click();
  await expect(url(page)).toBeFocused();
  await expect(url(page)).toHaveValue(address);
  await url(page).fill("https://github.com/a/c");
  await page.keyboard.press("Enter");
  await expect(help(page)).toBeVisible();
  expect(sent).toEqual([{ inputType: "github_url", githubUrl: address }, { inputType: "github_url", githubUrl: "https://github.com/a/c" }]);
});

test("uploading instead opens the file control, from the keyboard, and the address survives", async ({ page }) => {
  const sent = await fail(page);
  await help(page).getByRole("button", { name: "Upload a dependency file" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Upload a file" })).toBeChecked();
  const input = page.getByLabel("File", { exact: true });
  await expect(input).toBeFocused();
  await input.setInputFiles({ name: "package.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator(".upload")).toContainText("Will be read as package.json");
  await page.getByRole("radio", { name: "Repository", exact: true }).check();
  await expect(url(page)).toHaveValue(address);
  await page.getByRole("radio", { name: "Upload a file" }).check();
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect.poll(() => sent.at(-1)).toEqual({ inputType: "manifest_text", manifestFilename: "package.json", manifestContent: "{}" });
});

test("the upload button also leaves the paste view", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Upload a file" }).check();
  await page.getByRole("button", { name: "Paste text instead" }).click();
  await page.getByRole("radio", { name: "Repository", exact: true }).check();
  await page.route("**/api/about", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/scan", route => route.fulfill(ended(repositoryProblems.none)));
  await url(page).fill(address);
  await page.getByRole("button", { name: "Start scan" }).click();
  await help(page).getByRole("button", { name: "Upload a dependency file" }).click();
  await expect(page.getByLabel("File", { exact: true })).toBeFocused();
});

test("the example repository is chosen and ready to start", async ({ page }) => {
  const sent = await fail(page);
  await help(page).getByRole("button", { name: "Use an example repository" }).click();
  const preset = page.getByRole("radio", { name: "Public repository" });
  await expect(preset).toBeChecked();
  await expect(preset).toBeFocused();
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(help(page)).toBeVisible();
  expect(sent.at(-1)).toEqual({ inputType: "preset", presetId: "preset-live-repo" });
  // The example itself failed, so it is not offered again.
  await expect(help(page).getByRole("button", { name: "Use an example repository" })).toHaveCount(0);
});

test("trying again repeats the same scan and replaces the explanation", async ({ page }) => {
  const sent = await fail(page, [repositoryProblems.timeout, repositoryProblems.malformed]);
  await expect(help(page).getByRole("heading")).toHaveText("GitHub took too long to answer.");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(help(page).getByRole("heading")).toHaveText("The dependency file could not be read.");
  expect(sent).toEqual([{ inputType: "github_url", githubUrl: address }, { inputType: "github_url", githubUrl: address }]);
});

for (const width of [320, 375, 1440]) {
  test(`the explanation fits and stays easy to tap at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await fail(page);
    await help(page).getByText("View supported files").click();
    expect(await page.evaluate(() => ({
      overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      small: [...document.querySelectorAll("main button, main summary")]
        .filter(e => e.checkVisibility() && e.getBoundingClientRect().height < 43.9).map(e => e.textContent),
    }))).toEqual({ overflow: 0, small: [] });
    await expect(help(page).getByRole("button").first()).toBeInViewport();
  });
}
