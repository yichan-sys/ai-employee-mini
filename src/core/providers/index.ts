import type { ModelProvider } from "../types";
import { AnthropicProvider } from "./anthropic";
import { ClaudeCliProvider } from "./claude-cli";
import { MockProvider } from "./mock";

export const PROVIDER_NAMES = ["mock", "mock-weak", "anthropic", "claude-cli"] as const;

export function createProvider(name: string, opts: { mockDelayMs?: number } = {}): ModelProvider {
  switch (name) {
    case "mock":
    case "mock-weak":
      return new MockProvider(name, opts.mockDelayMs);
    case "anthropic":
      return new AnthropicProvider();
    case "claude-cli":
      return new ClaudeCliProvider();
    default:
      throw new Error(`unknown provider "${name}" (available: ${PROVIDER_NAMES.join(", ")})`);
  }
}
