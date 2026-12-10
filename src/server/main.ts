import { resolve } from "node:path";
import { createApp } from "./app";

const root = resolve(import.meta.dirname, "../..");
const port = Number(process.env.PORT ?? 3000);

const server = createApp({
  dataDir: resolve(process.env.DATA_DIR ?? `${root}/data`),
  ordersPath: process.env.ORDERS_PATH ?? `${root}/fixtures/orders.json`,
  publicDir: `${root}/public`,
  defaultProvider: process.env.PROVIDER ?? "mock",
  mockDelayMs: Number(process.env.MOCK_DELAY_MS ?? 15),
  version: process.env.VERSION ?? "dev",
  forceUnhealthy: process.env.FORCE_UNHEALTHY === "1",
});

server.listen(port, () => console.log(`ai-employee-mini listening on http://localhost:${port}`));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.closeAllConnections(); // SSE streams would otherwise keep the server open
    server.close(() => process.exit(0));
  });
}
