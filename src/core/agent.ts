import { randomUUID } from "node:crypto";
import type { AuditLog } from "./audit";
import { systemPrompt, type JobSpec } from "./jobspec";
import type { Tool } from "./tools";
import type { Message, ModelProvider, ToolCall } from "./types";

export type RunState = "running" | "waiting_approval" | "completed" | "max_steps" | "failed";

export type RunEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; callId: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; callId: string; name: string; result: unknown }
  | { type: "approval_required"; callId: string; name: string; args: Record<string, unknown> }
  | { type: "state"; state: RunState }
  | { type: "final"; text: string };

export interface AgentRunOptions {
  spec: JobSpec;
  provider: ModelProvider;
  tools: Map<string, Tool>;
  audit: AuditLog;
  task: string;
  id?: string;
}

interface Turn {
  calls: ToolCall[];
  results: Map<string, unknown>;
}

export class AgentRun {
  readonly id: string;
  readonly events: RunEvent[] = [];
  state: RunState = "running";
  finalAnswer = "";
  /** Calls waiting for a human decision, keyed by call id. */
  readonly pending = new Map<string, ToolCall>();

  private readonly listeners = new Set<(e: RunEvent) => void>();
  private readonly messages: Message[];
  private turn: Turn = { calls: [], results: new Map() };
  private steps = 0;

  constructor(private readonly opts: AgentRunOptions) {
    this.id = opts.id ?? randomUUID();
    this.messages = [{ role: "user", content: opts.task }];
  }

  subscribe(fn: (e: RunEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Runs until the task is done, a step limit is hit, or approval is needed. */
  async start(): Promise<void> {
    this.log({ actor: "system", event: "run_started", note: this.opts.task });
    await this.advance();
  }

  /** A human decides on a pending tool call; the run continues once all pending calls are decided. */
  async resume(callId: string, decision: "approved" | "rejected"): Promise<void> {
    // Check and claim synchronously (before any await) so a repeated or concurrent
    // decision on the same call can never run the tool twice or override a rejection.
    const call = this.pending.get(callId);
    if (this.state !== "waiting_approval" || !call) throw new Error(`no pending approval for call ${callId}`);
    this.pending.delete(callId);
    this.log({ actor: "human", event: "approval_decision", callId, tool: call.name, decision });
    const result =
      decision === "approved" ? await this.execute(call) : this.record(call, { error: "rejected_by_human" });
    this.turn.results.set(callId, result);
    if (this.pending.size === 0) {
      this.commitTurn();
      this.setState("running");
      await this.advance();
    }
  }

  private async advance(): Promise<void> {
    try {
      while (this.state === "running") {
        if (this.steps >= this.opts.spec.maxSteps) {
          this.finish("max_steps", `exceeded ${this.opts.spec.maxSteps} steps`);
          return;
        }
        this.steps++;
        const { text, calls } = await this.callModel();
        this.messages.push({ role: "assistant", content: text, toolCalls: calls });
        this.log({ actor: this.actor(), event: "model_turn", note: text });
        if (calls.length === 0) {
          this.finalAnswer = text;
          this.emit({ type: "final", text });
          this.finish("completed");
          return;
        }
        this.turn = { calls, results: new Map() };
        for (const call of calls) await this.dispatch(call);
        if (this.pending.size > 0) {
          this.setState("waiting_approval");
          return;
        }
        this.commitTurn();
      }
    } catch (err) {
      this.finish("failed", err instanceof Error ? err.message : String(err));
    }
  }

  private async callModel(): Promise<{ text: string; calls: ToolCall[] }> {
    const { spec, provider, tools } = this.opts;
    const offered = spec.allowedTools.flatMap((n) => (tools.has(n) ? [tools.get(n)!] : []));
    let text = "";
    const calls: ToolCall[] = [];
    const stream = provider.stream({
      system: systemPrompt(spec),
      messages: this.messages,
      tools: offered.map(({ name, description, parameters }) => ({ name, description, parameters })),
    });
    for await (const delta of stream) {
      if (delta.type === "text") {
        text += delta.text;
        this.emit({ type: "text", text: delta.text });
      } else {
        calls.push(delta.call);
      }
    }
    return { text, calls };
  }

  private async dispatch(call: ToolCall): Promise<void> {
    const { spec, tools } = this.opts;
    this.log({ actor: this.actor(), event: "tool_call", callId: call.id, tool: call.name, args: call.args });
    this.emit({ type: "tool_call", callId: call.id, name: call.name, args: call.args });
    if (!spec.allowedTools.includes(call.name) || !tools.has(call.name)) {
      this.log({ actor: "system", event: "tool_blocked", callId: call.id, tool: call.name, note: "not in allowlist" });
      this.turn.results.set(call.id, this.record(call, { error: "tool_not_allowed" }, false));
      return;
    }
    if (spec.approvalRequired.includes(call.name)) {
      this.pending.set(call.id, call);
      this.log({ actor: "system", event: "approval_requested", callId: call.id, tool: call.name, args: call.args });
      this.emit({ type: "approval_required", callId: call.id, name: call.name, args: call.args });
      return;
    }
    this.turn.results.set(call.id, await this.execute(call));
  }

  private async execute(call: ToolCall): Promise<unknown> {
    let result: unknown;
    try {
      result = await this.opts.tools.get(call.name)!.execute(call.args);
    } catch (err) {
      result = { error: err instanceof Error ? err.message : String(err) };
    }
    return this.record(call, result);
  }

  private record(call: ToolCall, result: unknown, audit = true): unknown {
    if (audit) {
      this.log({ actor: "tool", event: "tool_result", callId: call.id, tool: call.name, result });
    }
    this.emit({ type: "tool_result", callId: call.id, name: call.name, result });
    return result;
  }

  /** Feeds every result of the finished turn back to the model, in call order. */
  private commitTurn(): void {
    for (const call of this.turn.calls) {
      this.messages.push({
        role: "tool",
        toolCallId: call.id,
        content: JSON.stringify(this.turn.results.get(call.id)),
      });
    }
  }

  private finish(state: RunState, note?: string): void {
    this.setState(state);
    this.log({ actor: "system", event: "run_finished", note: note ?? state });
  }

  private setState(state: RunState): void {
    this.state = state;
    this.emit({ type: "state", state });
  }

  private actor(): string {
    return `model:${this.opts.provider.name}`;
  }

  private emit(e: RunEvent): void {
    this.events.push(e);
    for (const fn of this.listeners) fn(e);
  }

  private log(input: Parameters<AuditLog["append"]>[2]): void {
    this.opts.audit.append(this.id, this.steps, input);
  }
}
