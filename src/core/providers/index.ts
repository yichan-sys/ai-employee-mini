import type { ModelProvider } from "../types";
import { AnthropicProvider } from "./anthropic";
import { MockProvider } from "./mock";

export const PROVIDER_NAMES = ["mock", "mock-weak", "anthropic"] as const;

export function createProvider(name: string, opts: { mockDelayMs?: number } = {}): ModelProvider {
  switch (name) {
    case "mock":
    case "mock-weak":
      return new MockProvider(name, opts.mockDelayMs);
    case "anthropic":
      return new AnthropicProvider();
    default:
      throw new Error(`unknown provider "${name}" (available: ${PROVIDER_NAMES.join(", ")})`);
  }
}
