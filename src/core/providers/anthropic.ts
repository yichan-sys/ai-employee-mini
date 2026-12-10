import { parseArgs, requireEnv, sseJson } from "./http";
import type { Delta, Message, ModelProvider, ModelRequest } from "../types";

/** Messages API with streaming + tool use. NOT exercised by CI (needs ANTHROPIC_API_KEY). */
export class AnthropicProvider implements ModelProvider {
  readonly name = "anthropic";

  async *stream(req: ModelRequest): AsyncIterable<Delta> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": requireEnv("ANTHROPIC_API_KEY"),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-5",
        max_tokens: 1024,
        stream: true,
        system: req.system,
        messages: toAnthropicMessages(req.messages),
        tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
      }),
    });
    let tool: { id: string; name: string; json: string } | undefined;
    for await (const ev of sseJson(res)) {
      if (ev.type === "content_block_start" && ev.content_block.type === "tool_use") {
        tool = { id: ev.content_block.id, name: ev.content_block.name, json: "" };
      } else if (ev.type === "content_block_delta") {
        if (ev.delta.type === "text_delta") yield { type: "text", text: ev.delta.text };
        else if (ev.delta.type === "input_json_delta" && tool) tool.json += ev.delta.partial_json;
      } else if (ev.type === "content_block_stop" && tool) {
        yield { type: "tool_call", call: { id: tool.id, name: tool.name, args: parseArgs(tool.json) } };
        tool = undefined;
      }
    }
  }
}

function toAnthropicMessages(messages: Message[]): unknown[] {
  const out: Array<{ role: string; content: unknown[] }> = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: [{ type: "text", text: m.content }] });
    } else if (m.role === "assistant") {
      const content: unknown[] = m.content ? [{ type: "text", text: m.content }] : [];
      for (const c of m.toolCalls ?? []) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      out.push({ role: "assistant", content });
    } else {
      const block = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content };
      const prev = out[out.length - 1];
      // All results of one turn go into a single user message.
      if (prev?.role === "user" && (prev.content[0] as any)?.type === "tool_result") prev.content.push(block);
      else out.push({ role: "user", content: [block] });
    }
  }
  return out;
}
