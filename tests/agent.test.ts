import assert from "node:assert/strict";
import { test } from "node:test";
import { validateJobSpec } from "../src/core/jobspec";
import { call, ScriptedProvider, setup } from "./helpers";

const refundArgs = { orderId: "ORD-1001", amount: 1280, reason: "defect" };

test("loop stops after maxSteps when the model keeps calling tools", async () => {
  const turns = Array.from({ length: 10 }, (_, i) => [call(`c${i}`, "lookup_order", { orderId: "ORD-1001" })]);
  const provider = new ScriptedProvider(turns);
  const { run, audit } = setup({ provider, spec: { maxSteps: 3 } });
  await run.start();
  assert.equal(run.state, "max_steps");
  assert.equal(provider.calls, 3);
  assert.equal(audit.read(run.id).at(-1)?.event, "run_finished");
});

test("a tool outside the allowlist is blocked and never executed", async () => {
  const provider = new ScriptedProvider([[call("c1", "delete_order", { orderId: "ORD-1001" })]]);
  const { run, audit } = setup({ provider });
  await run.start();
  const log = audit.read(run.id);
  assert.ok(log.some((e) => e.event === "tool_blocked" && e.tool === "delete_order"));
  assert.ok(!log.some((e) => e.event === "tool_result"));
  assert.equal(run.state, "completed"); // the model got an error back and finished
});

test("an allowed but unregistered tool is also blocked", async () => {
  const provider = new ScriptedProvider([[call("c1", "ghost_tool")]]);
  const { run, audit } = setup({ provider, spec: { allowedTools: ["lookup_order", "ghost_tool"] } });
  await run.start();
  assert.ok(audit.read(run.id).some((e) => e.event === "tool_blocked" && e.tool === "ghost_tool"));
});

test("send_refund pauses in waiting_approval and does not touch the ledger", async () => {
  const { run, ledger } = setup();
  await run.start();
  assert.equal(run.state, "waiting_approval");
  assert.equal(run.pending.size, 1);
  assert.deepEqual(ledger(), []);
});

test("approving resumes the run, executes the tool once, and finishes", async () => {
  const { run, ledger, audit } = setup();
  await run.start();
  const [callId] = [...run.pending.keys()];
  await run.resume(callId, "approved");
  assert.equal(run.state, "completed");
  assert.equal(ledger().length, 1);
  assert.match(run.finalAnswer, /已退款/);
  const decisions = audit.read(run.id).filter((e) => e.event === "approval_decision");
  assert.deepEqual(decisions.map((d) => [d.actor, d.decision]), [["human", "approved"]]);
});

test("rejecting resumes the run without executing the tool", async () => {
  const { run, ledger } = setup();
  await run.start();
  await run.resume([...run.pending.keys()][0], "rejected");
  assert.equal(run.state, "completed");
  assert.deepEqual(ledger(), []);
  assert.match(run.finalAnswer, /未獲核准/);
});

test("a turn with two tool calls waits for both decisions and keeps both in the audit log", async () => {
  const provider = new ScriptedProvider([
    [call("a", "send_refund", refundArgs), call("b", "send_refund", { ...refundArgs, orderId: "ORD-1004", amount: 350 })],
  ]);
  const { run, ledger, audit } = setup({ provider });
  await run.start();
  assert.equal(run.pending.size, 2);
  await run.resume("a", "approved");
  assert.equal(run.state, "waiting_approval"); // still waiting for "b"
  await run.resume("b", "rejected");
  assert.equal(run.state, "completed");
  assert.deepEqual(ledger().map((e) => e.orderId), ["ORD-1001"]);
  const decisions = audit.read(run.id).filter((e) => e.event === "approval_decision");
  assert.deepEqual(decisions.map((d) => [d.callId, d.decision]), [["a", "approved"], ["b", "rejected"]]);
});

test("a thrown tool error becomes a tool result instead of crashing the run", async () => {
  const provider = new ScriptedProvider([[call("c1", "lookup_order", {})]]);
  const { run, audit } = setup({ provider });
  await run.start();
  assert.equal(run.state, "completed");
  const result = audit.read(run.id).find((e) => e.event === "tool_result")?.result as { error: string };
  assert.match(result.error, /orderId/);
});

test("job spec validation rejects approval on a tool that is not allowed", () => {
  assert.throws(
    () => validateJobSpec({ name: "x", role: "y", goals: [], allowedTools: ["lookup_order"], approvalRequired: ["send_refund"] }),
    /approvalRequired not in allowedTools/,
  );
});
