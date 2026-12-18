import { defineConfig, devices } from "@playwright/test";

function renderOrigin(value: string | undefined, name: string) {
  if (!value) throw new Error(`${name} must be set to a verified Render HTTPS origin.`);
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".onrender.com") || url.origin !== value) {
    throw new Error(`${name} must be an exact Render HTTPS origin.`);
  }
  return url.origin;
}

const web = renderOrigin(process.env.MISSIONFLOW_E2E_HOSTED_WEB, "MISSIONFLOW_E2E_HOSTED_WEB");
const api = renderOrigin(process.env.MISSIONFLOW_E2E_HOSTED_API, "MISSIONFLOW_E2E_HOSTED_API");
if (api === web) throw new Error("The API and static frontend must have distinct origins.");
if (process.env.MISSIONFLOW_E2E_ROUND7 !== "1") throw new Error("Explicit Round 7 hosted opt-in required.");

const live = process.env.MISSIONFLOW_E2E_PROVIDER_MODE === "gemini";
if (live && process.env.MISSIONFLOW_E2E_HOSTED_LIVE !== "1") {
  throw new Error("Live tests require a separately reserved, paced Round 7 budget.");
}
const suffix = process.env.MISSIONFLOW_E2E_REPORT_SUFFIX ?? "hosted";
if (!/^[\w-]{1,80}$/.test(suffix)) throw new Error("Invalid report suffix.");

export default defineConfig({
  testDir: "./e2e",
  testMatch: live ? "qa-round6-live.spec.ts" : "qa-round7-hosted.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: `test-results/round7-${suffix}.json` }]],
  use: {
    baseURL: web,
    viewport: { width: 1366, height: 900 },
    actionTimeout: 25_000,
    trace: "off", // Hosted network traces can contain synthetic credentials and tokens.
    screenshot: "only-on-failure",
  },
  projects: live ? [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }] : [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
