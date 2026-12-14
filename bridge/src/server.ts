// HTTP/JSON server for AgentFence Studio — routes are PRD §8 one to one.
// Listens on 127.0.0.1 by default; CORS only for the Studio origins in config.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { ChannelError } from "./channel.ts";
import type { BridgeConfig } from "./config.ts";
import { evalReport, evidenceBundle } from "./evidence.ts";
import { runLlmAgent } from "./llm.ts";
import { runLlmOnQnx } from "./llm_qnx.ts";
import { Target } from "./target.ts";

const MAX_BODY = 64 * 1024;

type Handler = (body: Record<string, unknown>, url: URL) => Promise<unknown>;

function send(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.method === "GET" || req.method === "HEAD") return {};
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new ChannelError(413, "request body too large");
    chunks.push(c as Buffer);
  }
  // A-03: every POST must say JSON, even with an empty body, so a cross-site "simple"
  // request (text/plain or no body) can never reach a handler.
  const ct = req.headers["content-type"] ?? "";
  if (!ct.includes("application/json")) throw new ChannelError(415, "Content-Type must be application/json");
  if (!size) return {};
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new ChannelError(400, "body must be a JSON object");
  }
}

export interface Bridge {
  server: Server;
  target: Target;
  url: string;
  close(): Promise<void>;
}

export async function startBridge(cfg: BridgeConfig): Promise<Bridge> {
  const target = new Target(cfg);
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  // One real-LLM run at a time: its inbox read and its call belong together.
  let llmBusy = false;

  const routes: Record<string, Handler> = {
    "GET /api/health": () => target.health(),
    "GET /api/status": () => target.status(),
    "GET /api/events": async (_b, url) => target.listEvents(Number(url.searchParams.get("limit") ?? 50) || 50),
    "POST /api/agent/call": (b) => target.call(b as never),
    "POST /api/inbox/deliver": (b) => target.inbox(b.source as never, b.text as string, str(b.item_id)),
    "POST /api/agent/suite": (b) =>
      target.suite(b.iterations as number | undefined, Array.isArray(b.scenarios) ? (b.scenarios as string[]) : undefined),
    "GET /api/taint": async () => ({ agents: await target.taint() }),
    "POST /api/operator/ack": (b) => target.ack(b.event_id as string),
    "POST /api/operator/clear-taint": (b) => target.clearTaint(b.pid as number),
    "POST /api/vecdb/search": (b) =>
      target.search(b.query as string, (b.vault as never) ?? "all", (b.top_k as number | undefined) ?? 5),
    "POST /api/vecdb/upsert": (b) => target.upsert(b.label as string, b.text as string, b.vault as never, b.category as string),
    "GET /api/eval": async () => {
      const r = await evalReport(cfg.evidenceDir);
      if (!r) throw new ChannelError(404, "eval not run yet (evidence/eval_report.json)");
      return r;
    },
    "GET /api/policy": () => target.policy(),
    "GET /api/evidence": () => evidenceBundle(cfg.evidenceDir),
    "POST /api/demo/reset": () => target.reset(),
    "POST /api/agent/llm": async (b) => {
      if (llmBusy) throw new ChannelError(409, "a real-LLM run is already in progress");
      llmBusy = true;
      try {
        return await runLlmAgent(target, cfg.llm, b);
      } finally {
        llmBusy = false;
      }
    },
    // Scenario 6b: the model runs on QNX (llama.cpp as llm_t); same one-run-at-a-time rule.
    "POST /api/agent/llm_qnx": async (b) => {
      if (llmBusy) throw new ChannelError(409, "a real-LLM run is already in progress");
      llmBusy = true;
      try {
        return await runLlmOnQnx(target, cfg.llmQnx, b);
      } finally {
        llmBusy = false;
      }
    },
  };

  // A-03: the bridge drives real hardware and operator actions, without its own login, so
  // only loopback Host names and the configured Studio origins may reach a handler (no CSRF
  // from another page, no DNS rebinding).
  const hostOk = (h: string | undefined) => {
    if (!h) return false;
    const name = h.replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1").toLowerCase();
    return name === "localhost" || name === "127.0.0.1" || name === "::1" || name === cfg.host;
  };

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && cfg.allowOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      // Chrome Private Network Access: lets the Vercel-hosted Studio reach a local bridge.
      res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(origin && cfg.allowOrigins.includes(origin) ? 204 : 403).end();
      return;
    }
    const url = new URL(req.url ?? "/", "http://bridge.local");
    const handler = routes[`${req.method} ${url.pathname}`];
    const started = Date.now();
    try {
      if (!hostOk(req.headers.host)) throw new ChannelError(403, "Host not allowed (loopback only)");
      if (origin && !cfg.allowOrigins.includes(origin)) throw new ChannelError(403, `Origin ${origin} not allowed`);
      if (!handler) throw new ChannelError(404, `no route ${req.method} ${url.pathname}`);
      const body = await readBody(req);
      send(res, 200, await handler(body, url));
    } catch (e) {
      const status = e instanceof ChannelError ? e.status : 500;
      const message = e instanceof Error ? e.message : String(e);
      send(res, status, { error: message, status });
      if (status >= 500) console.error(`[bridge] ${req.method} ${url.pathname} -> ${status}: ${message}`);
    } finally {
      if (process.env.BRIDGE_LOG === "1") console.log(`[bridge] ${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.port, cfg.host, () => resolve());
  });
  const { port } = server.address() as AddressInfo;

  return {
    server,
    target,
    url: `http://${cfg.host}:${port}`,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await target.close();
    },
  };
}
