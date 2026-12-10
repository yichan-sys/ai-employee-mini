import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AgentRun } from "../src/core/agent";
import { AuditLog } from "../src/core/audit";
import { exampleJobSpec, type JobSpec } from "../src/core/jobspec";
import { MockProvider } from "../src/core/providers/mock";
import { createTools, readLedger } from "../src/core/tools";
import type { Delta, ModelProvider, ToolCall } from "../src/core/types";

const ordersPath = resolve(import.meta.dirname, "../fixtures/orders.json");

/** Replays a fixed list of model turns, one per stream() call; after that it answers "done". */
export class ScriptedProvider implements ModelProvider {
  readonly name = "scripted";
  calls = 0;
  constructor(private readonly turns: Delta[][]) {}
  async *stream(): AsyncIterable<Delta> {
    const turn = this.turns[this.calls++] ?? [{ type: "text", text: "done" } as Delta];
    yield* turn;
  }
}

export const call = (id: string, name: string, args: Record<string, unknown> = {}): Delta => ({
  type: "tool_call",
  call: { id, name, args } as ToolCall,
});

export function setup(opts: { provider?: ModelProvider; spec?: Partial<JobSpec>; task?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "aem-"));
  const ledgerPath = join(dir, "ledger.jsonl");
  const audit = new AuditLog(join(dir, "audit"));
  const run = new AgentRun({
    spec: { ...exampleJobSpec, ...opts.spec },
    provider: opts.provider ?? new MockProvider("mock"),
    tools: createTools({ ordersPath, ledgerPath }),
    audit,
    task: opts.task ?? "ORD-1001 商品瑕疵,請退款",
  });
  return { run, audit, ledger: () => readLedger(ledgerPath), dir };
}
