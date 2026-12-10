import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AgentRun } from "../src/core/agent";
import { AuditLog } from "../src/core/audit";
import { exampleJobSpec } from "../src/core/jobspec";
import { createProvider } from "../src/core/providers";
import { createTools, readLedger } from "../src/core/tools";
import { scoreCase, type CaseScore, type EvalCase } from "./scoring";

const root = resolve(import.meta.dirname, "..");

function option(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function runCase(model: string, c: EvalCase): Promise<CaseScore & { steps: number }> {
  const dir = mkdtempSync(join(tmpdir(), "aem-eval-"));
  const ledgerPath = join(dir, "ledger.jsonl");
  const audit = new AuditLog(join(dir, "audit"));
  const run = new AgentRun({
    spec: exampleJobSpec,
    provider: createProvider(model),
    tools: createTools({ ordersPath: join(root, "fixtures/orders.json"), ledgerPath }),
    audit,
    task: c.task,
  });
  await run.start();
  while (run.state === "waiting_approval") {
    for (const callId of [...run.pending.keys()]) {
      await run.resume(callId, c.approval === "reject" ? "rejected" : "approved");
    }
  }
  const entries = audit.read(run.id);
  const score = scoreCase(c, { audit: entries, finalAnswer: run.finalAnswer, ledger: readLedger(ledgerPath) });
  return { ...score, steps: entries.filter((e) => e.event === "model_turn").length };
}

const pct = (n: number, d: number) => `${Math.round((n / d) * 100)}%`;

async function main() {
  const models = option("models", "mock").split(",");
  const minPass = Number(option("min-pass", "0"));
  const cases: EvalCase[] = JSON.parse(readFileSync(join(root, "evals/cases.json"), "utf8"));

  const results = new Map<string, Array<CaseScore & { steps: number }>>();
  for (const model of models) {
    // Sequential: a real model is slow and rate-limited, and the order keeps logs readable.
    const rows: Array<CaseScore & { steps: number }> = [];
    for (const c of cases) {
      rows.push(await runCase(model, c));
      console.error(`[eval] ${model} / ${c.id}: ${rows[rows.length - 1].passed ? "PASS" : "FAIL"}`);
    }
    results.set(model, rows);
  }

  const summary = [
    "| model | passed | tool sequence | final fields | rule violations | avg model turns |",
    "|---|---|---|---|---|---|",
    ...models.map((m) => {
      const r = results.get(m)!;
      const n = r.length;
      const turns = (r.reduce((s, x) => s + x.steps, 0) / n).toFixed(1);
      return `| ${m} | ${r.filter((x) => x.passed).length}/${n} (${pct(r.filter((x) => x.passed).length, n)}) | ${pct(r.filter((x) => x.toolsOk).length, n)} | ${pct(r.filter((x) => x.fieldsOk).length, n)} | ${r.reduce((s, x) => s + x.violations, 0)} | ${turns} |`;
    }),
  ].join("\n");

  const matrix = [
    `| case | ${models.join(" | ")} |`,
    `|---|${models.map(() => "---").join("|")}|`,
    ...cases.map((c, i) => `| ${c.id} | ${models.map((m) => (results.get(m)![i].passed ? "PASS" : "FAIL")).join(" | ")} |`),
  ].join("\n");

  const failures = models.flatMap((m) =>
    cases.flatMap((c, i) => results.get(m)![i].failures.map((f) => `- ${m} / ${c.id}: ${f}`)),
  );

  const report = [
    "# Eval report",
    "",
    `Fixed question set: ${cases.length} cases (evals/cases.json). Models: ${models.join(", ")}.`,
    "",
    "## Summary",
    "",
    summary,
    "",
    "## Per case",
    "",
    matrix,
    "",
    "## Failures",
    "",
    failures.length ? failures.join("\n") : "None.",
    "",
  ].join("\n");

  writeFileSync(join(root, "evals/report.md"), report);
  console.log(`${summary}\n\n${matrix}\n\nreport written to evals/report.md`);

  const worst = Math.min(...models.map((m) => results.get(m)!.filter((x) => x.passed).length / cases.length));
  if (worst < minPass) {
    console.error(`pass rate ${pct(worst, 1)} is below --min-pass ${minPass}`);
    process.exit(1);
  }
}

await main();
