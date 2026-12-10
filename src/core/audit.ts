import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type AuditEvent =
  | "run_started"
  | "model_turn"
  | "tool_call"
  | "tool_blocked"
  | "approval_requested"
  | "approval_decision"
  | "tool_result"
  | "run_finished";

export interface AuditEntry {
  ts: string;
  runId: string;
  step: number;
  /** e.g. "model:mock", "human", "system" */
  actor: string;
  event: AuditEvent;
  callId?: string;
  tool?: string;
  args?: unknown;
  result?: unknown;
  decision?: "approved" | "rejected";
  note?: string;
}

export type AuditInput = Omit<AuditEntry, "ts" | "runId" | "step">;

/** Append-only JSONL, one file per run. Entries are never rewritten. */
export class AuditLog {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private file(runId: string): string {
    if (!/^[\w-]+$/.test(runId)) throw new Error("invalid run id");
    return join(this.dir, `${runId}.jsonl`);
  }

  append(runId: string, step: number, input: AuditInput): AuditEntry {
    const entry: AuditEntry = { ts: new Date().toISOString(), runId, step, ...input };
    appendFileSync(this.file(runId), JSON.stringify(entry) + "\n");
    return entry;
  }

  read(runId: string): AuditEntry[] {
    const file = this.file(runId);
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  }
}
