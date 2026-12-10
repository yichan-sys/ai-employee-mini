import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Delta, Message, ModelProvider, ModelRequest, ToolCall, ToolSchema } from "../types";

/**
 * Real model through the local `claude` CLI in print mode (`claude -p`), for live verification
 * without an API key. NOT exercised by `npm test` / CI (the unit tests inject a fake runner).
 *
 * The CLI only gives plain text, so the tool-use protocol is done in the prompt: the model must
 * answer with one JSON object, `{"tool_calls":[...]}` or `{"final":"..."}`.
 *
 * Streaming: the CLI is called once per turn and the answer is parsed as a whole, so the final
 * text is emitted as ONE text delta (no incremental streaming).
 */

/** Runs one CLI call: gets the full prompt, returns the raw model text. Injectable for tests. */
export type CliRunner = (prompt: string) => Promise<string>;

export type Parsed = { kind: "tool_calls"; calls: Array<{ name: string; args: Record<string, unknown> }> } | { kind: "final"; text: string };

const PROTOCOL = [
  "你是一個純文字模型:不要使用任何內建工具、不要讀寫檔案、不要執行指令。",
  "你只能透過下面定義的「工具」與外界互動,而且每次回覆必須只輸出「一個」JSON 物件,不要任何其他文字、不要 markdown code fence。",
  '需要呼叫工具時輸出:{"tool_calls":[{"name":"<工具名>","args":{...}}]}',
  '可以直接回答使用者(不需要工具,或已取得足夠資訊)時輸出:{"final":"<給使用者的完整回覆>"}',
  "工具執行結果會在下一輪以 [tool_result] 形式提供給你。只能呼叫「可用工具」清單內的工具。",
  "「對話紀錄」是到目前為止的完整過程:請接著最後一則訊息往下做,不要重新開始,也不要向使用者索取對話紀錄裡已經有的資訊;工具結果已足夠時,就用 final 向使用者回報最終結果。",
].join("\n");

export const CORRECTION =
  '注意:你上一則回覆不是合法的單一 JSON 物件。請只輸出 {"tool_calls":[{"name":"...","args":{...}}]} 或 {"final":"..."},不要任何其他文字。';

function renderTool(t: ToolSchema): string {
  return `- ${t.name}: ${t.description}\n  參數 JSON schema: ${JSON.stringify(t.parameters)}`;
}

function renderMessages(messages: Message[]): string {
  const nameById = new Map<string, string>();
  for (const m of messages) for (const c of m.toolCalls ?? []) nameById.set(c.id, c.name);
  return messages
    .map((m) => {
      if (m.role === "user") return `[user]\n${m.content}`;
      if (m.role === "tool") return `[tool_result ${nameById.get(m.toolCallId ?? "") ?? "unknown"}]\n${m.content}`;
      const out = m.toolCalls?.length
        ? JSON.stringify({ tool_calls: m.toolCalls.map((c) => ({ name: c.name, args: c.args })) })
        : JSON.stringify({ final: m.content });
      return `[assistant]\n${out}`;
    })
    .join("\n\n");
}

export function renderPrompt(req: ModelRequest): string {
  return [
    PROTOCOL,
    `# 角色與規則\n${req.system}`,
    `# 可用工具\n${req.tools.length ? req.tools.map(renderTool).join("\n") : "(無)"}`,
    `# 對話紀錄\n${renderMessages(req.messages)}`,
    "# 現在輪到你\n只輸出一個 JSON 物件。",
  ].join("\n\n");
}

/** Yields every balanced `{...}` span (string/escape aware) in order of appearance. */
function* balancedObjects(text: string): Generator<string> {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        yield text.slice(start, i + 1);
        break;
      }
    }
  }
}

function shape(v: unknown): Parsed | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.final === "string") return { kind: "final", text: o.final };
  if (Array.isArray(o.tool_calls) && o.tool_calls.length > 0) {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    for (const c of o.tool_calls) {
      const cc = c as { name?: unknown; args?: unknown };
      if (typeof cc?.name !== "string" || !cc.name) return undefined;
      const args = cc.args ?? {};
      if (typeof args !== "object" || Array.isArray(args) || args === null) return undefined;
      calls.push({ name: cc.name, args: args as Record<string, unknown> });
    }
    return { kind: "tool_calls", calls };
  }
  return undefined;
}

/** Extracts the first balanced JSON object that matches the protocol; undefined if none does. */
export function parseModelOutput(text: string): Parsed | undefined {
  for (const candidate of balancedObjects(text)) {
    try {
      const parsed = shape(JSON.parse(candidate));
      if (parsed) return parsed;
    } catch {
      /* not JSON, try the next object */
    }
  }
  return undefined;
}

export interface ClaudeCliOptions {
  runner?: CliRunner;
  model?: string;
  bin?: string;
  timeoutMs?: number;
}

export class ClaudeCliProvider implements ModelProvider {
  readonly name = "claude-cli";
  /** Model id the CLI reported on the most recent call (from its JSON output). */
  lastModel?: string;
  private readonly runner: CliRunner;

  constructor(private readonly opts: ClaudeCliOptions = {}) {
    this.runner = opts.runner ?? ((prompt) => this.spawnCli(prompt));
  }

  async *stream(req: ModelRequest): AsyncIterable<Delta> {
    const prompt = renderPrompt(req);
    let raw = await this.runner(prompt);
    let parsed = parseModelOutput(raw);
    if (!parsed) {
      raw = await this.runner(`${prompt}\n\n${CORRECTION}`);
      parsed = parseModelOutput(raw);
    }
    if (!parsed) throw new Error(`claude-cli: model output is not valid protocol JSON after one retry: ${raw.slice(0, 200)}`);
    if (parsed.kind === "final") {
      yield { type: "text", text: parsed.text };
      return;
    }
    const base = req.messages.filter((m) => m.role === "assistant").length + 1;
    for (const [i, c] of parsed.calls.entries()) {
      const call: ToolCall = { id: `call_${base}_${i + 1}`, name: c.name, args: c.args };
      yield { type: "tool_call", call };
    }
  }

  private spawnCli(prompt: string): Promise<string> {
    const bin = this.opts.bin ?? process.env.CLAUDE_CLI_BIN ?? "claude";
    const model = this.opts.model ?? process.env.CLAUDE_CLI_MODEL ?? "haiku";
    const timeoutMs = this.opts.timeoutMs ?? Number(process.env.CLAUDE_CLI_TIMEOUT_MS ?? 120_000);
    // Pure text model: all built-in tools off (--tools ""), anything that would prompt is denied,
    // no user/project customizations (--safe-mode), no MCP, no skills, nothing saved to disk.
    const args = [
      "-p",
      "--model", model,
      "--tools", "",
      "--permission-mode", "dontAsk",
      "--permission-prompts", "none",
      "--safe-mode",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--output-format", "json",
      "--system-prompt", "You are a pure text model. Follow the output format requested in the user message exactly.",
    ];
    const cwd = mkdtempSync(join(tmpdir(), "aem-claude-cli-"));
    return new Promise<string>((resolve, reject) => {
      const done = (fn: () => void) => {
        rmSync(cwd, { recursive: true, force: true });
        fn();
      };
      const child = spawn(bin, args, { cwd, stdio: ["pipe", "pipe", "pipe"], timeout: timeoutMs, killSignal: "SIGKILL" });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e) => done(() => reject(new Error(`claude-cli: cannot run "${bin}": ${e.message}`))));
      child.on("close", (code, signal) =>
        done(() => {
          if (signal) return reject(new Error(`claude-cli: killed by ${signal} (timeout ${timeoutMs}ms?)`));
          let res: { result?: unknown; is_error?: boolean; modelUsage?: Record<string, unknown> } | undefined;
          try {
            res = JSON.parse(out);
          } catch {
            /* handled below */
          }
          if (code !== 0 || !res || res.is_error || typeof res.result !== "string") {
            return reject(new Error(`claude-cli: exit ${code}: ${(typeof res?.result === "string" ? res.result : err || out).slice(0, 300)}`));
          }
          this.lastModel = Object.keys(res.modelUsage ?? {})[0] ?? this.lastModel;
          resolve(res.result);
        }),
      );
      child.stdin.on("error", () => {});
      child.stdin.end(prompt);
    });
  }
}
