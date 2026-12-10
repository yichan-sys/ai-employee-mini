import { parseArgs, requireEnv, sseJson } from "./http";
import type { Delta, Message, ModelProvider, ModelRequest } from "../types";

/**
 * xAI Responses API (POST /v1/responses) with streaming + function tools. xAI marks Chat Completions as
 * deprecated, so this uses Responses. NOT exercised live by CI (needs XAI_API_KEY); see tests/providers.test.ts.
 */
export class GrokProvider implements ModelProvider {
  readonly name = "grok";

  async *stream(req: ModelRequest): AsyncIterable<Delta> {
    const base = (process.env.XAI_BASE_URL ?? "https://api.x.ai/v1").replace(/\/$/, "");
    const res = await fetch(`${base}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${requireEnv("XAI_API_KEY")}` },
      body: JSON.stringify({
        model: process.env.XAI_MODEL ?? "grok-4.7",
        stream: true,
        // Stateless: the whole conversation is replayed as input items every turn.
        input: [{ role: "system", content: req.system }, ...toResponsesInput(req.messages)],
        tools: req.tools.map((t) => ({
          type: "function",
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      }),
    });
    // xAI returns a function call whole in a single chunk. Take it from output_item.done, and fall back to the
    // final response.completed payload (which carries the full output) for any call not seen yet.
    const seen = new Set<string>();
    const toCall = (item: any): Delta | undefined => {
      if (item?.type !== "function_call") return undefined;
      const id = item.call_id ?? item.id ?? `grok_call_${seen.size}`;
      if (seen.has(id)) return undefined;
      seen.add(id);
      return { type: "tool_call", call: { id, name: item.name, args: parseArgs(item.arguments ?? "") } };
    };
    for await (const ev of sseJson(res)) {
      if (ev.type === "response.output_text.delta" && ev.delta) yield { type: "text", text: ev.delta };
      else if (ev.type === "response.output_item.done") {
        const d = toCall(ev.item);
        if (d) yield d;
      } else if (ev.type === "response.completed") {
        for (const item of ev.response?.output ?? []) {
          const d = toCall(item);
          if (d) yield d;
        }
      }
    }
  }
}

function toResponsesInput(messages: Message[]): unknown[] {
  const out: unknown[] = [];
  for (const m of messages) {
    if (m.role === "tool") out.push({ type: "function_call_output", call_id: m.toolCallId, output: m.content });
    else if (m.role === "assistant") {
      if (m.content) out.push({ role: "assistant", content: m.content });
      for (const c of m.toolCalls ?? []) {
        out.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.args) });
      }
    } else out.push({ role: "user", content: m.content });
  }
  return out;
}
