import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { AnthropicProvider } from "../src/core/providers/anthropic";
import type { Delta } from "../src/core/types";

// Offline check of the Claude provider: fetch is stubbed with a server-sent-events
// body in the shape the Messages API streams (text block, then a tool_use block).
const realFetch = globalThis.fetch;
const realKey = process.env.ANTHROPIC_API_KEY;
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = realKey;
});

const sse = (events: object[]) =>
  events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

const STREAM = sse([
  { type: "message_start", message: { id: "msg_1", role: "assistant", content: [] } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Checking " } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "the order." } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "lookup_order", input: {} } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"order_id":' } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '"A1001"}' } },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "tool_use" } },
  { type: "message_stop" },
]);

const REQUEST = {
  system: "You are a support agent.",
  messages: [{ role: "user" as const, content: "Where is order A1001?" }],
  tools: [{ name: "lookup_order", description: "Look up an order", parameters: { type: "object", properties: {} } }],
};

async function collect(): Promise<Delta[]> {
  const out: Delta[] = [];
  for await (const d of new AnthropicProvider().stream(REQUEST as never)) out.push(d);
  return out;
}

test("anthropic: maps streamed text and a tool call, and sends the key only as a header", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key-not-real";
  let seen: { url: string; init: RequestInit } | undefined;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(STREAM, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;

  const deltas = await collect();

  assert.deepEqual(deltas, [
    { type: "text", text: "Checking " },
    { type: "text", text: "the order." },
    { type: "tool_call", call: { id: "toolu_1", name: "lookup_order", args: { order_id: "A1001" } } },
  ]);
  assert.equal(seen!.url, "https://api.anthropic.com/v1/messages");
  assert.equal((seen!.init.headers as Record<string, string>)["x-api-key"], "test-key-not-real");
  const body = JSON.parse(seen!.init.body as string);
  assert.equal(body.stream, true);
  assert.equal(body.tools[0].name, "lookup_order");
  assert.ok(!(seen!.init.body as string).includes("test-key-not-real"));
});

test("anthropic: an API error surfaces the status without leaking the key", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key-not-real";
  globalThis.fetch = (async () =>
    new Response('{"type":"error","error":{"type":"authentication_error"}}', { status: 401 })) as typeof fetch;

  await assert.rejects(collect(), (err: Error) => {
    assert.match(err.message, /HTTP 401/);
    assert.ok(!err.message.includes("test-key-not-real"));
    return true;
  });
});

test("anthropic: refuses to run without a key", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  await assert.rejects(collect(), /ANTHROPIC_API_KEY is not set/);
});
