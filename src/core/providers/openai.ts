import { parseArgs, requireEnv, sseJson } from "./http";
import type { Delta, Message, ModelProvider, ModelRequest } from "../types";

/** Chat Completions with streaming + tool calls. NOT exercised by CI (needs OPENAI_API_KEY). */
export class OpenAIProvider implements ModelProvider {
  readonly name = "openai";

  async *stream(req: ModelRequest): AsyncIterable<Delta> {
    const base = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${requireEnv("OPENAI_API_KEY")}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
        stream: true,
        messages: [{ role: "system", content: req.system }, ...toOpenAIMessages(req.messages)],
        tools: req.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
        })),
      }),
    });
    // Tool-call arguments arrive in fragments keyed by index; emit them when the stream ends.
    const partial = new Map<number, { id: string; name: string; json: string }>();
    for await (const ev of sseJson(res)) {
      const delta = ev.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) yield { type: "text", text: delta.content };
      for (const tc of delta.tool_calls ?? []) {
        const cur = partial.get(tc.index) ?? { id: "", name: "", json: "" };
        cur.id ||= tc.id ?? "";
        cur.name ||= tc.function?.name ?? "";
        cur.json += tc.function?.arguments ?? "";
        partial.set(tc.index, cur);
      }
    }
    for (const [, t] of [...partial].sort((a, b) => a[0] - b[0])) {
      yield { type: "tool_call", call: { id: t.id, name: t.name, args: parseArgs(t.json) } };
    }
  }
}

function toOpenAIMessages(messages: Message[]): unknown[] {
  return messages.map((m) => {
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.args) },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });
}
