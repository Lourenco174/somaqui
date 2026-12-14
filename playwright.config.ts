import fs from "fs";
import path from "path";
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT || 3107);
const BASE_URL = process.env.E2E_BASE_URL || `http://127.0.0.1:${PORT}`;
const E2E_DB_DIR =
  process.env.SOMAQUI_PGLITE_DIR || path.resolve(process.cwd(), ".data", "e2e-test-pg");
const NEXT_BIN = path.resolve(process.cwd(), "node_modules", "next", "dist", "bin", "next");

function detectSystemChrome(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROME_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROME_PATH)) {
    return process.env.PLAYWRIGHT_CHROME_PATH;
  }
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  return candidates.find((p) => fs.existsSync(p));
}

const chromePath = detectSystemChrome();

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    ...(chromePath ? { launchOptions: { executablePath: chromePath } } : {}),
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `"${process.execPath}" "${NEXT_BIN}" start -p ${PORT} -H 127.0.0.1`,
        url: `${BASE_URL}/api/health`,
        reuseExistingServer: false,
        timeout: 60_000,
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL: "",
          DATABASE_URL_POOLED: "",
          SOMAQUI_PGLITE_DIR: E2E_DB_DIR,
          SOMAQUI_DEMO_MODE: "true",
          SOMAQUI_AUTO_SEED_DEMO: "true",
          SOMAQUI_COOKIE_SECURE: "false",
          SESSION_SECRET: "somaqui-isolated-e2e-test-secret-local-only-2026",
          NEXT_PUBLIC_APP_URL: BASE_URL,
        },
      },
});
