import assert from "node:assert/strict";
import { test } from "node:test";
import { setup } from "./helpers";

// Regression tests for: a decided approval could be decided again (double click, client retry),
// which re-ran the tool even though a human had rejected it.

test("a rejected approval cannot be approved afterwards", async () => {
  const { run, ledger, audit } = setup();
  await run.start();
  const [callId] = [...run.pending.keys()];

  await run.resume(callId, "rejected");
  await assert.rejects(run.resume(callId, "approved"), /no pending approval/);

  assert.deepEqual(ledger(), [], "tool must not run after a rejection");
  const decisions = audit.read(run.id).filter((e) => e.event === "approval_decision");
  assert.equal(decisions.length, 1, "only the first decision is recorded");
  assert.equal(decisions[0].decision, "rejected");
});

test("an approved call cannot be resumed a second time", async () => {
  const { run, ledger, audit } = setup();
  await run.start();
  const [callId] = [...run.pending.keys()];

  await run.resume(callId, "approved");
  await assert.rejects(run.resume(callId, "approved"), /no pending approval/);

  assert.equal(ledger().length, 1);
  const results = audit.read(run.id).filter((e) => e.event === "tool_result" && e.tool === "send_refund");
  assert.equal(results.length, 1);
  assert.equal(audit.read(run.id).filter((e) => e.event === "run_finished").length, 1);
});

test("two concurrent decisions on the same call: only the first one wins", async () => {
  const { run, ledger } = setup();
  await run.start();
  const [callId] = [...run.pending.keys()];

  const outcomes = await Promise.allSettled([run.resume(callId, "rejected"), run.resume(callId, "approved")]);

  assert.deepEqual(outcomes.map((o) => o.status), ["fulfilled", "rejected"]);
  assert.deepEqual(ledger(), []);
});
