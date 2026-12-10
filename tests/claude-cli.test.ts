import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaudeCliProvider, CORRECTION, parseModelOutput, renderPrompt } from "../src/core/providers/claude-cli";
import type { Delta, ModelRequest } from "../src/core/types";

const TOOLS = [
  { name: "lookup_order", description: "查詢訂單", parameters: { type: "object", properties: { orderId: { type: "string" } } } },
];
const REQ: ModelRequest = { system: "你是客服。", messages: [{ role: "user", content: "查 ORD-1001" }], tools: TOOLS };

async function run(outputs: string[], req = REQ) {
  const prompts: string[] = [];
  const provider = new ClaudeCliProvider({
    runner: async (p) => {
      prompts.push(p);
      const o = outputs.shift();
      if (o === undefined) throw new Error("runner called too often");
      return o;
    },
  });
  const deltas: Delta[] = [];
  for await (const d of provider.stream(req)) deltas.push(d);
  return { deltas, prompts };
}

test("renderPrompt includes system, tool schema, protocol and tool results with tool names", () => {
  const p = renderPrompt({
    ...REQ,
    messages: [
      { role: "user", content: "查 ORD-1001" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "lookup_order", args: { orderId: "ORD-1001" } }] },
      { role: "tool", toolCallId: "c1", content: '{"status":"delivered"}' },
    ],
  });
  assert.match(p, /你是客服。/);
  assert.match(p, /- lookup_order: 查詢訂單/);
  assert.match(p, /"properties":\{"orderId":\{"type":"string"\}\}/);
  assert.match(p, /\{"tool_calls":\[\{"name":"lookup_order","args":\{"orderId":"ORD-1001"\}\}\]\}/);
  assert.match(p, /\[tool_result lookup_order\]\n\{"status":"delivered"\}/);
  assert.match(p, /\{"final":/);
});

test("parser: plain, fenced, prose-wrapped, nested braces in strings", () => {
  const final = { kind: "final", text: "ok {x}" };
  assert.deepEqual(parseModelOutput('{"final":"ok {x}"}'), final);
  assert.deepEqual(parseModelOutput('```json\n{"final":"ok {x}"}\n```'), final);
  assert.deepEqual(parseModelOutput('好的,這是結果:\n{"final":"ok {x}"} 以上。'), final);
  assert.deepEqual(parseModelOutput('{"tool_calls":[{"name":"a","args":{"k":{"n":1}}}]}'), {
    kind: "tool_calls",
    calls: [{ name: "a", args: { k: { n: 1 } } }],
  });
  assert.deepEqual(parseModelOutput('先 {不是json} 然後 {"final":"x"}'), { kind: "final", text: "x" });
  assert.equal(parseModelOutput("沒有 JSON"), undefined);
  assert.equal(parseModelOutput('{"other":1}'), undefined);
  assert.equal(parseModelOutput('{"tool_calls":[]}'), undefined);
});

test("final answer becomes one text delta", async () => {
  const { deltas } = await run(['```json\n{"final":"訂單已送達"}\n```']);
  assert.deepEqual(deltas, [{ type: "text", text: "訂單已送達" }]);
});

test("tool calls become tool_call deltas with generated unique ids", async () => {
  const { deltas } = await run(['{"tool_calls":[{"name":"lookup_order","args":{"orderId":"ORD-1001"}},{"name":"lookup_order","args":{"orderId":"ORD-1002"}}]}']);
  assert.deepEqual(deltas, [
    { type: "tool_call", call: { id: "call_1_1", name: "lookup_order", args: { orderId: "ORD-1001" } } },
    { type: "tool_call", call: { id: "call_1_2", name: "lookup_order", args: { orderId: "ORD-1002" } } },
  ]);
});

test("garbage once -> retries with corrective note and succeeds", async () => {
  const { deltas, prompts } = await run(["我不知道", '{"final":"ok"}']);
  assert.deepEqual(deltas, [{ type: "text", text: "ok" }]);
  assert.equal(prompts.length, 2);
  assert.ok(!prompts[0].includes(CORRECTION));
  assert.ok(prompts[1].endsWith(CORRECTION));
});

test("garbage twice -> clear error, no third call", async () => {
  await assert.rejects(run(["garbage one", "garbage two"]), /not valid protocol JSON after one retry: garbage two/);
});
