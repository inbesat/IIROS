import { defineConfig, devices } from "@playwright/test";

const url = "http://127.0.0.1:3100";
const env = {
  PHANTOM_SINGLE_PROCESS: "1", ALERTS_ENABLED: "false",
  PRODUCK_API_KEY: "", GROQ_API_KEY: "", OPENAI_API_KEY: "", MODEL_ID: "",
  DEMO_PASSWORD: "",
};
// A second server for password.spec.ts. The value protects nothing.
export const locked = { url: "http://127.0.0.1:3101", password: "ui-test-only" };

// Browser tests end in .spec.ts. npm test only picks up .test.ts, so the two never overlap.
export default defineConfig({
  testDir: "tests/ui",
  testMatch: "**/*.spec.ts",
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: url,
    // The IISOR intro curtain is a motion effect and skips itself under reduced motion, so tests see the page directly.
    reducedMotion: "reduce",
    // Set PLAYWRIGHT_CHANNEL to msedge or chrome to use an installed browser instead of a download.
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  // Playwright starts these in order, so the second reuses the first one's build.
  webServer: [{
    command: "npm run build && npm run start -- --hostname 127.0.0.1 --port 3100",
    url,
    // Covers a full production build on a slow machine.
    timeout: 480000,
    // Never test against a server somebody started with real credentials.
    reuseExistingServer: false,
    // Empty values also stop Next from loading them from .env.local.
    env,
  }, {
    command: "npm run start -- --hostname 127.0.0.1 --port 3101",
    // 401 counts as ready.
    url: locked.url,
    reuseExistingServer: false,
    env: { ...env, DEMO_PASSWORD: locked.password },
  }],
});
