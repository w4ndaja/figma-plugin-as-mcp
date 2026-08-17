import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  PROTOCOL_VERSION,
  encode,
  decode,
  type BridgeMessage,
  type RegisteredMessage,
  type RegisterMessage,
  type RequestMessage,
  type ResultMessage,
} from "@figma-free-mcp/contracts";

// ponytail: transport is HTTP long-poll, not WebSocket — Figma's plugin sandbox
// has no `WebSocket` global (only fetch). /next holds until a command is queued.

const LONGPOLL_MS = 20_000;

export type BridgeDispatch = {
  dispatch(requestId: string, tool: string, params: unknown, confirm: boolean): Promise<unknown>;
};

/**
 * Optional extra surface mounted on the bridge's loopback HTTP server — e.g.
 * the single-owner harness memory store (`/memory/*`, see memory-http.ts).
 * Returning null means "not mine": the host answers 404 as before.
 */
export interface MemoryHttpService {
  handle(
    method: string,
    path: string,
    body: string,
  ): Promise<{ status: number; body: unknown } | null>;
}

type Pending = {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type Waiter = { res: ServerResponse; timer: ReturnType<typeof setTimeout> };

export class BridgeHost {
  private http: Server | null = null;
  private peer: { id: string } | null = null;
  private pending = new Map<string, Pending>();
  private queue: RequestMessage[] = [];
  private waiters: Waiter[] = [];
  onPeerChange: (connected: boolean) => void = () => {};

  constructor(
    private port: number,
    private timeoutMs = 15_000,
    private readonly memory?: MemoryHttpService,
    private readonly afterResult?: (tool: string, params: Record<string, unknown>, data: unknown) => void | Promise<void>,
  ) {}

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => void this.onRequest(req, res).catch(() => this.reply(res, 500, "{}")));
      server.on("error", (err) => {
        console.error(`[bridge] http error: ${err.message}`);
        reject(err);
      });
      server.on("upgrade", (req, socket) => socket.end()); // ignore stray ws upgrades
      server.listen(this.port, "127.0.0.1");
      server.on("listening", () => resolve());
      this.http = server;
    });
  }

  get boundPort(): number {
    const addr = this.http?.address();
    return typeof addr === "object" && addr ? addr.port : this.port;
  }

  stop() {
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      this.reply(w.res, 204, "");
    }
    this.waiters = [];
    this.queue = [];
    this.rejectAll(new Error("Bridge stopped"));
    this.peer = null;
    this.http?.close();
    this.http = null;
  }

  get connected() {
    return this.peer !== null;
  }

  async dispatch(requestId: string, tool: string, params: unknown, confirm: boolean): Promise<unknown> {
    if (!this.peer) {
      throw Object.assign(
        new Error("No plugin connected. Open the FreeMCP Figma plugin to connect the bridge."),
        {
          code: "NO_PLUGIN",
          suggestion:
            "In Figma, run the FreeMCP Figma Bridge plugin (Plugins > Development). The plugin polls http://127.0.0.1:PORT automatically.",
        },
      );
    }
    const peer = this.peer;
    return new Promise<unknown>((resolve, reject) => {
      const msg: RequestMessage = {
        version: PROTOCOL_VERSION,
        type: "request",
        id: randomUUID(),
        peerId: peer.id,
        requestId,
        command: { tool, params },
        confirm,
      };
      const finish = (data: unknown) => {
        resolve(data);
        if (this.afterResult) {
          // Fire-and-forget: the automatic graph recorder (HelixDB ingest)
          // must never delay or fail the tool result being delivered. Both
          // the stdio Router and the HTTP /dispatch thin-client path go
          // through this seam, so every figma tool call records once.
          const p = params as Record<string, unknown>;
          void Promise.resolve(this.afterResult(tool, p, data ?? {})).catch(() => {});
        }
      };
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Bridge request timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      this.pending.set(requestId, { resolve: finish, reject, timer });
      this.queue.push(msg);
      this.flush();
    });
  }

  private flush() {
    while (this.queue.length && this.waiters.length) {
      const req = this.queue.shift()!;
      const w = this.waiters.shift()!;
      clearTimeout(w.timer);
      this.reply(w.res, 200, encode(req));
    }
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      this.reply(res, 204, "");
      return;
    }
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && path === "/next") {
      this.onNext(res);
      return;
    }
    const body = await this.readBody(req);
    if (req.method === "POST" && path === "/register") {
      this.onRegister(body, res);
      return;
    }
    if (req.method === "POST" && path === "/dispatch") {
      this.onDispatch(body, res);
      return;
    }
    if (req.method === "POST" && path === "/result") {
      this.onResult(body, res);
      return;
    }
    if (req.method === "GET" && path === "/health") {
      this.replyJson(res, 200, {
        ok: true,
        pid: process.pid,
        port: this.boundPort,
        connected: this.connected,
      });
      return;
    }
    if (this.memory) {
      const handled = await this.memory.handle(req.method ?? "GET", path, body);
      if (handled) {
        this.replyJson(res, handled.status, handled.body);
        return;
      }
    }
    this.reply(res, 404, "{}");
  }

  /**
   * POST /dispatch — remote dispatcher surface (worker-side MCP client, see
   * ./supervisor.ts). Body: { tool, params, confirm }. Waits for the plugin
   * result and replies with a uniform envelope so HTTP status stays 200 for
   * both tool outcomes and plugin errors:
   *
   *     { ok: true, data } | { ok: false, error: { code, message, suggestion } }
   */
  private async onDispatch(raw: string, res: ServerResponse) {
    let parsed: { tool?: unknown; params?: unknown; confirm?: unknown };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      this.replyJson(res, 400, {
        ok: false,
        error: {
          code: "BAD_REQUEST",
          message: "dispatch body must be JSON: { tool, params, confirm }",
        },
      });
      return;
    }
    const tool = typeof parsed.tool === "string" ? parsed.tool : "";
    if (!tool) {
      this.replyJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: "dispatch requires a tool name" },
      });
      return;
    }
    const params =
      parsed.params && typeof parsed.params === "object" && !Array.isArray(parsed.params)
        ? (parsed.params as Record<string, unknown>)
        : {};
    const confirm = parsed.confirm === true;
    try {
      const data = await this.dispatch(randomUUID(), tool, params, confirm);
      this.replyJson(res, 200, { ok: true, data });
    } catch (err) {
      const e = err as Error & { code?: string; suggestion?: string };
      this.replyJson(res, 200, {
        ok: false,
        error: { code: e.code ?? "BRIDGE_ERROR", message: e.message, suggestion: e.suggestion },
      });
    }
  }

  private onRegister(raw: string, res: ServerResponse) {
    let msg: BridgeMessage;
    try {
      msg = decode(raw);
    } catch (err) {
      this.reply(res, 400, JSON.stringify({ error: (err as Error).message }));
      return;
    }
    if (msg.type !== "register") {
      this.reply(res, 400, JSON.stringify({ error: "expected register message" }));
      return;
    }
    // a (re)register signals a fresh connection — drop waiters from any previous peer
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      this.reply(w.res, 204, "");
    }
    this.waiters = [];
    this.peer = { id: msg.id };
    const reply: RegisteredMessage = {
      version: PROTOCOL_VERSION,
      type: "registered",
      id: randomUUID(),
      peerId: msg.id,
      protocolVersion: PROTOCOL_VERSION,
    };
    this.onPeerChange(true);
    this.reply(res, 200, encode(reply));
  }

  private onNext(res: ServerResponse) {
    if (!this.peer) {
      this.reply(res, 204, "");
      return;
    }
    if (this.queue.length) {
      this.reply(res, 200, encode(this.queue.shift()!));
      return;
    }
    const waiter: Waiter = {
      res,
      timer: setTimeout(() => {
        this.removeWaiter(waiter);
        this.reply(res, 204, "");
      }, LONGPOLL_MS),
    };
    this.waiters.push(waiter);
  }

  private removeWaiter(waiter: Waiter) {
    const i = this.waiters.indexOf(waiter);
    if (i !== -1) this.waiters.splice(i, 1);
  }

  private onResult(raw: string, res: ServerResponse) {
    let msg: BridgeMessage;
    try {
      msg = decode(raw);
    } catch {
      this.reply(res, 204, "");
      return;
    }
    if (msg.type === "result") {
      const pending = this.pending.get(msg.requestId);
      if (pending) {
        this.pending.delete(msg.requestId);
        clearTimeout(pending.timer);
        if (msg.ok) pending.resolve(msg.data);
        else {
          const err = new Error(msg.error?.message ?? "Plugin returned an error") as Error & {
            code?: string;
            suggestion?: string;
          };
          err.code = msg.error?.code;
          err.suggestion = msg.error?.suggestion;
          pending.reject(err);
        }
      }
    }
    this.reply(res, 204, "");
  }

  private readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (chunk) => (data += chunk));
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });
  }

  private reply(res: ServerResponse, status: number, body: string) {
    if (res.writableEnded) return; // stale waiter already answered by its timeout
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(body);
  }

  private replyJson(res: ServerResponse, status: number, body: unknown) {
    if (res.writableEnded) return;
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  }

  private rejectAll(err: Error) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}
