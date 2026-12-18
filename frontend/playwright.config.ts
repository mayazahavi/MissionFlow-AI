import { defineConfig, devices, type ReporterDescription } from "@playwright/test";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { existsSync, realpathSync } from "node:fs";

const round6 = process.env.MISSIONFLOW_E2E_ROUND6 === "1";
const round5 = process.env.MISSIONFLOW_E2E_ROUND5 === "1";
const round3 = process.env.MISSIONFLOW_E2E_ROUND3 === "1";
const round4 = process.env.MISSIONFLOW_E2E_ROUND4 === "1";
const engine = process.env.MISSIONFLOW_E2E_ENGINE ?? "chromium";
const mode = process.env.MISSIONFLOW_E2E_PROVIDER_MODE ?? "controlled";
const round6Engines = ["chromium", "firefox", "webkit", "chrome", "msedge"];
const modes = ["controlled", "gemini", "gemini-missing-key"];
if (round6 && (round3 || round4 || round5 || !round6Engines.includes(engine) || !modes.includes(mode))) {
  throw new Error("Round 6 requires its own mode and a supported browser engine.");
}
const round6PortOffset = Number(process.env.MISSIONFLOW_E2E_ROUND6_PORT_OFFSET ?? 0);
if (round6 && (!Number.isInteger(round6PortOffset) || round6PortOffset < 0 || round6PortOffset > 500)) {
  throw new Error("Round 6 test port offset must be an integer from 0 to 500.");
}
const dataDirectory = path.resolve("../backend/data");
const databasePath =
  process.env.MISSIONFLOW_E2E_DATABASE_PATH ??
  path.join(dataDirectory, round6
    ? `missionflow-playwright-round6-${engine}-${randomUUID()}.db`
    : `missionflow-playwright-${round5 ? "round5-" : ""}${Date.now()}-${process.pid}.db`);
if (round6 && (path.dirname(path.resolve(databasePath)) !== dataDirectory ||
    !path.basename(databasePath).startsWith(`missionflow-playwright-round6-${engine}-`) ||
    !/^[\w-]+\.db$/.test(path.basename(databasePath)) ||
    (existsSync(databasePath) && realpathSync(databasePath) !== path.resolve(databasePath)))) {
  throw new Error("Round 6 requires a disposable database in backend/data for the selected browser.");
}
process.env.MISSIONFLOW_E2E_DATABASE_PATH = databasePath;
const venvPython = process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python";
const python = process.env.MISSIONFLOW_BACKEND_PYTHON ?? (existsSync(path.resolve("../backend", venvPython)) ? venvPython : "python");
const liveAI = round6 ? mode === "gemini" : process.env.MISSIONFLOW_E2E_LIVE_AI === "1";
const unavailableAI = round6 ? mode === "gemini-missing-key" : process.env.MISSIONFLOW_E2E_NO_GEMINI_KEY === "1";
const round6LiveCap = Number(process.env.MISSIONFLOW_E2E_LIVE_CAP);
if (round6 && liveAI && (!Number.isInteger(round6LiveCap) || round6LiveCap < 1 || round6LiveCap > 12)) {
  throw new Error("Use the Round 6 live runner to reserve a bounded Gemini allocation.");
}
const backendPort = round6 ? 18008 + round6PortOffset + round6Engines.indexOf(engine) * modes.length + modes.indexOf(mode)
  : round5 ? (unavailableAI ? 18007 : liveAI ? 18006 : 18005) : round4 ? (liveAI ? 18004 : 18003) : round3 ? (liveAI ? 18002 : 18001) : 18000;
const frontendPort = backendPort - 2827;
if (round6) process.env.MISSIONFLOW_E2E_BACKEND_PORT = String(backendPort);

const databaseUrl = `sqlite:///${databasePath.replaceAll("\\", "/")}`;
const reportSuffix = process.env.MISSIONFLOW_E2E_REPORT_SUFFIX ?? (liveAI ? "live" : "controlled");
const suiteReport = round6 ? `round6-${engine}-${mode}-${reportSuffix}` : round5 ? `round5-${reportSuffix}` : round4 ? `round4-${reportSuffix}` : round3 ? `round3-${reportSuffix}` : undefined;
if (round6 && !/^[\w-]{1,80}$/.test(reportSuffix)) throw new Error("Invalid Round 6 report suffix.");
const reporter: ReporterDescription[] = [
  ["list"],
  ["html", { open: "never", outputFolder: suiteReport ? `playwright-report/${suiteReport}` : "playwright-report" }],
];
if (suiteReport) reporter.push(["json", { outputFile: `test-results/${suiteReport}.json` }]);

const browserDevice = engine === "firefox" ? devices["Desktop Firefox"]
  : engine === "webkit" ? devices["Desktop Safari"] : devices["Desktop Chrome"];
const channel = engine === "chrome" || engine === "msedge" ? engine : undefined;
const frontendCommand = round6 && process.env.MISSIONFLOW_E2E_BUILD === "1" ? "preview" : "";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter,
  use: {
    baseURL: `http://127.0.0.1:${frontendPort}`,
    actionTimeout: 25_000,
    launchOptions: {
      executablePath: !round6 || engine === "chromium" ? process.env.MISSIONFLOW_CHROMIUM_PATH : undefined,
      args: round6 && process.env.MISSIONFLOW_E2E_SCREEN_READER === "1" ? ["--force-renderer-accessibility"] : [],
    },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: round6 ? [{ name: engine, use: { ...browserDevice, channel } }] : [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"], browserName: "chromium" } },
  ],
  webServer: [
    {
      command: round3 || round4 || round5 || round6 ? `"${python}" -m tests.run_round3_server ${backendPort}` : `"${python}" -m uvicorn app.main:app --host 127.0.0.1 --port ${backendPort}`,
      cwd: "../backend",
      url: `http://127.0.0.1:${backendPort}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        ENVIRONMENT: "test",
        ENABLE_DEMO_SEED: "false",
        ...(round6 ? { JWT_SECRET: "round6-disposable-browser-only-signing-key" } : {}),
        AI_PROVIDER: liveAI || unavailableAI ? "gemini" : "mock",
        ...(unavailableAI ? { GEMINI_API_KEY: "" } : {}),
        ...(liveAI ? {
          GEMINI_MODEL: "gemini-3.5-flash-lite", AI_REQUESTS_PER_MINUTE: "8",
          AI_REQUESTS_PER_DAY: round6 ? String(round6LiveCap) : round4 || round5 ? "12" : "30",
        } : {}),
        CORS_ORIGINS: `http://127.0.0.1:${frontendPort}`,
      },
    },
    {
      command: `node node_modules/vite/bin/vite.js ${frontendCommand} --host 127.0.0.1 --port ${frontendPort} --strictPort`,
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
