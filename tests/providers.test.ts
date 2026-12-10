import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { createProvider } from "../src/core/providers";
import type { Delta, ModelProvider, ModelRequest } from "../src/core/types";

/** Offline tests: fetch is stubbed with fixture responses shaped like the vendors' documented formats. */

const SECRET = "sk-test-SECRET-0123456789";
const req: ModelRequest = {
  system: "You are a support agent.",
  messages: [
    { role: "user", content: "Refund order A1" },
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "lookup_order", args: { id: "A1" } }] },
    { role: "tool", toolCallId: "c1", content: '{"total":10}' },
  ],
  tools: [
    { name: "lookup_order", description: "Look up an order", parameters: { type: "object", properties: { id: { type: "string" } } } },
  ],
};

const sse = (events: unknown[], done = true) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : "");
const sseNamed = (events: Array<{ type: string }>) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

let seen: { url: string; headers: Record<string, string>; body: any };
const realFetch = globalThis.fetch;
function stub(body: string, status = 200) {
  globalThis.fetch = (async (url: any, init: any) => {
    seen = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
    return new Response(body, { status, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
}
async function collect(p: ModelProvider): Promise<Delta[]> {
  const out: Delta[] = [];
  for await (const d of p.stream(req)) out.push(d);
  return out;
}

const ENV = ["GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_BASE_URL", "XAI_API_KEY", "XAI_MODEL", "XAI_BASE_URL", "MODEL_API_KEY", "MUSE_MODEL", "MUSE_BASE_URL", "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_BASE_URL"];
beforeEach(() => {
  for (const k of ENV) delete process.env[k];
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

// OpenAI-compatible Chat Completions chunks (OpenAI, Gemini compat endpoint, Meta Model API).
const chatText = [
  { choices: [{ delta: { role: "assistant", content: "Hel" } }] },
  { choices: [{ delta: { content: "lo" }, finish_reason: "stop" }] },
];
const chatTool = [
  { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_abc123", type: "function", function: { name: "lookup_order", arguments: "" } }] } }] },
  { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"id":' } }] } }] },
  { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"A1"}' } }] }, finish_reason: "tool_calls" }] },
];

const compat = [
  { name: "gemini", keyEnv: "GEMINI_API_KEY", modelEnv: "GEMINI_MODEL", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-3.8-flash" },
  { name: "muse", keyEnv: "MODEL_API_KEY", modelEnv: "MUSE_MODEL", url: "https://api.meta.ai/v1/chat/completions", model: "muse-spark-1.3" },
  { name: "openai", keyEnv: "OPENAI_API_KEY", modelEnv: "OPENAI_MODEL", url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" },
];

for (const c of compat) {
  describe(`${c.name} provider (OpenAI-compatible)`, () => {
    test("streams text and sends the right url, auth and body", async () => {
      process.env[c.keyEnv] = SECRET;
      stub(sse(chatText));
      const out = await collect(createProvider(c.name));
      assert.deepEqual(out, [{ type: "text", text: "Hel" }, { type: "text", text: "lo" }]);
      assert.equal(seen.url, c.url);
      assert.equal(seen.headers.authorization, `Bearer ${SECRET}`);
      assert.equal(seen.body.model, c.model);
      assert.equal(seen.body.stream, true);
      assert.deepEqual(seen.body.messages[0], { role: "system", content: req.system });
      assert.equal(seen.body.tools[0].function.name, "lookup_order");
      assert.equal(seen.body.messages[2].tool_calls[0].function.arguments, '{"id":"A1"}');
      assert.deepEqual(seen.body.messages[3], { role: "tool", tool_call_id: "c1", content: '{"total":10}' });
    });

    test("assembles a streamed tool call", async () => {
      process.env[c.keyEnv] = SECRET;
      stub(sse(chatTool));
      assert.deepEqual(await collect(createProvider(c.name)), [
        { type: "tool_call", call: { id: "call_abc123", name: "lookup_order", args: { id: "A1" } } },
      ]);
    });

    test("model is overridable by env", async () => {
      process.env[c.keyEnv] = SECRET;
      process.env[c.modelEnv] = "custom-model";
      stub(sse(chatText));
      await collect(createProvider(c.name));
      assert.equal(seen.body.model, "custom-model");
    });

    test("error message never contains the key, even if the server echoes it", async () => {
      process.env[c.keyEnv] = SECRET;
      stub(`{"error":"bad key ${SECRET}"}`, 401);
      await assert.rejects(collect(createProvider(c.name)), (e: Error) => {
        assert.match(e.message, /HTTP 401/);
        assert.ok(!e.message.includes(SECRET));
        return true;
      });
    });

    test("missing key names the env var only", async () => {
      stub(sse(chatText));
      await assert.rejects(collect(createProvider(c.name)), (e: Error) => e.message === `${c.keyEnv} is not set`);
    });
  });
}

describe("gemini compat quirks", () => {
  test("tool call chunks without index/id are still assembled and given an id", async () => {
    process.env.GEMINI_API_KEY = SECRET;
    stub(sse([{ choices: [{ delta: { tool_calls: [{ function: { name: "lookup_order", arguments: '{"id":"A1"}' } }] } }] }]));
    assert.deepEqual(await collect(createProvider("gemini")), [
      { type: "tool_call", call: { id: "gemini_call_0", name: "lookup_order", args: { id: "A1" } } },
    ]);
  });
});

describe("grok provider (xAI Responses API)", () => {
  test("streams text and sends the right url, auth and body", async () => {
    process.env.XAI_API_KEY = SECRET;
    stub(
      sseNamed([
        { type: "response.created" },
        { type: "response.output_text.delta", delta: "Hel" },
        { type: "response.output_text.delta", delta: "lo" },
        { type: "response.completed", response: { output: [{ type: "message" }] } } as any,
      ]),
    );
    const out = await collect(createProvider("grok"));
    assert.deepEqual(out, [{ type: "text", text: "Hel" }, { type: "text", text: "lo" }]);
    assert.equal(seen.url, "https://api.x.ai/v1/responses");
    assert.equal(seen.headers.authorization, `Bearer ${SECRET}`);
    assert.equal(seen.body.model, "grok-4.7");
    assert.equal(seen.body.stream, true);
    assert.deepEqual(seen.body.tools[0], { type: "function", name: "lookup_order", description: "Look up an order", parameters: req.tools[0].parameters });
    assert.deepEqual(seen.body.input, [
      { role: "system", content: req.system },
      { role: "user", content: "Refund order A1" },
      { type: "function_call", call_id: "c1", name: "lookup_order", arguments: '{"id":"A1"}' },
      { type: "function_call_output", call_id: "c1", output: '{"total":10}' },
    ]);
  });

  test("maps a function_call item (whole, once) to a tool call", async () => {
    process.env.XAI_API_KEY = SECRET;
    const item = { type: "function_call", call_id: "call_9", name: "lookup_order", arguments: '{"id":"A1"}', status: "completed" };
    stub(
      sseNamed([
        { type: "response.output_item.done", item } as any,
        { type: "response.completed", response: { output: [item] } } as any,
      ]),
    );
    assert.deepEqual(await collect(createProvider("grok")), [
      { type: "tool_call", call: { id: "call_9", name: "lookup_order", args: { id: "A1" } } },
    ]);
  });

  test("model overridable; error never contains the key", async () => {
    process.env.XAI_API_KEY = SECRET;
    process.env.XAI_MODEL = "custom";
    stub(`{"error":"${SECRET}"}`, 403);
    await assert.rejects(collect(createProvider("grok")), (e: Error) => !e.message.includes(SECRET) && /HTTP 403/.test(e.message));
    assert.equal(seen.body.model, "custom");
  });

  test("missing key names the env var only", async () => {
    stub("");
    await assert.rejects(collect(createProvider("grok")), (e: Error) => e.message === "XAI_API_KEY is not set");
  });
});

test("unknown provider lists the new names", () => {
  assert.throws(() => createProvider("nope"), /gemini, grok, muse/);
});
