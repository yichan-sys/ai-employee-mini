export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface Message {
  role: "user" | "assistant" | "tool";
  content: string;
  /** assistant messages: tool calls proposed in this turn */
  toolCalls?: ToolCall[];
  /** tool messages: which call this answers */
  toolCallId?: string;
}

export type Delta =
  | { type: "text"; text: string }
  | { type: "tool_call"; call: ToolCall };

export interface ToolSchema {
  name: string;
  description: string;
  /** JSON Schema for the arguments */
  parameters: Record<string, unknown>;
}

export interface ModelRequest {
  system: string;
  messages: Message[];
  tools: ToolSchema[];
}

export interface ModelProvider {
  readonly name: string;
  stream(req: ModelRequest): AsyncIterable<Delta>;
}
