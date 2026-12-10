import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { createApp, type AppConfig } from "../src/server/app";

const root = resolve(import.meta.dirname, "..");
const servers: Array<ReturnType<typeof createApp>> = [];

async function start(overrides: Partial<AppConfig> = {}): Promise<string> {
  const server = createApp({
    dataDir: mkdtempSync(join(tmpdir(), "aem-srv-")),
    ordersPath: join(root, "fixtures/orders.json"),
    publicDir: join(root, "public"),
    defaultProvider: "mock",
    mockDelayMs: 0,
    version: "test",
    forceUnhealthy: false,
    ...overrides,
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

after(() => servers.forEach((s) => s.close()));

test("/health reports ok and the version", async () => {
  const res = await fetch(`${await start()}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok", version: "test" });
});

test("/health returns 503 when forced unhealthy", async () => {
  const res = await fetch(`${await start({ forceUnhealthy: true })}/health`);
  assert.equal(res.status, 503);
});

test("invalid job specs are rejected with 400", async () => {
  const res = await fetch(`${await start()}/api/employees`, { method: "POST", body: JSON.stringify({ name: "" }) });
  assert.equal(res.status, 400);
});

test("an unknown run id is 404 and path traversal is refused", async () => {
  const base = await start();
  assert.equal((await fetch(`${base}/api/runs/nope`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
});
