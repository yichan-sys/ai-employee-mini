import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AuditLog } from "../src/core/audit";
import { setup } from "./helpers";

test("entries are appended as JSONL and read back in order", () => {
  const dir = mkdtempSync(join(tmpdir(), "aem-audit-"));
  const log = new AuditLog(dir);
  log.append("r1", 1, { actor: "system", event: "run_started" });
  log.append("r1", 1, { actor: "model:mock", event: "tool_call", tool: "lookup_order", args: { orderId: "ORD-1001" } });
  const lines = readFileSync(join(dir, "r1.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(log.read("r1").map((e) => e.event), ["run_started", "tool_call"]);
  assert.deepEqual(log.read("missing"), []);
});

test("run ids cannot escape the log directory", () => {
  const log = new AuditLog(mkdtempSync(join(tmpdir(), "aem-audit-")));
  assert.throws(() => log.append("../evil", 1, { actor: "system", event: "run_started" }), /invalid run id/);
});

test("a full approved run records who did what, in order", async () => {
  const { run, audit } = setup();
  await run.start();
  await run.resume([...run.pending.keys()][0], "approved");
  const trail = audit.read(run.id).map((e) => `${e.actor.split(":")[0]}:${e.event}`);
  assert.deepEqual(trail, [
    "system:run_started",
    "model:model_turn",
    "model:tool_call",
    "tool:tool_result",
    "model:model_turn",
    "model:tool_call",
    "system:approval_requested",
    "human:approval_decision",
    "tool:tool_result",
    "model:model_turn",
    "system:run_finished",
  ]);
});
