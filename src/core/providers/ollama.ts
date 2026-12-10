import { ndjson } from "./http";
import type { Delta, Message, ModelProvider, ModelRequest } from "../types";

/** Local Ollama /api/chat (NDJSON stream). NOT exercised by CI (needs a local Ollama server). */
export class OllamaProvider implements ModelProvider {
  readonly name = "ollama";

  async *stream(req: ModelRequest): AsyncIterable<Delta> {
    const host = process.env.OLLAMA_HOST ?? "http://localhost:11434";
    const res = await fetch(`${host}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.OLLAMA_MODEL ?? "llama3.1",
        stream: true,
        messages: [{ role: "system", content: req.system }, ...toOllamaMessages(req.messages)],
        tools: req.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
        })),
      }),
    });
    let n = 0;
    for await (const ev of ndjson(res)) {
      if (ev.message?.content) yield { type: "text", text: ev.message.content };
      for (const tc of ev.message?.tool_calls ?? []) {
        // Ollama does not assign call ids, so make one.
        const call = { id: `ollama_${++n}`, name: tc.function.name, args: tc.function.arguments ?? {} };
        yield { type: "tool_call", call };
      }
    }
  }
}

function toOllamaMessages(messages: Message[]): unknown[] {
  return messages.map((m) => {
    if (m.role === "tool") return { role: "tool", content: m.content };
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: m.content,
        tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.args } })),
      };
    }
    return { role: m.role, content: m.content };
  });
}
