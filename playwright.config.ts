import { defineConfig } from "@playwright/test";

const PORT = 4173;

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1180, height: 900 } },
  webServer: {
    command: "rm -rf test-results/e2e-data && tsx src/server/main.ts",
    url: `http://localhost:${PORT}/health`,
    reuseExistingServer: false,
    env: { PORT: String(PORT), DATA_DIR: "test-results/e2e-data", MOCK_DELAY_MS: "5", PROVIDER: "mock" },
  },
});
