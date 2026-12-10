import type { ModelProvider } from "../types";
import { AnthropicProvider } from "./anthropic";
import { GrokProvider } from "./grok";
import { MockProvider } from "./mock";
import { OllamaProvider } from "./ollama";
import { GeminiProvider, MuseProvider, OpenAIProvider } from "./openai";

export const PROVIDER_NAMES = ["mock", "mock-weak", "anthropic", "openai", "gemini", "grok", "muse", "ollama"] as const;

export function createProvider(name: string, opts: { mockDelayMs?: number } = {}): ModelProvider {
  switch (name) {
    case "mock":
    case "mock-weak":
      return new MockProvider(name, opts.mockDelayMs);
    case "anthropic":
      return new AnthropicProvider();
    case "openai":
      return new OpenAIProvider();
    case "gemini":
      return new GeminiProvider();
    case "grok":
      return new GrokProvider();
    case "muse":
      return new MuseProvider();
    case "ollama":
      return new OllamaProvider();
    default:
      throw new Error(`unknown provider "${name}" (available: ${PROVIDER_NAMES.join(", ")})`);
  }
}
