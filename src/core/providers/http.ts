/** Shared helpers for the real HTTP providers. Keys are read from env and never logged. */

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

async function* lines(res: Response): AsyncIterable<string> {
  if (!res.ok || !res.body) {
    // Request headers (and so the key) are never echoed; an error body is safe to show.
    throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      yield buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
    }
  }
  if (buf) yield buf;
}

/** Yields the parsed JSON of each `data:` line of a server-sent-events response. */
export async function* sseJson(res: Response): AsyncIterable<any> {
  for await (const line of lines(res)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data && data !== "[DONE]") yield JSON.parse(data);
  }
}

/** Yields the parsed JSON of each line of an NDJSON response. */
export async function* ndjson(res: Response): AsyncIterable<any> {
  for await (const line of lines(res)) if (line.trim()) yield JSON.parse(line);
}

export function parseArgs(json: string): Record<string, unknown> {
  return json ? JSON.parse(json) : {};
}
