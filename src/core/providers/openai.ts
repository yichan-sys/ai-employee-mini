import { parseArgs, requireEnv, sseJson } from "./http";
import type { Delta, Message, ModelProvider, ModelRequest } from "../types";

export interface OpenAICompatConfig {
  name: string;
  keyEnv: string;
  baseUrlEnv: string;
  defaultBaseUrl: string;
  modelEnv: string;
  defaultModel: string;
}

/**
 * Chat Completions with streaming + tool calls, for any vendor with an OpenAI-compatible endpoint
 * (base URL + key env + default model are configurable). NOT exercised live by CI; see tests/providers.test.ts.
 */
export class OpenAICompatProvider implements ModelProvider {
  readonly name: string;
  constructor(private readonly cfg: OpenAICompatConfig) {
    this.name = cfg.name;
  }

  async *stream(req: ModelRequest): AsyncIterable<Delta> {
    const base = (process.env[this.cfg.baseUrlEnv] ?? this.cfg.defaultBaseUrl).replace(/\/$/, "");
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${requireEnv(this.cfg.keyEnv)}` },
      body: JSON.stringify({
        model: process.env[this.cfg.modelEnv] ?? this.cfg.defaultModel,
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
        // Some compatible servers omit `index`: a chunk carrying an id/name starts a new call, otherwise it continues the last.
        const slot: number = tc.index ?? (tc.id || tc.function?.name ? partial.size : Math.max(partial.size - 1, 0));
        const cur = partial.get(slot) ?? { id: "", name: "", json: "" };
        cur.id ||= tc.id ?? "";
        cur.name ||= tc.function?.name ?? "";
        cur.json += tc.function?.arguments ?? "";
        partial.set(slot, cur);
      }
    }
    for (const [slot, t] of [...partial].sort((a, b) => a[0] - b[0])) {
      yield { type: "tool_call", call: { id: t.id || `${this.name}_call_${slot}`, name: t.name, args: parseArgs(t.json) } };
    }
  }
}

export class OpenAIProvider extends OpenAICompatProvider {
  constructor() {
    super({
      name: "openai",
      keyEnv: "OPENAI_API_KEY",
      baseUrlEnv: "OPENAI_BASE_URL",
      defaultBaseUrl: "https://api.openai.com/v1",
      modelEnv: "OPENAI_MODEL",
      defaultModel: "gpt-4o-mini",
    });
  }
}

/** Gemini via its documented OpenAI-compatible endpoint (function calling + streaming). */
export class GeminiProvider extends OpenAICompatProvider {
  constructor() {
    super({
      name: "gemini",
      keyEnv: "GEMINI_API_KEY",
      baseUrlEnv: "GEMINI_BASE_URL",
      defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      modelEnv: "GEMINI_MODEL",
      defaultModel: "gemini-3.8-flash",
    });
  }
}

/** Meta Model API (Muse), OpenAI-compatible Chat Completions. */
export class MuseProvider extends OpenAICompatProvider {
  constructor() {
    super({
      name: "muse",
      keyEnv: "MODEL_API_KEY",
      baseUrlEnv: "MUSE_BASE_URL",
      defaultBaseUrl: "https://api.meta.ai/v1",
      modelEnv: "MUSE_MODEL",
      defaultModel: "muse-spark-1.3",
    });
  }
}

export function toOpenAIMessages(messages: Message[]): unknown[] {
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
