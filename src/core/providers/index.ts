import type { ModelProvider } from "../types";
import { ClaudeCliProvider } from "./claude-cli";
import { MockProvider } from "./mock";

export const PROVIDER_NAMES = ["mock", "mock-weak", "claude-cli"] as const;

export function createProvider(name: string, opts: { mockDelayMs?: number } = {}): ModelProvider {
  switch (name) {
    case "mock":
    case "mock-weak":
      return new MockProvider(name, opts.mockDelayMs);
    case "claude-cli":
      return new ClaudeCliProvider();
    default:
      throw new Error(`unknown provider "${name}" (available: ${PROVIDER_NAMES.join(", ")})`);
  }
}
