import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { AgentRun, type RunEvent } from "../core/agent";
import { AuditLog } from "../core/audit";
import { exampleJobSpec, validateJobSpec, type JobSpec } from "../core/jobspec";
import { createProvider } from "../core/providers";
import { createTools, readLedger } from "../core/tools";

export interface AppConfig {
  dataDir: string;
  ordersPath: string;
  publicDir: string;
  /** Provider used when a run request does not name one. */
  defaultProvider: string;
  mockDelayMs: number;
  version: string;
  /** Makes /health fail; used to demonstrate deploy rollback. */
  forceUnhealthy: boolean;
}

interface Employee {
  id: string;
  spec: JobSpec;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createApp(config: AppConfig): Server {
  mkdirSync(config.dataDir, { recursive: true });
  const audit = new AuditLog(join(config.dataDir, "audit"));
  const ledgerPath = join(config.dataDir, "ledger.jsonl");
  const employeesPath = join(config.dataDir, "employees.json");
  const tools = createTools({ ordersPath: config.ordersPath, ledgerPath });
  const runs = new Map<string, AgentRun>();

  const loadEmployees = (): Employee[] =>
    existsSync(employeesPath) ? JSON.parse(readFileSync(employeesPath, "utf8")) : [];

  function json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  }

  async function readBody(req: IncomingMessage): Promise<any> {
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 100_000) throw new HttpError(413, "body too large");
    }
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      throw new HttpError(400, "invalid JSON");
    }
  }

  const getRun = (id: string): AgentRun => {
    const run = runs.get(id);
    if (!run) throw new HttpError(404, "run not found");
    return run;
  };

  const runView = (run: AgentRun) => ({
    id: run.id,
    state: run.state,
    finalAnswer: run.finalAnswer,
    pending: [...run.pending.values()],
  });

  function streamEvents(req: IncomingMessage, res: ServerResponse, run: AgentRun): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (e: RunEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    run.events.forEach(send);
    const unsubscribe = run.subscribe(send);
    req.on("close", unsubscribe);
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";
    let m: RegExpMatchArray | null;

    if (path === "/health") {
      return config.forceUnhealthy
        ? json(res, 503, { status: "unhealthy", version: config.version })
        : json(res, 200, { status: "ok", version: config.version });
    }
    if (method === "GET" && path === "/api/template") return json(res, 200, exampleJobSpec);
    if (method === "GET" && path === "/api/tools") {
      return json(res, 200, [...tools.values()].map((t) => ({ name: t.name, description: t.description })));
    }
    if (method === "GET" && path === "/api/employees") return json(res, 200, loadEmployees());
    if (method === "POST" && path === "/api/employees") {
      let spec: JobSpec;
      try {
        spec = validateJobSpec(await readBody(req));
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(400, (err as Error).message);
      }
      const employee: Employee = { id: randomUUID(), spec };
      writeFileSync(employeesPath, JSON.stringify([...loadEmployees(), employee], null, 2));
      return json(res, 201, employee);
    }
    if (method === "POST" && (m = path.match(/^\/api\/employees\/([\w-]+)\/runs$/))) {
      const employee = loadEmployees().find((e) => e.id === m![1]);
      if (!employee) throw new HttpError(404, "employee not found");
      const body = await readBody(req);
      if (typeof body.task !== "string" || !body.task.trim()) throw new HttpError(400, "task is required");
      let provider;
      try {
        provider = createProvider(body.provider ?? config.defaultProvider, { mockDelayMs: config.mockDelayMs });
      } catch (err) {
        throw new HttpError(400, (err as Error).message);
      }
      const run = new AgentRun({ spec: employee.spec, provider, tools, audit, task: body.task });
      runs.set(run.id, run);
      void run.start();
      return json(res, 202, runView(run));
    }
    if ((m = path.match(/^\/api\/runs\/([\w-]+)(\/events|\/log|\/approvals\/([\w-]+))?$/))) {
      const run = getRun(m[1]);
      if (method === "GET" && !m[2]) return json(res, 200, runView(run));
      if (method === "GET" && m[2] === "/events") return streamEvents(req, res, run);
      if (method === "GET" && m[2] === "/log") return json(res, 200, audit.read(run.id));
      if (method === "POST" && m[3]) {
        const { decision } = await readBody(req);
        if (decision !== "approved" && decision !== "rejected") throw new HttpError(400, "decision must be approved|rejected");
        try {
          await run.resume(m[3], decision);
        } catch (err) {
          throw new HttpError(409, (err as Error).message);
        }
        return json(res, 200, runView(run));
      }
    }
    if (method === "GET" && path === "/api/ledger") return json(res, 200, readLedger(ledgerPath));
    if (method === "GET") return serveStatic(path, res);
    throw new HttpError(404, "not found");
  }

  function serveStatic(path: string, res: ServerResponse): void {
    const rel = normalize(path === "/" ? "index.html" : path).replace(/^([/\\]|\.\.)+/, "");
    const file = join(config.publicDir, rel);
    if (!file.startsWith(config.publicDir) || !existsSync(file)) throw new HttpError(404, "not found");
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  }

  return createServer((req, res) => {
    route(req, res).catch((err) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) json(res, status, { error: err instanceof Error ? err.message : "internal error" });
    });
  });
}
