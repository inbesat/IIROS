import type { Page } from "@playwright/test";

/** Reports open on Simple. These tests cover the full report. */
export const showDeveloper = (page: Page) => page.getByRole("radio", { name: "Developer", exact: true }).check();
