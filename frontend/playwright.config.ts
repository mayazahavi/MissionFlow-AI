import { defineConfig, devices, type ReporterDescription } from "@playwright/test";
import path from "node:path";
import { existsSync } from "node:fs";

const round5 = process.env.MISSIONFLOW_E2E_ROUND5 === "1";
const databasePath =
  process.env.MISSIONFLOW_E2E_DATABASE_PATH ??
  path.resolve(`../backend/data/missionflow-playwright-${round5 ? "round5-" : ""}${Date.now()}-${process.pid}.db`);
process.env.MISSIONFLOW_E2E_DATABASE_PATH = databasePath;
const venvPython = process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python";
const python = process.env.MISSIONFLOW_BACKEND_PYTHON ?? (existsSync(path.resolve("../backend", venvPython)) ? venvPython : "python");
const liveAI = process.env.MISSIONFLOW_E2E_LIVE_AI === "1";
const unavailableAI = process.env.MISSIONFLOW_E2E_NO_GEMINI_KEY === "1";
const round3 = process.env.MISSIONFLOW_E2E_ROUND3 === "1";
const round4 = process.env.MISSIONFLOW_E2E_ROUND4 === "1";
const backendPort = round5 ? (unavailableAI ? 18007 : liveAI ? 18006 : 18005) : round4 ? (liveAI ? 18004 : 18003) : round3 ? (liveAI ? 18002 : 18001) : 18000;
const frontendPort = backendPort - 2827;

const databaseUrl = `sqlite:///${databasePath.replaceAll("\\", "/")}`;
const reportSuffix = process.env.MISSIONFLOW_E2E_REPORT_SUFFIX ?? (liveAI ? "live" : "controlled");
const suiteReport = round5 ? `round5-${reportSuffix}` : round4 ? `round4-${reportSuffix}` : round3 ? `round3-${reportSuffix}` : undefined;
const reporter: ReporterDescription[] = [
  ["list"],
  ["html", { open: "never", outputFolder: suiteReport ? `playwright-report/${suiteReport}` : "playwright-report" }],
];
if (suiteReport) reporter.push(["json", { outputFile: `test-results/${suiteReport}.json` }]);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter,
  use: {
    baseURL: `http://127.0.0.1:${frontendPort}`,
    actionTimeout: 25_000,
    launchOptions: { executablePath: process.env.MISSIONFLOW_CHROMIUM_PATH },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"], browserName: "chromium" } },
  ],
  webServer: [
    {
      command: round3 || round4 || round5 ? `"${python}" -m tests.run_round3_server ${backendPort}` : `"${python}" -m uvicorn app.main:app --host 127.0.0.1 --port ${backendPort}`,
      cwd: "../backend",
      url: `http://127.0.0.1:${backendPort}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        ENVIRONMENT: "test",
        ENABLE_DEMO_SEED: "false",
        AI_PROVIDER: liveAI || unavailableAI ? "gemini" : "mock",
        ...(unavailableAI ? { GEMINI_API_KEY: "" } : {}),
        ...(liveAI ? { GEMINI_MODEL: "gemini-3.5-flash-lite", AI_REQUESTS_PER_MINUTE: "8", AI_REQUESTS_PER_DAY: round4 || round5 ? "12" : "30" } : {}),
        CORS_ORIGINS: `http://127.0.0.1:${frontendPort}`,
      },
    },
    {
      command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${frontendPort} --strictPort`,
      cwd: ".",
      url: `http://127.0.0.1:${frontendPort}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        VITE_API_BASE_URL: "/api/v1",
        MISSIONFLOW_DEV_API: `http://127.0.0.1:${backendPort}`,
      },
    },
  ],
});
