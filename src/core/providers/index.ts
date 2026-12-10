import type { ModelProvider } from "../types";
import { AnthropicProvider } from "./anthropic";
import { MockProvider } from "./mock";
import { OllamaProvider } from "./ollama";
import { OpenAIProvider } from "./openai";

export const PROVIDER_NAMES = ["mock", "mock-weak", "anthropic", "openai", "ollama"] as const;

export function createProvider(name: string, opts: { mockDelayMs?: number } = {}): ModelProvider {
  switch (name) {
    case "mock":
    case "mock-weak":
      return new MockProvider(name, opts.mockDelayMs);
    case "anthropic":
      return new AnthropicProvider();
    case "openai":
      return new OpenAIProvider();
    case "ollama":
      return new OllamaProvider();
    default:
      throw new Error(`unknown provider "${name}" (available: ${PROVIDER_NAMES.join(", ")})`);
  }
}
