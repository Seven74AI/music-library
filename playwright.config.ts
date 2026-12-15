import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Set env vars for the test process BEFORE any other imports
// These must match what the webServer.env provides so that:
// 1. Prisma connects to the same test database
// 2. Session cookies created by the test fixtures are valid on the webServer
// 3. env.server.ts validation passes for any in-process imports
const BASE_DATABASE_PATH = path.join(process.cwd(), "./tests/prisma/base.db");
const E2E_COOKIE_FILE_PATH = path.join(process.cwd(), "./tests/fixtures/e2e-youtube-cookies.txt");
process.env.DATABASE_URL = `file:${BASE_DATABASE_PATH}`;
process.env.COOKIE_FILE_PATH = E2E_COOKIE_FILE_PATH;
process.env.DATABASE_PATH = BASE_DATABASE_PATH;
process.env.CACHE_DATABASE_PATH = path.join(process.cwd(), "./tests/prisma/cache.db");
process.env.INTERNAL_COMMAND_TOKEN = "test-internal-token";
process.env.HONEYPOT_SECRET = "test-honeypot-secret";
process.env.SESSION_SECRET = "test-session-secret";
process.env.LITEFS_DIR = "/tmp/litefs-test";

// Now load dotenv (which won't override DATABASE_URL if it's already set)
import "dotenv/config";

// Re-apply after dotenv so local .env cannot break E2E cookie signing.
process.env.SESSION_SECRET = "test-session-secret";
process.env.HONEYPOT_SECRET = "test-honeypot-secret";
process.env.COOKIE_FILE_PATH = E2E_COOKIE_FILE_PATH;

const PORT = process.env.PORT || "3000";
const PLAYWRIGHT_TEST_BASE_URL = `http://localhost:${PORT}/`;
process.env.PLAYWRIGHT_TEST_BASE_URL = PLAYWRIGHT_TEST_BASE_URL;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 15 * 1000, // Reduced from 20s to 15s
  expect: {
    timeout: 5 * 1000, // Reduced from 10s to 5s
  },
  fullyParallel: true,
  maxFailures: process.env.CI ? 10 : 0,
  globalTimeout: 30 * 60 * 1000, // 30 min global timeout
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : 2,
  reporter: process.env.CI ? "github" : "html", // GitHub integration in CI, detailed reports locally
  globalSetup: "./tests/setup/global-setup.ts",
  use: {
    baseURL: PLAYWRIGHT_TEST_BASE_URL,
    serviceWorkers: "block",
    trace: "on-first-retry",
    // Performance optimizations
    actionTimeout: 5 * 1000,
    navigationTimeout: 10 * 1000,
    // Disable expensive features
    video: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Browser optimizations
        launchOptions: {
          args: [
            "--disable-dev-shm-usage",
            "--disable-extensions",
            "--disable-background-timer-throttling",
            "--disable-backgrounding-occluded-windows",
            "--disable-renderer-backgrounding",
            "--disable-gpu",
            "--autoplay-policy=no-user-gesture-required",
          ],
        },
      },
    },
  ],

  webServer: {
    command: process.env.CI ? "npm run start:mocks" : "npm run dev",
    port: Number(PORT),
    reuseExistingServer: !!process.env.CI, // Reuse server in CI (sharding-friendly)
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60 * 1000, // Server timeout
    env: {
      PORT,
      NODE_ENV: "test",
      MOCKS: "true",
      DISABLE_SERVICE_WORKER: "true",
      PLAYWRIGHT_TEST_BASE_URL,
      YOUTUBE_MOCKS: "true",
      // Pinned so a local .env cannot start the archive worker or show the YouTube search filter.
      AUDIO_ARCHIVE_ENABLED: "false",
      // Use the test database created by global setup (absolute path)
      // This ensures the webServer uses the same database as the global setup
      LITEFS_DIR: "/tmp/litefs-test",
      // AWS / Tigris storage mock values for E2E tests
      AWS_ACCESS_KEY_ID: "mock-access-key",
      AWS_SECRET_ACCESS_KEY: "mock-secret-key",
      AWS_REGION: "auto",
      AWS_ENDPOINT_URL_S3: "https://fly.storage.tigris.dev",
      BUCKET_NAME: "mock-bucket",
      DATABASE_URL: `file:${BASE_DATABASE_PATH}`,
      // Required by env.server.ts validation — test-safe dummy values
      DATABASE_PATH: BASE_DATABASE_PATH,
      CACHE_DATABASE_PATH: path.join(process.cwd(), "./tests/prisma/cache.db"),
      INTERNAL_COMMAND_TOKEN: "test-internal-token",
      HONEYPOT_SECRET: "test-honeypot-secret",
      IP_HASH_SALT: "test-ip-hash-salt",
      SESSION_SECRET: "test-session-secret",
      TOKEN_ENCRYPTION_KEY: "playwright-token-encryption-key-0123456789abcdef",
      COOKIE_FILE_PATH: E2E_COOKIE_FILE_PATH,
    },
  },
});
