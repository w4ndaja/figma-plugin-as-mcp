import {
  PROTOCOL_VERSION,
  encode,
  decode,
  type BridgeMessage,
  type RegisterMessage,
  type RequestMessage,
  type ResultMessage,
} from "@figma-free-mcp/contracts/protocol";

// ponytail: Figma's plugin sandbox has no `WebSocket` global, so the bridge runs
// over HTTP long-poll: POST /register, then GET /next (server holds until a
// command is queued), then POST /result. Content-Type text/plain keeps the
// cross-origin fetches "simple" (no CORS preflight).

const RECONNECT_DELAY_MS = 2000;

export type RequestHandler = (req: RequestMessage) => Promise<ResultMessage>;

function genId(): string {
  return Math.random().toString(36).slice(2);
}

export class BridgeClient {
  private requestHandler: RequestHandler = async () => ({ ...this.errorFrame("", "UNHANDLED", "No request handler installed") });
  onStatus: (text: string) => void = () => {};
  private closed = false;

  constructor(
    private baseUrl: string,
    private pluginName: string,
  ) {}

  setRequestHandler(fn: RequestHandler) {
    this.requestHandler = fn;
  }

  connect() {
    if (this.closed) return;
    this.onStatus(`connecting to ${this.baseUrl}`);
    void this.run();
  }

  disconnect() {
    this.closed = true;
  }

  private async run() {
    try {
      const reg: RegisterMessage = {
        version: PROTOCOL_VERSION,
        type: "register",
        id: genId(),
        name: this.pluginName,
        capabilities: ["read", "write"],
      };
      const res = await fetch(`${this.baseUrl}/register`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: encode(reg),
      });
      const reply = decode(await res.text()) as BridgeMessage;
      if (reply.type !== "registered") throw new Error(`register replied ${reply.type}`);
      this.onStatus("registered by server ✓");
      await this.loop();
    } catch (err) {
      this.onStatus(`error: ${(err as Error).message} — reconnect in 2s`);
      this.scheduleReconnect();
    }
  }

  private async loop() {
    while (!this.closed) {
      try {
        const res = await fetch(`${this.baseUrl}/next`);
        if (res.status === 204) continue;
        const text = await res.text();
        if (!text) continue;
        const msg = decode(text) as BridgeMessage;
        if (msg.type === "request") {
          const result = await this.requestHandler(msg);
          await fetch(`${this.baseUrl}/result`, {
            method: "POST",
            headers: { "Content-Type": "text/plain" },
            body: encode(result),
          });
        }
      } catch (err) {
        if (this.closed) return;
        this.onStatus(`poll error: ${(err as Error).message}`);
        this.scheduleReconnect();
        return;
      }
    }
  }

  private scheduleReconnect() {
    if (this.closed) return;
    setTimeout(() => this.connect(), RECONNECT_DELAY_MS);
  }

  private errorFrame(requestId: string, code: string, message: string): ResultMessage {
    return {
      version: PROTOCOL_VERSION,
      type: "result",
      id: genId(),
      requestId,
      ok: false,
      error: { code, message },
    };
  }
}
