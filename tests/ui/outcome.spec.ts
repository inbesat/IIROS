import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { showDeveloper } from "./view.ts";

test.use({ launchOptions: { args: ["--disable-3d-apis"] } });

/** The audited case: one change below the threshold, one unreadable file and one unsupported entry. Invented package. */
function audited() {
  const events = JSON.parse(readFileSync("samples/events.json", "utf8"));
  const report = events.find((e: { type: string }) => e.type === "final_report").payload;
  const [p] = report.packages;
  Object.assign(p, { takeoverRiskScore: 25, advisoryCoverage: "full", checksRun: ["Advisories", "Release comparison"],
    behavioralSignals: [{ signalId: "PUBLISHER_CHANGED", weight: 25, before: "ana", after: "sam", evidence: "TEST publisher", sourceUrl: null }] });
  report.incompleteReasons = ["unsupported entries: 1", "requirements.txt could not be read",
    "Several lockfiles found. This scan used package-lock.json, because it comes first in our fixed order. Not used: yarn.lock. Installed versions may differ."];
  report.target.notes = ["Scope: npm dependencies."];
  return events.map((e: unknown) => `data: ${JSON.stringify(e)}\n\n`).join("");
}

test("a small change with missing coverage reads the same in both views, at every width", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", e => problems.push(e.message));
  page.on("console", m => { if (m.type() === "error") problems.push(m.text()); });
  await page.route("**/api/scan", route => route.fulfill({ contentType: "text/event-stream", body: audited() }));
  await page.goto("/");
  await page.getByRole("radio", { name: "Upload a file" }).check();
  await page.getByRole("button", { name: "Paste text instead" }).click();
  await page.getByLabel("File contents").fill("{}");
  await page.getByRole("button", { name: "Start scan" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Finished with gaps/);
  const main = page.locator("main");
  const look = async (view: string) => {
    await expect(main).not.toContainText(/nothing found|no known (advisories|security problems)|no signals found in completed/i);
    for (const [width, height] of [[1440, 900], [1280, 800], [768, 1024], [390, 844], [360, 740]]) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), view + width).toBe(true);
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: test.info().outputPath(`${view}-${width}.png`), fullPage: width === 1440 || width === 360 });
    }
  };
  await expect(page.locator("#report-title")).toHaveText("We noticed a small change, below our alert level");
  await expect(page.locator(".report-notes")).toContainText("Partial results: some packages could not be checked");
  await expect(page.locator("#receipt")).toContainText("CHANGES NOTICED");
  await look("simple");
  await page.setViewportSize({ width: 1440, height: 900 });
  await showDeveloper(page);
  await expect(page.locator("#report-title")).toHaveText("Changes observed below the alert threshold");
  await expect(page.locator(".report-notes")).toContainText("Partial results: some dependencies could not be checked");
  await expect(main).toContainText("1 unique package, 1 resolved release, 1 dependency entry");
  await expect(main).toContainText("Scope: npm dependencies.");
  await look("developer");
  expect(problems).toEqual([]);
});
