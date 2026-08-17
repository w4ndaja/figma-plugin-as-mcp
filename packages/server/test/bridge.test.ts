import { describe, it, expect, vi } from "vitest";
import { BridgeHost } from "../src/bridge/host";
import {
  PROTOCOL_VERSION,
  encode,
  decode,
  type RegisterMessage,
  type RequestMessage,
  type ResultMessage,
} from "@figma-free-mcp/contracts";

const baseUrl = (host: BridgeHost) => `http://127.0.0.1:${host.boundPort}`;

async function register(host: BridgeHost, id = "plugin-1") {
  const res = await fetch(`${baseUrl(host)}/register`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: encode({ version: PROTOCOL_VERSION, type: "register", id, name: "test-peer" } as RegisterMessage),
  });
  return decode(await res.text());
}

async function next(host: BridgeHost): Promise<RequestMessage | null> {
  const res = await fetch(`${baseUrl(host)}/next`);
  if (res.status === 204) return null;
  return decode(await res.text()) as RequestMessage;
}

async function postResult(host: BridgeHost, result: ResultMessage) {
  await fetch(`${baseUrl(host)}/result`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: encode(result),
  });
}

describe("BridgeHost http long-poll bridge (T019)", () => {
  it("accepts a peer, responds to register, and dispatches a request round-trip", async () => {
    const host = new BridgeHost(0);
    const peerChange = vi.fn();
    host.onPeerChange = peerChange;
    await host.start();

    const registered = await register(host);
    expect(registered).toMatchObject({ type: "registered", peerId: "plugin-1" });

    const dispatchPromise = host.dispatch("req-1", "get_selection", {}, false);
    const request = await next(host);
    expect(request).toMatchObject({ type: "request", requestId: "req-1" });

    await postResult(host, {
      version: PROTOCOL_VERSION,
      type: "result",
      id: "r-1",
      requestId: "req-1",
      ok: true,
      data: { nodes: [{ id: "1:1" }] },
    });

    await expect(dispatchPromise).resolves.toMatchObject({ nodes: [{ id: "1:1" }] });
    expect(host.connected).toBe(true);
    expect(peerChange).toHaveBeenCalledWith(true);

    host.stop();
  });

  it("rejects dispatch when no peer is connected", async () => {
    const host = new BridgeHost(0);
    await host.start();
    await expect(host.dispatch("req-1", "get_selection", {}, false)).rejects.toThrow(/No plugin connected/);
    host.stop();
  });

  it("rejects with plugin error when result has ok=false", async () => {
    const host = new BridgeHost(0);
    await host.start();
    await register(host, "p");

    const dispatchPromise = host.dispatch("req-2", "create_frame", {}, true);
    await next(host);

    // Attach the rejection handler BEFORE posting the failing result, otherwise the
    // rejection fires with no listener attached and Node flags it as unhandled.
    const assertion = expect(dispatchPromise).rejects.toMatchObject({ code: "USER_CANCELED", suggestion: "try again" });
    await postResult(host, {
      version: PROTOCOL_VERSION,
      type: "result",
      id: "r-2",
      requestId: "req-2",
      ok: false,
      error: { code: "USER_CANCELED", message: "declined", suggestion: "try again" },
    });
    await assertion;
    host.stop();
  });

  describe("POST /dispatch (worker thin-client surface, FR-620)", () => {
    it("round-trips a tool call with a registered plugin and returns the envelope", async () => {
      const host = new BridgeHost(0);
      await host.start();
      await register(host, "p");

      const dispatchPromise = fetch(`${baseUrl(host)}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool: "get_selection", params: { maxDepth: 1 }, confirm: false }),
      });

      const request = await next(host);
      expect(request).toMatchObject({ type: "request", command: { tool: "get_selection" } });

      await postResult(host, {
        version: PROTOCOL_VERSION,
        type: "result",
        id: "r-3",
        requestId: request!.requestId,
        ok: true,
        data: { nodes: [{ id: "1:2" }] },
      });

      const res = await dispatchPromise;
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, data: { nodes: [{ id: "1:2" }] } });
      host.stop();
    });

    it("returns ok:false envelope when no plugin is connected (http 200, not 500)", async () => {
      const host = new BridgeHost(0);
      await host.start();

      const res = await fetch(`${baseUrl(host)}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool: "get_selection", params: {} }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("NO_PLUGIN");
      host.stop();
    });

    it("rejects a dispatch without a tool name", async () => {
      const host = new BridgeHost(0);
      await host.start();
      const res = await fetch(`${baseUrl(host)}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params: {} }),
      });
      expect(res.status).toBe(400);
      host.stop();
    });

    it("answers GET /health with pid, port, and connection state", async () => {
      const host = new BridgeHost(0);
      await host.start();
      const res = await fetch(`${baseUrl(host)}/health`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(body.pid).toBe(process.pid);
      expect(body.connected).toBe(false);
      host.stop();
    });
  });
});
