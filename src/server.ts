import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createApp } from "./app.ts";
import { liveSources } from "./sources.ts";
import { Store } from "./store.ts";

const extraHosts = (process.env.HINDCAST_OFFICIAL_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean);
const store = new Store(process.env.HINDCAST_STORE ?? "data/predictions.jsonl");
const handle = createApp(liveSources(extraHosts), store);
const minerYaml = readFileSync(new URL("../hindcast.yaml", import.meta.url));
const token = process.env.HINDCAST_WRITE_TOKEN ?? "";

const LIMIT_PER_MINUTE = Number(process.env.HINDCAST_LIMIT_PER_MINUTE ?? 240);
const hits = new Map<string, { count: number; reset: number }>();

function allowed(ip: string): boolean {
  const now = Date.now();
  const hit = hits.get(ip);
  if (!hit || hit.reset < now) {
    if (hits.size > 10_000) hits.clear();
    hits.set(ip, { count: 1, reset: now + 60_000 });
    return true;
  }
  return ++hit.count <= LIMIT_PER_MINUTE;
}

/** With no token configured anyone may write; set one before exposing the store to the public. */
function authorised(req: IncomingMessage): boolean {
  if (!token) return true;
  const sent = Buffer.from(req.headers.authorization ?? "");
  const want = Buffer.from(`Bearer ${token}`);
  return sent.length === want.length && timingSafeEqual(sent, want);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 200_000) throw new Error("too_large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
}

/** One line a request, so a question the node asked can be read back. The query is cut and kept on one line. */
function logged(req: IncomingMessage, res: ServerResponse): void {
  const started = Date.now();
  res.on("finish", () => {
    const [route = "", query = ""] = (req.url ?? "/").split(/\?(.*)/s);
    if (route === "/health") return;
    const ip = String(req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",")[0]!.trim();
    const asked = [...new URLSearchParams(query)].map(([k, v]) => `${k}=${v}`).join("&");
    console.log(`${new Date().toISOString()} ${req.method} ${route} query=${JSON.stringify(asked.slice(0, 2500))} status=${res.statusCode} ms=${Date.now() - started} ip=${ip}`);
  });
}

const server = createServer(async (req, res) => {
  logged(req, res);
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  try {
    const url = new URL(req.url ?? "/", "http://hindcast");
    const method = req.method ?? "GET";
    if (url.pathname === "/health") return send(200, { status: "ok" });
    if (url.pathname === "/hindcast.yaml") {
      res.writeHead(200, { "content-type": "application/yaml" });
      return res.end(minerYaml);
    }
    const ip = String(req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",")[0]!.trim();
    if (!allowed(ip)) return send(429, { error: "rate_limited" });
    let body: unknown;
    if (method === "POST") {
      try {
        body = await readBody(req);
      } catch {
        return send(400, { error: "bad_body", message: "send JSON of at most 200 kB" });
      }
    }
    const reply = await handle({ method, path: url.pathname, query: url.searchParams, body, authorised: authorised(req) });
    send(reply.status, reply.body);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(500, { error: "internal_error" });
  }
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, process.env.HOST ?? "0.0.0.0", () => console.log(`hindcast listening on ${port}`));
