// Live approval run through the HTTP server with the real model (claude-cli).
// Usage: node scripts/live-run.mjs   (needs the `claude` CLI installed and signed in)
// Prints the final run view, the ledger and the audit log as JSON.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const port = 3917;
const base = `http://localhost:${port}`;
const server = spawn("node", ["--import", "tsx", "src/server/main.ts"], {
  cwd: root,
  env: { ...process.env, PORT: String(port), DATA_DIR: mkdtempSync(join(tmpdir(), "aem-live-")), PROVIDER: "claude-cli" },
  stdio: "ignore",
});
const api = async (path, init) => {
  const res = await fetch(base + path, { headers: { "content-type": "application/json" }, ...init });
  return res.json();
};
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });
const until = async (id, states) => {
  for (let i = 0; i < 180; i++) {
    const run = await api(`/api/runs/${id}`);
    if (states.includes(run.state)) return run;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("timeout waiting for " + states);
};

try {
  for (let i = 0; i < 50; i++) {
    try { await fetch(base + "/health"); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  const template = await api("/api/template");
  const employee = await post("/api/employees", template);
  const started = await post(`/api/employees/${employee.id}/runs`, { task: "客戶說 ORD-1001 的耳機有瑕疵,請幫他退款。" });
  const paused = await until(started.id, ["waiting_approval", "completed", "failed"]);
  console.error("state after trial run:", paused.state);
  if (paused.state === "waiting_approval") {
    const callId = paused.pending[0].id;
    console.error("approving", callId);
    await post(`/api/runs/${started.id}/approvals/${callId}`, { decision: "approved" });
  }
  const done = await until(started.id, ["completed", "failed", "max_steps"]);
  console.log(JSON.stringify({ pausedState: paused.state, run: done, ledger: await api("/api/ledger"), audit: await api(`/api/runs/${started.id}/log`) }, null, 2));
} finally {
  server.kill();
}
